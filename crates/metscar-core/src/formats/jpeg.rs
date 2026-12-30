//! Lossless JPEG marker walker, metadata inspector and cleaner.
//!
//! Keeps pixel scan data untouched (zero recompression), keeps `ICC_PROFILE`,
//! `APP0` JFIF geometry (with embedded RGB thumbnail stripped) and standard
//! 12-byte `APP14` Adobe colour transform, and rebuilds a minimal 1-tag
//! `Orientation` EXIF segment only when orientation was present in the input.

use std::collections::BTreeMap;

use crate::details::base_details;
use crate::formats::{exif, iptc, xmp};
use crate::limits::{
    MAX_IMAGE_DIMENSION, MAX_IMAGE_PIXELS, MAX_IMAGE_SEGMENTS, MAX_METADATA_TEXT_BYTES,
    MAX_STRUCTURE_NODES,
};
use crate::model::{
    CleanMode, ContentSection, DetailItem, FileDetails, Finding, MetadataEditPatch, Risk,
    StructureAction, StructureNode,
};
use crate::risk::{build_with_assessment, make_finding, sort_findings, Assessment};

const EXIF_HEADER: &[u8] = b"Exif\0\0";
const XMP_HEADER: &[u8] = b"http://ns.adobe.com/xap/1.0/\0";
const EXT_XMP_HEADER: &[u8] = b"http://ns.adobe.com/xmp/extension/\0";
const JFIF_HEADER: &[u8] = b"JFIF\0";
const JFXX_HEADER: &[u8] = b"JFXX\0";
const ICC_HEADER: &[u8] = b"ICC_PROFILE\0";
const MPF_HEADER: &[u8] = b"MPF\0";

#[derive(Debug)]
pub struct ImageInspect {
    pub findings: Vec<Finding>,
    pub warnings: Vec<String>,
    pub orientation: Option<u16>,
    pub details: FileDetails,
}

#[derive(Debug)]
pub struct ImageClean {
    pub bytes: Vec<u8>,
    pub warnings: Vec<String>,
}

enum Piece<'a> {
    Standalone {
        offset: u64,
        marker: u8,
    },
    Segment {
        offset: u64,
        marker: u8,
        payload: &'a [u8],
    },
    Scan {
        offset: u64,
        header: &'a [u8],
        data: &'a [u8],
    },
}

struct ParsedJpeg<'a> {
    pieces: Vec<Piece<'a>>,
    eoi_offset: u64,
    trailing: &'a [u8],
}

pub fn inspect(bytes: &[u8]) -> Result<ImageInspect, String> {
    let parsed = walk_jpeg(bytes)?;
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
    let parsed = walk_jpeg(bytes)?;
    let (ins, saw_c2pa) = analyze(bytes, &parsed, true)?;

    let mut out = Vec::with_capacity(bytes.len());
    out.extend_from_slice(&[0xFF, 0xD8]);

    let min_exif = ins
        .orientation
        .and_then(exif::build_minimal_orientation_tiff);
    let mut inserted_exif = false;

    // If the very first piece is a JFIF APP0 header, emit the stripped 14-byte JFIF
    // header first and place minimal EXIF immediately after it; otherwise place
    // minimal EXIF right after SOI.
    let first_is_jfif = matches!(
        parsed.pieces.first(),
        Some(Piece::Segment { marker: 0xE0, payload, .. })
            if payload.starts_with(JFIF_HEADER) && payload.len() >= 14
    );
    if !first_is_jfif {
        if let Some(tiff) = &min_exif {
            write_exif_app1(&mut out, tiff);
        }
        inserted_exif = true;
    }

    for piece in &parsed.pieces {
        match piece {
            Piece::Standalone { marker, .. } => out.extend_from_slice(&[0xFF, *marker]),
            Piece::Scan { header, data, .. } => {
                write_segment(&mut out, 0xDA, header)?;
                out.extend_from_slice(data);
            }
            Piece::Segment {
                marker, payload, ..
            } => {
                match *marker {
                    0xE0 if payload.starts_with(JFIF_HEADER) && payload.len() >= 14 => {
                        let Some(head12) = payload.get(..12) else {
                            return Err("Truncated JFIF header.".into());
                        };
                        let mut stripped = [0_u8; 14];
                        if let Some(dst) = stripped.get_mut(..12) {
                            dst.copy_from_slice(head12);
                        }
                        // stripped[12] = 0, stripped[13] = 0 -> removes JFIF RGB thumbnail
                        write_segment(&mut out, 0xE0, &stripped)?;
                        if !inserted_exif {
                            if let Some(tiff) = &min_exif {
                                write_exif_app1(&mut out, tiff);
                            }
                            inserted_exif = true;
                        }
                    }
                    0xE2 if payload.starts_with(ICC_HEADER) && payload.len() > 14 => {
                        write_segment(&mut out, 0xE2, payload)?;
                    }
                    0xEE if payload.starts_with(b"Adobe") && payload.len() == 12 => {
                        write_segment(&mut out, 0xEE, payload)?;
                    }
                    // Drop all metadata segments: APP0..APP15 (except kept above) and COM (0xFE).
                    0xE0..=0xEF | 0xFE => {}
                    // Keep essential image markers (DQT, DHT, SOFn, DRI, etc.).
                    other => write_segment(&mut out, other, payload)?,
                }
            }
        }
    }

    out.extend_from_slice(&[0xFF, 0xD9]);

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

/// Targeted EXIF Remover: strips EXIF APP1 (GPS, camera/serial/MakerNotes/IFD1 thumbnail),
/// APP0 JFIF/JFXX thumbnails and APP2 MPF previews while keeping Orientation, ICC, XMP, IPTC, COM.
fn clean_exif_only(bytes: &[u8]) -> Result<ImageClean, String> {
    let parsed = walk_jpeg(bytes)?;
    let (ins, _) = analyze(bytes, &parsed, true)?;

    let mut out = Vec::with_capacity(bytes.len());
    out.extend_from_slice(&[0xFF, 0xD8]);

    let min_exif = ins
        .orientation
        .and_then(exif::build_minimal_orientation_tiff);
    let mut inserted_exif = false;

    for piece in &parsed.pieces {
        match piece {
            Piece::Standalone { marker, .. } => out.extend_from_slice(&[0xFF, *marker]),
            Piece::Scan { header, data, .. } => {
                write_segment(&mut out, 0xDA, header)?;
                out.extend_from_slice(data);
            }
            Piece::Segment {
                marker, payload, ..
            } => match *marker {
                0xE0 if payload.starts_with(JFIF_HEADER) && payload.len() >= 14 => {
                    let Some(head12) = payload.get(..12) else {
                        return Err("Truncated JFIF header.".into());
                    };
                    let mut stripped = [0_u8; 14];
                    if let Some(dst) = stripped.get_mut(..12) {
                        dst.copy_from_slice(head12);
                    }
                    write_segment(&mut out, 0xE0, &stripped)?;
                }
                0xE0 if payload.starts_with(JFXX_HEADER) => {}
                0xE1 if payload.starts_with(EXIF_HEADER) => {
                    if !inserted_exif {
                        if let Some(tiff) = &min_exif {
                            write_exif_app1(&mut out, tiff);
                        }
                        inserted_exif = true;
                    }
                }
                0xE2 if payload.starts_with(MPF_HEADER) => {}
                other => write_segment(&mut out, other, payload)?,
            },
        }
    }

    out.extend_from_slice(&[0xFF, 0xD9]);
    Ok(ImageClean {
        bytes: out,
        warnings: Vec::new(),
    })
}

/// Targeted AI Metadata Remover: removes C2PA JUMBF manifests, AI-provenance XMP packets,
/// AI-generator COM comments (Stable Diffusion / ComfyUI / Midjourney / DALL-E), and EXIF
/// blocks carrying AI prompts (rebuilding minimal Orientation if stripped).
fn clean_ai_metadata_only(bytes: &[u8]) -> Result<ImageClean, String> {
    let parsed = walk_jpeg(bytes)?;
    let (ins, saw_c2pa) = analyze(bytes, &parsed, true)?;

    let mut out = Vec::with_capacity(bytes.len());
    out.extend_from_slice(&[0xFF, 0xD8]);

    let min_exif = ins
        .orientation
        .and_then(exif::build_minimal_orientation_tiff);
    let mut inserted_exif = false;
    let mut stripped_ai_exif = false;
    let mut stripped_any_ai = saw_c2pa;

    for piece in &parsed.pieces {
        match piece {
            Piece::Standalone { marker, .. } => out.extend_from_slice(&[0xFF, *marker]),
            Piece::Scan { header, data, .. } => {
                write_segment(&mut out, 0xDA, header)?;
                out.extend_from_slice(data);
            }
            Piece::Segment {
                marker, payload, ..
            } => match *marker {
                0xEB if looks_like_c2pa_or_jumbf(payload) => {
                    stripped_any_ai = true;
                }
                0xE1 if payload.starts_with(XMP_HEADER) => {
                    let xml = payload.strip_prefix(XMP_HEADER).unwrap_or(&[]);
                    if xmp::contains_ai_provenance(xml) {
                        stripped_any_ai = true;
                    } else {
                        write_segment(&mut out, 0xE1, payload)?;
                    }
                }
                0xE1 if payload.starts_with(EXT_XMP_HEADER) => {
                    let body = payload.get(EXT_XMP_HEADER.len() + 40..).unwrap_or(&[]);
                    if xmp::contains_ai_provenance(body) {
                        stripped_any_ai = true;
                    } else {
                        write_segment(&mut out, 0xE1, payload)?;
                    }
                }
                0xE1 if payload.starts_with(EXIF_HEADER) => {
                    let tiff = payload.strip_prefix(EXIF_HEADER).unwrap_or(&[]);
                    let scan = exif::parse_tiff_exif(tiff, "JPEG APP1 (EXIF)", 0)?;
                    let has_ai = scan.findings.iter().any(|f| {
                        f.category == "AI Provenance"
                            || f.category == "Provenance"
                            || looks_like_ai_text(&f.value)
                    });
                    if has_ai {
                        stripped_any_ai = true;
                        stripped_ai_exif = true;
                        if !inserted_exif {
                            if let Some(orient_tiff) = &min_exif {
                                write_exif_app1(&mut out, orient_tiff);
                            }
                            inserted_exif = true;
                        }
                    } else {
                        write_segment(&mut out, 0xE1, payload)?;
                    }
                }
                0xFE if looks_like_ai_text(&decode_text_lossy(payload)) => {
                    stripped_any_ai = true;
                }
                other => write_segment(&mut out, other, payload)?,
            },
        }
    }

    out.extend_from_slice(&[0xFF, 0xD9]);

    let mut warnings = Vec::new();
    if saw_c2pa {
        warnings.push(
            "C2PA Content Credentials were removed; cryptographic provenance is lost.".into(),
        );
    }
    if stripped_ai_exif {
        warnings.push(
            "An EXIF block containing AI generation metadata was replaced with orientation-only EXIF."
                .into(),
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

/// Lossless opt-in JPEG metadata editor. Keeps entropy scan data, quantization/Huffman tables,
/// ICC profile, and Orientation intact while writing ONLY requested user fields.
pub fn edit(bytes: &[u8], patch: &MetadataEditPatch) -> Result<ImageClean, String> {
    let parsed = walk_jpeg(bytes)?;
    let (ins, saw_c2pa) = analyze(bytes, &parsed, true)?;

    let get_field = |k: &str| -> Option<String> {
        patch
            .fields
            .get(k)
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty())
    };
    let field_explicitly_touched = |k: &str| -> bool { patch.fields.contains_key(k) };

    let mut ifd0 = exif::ExifIfd0Edit {
        orientation: ins.orientation,
        ..exif::ExifIfd0Edit::default()
    };
    let mut xmp_fields = xmp::XmpEditFields::default();
    let mut comment_out: Option<String> = None;

    // When strip_other_tags == false, carry over existing editable values for untouched fields
    // so clearing one chosen field (T21) or adding one tag (T22) leaves untouched tags intact.
    if !patch.strip_other_tags {
        for f in &ins.findings {
            match f.field.as_str() {
                "Artist" if !field_explicitly_touched("author") && ifd0.artist.is_none() => {
                    ifd0.artist = Some(f.value.clone());
                }
                "Copyright"
                    if !field_explicitly_touched("copyright") && ifd0.copyright.is_none() =>
                {
                    ifd0.copyright = Some(f.value.clone());
                }
                "ImageDescription"
                    if !field_explicitly_touched("description")
                        && ifd0.image_description.is_none() =>
                {
                    ifd0.image_description = Some(f.value.clone());
                }
                "Software" if !field_explicitly_touched("software") && ifd0.software.is_none() => {
                    ifd0.software = Some(f.value.clone());
                }
                "DateTime" if !field_explicitly_touched("datetime") && ifd0.date_time.is_none() => {
                    ifd0.date_time = Some(f.value.clone());
                }
                "Comment" if !field_explicitly_touched("comment") && comment_out.is_none() => {
                    comment_out = Some(f.value.clone());
                }
                _ => {}
            }
        }
    }

    // Apply explicit user patch values (empty string clears a carried-over field)
    let title = get_field("title");
    let author = get_field("author");
    let copyright = get_field("copyright");
    let description = get_field("description");
    let software = get_field("software");
    let datetime = get_field("datetime");
    let keywords_raw = get_field("keywords");
    let comment_patch = get_field("comment");

    if field_explicitly_touched("author") {
        ifd0.artist = author.clone();
    }
    if field_explicitly_touched("copyright") {
        ifd0.copyright = copyright.clone();
    }
    if field_explicitly_touched("description") {
        ifd0.image_description = description.clone();
    }
    if field_explicitly_touched("software") {
        ifd0.software = software.clone();
    }
    if field_explicitly_touched("datetime") {
        ifd0.date_time = datetime.clone();
    }
    if field_explicitly_touched("comment") {
        comment_out = comment_patch;
    }

    // Emit XMP packet ONLY when needed (title, keywords, custom fields, or non-ASCII UTF-8 values)
    // so adding a single ASCII Author tag adds ONLY that EXIF Artist tag with zero extra bloat!
    let needs_xmp = title.is_some()
        || keywords_raw.is_some()
        || patch.custom_fields.values().any(|v| !v.trim().is_empty())
        || [&author, &copyright, &description, &software, &datetime]
            .iter()
            .any(|v| v.as_deref().is_some_and(|s| !s.is_ascii()));

    if needs_xmp {
        xmp_fields.title = title;
        xmp_fields.author = author;
        xmp_fields.copyright = copyright;
        xmp_fields.description = description;
        xmp_fields.software = software;
        xmp_fields.create_date = datetime;
        if let Some(kw) = keywords_raw {
            xmp_fields.keywords = kw
                .split(',')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
                .collect();
        }
        for (k, v) in &patch.custom_fields {
            if !v.trim().is_empty() {
                xmp_fields.custom.push((k.clone(), v.trim().to_owned()));
            }
        }
    }

    let built_exif = exif::build_ifd0_tiff(&ifd0)?;
    let built_xmp = xmp::build_xmp_packet(&xmp_fields);

    let replace_exif = patch.strip_other_tags
        || field_explicitly_touched("author")
        || field_explicitly_touched("copyright")
        || field_explicitly_touched("description")
        || field_explicitly_touched("software")
        || field_explicitly_touched("datetime");
    let replace_xmp = patch.strip_other_tags
        || needs_xmp
        || field_explicitly_touched("title")
        || field_explicitly_touched("keywords")
        || !patch.custom_fields.is_empty();
    let replace_com = patch.strip_other_tags || field_explicitly_touched("comment");

    let mut out = Vec::with_capacity(bytes.len() + 1024);
    out.extend_from_slice(&[0xFF, 0xD8]);

    let first_is_jfif = matches!(
        parsed.pieces.first(),
        Some(Piece::Segment { marker: 0xE0, payload, .. })
            if payload.starts_with(JFIF_HEADER) && payload.len() >= 14
    );

    let emit_edited_headers = |out: &mut Vec<u8>| -> Result<(), String> {
        if replace_exif {
            if let Some(tiff) = &built_exif {
                write_exif_app1_slice(out, tiff)?;
            }
        }
        if replace_xmp {
            if let Some(pkt) = &built_xmp {
                let mut payload = Vec::with_capacity(XMP_HEADER.len() + pkt.len());
                payload.extend_from_slice(XMP_HEADER);
                payload.extend_from_slice(pkt);
                write_segment(out, 0xE1, &payload)?;
            }
        }
        if replace_com {
            if let Some(com) = &comment_out {
                write_segment(out, 0xFE, com.as_bytes())?;
            }
        }
        Ok(())
    };

    let mut inserted_headers = false;
    if !first_is_jfif {
        emit_edited_headers(&mut out)?;
        inserted_headers = true;
    }

    for piece in &parsed.pieces {
        match piece {
            Piece::Standalone { marker, .. } => out.extend_from_slice(&[0xFF, *marker]),
            Piece::Scan { header, data, .. } => {
                write_segment(&mut out, 0xDA, header)?;
                out.extend_from_slice(data);
            }
            Piece::Segment {
                marker, payload, ..
            } => match *marker {
                0xE0 if payload.starts_with(JFIF_HEADER) && payload.len() >= 14 => {
                    if patch.strip_other_tags {
                        let Some(head12) = payload.get(..12) else {
                            return Err("Truncated JFIF header.".into());
                        };
                        let mut stripped = [0_u8; 14];
                        if let Some(dst) = stripped.get_mut(..12) {
                            dst.copy_from_slice(head12);
                        }
                        write_segment(&mut out, 0xE0, &stripped)?;
                    } else {
                        write_segment(&mut out, 0xE0, payload)?;
                    }
                    if !inserted_headers {
                        emit_edited_headers(&mut out)?;
                        inserted_headers = true;
                    }
                }
                0xE2 if payload.starts_with(ICC_HEADER) && payload.len() > 14 => {
                    write_segment(&mut out, 0xE2, payload)?;
                }
                0xEE if payload.starts_with(b"Adobe") && payload.len() == 12 => {
                    write_segment(&mut out, 0xEE, payload)?;
                }
                0xE1 if payload.starts_with(EXIF_HEADER) => {
                    if !replace_exif {
                        write_segment(&mut out, 0xE1, payload)?;
                    }
                }
                0xE1 if payload.starts_with(XMP_HEADER) || payload.starts_with(EXT_XMP_HEADER) => {
                    if !replace_xmp {
                        write_segment(&mut out, 0xE1, payload)?;
                    }
                }
                0xFE => {
                    if !replace_com {
                        write_segment(&mut out, 0xFE, payload)?;
                    }
                }
                0xE0..=0xEF => {
                    if !patch.strip_other_tags {
                        write_segment(&mut out, *marker, payload)?;
                    }
                }
                other => write_segment(&mut out, other, payload)?,
            },
        }
    }

    out.extend_from_slice(&[0xFF, 0xD9]);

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

pub(crate) fn looks_like_ai_text(text: &str) -> bool {
    let low = text.to_ascii_lowercase();
    low.contains("negative prompt:")
        || (low.contains("steps:") && low.contains("cfg scale:"))
        || (low.contains("steps:") && low.contains("sampler:"))
        || low.contains("comfyui")
        || low.contains("stable diffusion")
        || low.contains("midjourney")
        || low.contains("dall-e")
        || low.contains("novelai")
        || low.contains("adobe firefly")
        || low.contains("trainedalgorithmicmedia")
        || low.contains("digitalsourcetype")
}

fn analyze(
    raw_bytes: &[u8],
    parsed: &ParsedJpeg<'_>,
    for_clean: bool,
) -> Result<(ImageInspect, bool), String> {
    let mut findings = Vec::new();
    let mut details = base_details(raw_bytes);
    let mut exif_orientation: Option<u16> = None;
    let mut xmp_orientation: Option<u16> = None;
    let mut icc_total_bytes: usize = 0;
    let mut icc_chunks: usize = 0;
    let mut saw_c2pa = false;
    let mut dimensions: Option<String> = None;
    let mut encoding_mode: Option<&'static str> = None;
    let mut bit_precision: Option<u8> = None;
    let mut components: Option<u8> = None;
    let mut jfif_density: Option<String> = None;
    let mut total_scan_bytes: u64 = 0;

    details.structure.push(StructureNode {
        kind: "Marker".into(),
        name: "SOI (0xFFD8)".into(),
        offset: Some(0),
        size: 2,
        detail: "Start of JPEG image".into(),
        action: StructureAction::Kept,
    });

    // Extended XMP segments keyed by 32-byte ASCII GUID -> (total_len, BTreeMap<offset, slice>)
    type ExtXmpChunks = BTreeMap<usize, Vec<u8>>;
    type ExtXmpMap = BTreeMap<Vec<u8>, (usize, ExtXmpChunks)>;
    let mut ext_xmp: ExtXmpMap = BTreeMap::new();

    for piece in &parsed.pieces {
        match piece {
            Piece::Standalone { offset, marker } => {
                if details.structure.len() < MAX_STRUCTURE_NODES {
                    details.structure.push(StructureNode {
                        kind: "Marker".into(),
                        name: format!("0xFF{marker:02X}"),
                        offset: Some(*offset),
                        size: 2,
                        detail: "Standalone JPEG marker".into(),
                        action: StructureAction::Kept,
                    });
                }
                continue;
            }
            Piece::Scan {
                offset,
                header,
                data,
            } => {
                total_scan_bytes = total_scan_bytes.saturating_add(data.len() as u64);
                if details.structure.len() < MAX_STRUCTURE_NODES {
                    details.structure.push(StructureNode {
                        kind: "Scan".into(),
                        name: "SOS (0xFFDA) + Image Data".into(),
                        offset: Some(*offset),
                        size: (4 + header.len() + data.len()) as u64,
                        detail: format!("Lossless compressed scan data ({} bytes)", data.len()),
                        action: StructureAction::Kept,
                    });
                }
                continue;
            }
            Piece::Segment {
                offset,
                marker,
                payload,
            } => {
                if matches!(marker, 0xC0..=0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF) {
                    if let (Some(&prec), Some(h), Some(w), Some(&comp)) = (
                        payload.first(),
                        read_u16_be(payload, 1),
                        read_u16_be(payload, 3),
                        payload.get(5),
                    ) {
                        dimensions = Some(format!("{w} × {h} px"));
                        bit_precision = Some(prec);
                        components = Some(comp);
                        encoding_mode = Some(match *marker {
                            0xC0 => "Baseline DCT (SOF0)",
                            0xC1 => "Extended Sequential DCT (SOF1)",
                            0xC2 => "Progressive DCT (SOF2)",
                            0xC3 => "Lossless (SOF3)",
                            _ => "Other SOF",
                        });
                    }
                }
                if *marker == 0xE0 && payload.starts_with(JFIF_HEADER) && payload.len() >= 14 {
                    if let (Some(&u), Some(xd), Some(yd)) = (
                        payload.get(7),
                        read_u16_be(payload, 8),
                        read_u16_be(payload, 10),
                    ) {
                        let unit = match u {
                            1 => "DPI",
                            2 => "px/cm",
                            _ => "aspect ratio",
                        };
                        jfif_density = Some(format!("{xd} × {yd} {unit}"));
                    }
                }
                if details.structure.len() < MAX_STRUCTURE_NODES {
                    let (label, detail, action) = describe_jpeg_segment(*marker, payload);
                    details.structure.push(StructureNode {
                        kind: "Segment".into(),
                        name: label,
                        offset: Some(*offset),
                        size: (4 + payload.len()) as u64,
                        detail,
                        action,
                    });
                }
            }
        }
        let Piece::Segment {
            marker, payload, ..
        } = piece
        else {
            continue;
        };
        match *marker {
            0xE0 => {
                if payload.starts_with(JFIF_HEADER) {
                    if payload.len() < 14 {
                        return Err("Malformed JFIF APP0 segment (shorter than 14 bytes).".into());
                    }
                    let w = payload.get(12).copied().unwrap_or(0);
                    let h = payload.get(13).copied().unwrap_or(0);
                    let extra = payload.len().saturating_sub(14);
                    if w > 0 || h > 0 || extra > 0 {
                        findings.push(build_with_assessment(
                            findings.len(),
                            "JFIF Thumbnail",
                            &format!("{w}x{h} RGB thumbnail ({extra} bytes)"),
                            "JPEG APP0 (JFIF)",
                            Assessment {
                                category: "Embedded media",
                                risk: Risk::High,
                                removable: true,
                                explanation: "Embedded preview thumbnail inside the JFIF header that can show an uncropped image.",
                            },
                        ));
                    }
                } else if payload.starts_with(JFXX_HEADER) {
                    findings.push(build_with_assessment(
                        findings.len(),
                        "JFXX Thumbnail",
                        &format!("{} bytes", payload.len().saturating_sub(5)),
                        "JPEG APP0 (JFXX)",
                        Assessment {
                            category: "Embedded media",
                            risk: Risk::High,
                            removable: true,
                            explanation: "Embedded JFIF-extension thumbnail image that can show an earlier version of the photo.",
                        },
                    ));
                } else {
                    findings.push(app_finding(
                        findings.len(),
                        "APP0 Metadata",
                        payload.len(),
                        "JPEG APP0",
                    ));
                }
            }
            0xE1 => {
                if let Some(tiff) = payload.strip_prefix(EXIF_HEADER) {
                    let scan = exif::parse_tiff_exif(tiff, "JPEG APP1 (EXIF)", findings.len())?;
                    if exif_orientation.is_none() {
                        exif_orientation = scan.orientation;
                    }
                    findings.extend(scan.findings);
                } else if let Some(xml) = payload.strip_prefix(XMP_HEADER) {
                    let scan = xmp::parse_xmp(xml, "JPEG APP1 (XMP)", findings.len())?;
                    if xmp_orientation.is_none() {
                        xmp_orientation = scan.orientation;
                    }
                    if scan.has_c2pa {
                        saw_c2pa = true;
                    }
                    findings.extend(scan.findings);
                } else if let Some(rest) = payload.strip_prefix(EXT_XMP_HEADER) {
                    // 32-byte GUID + 4-byte full length + 4-byte chunk offset = 40 bytes
                    if rest.len() < 40 {
                        return Err("Malformed Extended XMP APP1 header.".into());
                    }
                    let guid = rest.get(..32).unwrap_or(&[]).to_vec();
                    let full_len = read_u32_be(rest, 32).unwrap_or(0) as usize;
                    let offset = read_u32_be(rest, 36).unwrap_or(0) as usize;
                    if full_len > MAX_METADATA_TEXT_BYTES {
                        return Err("Extended XMP exceeds safety size limit.".into());
                    }
                    let chunk = rest.get(40..).unwrap_or(&[]).to_vec();
                    let entry = ext_xmp
                        .entry(guid)
                        .or_insert_with(|| (full_len, BTreeMap::new()));
                    entry.1.insert(offset, chunk);
                } else {
                    findings.push(app_finding(
                        findings.len(),
                        "APP1 Metadata",
                        payload.len(),
                        "JPEG APP1",
                    ));
                }
            }
            0xE2 => {
                if payload.starts_with(ICC_HEADER) {
                    if payload.len() <= 14 {
                        return Err("Malformed empty ICC_PROFILE APP2 segment.".into());
                    }
                    icc_total_bytes = icc_total_bytes.saturating_add(payload.len() - 14);
                    icc_chunks += 1;
                } else if payload.starts_with(MPF_HEADER) {
                    findings.push(build_with_assessment(
                        findings.len(),
                        "MPF Multi-Picture Data",
                        &format!("{} bytes (multi-picture index)", payload.len()),
                        "JPEG APP2 (MPF)",
                        Assessment {
                            category: "Embedded media",
                            risk: Risk::High,
                            removable: true,
                            explanation: "Index of extra embedded images (such as previews, HDR gain maps or depth maps).",
                        },
                    ));
                } else {
                    findings.push(app_finding(
                        findings.len(),
                        "APP2 Metadata",
                        payload.len(),
                        "JPEG APP2",
                    ));
                }
            }
            0xEB => {
                if looks_like_c2pa_or_jumbf(payload) {
                    saw_c2pa = true;
                    findings.push(build_with_assessment(
                        findings.len(),
                        "C2PA Content Credentials",
                        &format!("{} bytes (JUMBF manifest)", payload.len()),
                        "JPEG APP11 (C2PA/JUMBF)",
                        Assessment {
                            category: "Provenance",
                            risk: Risk::High,
                            removable: true,
                            explanation: "Cryptographic provenance manifest (Content Credentials) that can contain signer identity, device claims and edit history.",
                        },
                    ));
                } else {
                    findings.push(app_finding(
                        findings.len(),
                        "APP11 Metadata",
                        payload.len(),
                        "JPEG APP11",
                    ));
                }
            }
            0xED => {
                let iptc_findings = iptc::parse_app13(payload, "JPEG APP13 (IPTC)", findings.len());
                findings.extend(iptc_findings);
            }
            0xEE => {
                if !(payload.starts_with(b"Adobe") && payload.len() == 12) {
                    findings.push(app_finding(
                        findings.len(),
                        "APP14 Metadata",
                        payload.len(),
                        "JPEG APP14",
                    ));
                }
            }
            m @ 0xE3..=0xEF => {
                let n = m - 0xE0;
                findings.push(app_finding(
                    findings.len(),
                    &format!("APP{n} Metadata"),
                    payload.len(),
                    &format!("JPEG APP{n}"),
                ));
            }
            0xFE => {
                let text = decode_text_lossy(payload);
                let display = if text.trim().is_empty() {
                    format!("({} bytes)", payload.len())
                } else {
                    text
                };
                findings.push(make_finding(
                    findings.len(),
                    "JPEG",
                    "Comment",
                    &display,
                    "JPEG COM",
                ));
            }
            _ => {}
        }
    }

    // Reassemble and inspect any Extended XMP packets.
    for (_guid, (expected_len, parts)) in ext_xmp {
        let mut combined = Vec::new();
        let mut cursor = 0_usize;
        for (offset, chunk) in parts {
            if offset != cursor {
                return Err("Incomplete or out-of-order Extended XMP segments.".into());
            }
            cursor = cursor.saturating_add(chunk.len());
            if cursor > MAX_METADATA_TEXT_BYTES {
                return Err("Extended XMP exceeds safety size limit.".into());
            }
            combined.extend_from_slice(&chunk);
        }
        if expected_len != 0 && combined.len() != expected_len {
            return Err("Truncated Extended XMP stream.".into());
        }
        let scan = xmp::parse_xmp(&combined, "JPEG APP1 (Extended XMP)", findings.len())?;
        if xmp_orientation.is_none() {
            xmp_orientation = scan.orientation;
        }
        if scan.has_c2pa {
            saw_c2pa = true;
        }
        findings.extend(scan.findings);
    }

    if icc_chunks > 0 {
        findings.push(make_finding(
            findings.len(),
            "JPEG",
            "ICC Profile",
            &format!(
                "{icc_total_bytes} bytes ({icc_chunks} segment{})",
                if icc_chunks == 1 { "" } else { "s" }
            ),
            "JPEG APP2 (ICC_PROFILE)",
        ));
    }

    if details.structure.len() < MAX_STRUCTURE_NODES {
        details.structure.push(StructureNode {
            kind: "Marker".into(),
            name: "EOI (0xFFD9)".into(),
            offset: Some(parsed.eoi_offset),
            size: 2,
            detail: "End of JPEG image".into(),
            action: StructureAction::Kept,
        });
    }

    if !parsed.trailing.is_empty() {
        let desc = describe_trailing(parsed.trailing);
        if details.structure.len() < MAX_STRUCTURE_NODES {
            details.structure.push(StructureNode {
                kind: "Trailing Data".into(),
                name: "Bytes after EOI".into(),
                offset: Some(parsed.eoi_offset + 2),
                size: parsed.trailing.len() as u64,
                detail: desc.into(),
                action: StructureAction::Removed,
            });
        }
        findings.push(build_with_assessment(
            findings.len(),
            "Trailing data after EOI",
            &format!("{} bytes ({desc})", parsed.trailing.len()),
            "JPEG after EOI",
            Assessment {
                category: "Embedded media",
                risk: Risk::High,
                removable: true,
                explanation: "Extra bytes stored after the end of the JPEG image (such as a motion-photo video or secondary MPF picture).",
            },
        ));
    }

    let comp_label = match components {
        Some(1) => "1 (Grayscale)",
        Some(3) => "3 (YCbCr / RGB)",
        Some(4) => "4 (CMYK / YCCK)",
        Some(_) => "Other",
        None => "Unknown",
    };
    details.summary = vec![
        DetailItem {
            label: "Dimensions".into(),
            value: dimensions.unwrap_or_else(|| "Unknown".into()),
        },
        DetailItem {
            label: "Encoding".into(),
            value: encoding_mode.unwrap_or("Unknown").into(),
        },
        DetailItem {
            label: "Bit depth".into(),
            value: bit_precision.map_or_else(|| "Unknown".into(), |b| format!("{b}-bit")),
        },
        DetailItem {
            label: "Colour channels".into(),
            value: comp_label.into(),
        },
        DetailItem {
            label: "JFIF density".into(),
            value: jfif_density.unwrap_or_else(|| "Not set".into()),
        },
        DetailItem {
            label: "Scan image data".into(),
            value: format!("{total_scan_bytes} bytes (lossless kept)"),
        },
        DetailItem {
            label: "ICC colour profile".into(),
            value: if icc_chunks > 0 {
                format!("{icc_total_bytes} bytes (kept)")
            } else {
                "None".into()
            },
        },
        DetailItem {
            label: "Trailing bytes after EOI".into(),
            value: parsed.trailing.len().to_string(),
        },
    ];
    details.contents.push(ContentSection {
        title: "JPEG Segments Summary".into(),
        items: vec![
            DetailItem {
                label: "Total markers/segments".into(),
                value: details.structure.len().to_string(),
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

fn describe_jpeg_segment(marker: u8, payload: &[u8]) -> (String, String, StructureAction) {
    match marker {
        0xE0 if payload.starts_with(JFIF_HEADER) => {
            let has_thumb = payload.len() > 14 || payload.get(12).copied().unwrap_or(0) > 0;
            (
                "APP0 (JFIF)".into(),
                if has_thumb {
                    "JFIF header + embedded RGB thumbnail".into()
                } else {
                    "JFIF density header".into()
                },
                if has_thumb {
                    StructureAction::Cleaned
                } else {
                    StructureAction::Kept
                },
            )
        }
        0xE0 if payload.starts_with(JFXX_HEADER) => (
            "APP0 (JFXX)".into(),
            "JFIF extension thumbnail".into(),
            StructureAction::Removed,
        ),
        0xE1 if payload.starts_with(EXIF_HEADER) => (
            "APP1 (EXIF)".into(),
            "Camera EXIF metadata block".into(),
            StructureAction::Removed,
        ),
        0xE1 if payload.starts_with(XMP_HEADER) => (
            "APP1 (XMP)".into(),
            "Adobe XMP XML metadata".into(),
            StructureAction::Removed,
        ),
        0xE1 if payload.starts_with(EXT_XMP_HEADER) => (
            "APP1 (ExtXMP)".into(),
            "Extended XMP chunk".into(),
            StructureAction::Removed,
        ),
        0xE2 if payload.starts_with(ICC_HEADER) => (
            "APP2 (ICC_PROFILE)".into(),
            "Colour profile chunk".into(),
            StructureAction::Kept,
        ),
        0xE2 if payload.starts_with(MPF_HEADER) => (
            "APP2 (MPF)".into(),
            "Multi-Picture Format index".into(),
            StructureAction::Removed,
        ),
        0xEB if looks_like_c2pa_or_jumbf(payload) => (
            "APP11 (C2PA/JUMBF)".into(),
            "Content Credentials provenance box".into(),
            StructureAction::Removed,
        ),
        0xED => (
            "APP13 (IPTC/Photoshop)".into(),
            "Photoshop IRB / IPTC metadata".into(),
            StructureAction::Removed,
        ),
        0xEE if payload.starts_with(b"Adobe") && payload.len() == 12 => (
            "APP14 (Adobe)".into(),
            "Adobe DCT colour transform".into(),
            StructureAction::Kept,
        ),
        0xE0..=0xEF => (
            format!("APP{}", marker - 0xE0),
            "Application metadata segment".into(),
            StructureAction::Removed,
        ),
        0xFE => (
            "COM (Comment)".into(),
            "JPEG text comment".into(),
            StructureAction::Removed,
        ),
        0xDB => (
            "DQT".into(),
            "Quantization table".into(),
            StructureAction::Kept,
        ),
        0xC4 => ("DHT".into(), "Huffman table".into(), StructureAction::Kept),
        0xDD => (
            "DRI".into(),
            "Restart interval".into(),
            StructureAction::Kept,
        ),
        0xC0..=0xCF => (
            format!("SOF{} (0xFF{marker:02X})", marker - 0xC0),
            "Frame header (dimensions & channels)".into(),
            StructureAction::Kept,
        ),
        _ => (
            format!("Marker 0xFF{marker:02X}"),
            "JPEG structural segment".into(),
            StructureAction::Kept,
        ),
    }
}

fn walk_jpeg(bytes: &[u8]) -> Result<ParsedJpeg<'_>, String> {
    if !bytes.starts_with(&[0xFF, 0xD8]) {
        return Err("Missing JPEG SOI marker.".into());
    }
    let mut pos = 2_usize;
    let mut pieces = Vec::new();
    let mut saw_sos = false;
    let mut saw_sof = false;

    loop {
        if pieces.len() >= MAX_IMAGE_SEGMENTS {
            return Err(format!(
                "JPEG contains more than {MAX_IMAGE_SEGMENTS} segments (exceeds safety limit)."
            ));
        }
        let seg_offset = pos as u64;
        let Some(&first) = bytes.get(pos) else {
            return Err("Truncated JPEG (missing EOI marker).".into());
        };
        if first != 0xFF {
            return Err(format!(
                "Corrupt JPEG structure at byte {pos} (expected 0xFF marker prefix)."
            ));
        }
        while bytes.get(pos) == Some(&0xFF) {
            pos += 1;
        }
        let Some(&marker) = bytes.get(pos) else {
            return Err("Truncated JPEG marker at end of file.".into());
        };
        pos += 1;

        match marker {
            0x00 => return Err("Invalid stuffed 0xFF00 outside JPEG scan data.".into()),
            0xD8 => return Err("Unexpected duplicate SOI marker inside JPEG.".into()),
            0xD9 => {
                if !saw_sof || !saw_sos {
                    return Err("Incomplete JPEG (reached EOI without frame and scan data).".into());
                }
                let trailing = bytes.get(pos..).unwrap_or(&[]);
                return Ok(ParsedJpeg {
                    pieces,
                    eoi_offset: seg_offset,
                    trailing,
                });
            }
            0x01 | 0xD0..=0xD7 => {
                pieces.push(Piece::Standalone {
                    offset: seg_offset,
                    marker,
                });
            }
            _ => {
                if matches!(marker, 0xC0..=0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF) {
                    saw_sof = true;
                }
                let Some(seg_len) = read_u16_be(bytes, pos) else {
                    return Err("Truncated JPEG segment length.".into());
                };
                if seg_len < 2 {
                    return Err(format!(
                        "Invalid JPEG segment length {seg_len} on marker 0x{marker:02X}."
                    ));
                }
                let payload_start = pos + 2;
                let Some(payload_end) = pos.checked_add(usize::from(seg_len)) else {
                    return Err("JPEG segment length overflow.".into());
                };
                let Some(payload) = bytes.get(payload_start..payload_end) else {
                    return Err(format!("Truncated JPEG segment 0x{marker:02X}."));
                };
                pos = payload_end;

                if matches!(marker, 0xC0..=0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF) {
                    if let (Some(h), Some(w)) = (read_u16_be(payload, 1), read_u16_be(payload, 3)) {
                        if w == 0 {
                            return Err("JPEG image has invalid zero width.".into());
                        }
                        let (w32, h32) = (u32::from(w), u32::from(h));
                        if w32 > MAX_IMAGE_DIMENSION || h32 > MAX_IMAGE_DIMENSION {
                            return Err(format!(
                                "JPEG image dimensions ({w}x{h}) exceed the {MAX_IMAGE_DIMENSION} px safety limit."
                            ));
                        }
                        if u64::from(w32).saturating_mul(u64::from(h32)) > MAX_IMAGE_PIXELS {
                            return Err(format!(
                                "JPEG image pixel count ({w}x{h}) exceeds the {} megapixel safety limit.",
                                MAX_IMAGE_PIXELS / 1_000_000
                            ));
                        }
                    }
                }

                if marker == 0xDA {
                    saw_sos = true;
                    let scan_start = pos;
                    let scan_end = find_entropy_end(bytes, scan_start)?;
                    let Some(scan_data) = bytes.get(scan_start..scan_end) else {
                        return Err("Truncated JPEG entropy scan data.".into());
                    };
                    pieces.push(Piece::Scan {
                        offset: seg_offset,
                        header: payload,
                        data: scan_data,
                    });
                    pos = scan_end;
                } else {
                    pieces.push(Piece::Segment {
                        offset: seg_offset,
                        marker,
                        payload,
                    });
                }
            }
        }
    }
}

/// Scan entropy-coded bytes until a real marker (other than `0x00` stuffing or `RST0..RST7`).
/// Returns the byte index of the `0xFF` prefix that begins the next marker.
fn find_entropy_end(bytes: &[u8], start: usize) -> Result<usize, String> {
    let mut i = start;
    while let Some(&b) = bytes.get(i) {
        if b != 0xFF {
            i += 1;
            continue;
        }
        let marker_pos = i;
        let mut j = i + 1;
        while bytes.get(j) == Some(&0xFF) {
            j += 1;
        }
        let Some(&code) = bytes.get(j) else {
            return Err("Truncated JPEG entropy data at trailing 0xFF.".into());
        };
        if code == 0x00 || (0xD0..=0xD7).contains(&code) {
            i = j + 1;
            continue;
        }
        return Ok(marker_pos);
    }
    Err("Truncated JPEG scan data (missing EOI marker).".into())
}

fn write_exif_app1(out: &mut Vec<u8>, tiff: &[u8; 26]) {
    let seg_len: u16 = 2 + 6 + 26;
    out.extend_from_slice(&[0xFF, 0xE1]);
    out.extend_from_slice(&seg_len.to_be_bytes());
    out.extend_from_slice(EXIF_HEADER);
    out.extend_from_slice(tiff);
}

fn write_exif_app1_slice(out: &mut Vec<u8>, tiff: &[u8]) -> Result<(), String> {
    let mut payload = Vec::with_capacity(EXIF_HEADER.len() + tiff.len());
    payload.extend_from_slice(EXIF_HEADER);
    payload.extend_from_slice(tiff);
    write_segment(out, 0xE1, &payload)
}

fn write_segment(out: &mut Vec<u8>, marker: u8, payload: &[u8]) -> Result<(), String> {
    let total = payload
        .len()
        .checked_add(2)
        .and_then(|n| u16::try_from(n).ok())
        .ok_or_else(|| "JPEG segment exceeds 64 KB limit.".to_owned())?;
    out.extend_from_slice(&[0xFF, marker]);
    out.extend_from_slice(&total.to_be_bytes());
    out.extend_from_slice(payload);
    Ok(())
}

fn app_finding(id: usize, field: &str, byte_len: usize, location: &str) -> Finding {
    build_with_assessment(
        id,
        field,
        &format!("{byte_len} bytes"),
        location,
        Assessment {
            category: "Software",
            risk: Risk::Medium,
            removable: true,
            explanation:
                "Application-specific metadata segment that is not needed to display the image.",
        },
    )
}

fn looks_like_c2pa_or_jumbf(payload: &[u8]) -> bool {
    payload.starts_with(b"JP")
        || contains_subslice(payload, b"c2pa")
        || contains_subslice(payload, b"jumd")
        || contains_subslice(payload, b"jumb")
}

fn describe_trailing(trailing: &[u8]) -> &'static str {
    let head = trailing.get(..trailing.len().min(64)).unwrap_or(trailing);
    if trailing.starts_with(&[0xFF, 0xD8, 0xFF]) {
        "embedded secondary JPEG image"
    } else if contains_subslice(head, b"ftyp") {
        "embedded MP4 / motion-photo video"
    } else {
        "appended data after EOI"
    }
}

fn contains_subslice(haystack: &[u8], needle: &[u8]) -> bool {
    !needle.is_empty() && haystack.windows(needle.len()).any(|w| w == needle)
}

fn decode_text_lossy(bytes: &[u8]) -> String {
    match std::str::from_utf8(bytes) {
        Ok(s) => s.to_owned(),
        Err(_) => bytes.iter().map(|&b| char::from(b)).collect(),
    }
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

    /// Build a minimal syntactically valid 1x1 JPEG with optional extra segments and trailing data.
    fn minimal_jpeg(extra_segments: &[(u8, &[u8])], jfif_thumb: bool, trailing: &[u8]) -> Vec<u8> {
        let mut v = vec![0xFF, 0xD8];
        // APP0 JFIF
        let mut jfif = vec![
            b'J', b'F', b'I', b'F', 0, // identifier
            1, 1, // v1.1
            1, // DPI units
            0, 72, 0, 72, // 72x72
        ];
        if jfif_thumb {
            jfif.extend_from_slice(&[1, 1, 255, 0, 0]); // 1x1 RGB thumbnail
        } else {
            jfif.extend_from_slice(&[0, 0]);
        }
        let _ = write_segment(&mut v, 0xE0, &jfif);

        for (m, p) in extra_segments {
            let _ = write_segment(&mut v, *m, p);
        }

        // DQT
        let mut dqt = vec![0x00];
        dqt.extend_from_slice(&[16_u8; 64]);
        let _ = write_segment(&mut v, 0xDB, &dqt);
        // SOF0 1x1, 1 component
        let _ = write_segment(&mut v, 0xC0, &[8, 0, 1, 0, 1, 1, 1, 0x11, 0]);
        // DHT minimal
        let _ = write_segment(
            &mut v,
            0xC4,
            &[0x00, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        );
        // SOS + 2 bytes of scan data (including a stuffed 0xFF 0x00)
        let _ = write_segment(&mut v, 0xDA, &[1, 1, 0, 0, 63, 0]);
        v.extend_from_slice(&[0xFF, 0x00, 0x7F]);
        // EOI
        v.extend_from_slice(&[0xFF, 0xD9]);
        v.extend_from_slice(trailing);
        v
    }

    #[test]
    fn strips_metadata_thumbnails_c2pa_mpf_and_trailing_while_keeping_icc_and_orientation() {
        let mut exif_seg = Vec::from(EXIF_HEADER);
        if let Some(tiff) = exif::build_minimal_orientation_tiff(6) {
            exif_seg.extend_from_slice(&tiff);
        }
        let mut xmp_seg = Vec::from(XMP_HEADER);
        xmp_seg.extend_from_slice(
            br#"<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator><rdf:Seq><rdf:li>TEST_AUTHOR</rdf:li></rdf:Seq></dc:creator></rdf:Description></rdf:RDF></x:xmpmeta>"#,
        );
        let mut icc_seg = Vec::from(ICC_HEADER);
        icc_seg.extend_from_slice(&[1, 1, 1, 2, 3, 4]);
        let mut mpf_seg = Vec::from(MPF_HEADER);
        mpf_seg.extend_from_slice(&[0, 1, 2, 3]);
        let c2pa_seg = b"JP\0\0jumdc2pa-manifest";

        let jpg = minimal_jpeg(
            &[
                (0xE1, &exif_seg),
                (0xE1, &xmp_seg),
                (0xE2, &icc_seg),
                (0xE2, &mpf_seg),
                (0xEB, c2pa_seg),
                (0xFE, b"secret comment"),
            ],
            true,
            b"\x00\x00\x00\x18ftypmp42motion-video-bytes",
        );

        let before = inspect(&jpg);
        assert!(before.is_ok());
        if let Ok(ins) = before {
            assert_eq!(ins.orientation, Some(6));
            assert!(ins.findings.iter().any(|f| f.field == "JFIF Thumbnail"));
            assert!(ins
                .findings
                .iter()
                .any(|f| f.field == "MPF Multi-Picture Data"));
            assert!(ins
                .findings
                .iter()
                .any(|f| f.field == "C2PA Content Credentials"));
            assert!(ins
                .findings
                .iter()
                .any(|f| f.field == "Comment" && f.value == "secret comment"));
            assert!(ins
                .findings
                .iter()
                .any(|f| f.field == "Trailing data after EOI"));
            assert!(ins
                .findings
                .iter()
                .any(|f| f.field == "dc:creator" && f.value == "TEST_AUTHOR"));
        }

        let cleaned = clean(&jpg);
        assert!(cleaned.is_ok());
        if let Ok(c) = cleaned {
            assert!(c.warnings.iter().any(|w| w.contains("provenance is lost")));
            let after = inspect(&c.bytes);
            assert!(after.is_ok());
            if let Ok(a) = after {
                // Only Orientation (6) and ICC Profile remain, and neither is removable.
                assert_eq!(a.orientation, Some(6));
                assert_eq!(a.findings.len(), 2);
                assert!(a
                    .findings
                    .iter()
                    .all(|f| !f.removable && f.risk == Risk::Low));
            }
        }
    }

    #[test]
    fn truncated_jpeg_returns_err() {
        let mut jpg = minimal_jpeg(&[], false, &[]);
        jpg.truncate(jpg.len() - 2); // drop EOI
        assert!(inspect(&jpg).is_err());
        assert!(clean(&jpg).is_err());
    }

    #[test]
    fn exif_only_and_ai_only_and_lossless_edit_work_on_jpeg() {
        let exif_tiff = exif::build_ifd0_tiff(&exif::ExifIfd0Edit {
            orientation: Some(6),
            artist: Some("CAMERA_OWNER".into()),
            software: Some("CamOS 1.0".into()),
            ..exif::ExifIfd0Edit::default()
        })
        .ok()
        .flatten()
        .unwrap_or_default();
        let mut exif_seg = Vec::from(EXIF_HEADER);
        exif_seg.extend_from_slice(&exif_tiff);

        let mut xmp_seg = Vec::from(XMP_HEADER);
        xmp_seg.extend_from_slice(
            br#"<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:rights>Studio CC</dc:rights></rdf:Description></rdf:RDF></x:xmpmeta>"#,
        );
        let c2pa_seg = b"JP\0\0jumdc2pa-manifest";
        let sd_com =
            b"a mountain ridge\nNegative prompt: blurry\nSteps: 20, Sampler: Euler, CFG scale: 7";

        let jpg = minimal_jpeg(
            &[
                (0xE1, &exif_seg),
                (0xE1, &xmp_seg),
                (0xEB, c2pa_seg),
                (0xFE, sd_com),
            ],
            false,
            &[],
        );

        // 1. ExifOnly: strips EXIF Artist & Software (keeps Orientation=6) while keeping XMP dc:rights
        let ex_only = clean_with_mode(&jpg, CleanMode::ExifOnly);
        assert!(ex_only.is_ok());
        if let Ok(res) = ex_only {
            let after = inspect(&res.bytes);
            assert!(after.is_ok());
            if let Ok(a) = after {
                assert_eq!(a.orientation, Some(6));
                assert!(!a.findings.iter().any(|f| f.field == "Artist"));
                assert!(a
                    .findings
                    .iter()
                    .any(|f| f.field == "dc:rights" && f.value == "Studio CC"));
            }
        }

        // 2. AiMetadataOnly: strips C2PA and Stable Diffusion COM while keeping EXIF Artist & XMP dc:rights
        let ai_only = clean_with_mode(&jpg, CleanMode::AiMetadataOnly);
        assert!(ai_only.is_ok());
        if let Ok(res) = ai_only {
            let after = inspect(&res.bytes);
            assert!(after.is_ok());
            if let Ok(a) = after {
                assert!(!a
                    .findings
                    .iter()
                    .any(|f| f.field == "C2PA Content Credentials"));
                assert!(!a.findings.iter().any(|f| f.field == "Comment"));
                assert!(a
                    .findings
                    .iter()
                    .any(|f| f.field == "Artist" && f.value == "CAMERA_OWNER"));
            }
        }

        // 3. Explicit edit (T22 & T23): add ONLY an author tag to a clean JPEG
        let clean_jpg = minimal_jpeg(&[], false, &[]);
        let mut patch = MetadataEditPatch {
            strip_other_tags: false,
            ..MetadataEditPatch::default()
        };
        patch
            .fields
            .insert("author".into(), "<script>alert(1)</script>".into());
        let edited = crate::edit(&clean_jpg, "photo.jpg", &patch);
        assert_eq!(edited.report.status, Some(crate::Status::Pass));
        assert!(edited.output.is_some());
        assert_eq!(edited.report.after.len(), 1);
        assert_eq!(
            edited.report.after.first().map(|f| f.value.as_str()),
            Some("<script>alert(1)</script>")
        );
    }
}
