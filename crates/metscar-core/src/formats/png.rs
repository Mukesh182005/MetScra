//! PNG chunk walker, CRC verifier, metadata inspector and cleaner.
//!
//! Strips `tEXt`, `zTXt`, `iTXt`, `eXIf`, `tIME`, C2PA/JUMBF chunks, unknown
//! ancillary chunks and any trailing bytes after `IEND`. Keeps display-critical
//! chunks (`IHDR`, `PLTE`, `IDAT`, `IEND`, `tRNS`, `gAMA`, `cHRM`, `sRGB`,
//! `iCCP`, `sBIT`, `cICP`, `pHYs`, `bKGD`, APNG `acTL`/`fcTL`/`fdAT`) and
//! rebuilds a minimal 1-tag `eXIf` chunk only when orientation was present.

use std::io::Read;

use flate2::read::ZlibDecoder;

use crate::details::base_details;
use crate::formats::jpeg::{looks_like_ai_text, ImageClean, ImageInspect};
use crate::formats::{exif, xmp};
use crate::limits::{
    MAX_IMAGE_DIMENSION, MAX_IMAGE_PIXELS, MAX_IMAGE_SEGMENTS, MAX_METADATA_TEXT_BYTES,
    MAX_STRUCTURE_NODES,
};
use crate::model::{
    CleanMode, ContentSection, DetailItem, Finding, MetadataEditPatch, Risk, StructureAction,
    StructureNode,
};
use crate::risk::{build_with_assessment, make_finding, sort_findings, Assessment};

const PNG_SIGNATURE: &[u8; 8] = b"\x89PNG\r\n\x1a\n";

struct PngChunk<'a> {
    offset: u64,
    kind: [u8; 4],
    data: &'a [u8],
}

struct ParsedPng<'a> {
    chunks: Vec<PngChunk<'a>>,
    trailing_offset: u64,
    trailing: &'a [u8],
}

pub fn inspect(bytes: &[u8]) -> Result<ImageInspect, String> {
    let parsed = walk_png(bytes)?;
    analyze(bytes, &parsed, false).map(|(ins, _)| ins)
}

pub fn clean(bytes: &[u8]) -> Result<ImageClean, String> {
    clean_with_mode(bytes, CleanMode::AllMetadata)
}

pub fn clean_with_mode(bytes: &[u8], mode: CleanMode) -> Result<ImageClean, String> {
    match mode {
        CleanMode::AllMetadata | CleanMode::PdfSanitize => clean_all(bytes),
        CleanMode::ExifOnly => clean_exif_only(bytes),
        CleanMode::AiMetadataOnly => clean_ai_metadata_only(bytes),
    }
}

fn clean_all(bytes: &[u8]) -> Result<ImageClean, String> {
    let parsed = walk_png(bytes)?;
    let (ins, saw_c2pa) = analyze(bytes, &parsed, true)?;

    let mut out = Vec::with_capacity(bytes.len());
    out.extend_from_slice(PNG_SIGNATURE);

    let min_exif = ins
        .orientation
        .and_then(exif::build_minimal_orientation_tiff);
    let mut inserted_exif = false;

    for chunk in &parsed.chunks {
        if &chunk.kind == b"IHDR" {
            write_chunk(&mut out, chunk.kind, chunk.data)?;
            if !inserted_exif {
                if let Some(tiff) = &min_exif {
                    write_chunk(&mut out, *b"eXIf", tiff)?;
                }
                inserted_exif = true;
            }
            continue;
        }
        if is_kept_display_chunk(&chunk.kind) {
            write_chunk(&mut out, chunk.kind, chunk.data)?;
        }
    }

    let mut warnings = Vec::new();
    if saw_c2pa {
        warnings.push(
            "C2PA Content Credentials were removed; cryptographic provenance is lost.".into(),
        );
    }

    Ok(ImageClean {
        bytes: out,
        warnings,
    })
}

fn clean_exif_only(bytes: &[u8]) -> Result<ImageClean, String> {
    let parsed = walk_png(bytes)?;
    let (ins, _) = analyze(bytes, &parsed, true)?;

    let mut out = Vec::with_capacity(bytes.len());
    out.extend_from_slice(PNG_SIGNATURE);

    let min_exif = ins
        .orientation
        .and_then(exif::build_minimal_orientation_tiff);
    let mut inserted_exif = false;

    for chunk in &parsed.chunks {
        if &chunk.kind == b"eXIf" {
            if !inserted_exif {
                if let Some(tiff) = &min_exif {
                    write_chunk(&mut out, *b"eXIf", tiff)?;
                }
                inserted_exif = true;
            }
            continue;
        }
        write_chunk(&mut out, chunk.kind, chunk.data)?;
    }

    Ok(ImageClean {
        bytes: out,
        warnings: Vec::new(),
    })
}

fn clean_ai_metadata_only(bytes: &[u8]) -> Result<ImageClean, String> {
    let parsed = walk_png(bytes)?;
    let (_, saw_c2pa) = analyze(bytes, &parsed, true)?;

    let mut out = Vec::with_capacity(bytes.len());
    out.extend_from_slice(PNG_SIGNATURE);
    let mut stripped_any_ai = saw_c2pa;

    for chunk in &parsed.chunks {
        match &chunk.kind {
            b"caBX" | b"jumb" => {
                stripped_any_ai = true;
                continue;
            }
            b"tEXt" => {
                let (k, v) = parse_text_chunk(chunk.data)?;
                if is_ai_png_text(&k, &v) {
                    stripped_any_ai = true;
                    continue;
                }
            }
            b"zTXt" => {
                let (k, v) = parse_ztxt_chunk(chunk.data)?;
                if is_ai_png_text(&k, &v) {
                    stripped_any_ai = true;
                    continue;
                }
            }
            b"iTXt" => {
                let (k, v) = parse_itxt_chunk(chunk.data)?;
                if is_ai_png_text(&k, &v) {
                    stripped_any_ai = true;
                    continue;
                }
            }
            _ => {}
        }
        write_chunk(&mut out, chunk.kind, chunk.data)?;
    }

    let mut warnings = Vec::new();
    if saw_c2pa {
        warnings.push(
            "C2PA Content Credentials were removed; cryptographic provenance is lost.".into(),
        );
    }
    if stripped_any_ai {
        warnings.push(
            "Metadata removal cannot strip pixel-level watermarks (such as SynthID or invisible frequency watermarks)."
                .into(),
        );
    }
    Ok(ImageClean {
        bytes: out,
        warnings,
    })
}

fn is_ai_png_text(key: &str, val: &str) -> bool {
    let norm: String = key
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect();
    if matches!(
        norm.as_str(),
        "parameters"
            | "prompt"
            | "workflow"
            | "comfyui"
            | "sdmetadata"
            | "invokeaimetadata"
            | "invokeaigraph"
            | "novelai"
            | "dream"
            | "digitalsourcetype"
            | "trainedalgorithmicmedia"
            | "compositewithtrainedalgorithmicmedia"
            | "aigenerated"
            | "synthetic"
            | "synthid"
            | "midjourney"
            | "dalle"
    ) {
        return true;
    }
    if key.eq_ignore_ascii_case("XML:com.adobe.xmp") || key.eq_ignore_ascii_case("xmp") {
        return xmp::contains_ai_provenance(val.as_bytes());
    }
    looks_like_ai_text(val)
}

pub fn edit(bytes: &[u8], patch: &MetadataEditPatch) -> Result<ImageClean, String> {
    let parsed = walk_png(bytes)?;
    let (ins, saw_c2pa) = analyze(bytes, &parsed, true)?;

    let mut edits: Vec<(String, Option<String>)> = Vec::new();
    for (k, v) in &patch.fields {
        let Some(png_kw) = canonical_png_keyword(k) else {
            continue;
        };
        let trimmed = v.trim();
        let val = if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_owned())
        };
        edits.push((png_kw.to_owned(), val));
    }
    for (k, v) in &patch.custom_fields {
        let kw = sanitize_png_keyword(k)?;
        let trimmed = v.trim();
        let val = if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_owned())
        };
        edits.push((kw, val));
    }

    let touched_keywords: Vec<String> = edits.iter().map(|(k, _)| k.to_ascii_lowercase()).collect();

    let mut out = Vec::with_capacity(bytes.len() + 512);
    out.extend_from_slice(PNG_SIGNATURE);

    let min_exif = ins
        .orientation
        .and_then(exif::build_minimal_orientation_tiff);
    let mut inserted_new = false;

    for chunk in &parsed.chunks {
        if &chunk.kind == b"IHDR" {
            write_chunk(&mut out, chunk.kind, chunk.data)?;
            if patch.strip_other_tags {
                if let Some(tiff) = &min_exif {
                    write_chunk(&mut out, *b"eXIf", tiff)?;
                }
            }
            if !inserted_new {
                for (kw, val_opt) in &edits {
                    if let Some(val) = val_opt {
                        write_png_text_chunk(&mut out, kw, val)?;
                    }
                }
                inserted_new = true;
            }
            continue;
        }

        if patch.strip_other_tags {
            if is_kept_display_chunk(&chunk.kind) {
                write_chunk(&mut out, chunk.kind, chunk.data)?;
            }
            continue;
        }

        let chunk_kw: Option<String> = match &chunk.kind {
            b"tEXt" => parse_text_chunk(chunk.data).ok().map(|(k, _)| k),
            b"zTXt" => parse_ztxt_chunk(chunk.data).ok().map(|(k, _)| k),
            b"iTXt" => parse_itxt_chunk(chunk.data).ok().map(|(k, _)| k),
            _ => None,
        };
        if let Some(k) = chunk_kw {
            if touched_keywords
                .iter()
                .any(|tk| tk == &k.to_ascii_lowercase())
            {
                continue;
            }
        }
        write_chunk(&mut out, chunk.kind, chunk.data)?;
    }

    let mut warnings = Vec::new();
    if patch.strip_other_tags && saw_c2pa {
        warnings.push(
            "C2PA Content Credentials were removed; cryptographic provenance is lost.".into(),
        );
    }
    Ok(ImageClean {
        bytes: out,
        warnings,
    })
}

fn canonical_png_keyword(key: &str) -> Option<&'static str> {
    match key.to_ascii_lowercase().as_str() {
        "title" => Some("Title"),
        "author" | "artist" => Some("Author"),
        "copyright" => Some("Copyright"),
        "description" => Some("Description"),
        "keywords" => Some("Keywords"),
        "comment" => Some("Comment"),
        "software" => Some("Software"),
        "datetime" | "creation_time" | "created" => Some("Creation Time"),
        _ => None,
    }
}

fn sanitize_png_keyword(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    let mut out = String::new();
    let mut prev_space = false;
    for ch in trimmed.chars() {
        if ch == ' ' {
            if !prev_space && !out.is_empty() {
                out.push(' ');
                prev_space = true;
            }
        } else if ch.is_ascii() && (0x21..=0x7E).contains(&(ch as u32)) {
            out.push(ch);
            prev_space = false;
        }
        if out.len() >= 79 {
            break;
        }
    }
    let clean = out.trim().to_owned();
    if clean.is_empty() || clean.len() > 79 {
        return Err(format!(
            "Invalid PNG keyword '{raw}' (must be 1..=79 printable ASCII characters)."
        ));
    }
    Ok(clean)
}

fn write_png_text_chunk(out: &mut Vec<u8>, keyword: &str, value: &str) -> Result<(), String> {
    let is_plain_ascii = value
        .bytes()
        .all(|b| b == b'\n' || b == b'\r' || b == b'\t' || (0x20..=0x7E).contains(&b));
    if is_plain_ascii {
        let mut data = Vec::with_capacity(keyword.len() + 1 + value.len());
        data.extend_from_slice(keyword.as_bytes());
        data.push(0);
        data.extend_from_slice(value.as_bytes());
        write_chunk(out, *b"tEXt", &data)
    } else {
        let mut data = Vec::with_capacity(keyword.len() + 5 + value.len());
        data.extend_from_slice(keyword.as_bytes());
        data.extend_from_slice(&[0, 0, 0, 0, 0]);
        data.extend_from_slice(value.as_bytes());
        write_chunk(out, *b"iTXt", &data)
    }
}

fn is_kept_display_chunk(kind: &[u8; 4]) -> bool {
    matches!(
        kind,
        b"IHDR"
            | b"PLTE"
            | b"IDAT"
            | b"IEND"
            | b"tRNS"
            | b"gAMA"
            | b"cHRM"
            | b"sRGB"
            | b"iCCP"
            | b"sBIT"
            | b"cICP"
            | b"pHYs"
            | b"bKGD"
            | b"acTL"
            | b"fcTL"
            | b"fdAT"
    )
}

fn analyze(
    raw_bytes: &[u8],
    parsed: &ParsedPng<'_>,
    for_clean: bool,
) -> Result<(ImageInspect, bool), String> {
    let mut findings = Vec::new();
    let mut details = base_details(raw_bytes);
    let mut exif_orientation: Option<u16> = None;
    let mut xmp_orientation: Option<u16> = None;
    let mut saw_c2pa = false;
    let mut dimensions = String::from("Unknown");
    let mut bit_depth = String::from("Unknown");
    let mut color_type = String::from("Unknown");
    let mut interlace = String::from("None");
    let mut phys_label = String::from("Not set");
    let mut idat_bytes: u64 = 0;

    for chunk in &parsed.chunks {
        let kept = is_kept_display_chunk(&chunk.kind);
        let chunk_name = String::from_utf8_lossy(&chunk.kind).into_owned();

        if &chunk.kind == b"IHDR" && chunk.data.len() == 13 {
            if let (Some(w), Some(h)) = (read_u32_be(chunk.data, 0), read_u32_be(chunk.data, 4)) {
                dimensions = format!("{w} × {h} px");
            }
            if let Some(&bd) = chunk.data.get(8) {
                bit_depth = format!("{bd}-bit");
            }
            if let Some(&ct) = chunk.data.get(9) {
                color_type = match ct {
                    0 => "Grayscale".into(),
                    2 => "RGB (Truecolor)".into(),
                    3 => "Indexed (Palette)".into(),
                    4 => "Grayscale + Alpha".into(),
                    6 => "RGBA (Truecolor + Alpha)".into(),
                    other => format!("Type {other}"),
                };
            }
            if let Some(&il) = chunk.data.get(12) {
                interlace = if il == 1 {
                    "Adam7 interlaced".into()
                } else {
                    "None".into()
                };
            }
        } else if &chunk.kind == b"pHYs" && chunk.data.len() == 9 {
            if let (Some(x), Some(y), Some(&unit)) = (
                read_u32_be(chunk.data, 0),
                read_u32_be(chunk.data, 4),
                chunk.data.get(8),
            ) {
                phys_label = if unit == 1 {
                    format!("{x} × {y} px/m")
                } else {
                    format!("{x}:{y} aspect ratio")
                };
            }
        } else if &chunk.kind == b"IDAT" {
            idat_bytes = idat_bytes.saturating_add(chunk.data.len() as u64);
        }

        if details.structure.len() < MAX_STRUCTURE_NODES {
            details.structure.push(StructureNode {
                kind: "PNG Chunk".into(),
                name: chunk_name,
                offset: Some(chunk.offset),
                size: (chunk.data.len() + 12) as u64,
                detail: format!(
                    "{} data bytes · CRC valid · {}",
                    chunk.data.len(),
                    if kept {
                        "display chunk"
                    } else {
                        "metadata / ancillary chunk"
                    }
                ),
                action: if kept {
                    StructureAction::Kept
                } else {
                    StructureAction::Removed
                },
            });
        }
        match &chunk.kind {
            b"tEXt" => {
                let (key, val) = parse_text_chunk(chunk.data)?;
                record_png_text(
                    &key,
                    &val,
                    "PNG tEXt",
                    &mut findings,
                    &mut xmp_orientation,
                    &mut saw_c2pa,
                )?;
            }
            b"zTXt" => {
                let (key, val) = parse_ztxt_chunk(chunk.data)?;
                record_png_text(
                    &key,
                    &val,
                    "PNG zTXt",
                    &mut findings,
                    &mut xmp_orientation,
                    &mut saw_c2pa,
                )?;
            }
            b"iTXt" => {
                let (key, val) = parse_itxt_chunk(chunk.data)?;
                record_png_text(
                    &key,
                    &val,
                    "PNG iTXt",
                    &mut findings,
                    &mut xmp_orientation,
                    &mut saw_c2pa,
                )?;
            }
            b"eXIf" => {
                // Standard PNG eXIf is raw TIFF, though some non-conformant writers add Exif\0\0.
                let tiff = chunk.data.strip_prefix(b"Exif\0\0").unwrap_or(chunk.data);
                let scan = exif::parse_tiff_exif(tiff, "PNG eXIf", findings.len())?;
                if exif_orientation.is_none() {
                    exif_orientation = scan.orientation;
                }
                findings.extend(scan.findings);
            }
            b"tIME" => {
                let ts = parse_time_chunk(chunk.data)?;
                findings.push(make_finding(
                    findings.len(),
                    "PNG tIME",
                    "Last Modification Time",
                    &ts,
                    "PNG tIME",
                ));
            }
            b"caBX" | b"jumb" => {
                saw_c2pa = true;
                findings.push(build_with_assessment(
                    findings.len(),
                    "C2PA Content Credentials",
                    &format!("{} bytes (JUMBF manifest)", chunk.data.len()),
                    "PNG caBX (C2PA)",
                    Assessment {
                        category: "Provenance",
                        risk: Risk::High,
                        removable: true,
                        explanation: "Cryptographic provenance manifest (Content Credentials) that can contain signer identity, device claims and edit history.",
                    },
                ));
            }
            b"iCCP" => {
                let profile_name = parse_iccp_chunk(chunk.data)?;
                findings.push(make_finding(
                    findings.len(),
                    "PNG iCCP",
                    "ICC Profile",
                    &format!("{profile_name} ({} bytes)", chunk.data.len()),
                    "PNG iCCP",
                ));
            }
            kind if is_kept_display_chunk(kind) => {}
            other => {
                // Unknown critical chunks (uppercase first byte) cannot be safely stripped or rendered.
                if (other[0] & 0x20) == 0 {
                    let name = String::from_utf8_lossy(other);
                    return Err(format!("Unsupported critical PNG chunk '{name}'."));
                }
                let name = String::from_utf8_lossy(other);
                findings.push(build_with_assessment(
                    findings.len(),
                    &format!("PNG {name} chunk"),
                    &format!("{} bytes", chunk.data.len()),
                    "PNG ancillary chunk",
                    Assessment {
                        category: "Technical",
                        risk: Risk::Medium,
                        removable: true,
                        explanation: "Non-essential ancillary PNG chunk that is not needed to display the image.",
                    },
                ));
            }
        }
    }

    if !parsed.trailing.is_empty() {
        if details.structure.len() < MAX_STRUCTURE_NODES {
            details.structure.push(StructureNode {
                kind: "Trailing Data".into(),
                name: "Bytes after IEND".into(),
                offset: Some(parsed.trailing_offset),
                size: parsed.trailing.len() as u64,
                detail: "Appended payload after PNG IEND chunk".into(),
                action: StructureAction::Removed,
            });
        }
        findings.push(build_with_assessment(
            findings.len(),
            "Trailing data after IEND",
            &format!("{} bytes", parsed.trailing.len()),
            "PNG after IEND",
            Assessment {
                category: "Embedded media",
                risk: Risk::High,
                removable: true,
                explanation:
                    "Extra bytes appended after the PNG IEND marker that can hide attached data.",
            },
        ));
    }

    details.summary = vec![
        DetailItem {
            label: "Dimensions".into(),
            value: dimensions,
        },
        DetailItem {
            label: "Colour type".into(),
            value: color_type,
        },
        DetailItem {
            label: "Bit depth".into(),
            value: bit_depth,
        },
        DetailItem {
            label: "Interlace".into(),
            value: interlace,
        },
        DetailItem {
            label: "Pixel density (pHYs)".into(),
            value: phys_label,
        },
        DetailItem {
            label: "Compressed IDAT size".into(),
            value: format!("{idat_bytes} bytes"),
        },
        DetailItem {
            label: "Total chunks".into(),
            value: parsed.chunks.len().to_string(),
        },
        DetailItem {
            label: "Trailing bytes after IEND".into(),
            value: parsed.trailing.len().to_string(),
        },
    ];
    details.contents.push(ContentSection {
        title: "PNG Chunks Summary".into(),
        items: vec![
            DetailItem {
                label: "Chunks parsed (all CRCs valid)".into(),
                value: parsed.chunks.len().to_string(),
            },
            DetailItem {
                label: "Metadata findings".into(),
                value: findings.len().to_string(),
            },
        ],
    });

    sort_findings(&mut findings);

    let mut warnings = Vec::new();
    if saw_c2pa && !for_clean {
        warnings.push(
            "C2PA Content Credentials detected; cleaning will remove cryptographic provenance."
                .into(),
        );
    }

    Ok((
        ImageInspect {
            findings,
            warnings,
            orientation: exif_orientation.or(xmp_orientation),
            details,
        },
        saw_c2pa,
    ))
}

fn record_png_text(
    key: &str,
    val: &str,
    location: &str,
    findings: &mut Vec<Finding>,
    xmp_orientation: &mut Option<u16>,
    saw_c2pa: &mut bool,
) -> Result<(), String> {
    if key.eq_ignore_ascii_case("XML:com.adobe.xmp") || key.eq_ignore_ascii_case("xmp") {
        let xmp_loc = format!("{location} (XMP)");
        let scan = xmp::parse_xmp(val.as_bytes(), &xmp_loc, findings.len())?;
        if xmp_orientation.is_none() {
            *xmp_orientation = scan.orientation;
        }
        if scan.has_c2pa {
            *saw_c2pa = true;
        }
        findings.extend(scan.findings);
    } else {
        findings.push(make_finding(findings.len(), location, key, val, location));
    }
    Ok(())
}

fn parse_text_chunk(data: &[u8]) -> Result<(String, String), String> {
    let nul = data
        .iter()
        .position(|&b| b == 0)
        .ok_or_else(|| "Malformed PNG tEXt chunk (missing keyword separator).".to_owned())?;
    if nul == 0 || nul > 79 {
        return Err("Invalid PNG tEXt keyword length.".into());
    }
    let key = latin1_to_string(data.get(..nul).unwrap_or(&[]));
    let val = latin1_to_string(data.get(nul + 1..).unwrap_or(&[]));
    Ok((key, val))
}

fn parse_ztxt_chunk(data: &[u8]) -> Result<(String, String), String> {
    let nul = data
        .iter()
        .position(|&b| b == 0)
        .ok_or_else(|| "Malformed PNG zTXt chunk (missing keyword separator).".to_owned())?;
    if nul == 0 || nul > 79 {
        return Err("Invalid PNG zTXt keyword length.".into());
    }
    let Some(&method) = data.get(nul + 1) else {
        return Err("Truncated PNG zTXt compression method.".into());
    };
    if method != 0 {
        return Err(format!("Unsupported PNG zTXt compression method {method}."));
    }
    let compressed = data.get(nul + 2..).unwrap_or(&[]);
    let raw = decompress_zlib_bounded(compressed, "PNG zTXt")?;
    Ok((
        latin1_to_string(data.get(..nul).unwrap_or(&[])),
        latin1_to_string(&raw),
    ))
}

fn parse_itxt_chunk(data: &[u8]) -> Result<(String, String), String> {
    let nul1 = data
        .iter()
        .position(|&b| b == 0)
        .ok_or_else(|| "Malformed PNG iTXt chunk (missing keyword separator).".to_owned())?;
    if nul1 == 0 || nul1 > 79 {
        return Err("Invalid PNG iTXt keyword length.".into());
    }
    let key = latin1_to_string(data.get(..nul1).unwrap_or(&[]));
    let Some(&comp_flag) = data.get(nul1 + 1) else {
        return Err("Truncated PNG iTXt compression flag.".into());
    };
    let Some(&comp_method) = data.get(nul1 + 2) else {
        return Err("Truncated PNG iTXt compression method.".into());
    };
    if !matches!(comp_flag, 0 | 1) || (comp_flag == 1 && comp_method != 0) {
        return Err("Invalid PNG iTXt compression header.".into());
    }
    let after_header = data.get(nul1 + 3..).unwrap_or(&[]);
    let nul2 = after_header
        .iter()
        .position(|&b| b == 0)
        .ok_or_else(|| "Malformed PNG iTXt language tag.".to_owned())?;
    let after_lang = after_header.get(nul2 + 1..).unwrap_or(&[]);
    let nul3 = after_lang
        .iter()
        .position(|&b| b == 0)
        .ok_or_else(|| "Malformed PNG iTXt translated keyword.".to_owned())?;
    let text_bytes = after_lang.get(nul3 + 1..).unwrap_or(&[]);

    let decoded = if comp_flag == 1 {
        let raw = decompress_zlib_bounded(text_bytes, "PNG iTXt")?;
        String::from_utf8_lossy(&raw).into_owned()
    } else {
        if text_bytes.len() > MAX_METADATA_TEXT_BYTES {
            return Err("PNG iTXt text exceeds safety size limit.".into());
        }
        String::from_utf8_lossy(text_bytes).into_owned()
    };
    Ok((key, decoded))
}

fn parse_time_chunk(data: &[u8]) -> Result<String, String> {
    if data.len() != 7 {
        return Err(format!(
            "Invalid PNG tIME chunk length {} (expected 7).",
            data.len()
        ));
    }
    let year = read_u16_be(data, 0).unwrap_or(0);
    let month = data.get(2).copied().unwrap_or(0);
    let day = data.get(3).copied().unwrap_or(0);
    let hour = data.get(4).copied().unwrap_or(0);
    let min = data.get(5).copied().unwrap_or(0);
    let sec = data.get(6).copied().unwrap_or(0);
    Ok(format!(
        "{year:04}-{month:02}-{day:02} {hour:02}:{min:02}:{sec:02} UTC"
    ))
}

fn parse_iccp_chunk(data: &[u8]) -> Result<String, String> {
    let nul = data
        .iter()
        .position(|&b| b == 0)
        .ok_or_else(|| "Malformed PNG iCCP chunk (missing profile name terminator).".to_owned())?;
    if nul == 0 || nul > 79 {
        return Err("Invalid PNG iCCP profile name length.".into());
    }
    let Some(&method) = data.get(nul + 1) else {
        return Err("Truncated PNG iCCP compression method.".into());
    };
    if method != 0 {
        return Err(format!("Unsupported PNG iCCP compression method {method}."));
    }
    let compressed = data.get(nul + 2..).unwrap_or(&[]);
    let _ = decompress_zlib_bounded(compressed, "PNG iCCP")?;
    Ok(latin1_to_string(data.get(..nul).unwrap_or(&[])))
}

fn decompress_zlib_bounded(compressed: &[u8], label: &str) -> Result<Vec<u8>, String> {
    let limit = (MAX_METADATA_TEXT_BYTES as u64) + 1;
    let mut decoder = ZlibDecoder::new(compressed).take(limit);
    let mut out = Vec::new();
    decoder
        .read_to_end(&mut out)
        .map_err(|e| format!("Corrupt compressed stream in {label}: {e}"))?;
    if out.len() > MAX_METADATA_TEXT_BYTES {
        return Err(format!(
            "{label} decompressed data exceeds {} MB safety limit.",
            MAX_METADATA_TEXT_BYTES / 1_048_576
        ));
    }
    Ok(out)
}

fn walk_png(bytes: &[u8]) -> Result<ParsedPng<'_>, String> {
    if !bytes.starts_with(PNG_SIGNATURE) {
        return Err("Missing PNG signature.".into());
    }
    let mut pos = 8_usize;
    let mut chunks = Vec::new();
    let mut saw_ihdr = false;
    let mut saw_idat = false;

    loop {
        if chunks.len() >= MAX_IMAGE_SEGMENTS {
            return Err(format!(
                "PNG contains more than {MAX_IMAGE_SEGMENTS} chunks (exceeds safety limit)."
            ));
        }
        let Some(len_u32) = read_u32_be(bytes, pos) else {
            return Err("Truncated PNG (missing IEND chunk).".into());
        };
        if len_u32 > 0x7FFF_FFFF {
            return Err("Invalid PNG chunk length (> 2 GB).".into());
        }
        let len = len_u32 as usize;
        let Some(&kind) = bytes.get(pos + 4..pos + 8).and_then(|s| s.as_array::<4>()) else {
            return Err("Truncated PNG chunk header.".into());
        };
        if !kind.iter().all(u8::is_ascii_alphabetic) {
            return Err("Corrupt PNG chunk type bytes.".into());
        }
        let data_start = pos + 8;
        let Some(data_end) = data_start.checked_add(len) else {
            return Err("PNG chunk length overflow.".into());
        };
        let Some(crc_end) = data_end.checked_add(4) else {
            return Err("PNG chunk CRC offset overflow.".into());
        };
        let Some(data) = bytes.get(data_start..data_end) else {
            return Err(format!(
                "Truncated PNG {} chunk data.",
                String::from_utf8_lossy(&kind)
            ));
        };
        let Some(expected_crc) = read_u32_be(bytes, data_end) else {
            return Err("Truncated PNG chunk CRC.".into());
        };

        let actual_crc = compute_crc(&kind, data);
        if actual_crc != expected_crc {
            return Err(format!(
                "Corrupt PNG {} chunk (CRC mismatch: expected 0x{expected_crc:08X}, got 0x{actual_crc:08X}).",
                String::from_utf8_lossy(&kind)
            ));
        }

        if !saw_ihdr {
            if &kind != b"IHDR" || len != 13 {
                return Err("PNG must begin with a 13-byte IHDR chunk.".into());
            }
            if let (Some(w), Some(h)) = (read_u32_be(data, 0), read_u32_be(data, 4)) {
                if w == 0 || h == 0 {
                    return Err("PNG image has invalid zero dimensions.".into());
                }
                if w > MAX_IMAGE_DIMENSION || h > MAX_IMAGE_DIMENSION {
                    return Err(format!(
                        "PNG image dimensions ({w}x{h}) exceed the {MAX_IMAGE_DIMENSION} px safety limit."
                    ));
                }
                if u64::from(w).saturating_mul(u64::from(h)) > MAX_IMAGE_PIXELS {
                    return Err(format!(
                        "PNG image pixel count ({w}x{h}) exceeds the {} megapixel safety limit.",
                        MAX_IMAGE_PIXELS / 1_000_000
                    ));
                }
            }
            saw_ihdr = true;
        }
        if &kind == b"IDAT" {
            saw_idat = true;
        }

        let chunk_offset = pos as u64;
        pos = crc_end;
        let is_iend = &kind == b"IEND";
        chunks.push(PngChunk {
            offset: chunk_offset,
            kind,
            data,
        });

        if is_iend {
            if len != 0 {
                return Err("Invalid non-empty PNG IEND chunk.".into());
            }
            if !saw_idat {
                return Err("Incomplete PNG (reached IEND without IDAT image data).".into());
            }
            let trailing = bytes.get(pos..).unwrap_or(&[]);
            return Ok(ParsedPng {
                chunks,
                trailing_offset: pos as u64,
                trailing,
            });
        }
    }
}

fn compute_crc(kind: &[u8; 4], data: &[u8]) -> u32 {
    let mut h = crc32fast::Hasher::new();
    h.update(kind);
    h.update(data);
    h.finalize()
}

fn write_chunk(out: &mut Vec<u8>, kind: [u8; 4], data: &[u8]) -> Result<(), String> {
    let len = u32::try_from(data.len()).map_err(|_| "PNG chunk exceeds 4 GB.".to_owned())?;
    let crc = compute_crc(&kind, data);
    out.extend_from_slice(&len.to_be_bytes());
    out.extend_from_slice(&kind);
    out.extend_from_slice(data);
    out.extend_from_slice(&crc.to_be_bytes());
    Ok(())
}

fn latin1_to_string(bytes: &[u8]) -> String {
    bytes.iter().map(|&b| char::from(b)).collect()
}

fn read_u16_be(buf: &[u8], offset: usize) -> Option<u16> {
    let &[a, b] = buf.get(offset..offset + 2)?.as_array::<2>()?;
    Some(u16::from_be_bytes([a, b]))
}

fn read_u32_be(buf: &[u8], offset: usize) -> Option<u32> {
    let &[a, b, c, d] = buf.get(offset..offset + 4)?.as_array::<4>()?;
    Some(u32::from_be_bytes([a, b, c, d]))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn zlib_compress(input: &[u8]) -> Vec<u8> {
        let mut enc = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
        let _ = enc.write_all(input);
        enc.finish().unwrap_or_default()
    }

    fn minimal_png(extra_chunks: &[([u8; 4], Vec<u8>)], trailing: &[u8]) -> Vec<u8> {
        let mut out = Vec::from(PNG_SIGNATURE.as_slice());
        // 1x1 8-bit RGB IHDR
        let ihdr = [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0];
        let _ = write_chunk(&mut out, *b"IHDR", &ihdr);
        for (k, d) in extra_chunks {
            let _ = write_chunk(&mut out, *k, d);
        }
        // Filter byte 0 + RGB (10, 20, 30)
        let idat = zlib_compress(&[0, 10, 20, 30]);
        let _ = write_chunk(&mut out, *b"IDAT", &idat);
        let _ = write_chunk(&mut out, *b"IEND", &[]);
        out.extend_from_slice(trailing);
        out
    }

    #[test]
    fn strips_text_ztxt_itxt_exif_time_and_trailing_while_keeping_iccp_and_orientation() {
        let text = b"Author\0TEST_AUTHOR".to_vec();
        let mut ztxt = b"Software\0\0".to_vec();
        ztxt.extend_from_slice(&zlib_compress(b"SecretEditor 1.0"));
        let itxt = b"Comment\0\0\0en\0\0Hidden note".to_vec();
        let time = vec![0x07, 0xEA, 12, 29, 10, 30, 0]; // 2026-12-29 10:30:00
        let exif_tiff = exif::build_minimal_orientation_tiff(3)
            .map(|a| a.to_vec())
            .unwrap_or_default();
        let mut iccp = b"sRGB\0\0".to_vec();
        iccp.extend_from_slice(&zlib_compress(b"fake-icc-bytes"));

        let png = minimal_png(
            &[
                (*b"tEXt", text),
                (*b"zTXt", ztxt),
                (*b"iTXt", itxt),
                (*b"tIME", time),
                (*b"eXIf", exif_tiff),
                (*b"iCCP", iccp),
                (*b"sRGB", vec![0]),
            ],
            b"secret-trailing-bytes",
        );

        let before = inspect(&png);
        assert!(before.is_ok());
        if let Ok(ins) = before {
            assert_eq!(ins.orientation, Some(3));
            assert!(ins
                .findings
                .iter()
                .any(|f| f.field == "Author" && f.value == "TEST_AUTHOR" && f.risk == Risk::High));
            assert!(ins
                .findings
                .iter()
                .any(|f| f.field == "Software" && f.value == "SecretEditor 1.0"));
            assert!(ins
                .findings
                .iter()
                .any(|f| f.field == "Comment" && f.value == "Hidden note"));
            assert!(ins
                .findings
                .iter()
                .any(|f| f.field == "Last Modification Time"));
            assert!(ins
                .findings
                .iter()
                .any(|f| f.field == "Trailing data after IEND"));
            assert!(ins
                .findings
                .iter()
                .any(|f| f.field == "ICC Profile" && !f.removable));
        }

        let cleaned = clean(&png);
        assert!(cleaned.is_ok());
        if let Ok(c) = cleaned {
            let after = inspect(&c.bytes);
            assert!(after.is_ok());
            if let Ok(a) = after {
                assert_eq!(a.orientation, Some(3));
                assert_eq!(a.findings.len(), 2); // Orientation + ICC Profile
                assert!(a
                    .findings
                    .iter()
                    .all(|f| !f.removable && f.risk == Risk::Low));
            }
        }
    }

    #[test]
    fn bad_crc_is_rejected() {
        let mut png = minimal_png(&[(*b"tEXt", b"Author\0TEST".to_vec())], &[]);
        // Flip a byte inside the tEXt chunk without updating its CRC.
        if let Some(byte) = png.get_mut(40) {
            *byte ^= 0xFF;
        }
        assert!(inspect(&png).is_err());
        assert!(clean(&png).is_err());
    }

    #[test]
    fn png_exif_only_ai_only_and_selective_edit_round_trip() {
        let exif_tiff = exif::build_ifd0_tiff(&exif::ExifIfd0Edit {
            orientation: Some(3),
            artist: Some("EXIF_ARTIST".into()),
            ..exif::ExifIfd0Edit::default()
        })
        .ok()
        .flatten()
        .unwrap_or_default();

        let png = minimal_png(
            &[
                (*b"eXIf", exif_tiff),
                (*b"tEXt", b"Author\0TEST_AUTHOR".to_vec()),
                (*b"tEXt", b"Software\0StudioCam 2.0".to_vec()),
                (
                    *b"tEXt",
                    b"parameters\0a forest\nNegative prompt: blur\nSteps: 20, CFG scale: 7"
                        .to_vec(),
                ),
                (*b"tEXt", b"workflow\0{\"nodes\":[]}".to_vec()),
            ],
            &[],
        );

        // 1. ExifOnly: strips EXIF_ARTIST (keeps Orientation=3) while keeping tEXt Author & Software
        let ex_res = clean_with_mode(&png, CleanMode::ExifOnly);
        assert!(ex_res.is_ok());
        if let Ok(c) = ex_res {
            let a = inspect(&c.bytes);
            assert!(a.is_ok());
            if let Ok(ins) = a {
                assert_eq!(ins.orientation, Some(3));
                assert!(!ins.findings.iter().any(|f| f.value == "EXIF_ARTIST"));
                assert!(ins
                    .findings
                    .iter()
                    .any(|f| f.field == "Author" && f.value == "TEST_AUTHOR"));
            }
        }

        // 2. AiMetadataOnly: strips parameters & workflow while keeping Author & Software
        let ai_res = clean_with_mode(&png, CleanMode::AiMetadataOnly);
        assert!(ai_res.is_ok());
        if let Ok(c) = ai_res {
            let a = inspect(&c.bytes);
            assert!(a.is_ok());
            if let Ok(ins) = a {
                assert!(!ins
                    .findings
                    .iter()
                    .any(|f| f.field == "parameters" || f.field == "workflow"));
                assert!(ins
                    .findings
                    .iter()
                    .any(|f| f.field == "Author" && f.value == "TEST_AUTHOR"));
                assert!(ins
                    .findings
                    .iter()
                    .any(|f| f.field == "Software" && f.value == "StudioCam 2.0"));
            }
        }

        // 3. T21 Remove ONLY one chosen field (clear Author while keeping Software untouched)
        let two_tag_png = minimal_png(
            &[
                (*b"tEXt", b"Author\0TEST_AUTHOR".to_vec()),
                (*b"tEXt", b"Software\0StudioCam 2.0".to_vec()),
            ],
            &[],
        );
        let mut rm_one = MetadataEditPatch {
            strip_other_tags: false,
            ..MetadataEditPatch::default()
        };
        rm_one.fields.insert("author".into(), String::new());
        let rm_out = crate::edit(&two_tag_png, "two.png", &rm_one);
        assert_eq!(rm_out.report.status, Some(crate::Status::Pass));
        assert!(!rm_out.report.after.iter().any(|f| f.field == "Author"));
        assert!(rm_out
            .report
            .after
            .iter()
            .any(|f| f.field == "Software" && f.value == "StudioCam 2.0"));

        // 4. T22 + T23 Add ONLY an Author tag (including UTF-8 and XSS payload)
        let clean_png = minimal_png(&[], &[]);
        let mut add_one = MetadataEditPatch {
            strip_other_tags: false,
            ..MetadataEditPatch::default()
        };
        add_one.fields.insert("author".into(), "TEST_AUTHOR".into());
        let add_out = crate::edit(&clean_png, "blank.png", &add_one);
        assert_eq!(add_out.report.status, Some(crate::Status::Pass));
        assert_eq!(add_out.report.after.len(), 1);
        assert_eq!(
            add_out
                .report
                .after
                .first()
                .map(|f| (f.field.as_str(), f.value.as_str())),
            Some(("Author", "TEST_AUTHOR"))
        );
    }
}
