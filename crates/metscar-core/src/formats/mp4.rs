//! Pure-Rust, `#![forbid(unsafe_code)]` ISO-BMFF (MP4 / MOV / M4V) metadata inspector,
//! lossless metadata cleaner, and lossless metadata editor with exact `stco` / `co64`
//! chunk-offset recalculation (zero video/audio re-encoding).

use crate::details::base_details;
use crate::formats::xmp;
use crate::limits::MAX_STRUCTURE_NODES;
use crate::model::{
    ContentSection, DetailItem, FileDetails, Finding, MetadataEditPatch, Risk, StructureAction,
    StructureNode,
};
use crate::risk::{build_with_assessment, make_finding, sort_findings, Assessment};

const MAX_BOX_DEPTH: usize = 16;
const MAX_BOX_COUNT: usize = 8192;
const XMP_UUID: [u8; 16] = [
    0xBE, 0x7A, 0xCF, 0xCB, 0x97, 0xA9, 0x42, 0xE8, 0x9C, 0x71, 0x99, 0x94, 0x91, 0xE3, 0xAF, 0xAC,
];

#[derive(Debug)]
pub struct VideoInspect {
    pub findings: Vec<Finding>,
    pub warnings: Vec<String>,
    pub details: FileDetails,
}

#[derive(Debug)]
pub struct VideoClean {
    pub bytes: Vec<u8>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Copy)]
struct BoxSlice<'a> {
    offset: usize,
    total_len: usize,
    kind: [u8; 4],
    payload: &'a [u8],
}

fn parse_boxes<'a>(
    buf: &'a [u8],
    base_offset: usize,
    budget: &mut usize,
) -> Result<Vec<BoxSlice<'a>>, String> {
    let mut out = Vec::new();
    let mut pos = 0_usize;

    while pos < buf.len() {
        if *budget == 0 {
            return Err("MP4 container exceeds safety box count limit.".into());
        }
        *budget -= 1;

        let Some(size32) = read_u32_be(buf, pos) else {
            return Err("Truncated MP4 box header.".into());
        };
        let Some(&kind) = buf.get(pos + 4..pos + 8).and_then(|s| s.as_array::<4>()) else {
            return Err("Truncated MP4 box type.".into());
        };

        let (header_len, total_len) = if size32 == 0 {
            (8_usize, buf.len().saturating_sub(pos))
        } else if size32 == 1 {
            let Some(size64) = read_u64_be(buf, pos + 8) else {
                return Err("Truncated MP4 64-bit box size.".into());
            };
            let len = usize::try_from(size64)
                .map_err(|_| "MP4 64-bit box size exceeds addressable memory.".to_owned())?;
            if len < 16 {
                return Err("Invalid MP4 extended box size (< 16).".into());
            }
            (16_usize, len)
        } else {
            let len = size32 as usize;
            if len < 8 {
                return Err(format!("Invalid MP4 box size {len} (< 8)."));
            }
            (8_usize, len)
        };

        let Some(end) = pos.checked_add(total_len) else {
            return Err("MP4 box length overflow.".into());
        };
        let Some(payload) = buf.get(pos + header_len..end) else {
            return Err(format!(
                "Truncated MP4 '{}' box payload.",
                String::from_utf8_lossy(&kind)
            ));
        };

        out.push(BoxSlice {
            offset: base_offset.saturating_add(pos),
            total_len,
            kind,
            payload,
        });
        pos = end;
    }

    Ok(out)
}

pub fn inspect(bytes: &[u8]) -> Result<VideoInspect, String> {
    if bytes.len() < 12 || bytes.get(4..8) != Some(b"ftyp") {
        return Err("Missing ISO-BMFF ftyp box.".into());
    }

    let mut budget = MAX_BOX_COUNT;
    let top = parse_boxes(bytes, 0, &mut budget)?;

    let mut findings = Vec::new();
    let mut details = base_details(bytes);
    let mut major_brand = String::from("Unknown");
    let mut track_count: usize = 0;
    let mut mdat_bytes: u64 = 0;
    let mut saw_moov = false;

    for b in &top {
        let name = fourcc_str(&b.kind);
        let (detail, action) = match &b.kind {
            b"ftyp" => {
                if let Some(brand) = b.payload.get(..4) {
                    major_brand = String::from_utf8_lossy(brand).trim().to_owned();
                }
                (format!("Brand: {major_brand}"), StructureAction::Kept)
            }
            b"moov" => {
                saw_moov = true;
                (
                    "Movie container (timestamps & metadata cleaned)".into(),
                    StructureAction::Cleaned,
                )
            }
            b"mdat" => {
                mdat_bytes = mdat_bytes.saturating_add(b.payload.len() as u64);
                (
                    "Compressed video/audio stream payload (bit-identical)".into(),
                    StructureAction::Kept,
                )
            }
            b"uuid" | b"meta" | b"udta" => {
                ("Metadata container box".into(), StructureAction::Removed)
            }
            b"free" | b"skip" | b"wide" => {
                ("Padding / free space box".into(), StructureAction::Removed)
            }
            _ => ("ISO-BMFF box".into(), StructureAction::Kept),
        };

        if details.structure.len() < MAX_STRUCTURE_NODES {
            details.structure.push(StructureNode {
                kind: "MP4 Box".into(),
                name,
                offset: Some(b.offset as u64),
                size: b.total_len as u64,
                detail,
                action,
            });
        }

        match &b.kind {
            b"moov" => {
                inspect_container(
                    b.payload,
                    b.offset + (b.total_len - b.payload.len()),
                    "moov",
                    1,
                    &mut budget,
                    &mut findings,
                    &mut track_count,
                )?;
            }
            b"uuid" => inspect_uuid(b.payload, "MP4 top-level uuid", &mut findings)?,
            b"meta" => inspect_meta(
                b.payload,
                "MP4 top-level meta",
                1,
                &mut budget,
                &mut findings,
            )?,
            b"udta" => inspect_udta(
                b.payload,
                "MP4 top-level udta",
                1,
                &mut budget,
                &mut findings,
            )?,
            _ => {}
        }
    }

    if !saw_moov {
        return Err("MP4 file is missing required 'moov' box.".into());
    }

    details.summary = vec![
        DetailItem {
            label: "Container brand".into(),
            value: major_brand,
        },
        DetailItem {
            label: "Top-level boxes".into(),
            value: top.len().to_string(),
        },
        DetailItem {
            label: "Tracks (trak)".into(),
            value: track_count.to_string(),
        },
        DetailItem {
            label: "Media payload (mdat)".into(),
            value: format!("{mdat_bytes} bytes (lossless kept)"),
        },
        DetailItem {
            label: "Metadata findings".into(),
            value: findings.len().to_string(),
        },
    ];
    details.contents.push(ContentSection {
        title: "ISO-BMFF Structure Summary".into(),
        items: vec![
            DetailItem {
                label: "Top-level atoms".into(),
                value: top
                    .iter()
                    .map(|b| fourcc_str(&b.kind))
                    .collect::<Vec<_>>()
                    .join(", "),
            },
            DetailItem {
                label: "Tracks detected".into(),
                value: track_count.to_string(),
            },
        ],
    });

    sort_findings(&mut findings);
    Ok(VideoInspect {
        findings,
        warnings: Vec::new(),
        details,
    })
}

fn inspect_container(
    payload: &[u8],
    base_offset: usize,
    path: &str,
    depth: usize,
    budget: &mut usize,
    findings: &mut Vec<Finding>,
    track_count: &mut usize,
) -> Result<(), String> {
    if depth > MAX_BOX_DEPTH {
        return Err("MP4 box nesting exceeds safety depth limit.".into());
    }
    let children = parse_boxes(payload, base_offset, budget)?;
    for c in children {
        match &c.kind {
            b"trak" => {
                *track_count = track_count.saturating_add(1);
                inspect_container(
                    c.payload,
                    c.offset + (c.total_len - c.payload.len()),
                    &format!("{path}/trak"),
                    depth + 1,
                    budget,
                    findings,
                    track_count,
                )?;
            }
            b"mdia" => {
                inspect_container(
                    c.payload,
                    c.offset + (c.total_len - c.payload.len()),
                    &format!("{path}/mdia"),
                    depth + 1,
                    budget,
                    findings,
                    track_count,
                )?;
            }
            b"mvhd" | b"tkhd" | b"mdhd" => {
                inspect_header_times(&c.kind, c.payload, path, findings);
            }
            b"udta" => {
                inspect_udta(
                    c.payload,
                    &format!("{path}/udta"),
                    depth + 1,
                    budget,
                    findings,
                )?;
            }
            b"meta" => {
                inspect_meta(
                    c.payload,
                    &format!("{path}/meta"),
                    depth + 1,
                    budget,
                    findings,
                )?;
            }
            b"uuid" => {
                inspect_uuid(c.payload, &format!("{path}/uuid"), findings)?;
            }
            _ => {}
        }
    }
    Ok(())
}

fn inspect_header_times(kind: &[u8; 4], payload: &[u8], path: &str, findings: &mut Vec<Finding>) {
    let Some(&ver) = payload.first() else {
        return;
    };
    let (ctime, mtime) = if ver == 1 {
        (
            read_u64_be(payload, 4).unwrap_or(0),
            read_u64_be(payload, 12).unwrap_or(0),
        )
    } else {
        (
            u64::from(read_u32_be(payload, 4).unwrap_or(0)),
            u64::from(read_u32_be(payload, 8).unwrap_or(0)),
        )
    };
    let tag_name = fourcc_str(kind);
    if ctime > 0 {
        let mut f = make_finding(
            findings.len(),
            "MP4",
            &format!("{tag_name} Creation Time"),
            &format_mac_epoch(ctime),
            &format!("{path}/{tag_name}"),
        );
        f.removable = true;
        findings.push(f);
    }
    if mtime > 0 {
        let mut f = make_finding(
            findings.len(),
            "MP4",
            &format!("{tag_name} Modification Time"),
            &format_mac_epoch(mtime),
            &format!("{path}/{tag_name}"),
        );
        f.removable = true;
        findings.push(f);
    }
}

fn inspect_uuid(payload: &[u8], loc: &str, findings: &mut Vec<Finding>) -> Result<(), String> {
    if payload.len() >= 16 && payload.get(..16) == Some(XMP_UUID.as_slice()) {
        let xml = payload.get(16..).unwrap_or(&[]);
        let scan = xmp::parse_xmp(xml, &format!("{loc} (XMP)"), findings.len())?;
        findings.extend(scan.findings);
    } else {
        findings.push(build_with_assessment(
            findings.len(),
            "MP4 UUID Metadata Box",
            &format!("{} bytes", payload.len()),
            loc,
            Assessment {
                category: "Software",
                risk: Risk::Medium,
                removable: true,
                explanation: "Custom vendor UUID box inside the MP4 container; removed on clean.",
            },
        ));
    }
    Ok(())
}

fn inspect_udta(
    payload: &[u8],
    loc: &str,
    depth: usize,
    budget: &mut usize,
    findings: &mut Vec<Finding>,
) -> Result<(), String> {
    if depth > MAX_BOX_DEPTH {
        return Ok(());
    }
    let children = parse_boxes(payload, 0, budget)?;
    for c in children {
        if &c.kind == b"meta" {
            inspect_meta(
                c.payload,
                &format!("{loc}/meta"),
                depth + 1,
                budget,
                findings,
            )?;
        } else if &c.kind == b"XMP_" {
            if let Ok(scan) = xmp::parse_xmp(c.payload, &format!("{loc}/XMP_"), findings.len()) {
                findings.extend(scan.findings);
            }
        } else if &c.kind == b"\xA9xyz" || &c.kind == b"\xA9XYZ" {
            let text = decode_qt_udta_string(c.payload);
            findings.push(build_with_assessment(
                findings.len(),
                "GPS Coordinates (©xyz)",
                &text,
                &format!("{loc}/©xyz"),
                Assessment {
                    category: "Location",
                    risk: Risk::High,
                    removable: true,
                    explanation: "ISO 6709 GPS coordinates embedded in the video container.",
                },
            ));
        } else {
            let label = mp4_atom_label(&c.kind);
            let val = decode_qt_udta_string(c.payload);
            let display = if val.is_empty() {
                format!("({} bytes)", c.payload.len())
            } else {
                val
            };
            let mut f = make_finding(
                findings.len(),
                "MP4 udta",
                &label,
                &display,
                &format!("{loc}/{label}"),
            );
            f.removable = true;
            findings.push(f);
        }
    }
    Ok(())
}

fn inspect_meta(
    payload: &[u8],
    loc: &str,
    depth: usize,
    budget: &mut usize,
    findings: &mut Vec<Finding>,
) -> Result<(), String> {
    if depth > MAX_BOX_DEPTH {
        return Ok(());
    }
    // ISO-BMFF `meta` is a FullBox (4-byte version+flags prefix); QuickTime `meta` has no prefix.
    let inner = if payload.len() >= 12
        && payload.get(..4) == Some(&[0, 0, 0, 0])
        && payload.get(8..12).is_some_and(looks_like_fourcc)
    {
        payload.get(4..).unwrap_or(&[])
    } else {
        payload
    };

    let Ok(children) = parse_boxes(inner, 0, budget) else {
        return Ok(());
    };

    // QuickTime `keys` table (1-indexed key names for mdta ilst items).
    let mut qt_keys: Vec<String> = Vec::new();
    for c in &children {
        if &c.kind == b"keys" {
            if let Some(count) = read_u32_be(c.payload, 4) {
                let mut p = 8_usize;
                for _ in 0..count.min(256) {
                    let Some(klen) = read_u32_be(c.payload, p).map(|v| v as usize) else {
                        break;
                    };
                    if klen < 8 || p.saturating_add(klen) > c.payload.len() {
                        break;
                    }
                    let kname =
                        String::from_utf8_lossy(c.payload.get(p + 8..p + klen).unwrap_or(&[]))
                            .trim()
                            .to_owned();
                    qt_keys.push(kname);
                    p = p.saturating_add(klen);
                }
            }
        }
    }

    for c in children {
        if &c.kind == b"ilst" {
            inspect_ilst(
                c.payload,
                &format!("{loc}/ilst"),
                &qt_keys,
                budget,
                findings,
            )?;
        }
    }
    Ok(())
}

fn inspect_ilst(
    payload: &[u8],
    loc: &str,
    qt_keys: &[String],
    budget: &mut usize,
    findings: &mut Vec<Finding>,
) -> Result<(), String> {
    let items = parse_boxes(payload, 0, budget)?;
    for item in items {
        let key_idx = u32::from_be_bytes(item.kind) as usize;
        let is_qt_indexed = key_idx >= 1 && key_idx <= qt_keys.len();

        let sub = parse_boxes(item.payload, 0, budget)?;
        let mut custom_name: Option<String> = None;
        let mut data_vals: Vec<(u32, &[u8])> = Vec::new();

        for s in sub {
            if &s.kind == b"name" && s.payload.len() > 4 {
                custom_name = Some(
                    String::from_utf8_lossy(s.payload.get(4..).unwrap_or(&[]))
                        .trim()
                        .to_owned(),
                );
            } else if &s.kind == b"data" && s.payload.len() >= 8 {
                let dtype = read_u32_be(s.payload, 0).unwrap_or(1);
                let val_slice = s.payload.get(8..).unwrap_or(&[]);
                data_vals.push((dtype, val_slice));
            }
        }

        let label = if is_qt_indexed {
            qt_keys
                .get(key_idx - 1)
                .cloned()
                .unwrap_or_else(|| format!("QTKey #{key_idx}"))
        } else if &item.kind == b"----" {
            custom_name.unwrap_or_else(|| "Custom Tag".into())
        } else {
            mp4_atom_label(&item.kind)
        };

        if &item.kind == b"covr" {
            let total: usize = data_vals.iter().map(|(_, d)| d.len()).sum();
            findings.push(build_with_assessment(
                findings.len(),
                "Embedded Cover Art",
                &format!("covr atom ({total} bytes)"),
                &format!("{loc}/covr"),
                Assessment {
                    category: "Embedded media",
                    risk: Risk::High,
                    removable: true,
                    explanation: "Embedded cover thumbnail image inside the MP4/MOV container.",
                },
            ));
            continue;
        }

        for (dtype, val_bytes) in data_vals {
            let val_str = if matches!(dtype, 1..=3) {
                String::from_utf8_lossy(val_bytes)
                    .trim_matches('\0')
                    .trim()
                    .to_owned()
            } else if val_bytes.len() == 4 {
                read_u32_be(val_bytes, 0).map_or_else(String::new, |v| v.to_string())
            } else {
                format!("({} bytes)", val_bytes.len())
            };
            if val_str.is_empty() {
                continue;
            }
            let src = if label.to_ascii_lowercase().contains("location") || label.contains("GPS") {
                "MP4 GPS"
            } else {
                "MP4 ilst"
            };
            let mut f = make_finding(
                findings.len(),
                src,
                &label,
                &val_str,
                &format!("{loc}/{label}"),
            );
            f.removable = true;
            findings.push(f);
        }
    }
    Ok(())
}

/// Lossless MP4 / MOV metadata remover with exact `stco` / `co64` chunk-offset recalculation.
pub fn clean(bytes: &[u8]) -> Result<VideoClean, String> {
    let _ = inspect(bytes)?;
    rewrite_mp4(bytes, None)
}

/// Lossless opt-in MP4 / MOV metadata editor (`name.edited.mp4`) with exact `stco` / `co64` repair.
pub fn edit(bytes: &[u8], patch: &MetadataEditPatch) -> Result<VideoClean, String> {
    let ins = inspect(bytes)?;
    let mut entries: Vec<([u8; 4], Option<String>, String)> = Vec::new();

    // If strip_other_tags == false, preserve untouched standard fields from before.
    let mut merged: std::collections::BTreeMap<String, String> = std::collections::BTreeMap::new();
    if !patch.strip_other_tags {
        for f in &ins.findings {
            if let Some(canon) = label_to_canonical(&f.field) {
                merged
                    .entry(canon.to_owned())
                    .or_insert_with(|| f.value.clone());
            }
        }
    }
    for (k, v) in &patch.fields {
        let low = k.to_ascii_lowercase();
        let trimmed = v.trim();
        if trimmed.is_empty() {
            merged.remove(&low);
        } else {
            merged.insert(low, trimmed.to_owned());
        }
    }

    for (k, v) in &merged {
        if let Some(fourcc) = canonical_mp4_fourcc(k) {
            entries.push((fourcc, None, v.clone()));
        }
    }
    for (k, v) in &patch.custom_fields {
        let name = k.trim();
        let val = v.trim();
        if !name.is_empty() && !val.is_empty() {
            entries.push((*b"----", Some(name.to_owned()), val.to_owned()));
        }
    }

    let udta_box = if entries.is_empty() {
        None
    } else {
        Some(build_udta_meta_box(&entries)?)
    };

    rewrite_mp4(bytes, udta_box.as_deref())
}

fn rewrite_mp4(bytes: &[u8], new_udta: Option<&[u8]>) -> Result<VideoClean, String> {
    let mut budget = MAX_BOX_COUNT;
    let top = parse_boxes(bytes, 0, &mut budget)?;

    let orig_mdat_offset = top.iter().find(|b| &b.kind == b"mdat").map(|b| b.offset);

    // First pass: rebuild every kept top-level box (with cleaned/edited moov, delta=0 placeholder)
    // to determine exact new mdat offset.
    let mut rebuilt_top: Vec<([u8; 4], Vec<u8>)> = Vec::with_capacity(top.len());
    for b in &top {
        match &b.kind {
            b"uuid" | b"meta" | b"udta" | b"free" | b"skip" | b"wide" => continue,
            b"moov" => {
                let cleaned_moov = rebuild_moov(b.payload, 0, new_udta, &mut budget)?;
                rebuilt_top.push((*b"moov", cleaned_moov));
            }
            other => {
                let raw_box = bytes
                    .get(b.offset..b.offset + b.total_len)
                    .ok_or_else(|| "MP4 top-level slice out of range.".to_owned())?
                    .to_vec();
                rebuilt_top.push((*other, raw_box));
            }
        }
    }

    // Compute exact new mdat offset and shift delta.
    let mut new_mdat_offset: Option<usize> = None;
    let mut cursor = 0_usize;
    for (kind, box_bytes) in &rebuilt_top {
        if kind == b"mdat" && new_mdat_offset.is_none() {
            new_mdat_offset = Some(cursor);
        }
        cursor = cursor.saturating_add(box_bytes.len());
    }

    let delta: i64 = match (orig_mdat_offset, new_mdat_offset) {
        (Some(orig), Some(now)) => (now as i64) - (orig as i64),
        _ => 0,
    };

    // Second pass if delta != 0: update stco/co64 offsets inside moov!
    if delta != 0 {
        for (kind, box_bytes) in &mut rebuilt_top {
            if kind == b"moov" {
                let mut b2 = MAX_BOX_COUNT;
                let moov_orig = top
                    .iter()
                    .find(|b| &b.kind == b"moov")
                    .ok_or_else(|| "Missing moov box.".to_owned())?;
                *box_bytes = rebuild_moov(moov_orig.payload, delta, new_udta, &mut b2)?;
            }
        }
    }

    let total_size: usize = rebuilt_top.iter().map(|(_, v)| v.len()).sum();
    let mut out = Vec::with_capacity(total_size);
    for (_, box_bytes) in rebuilt_top {
        out.extend_from_slice(&box_bytes);
    }

    Ok(VideoClean {
        bytes: out,
        warnings: Vec::new(),
    })
}

fn rebuild_moov(
    moov_payload: &[u8],
    offset_delta: i64,
    new_udta: Option<&[u8]>,
    budget: &mut usize,
) -> Result<Vec<u8>, String> {
    let mut body = rebuild_container_payload(moov_payload, offset_delta, 1, budget)?;
    if let Some(udta) = new_udta {
        body.extend_from_slice(udta);
    }
    wrap_box(*b"moov", &body)
}

fn rebuild_container_payload(
    payload: &[u8],
    offset_delta: i64,
    depth: usize,
    budget: &mut usize,
) -> Result<Vec<u8>, String> {
    if depth > MAX_BOX_DEPTH {
        return Err("MP4 container nesting exceeds safety limit.".into());
    }
    let children = parse_boxes(payload, 0, budget)?;
    let mut out = Vec::with_capacity(payload.len());

    for c in children {
        match &c.kind {
            b"udta" | b"meta" | b"uuid" | b"free" | b"skip" => {}
            b"trak" | b"mdia" | b"minf" | b"stbl" | b"edts" | b"dinf" => {
                let inner = rebuild_container_payload(c.payload, offset_delta, depth + 1, budget)?;
                out.extend_from_slice(&wrap_box(c.kind, &inner)?);
            }
            b"mvhd" | b"tkhd" | b"mdhd" => {
                let zeroed = zero_header_timestamps(c.payload);
                out.extend_from_slice(&wrap_box(c.kind, &zeroed)?);
            }
            b"stco" => {
                let adjusted = adjust_stco(c.payload, offset_delta)?;
                out.extend_from_slice(&wrap_box(*b"stco", &adjusted)?);
            }
            b"co64" => {
                let adjusted = adjust_co64(c.payload, offset_delta)?;
                out.extend_from_slice(&wrap_box(*b"co64", &adjusted)?);
            }
            other => {
                out.extend_from_slice(&wrap_box(*other, c.payload)?);
            }
        }
    }
    Ok(out)
}

fn zero_header_timestamps(payload: &[u8]) -> Vec<u8> {
    let mut buf = payload.to_vec();
    let Some(&ver) = buf.first() else {
        return buf;
    };
    if ver == 1 {
        if let Some(slot) = buf.get_mut(4..20) {
            slot.fill(0);
        }
    } else if let Some(slot) = buf.get_mut(4..12) {
        slot.fill(0);
    }
    buf
}

fn adjust_stco(payload: &[u8], delta: i64) -> Result<Vec<u8>, String> {
    if payload.len() < 8 {
        return Err("Truncated MP4 stco chunk offset table.".into());
    }
    let count = read_u32_be(payload, 4).unwrap_or(0) as usize;
    let expected = 8_usize.saturating_add(count.saturating_mul(4));
    if payload.len() < expected {
        return Err("Truncated MP4 stco entries.".into());
    }
    let mut out = payload.to_vec();
    for i in 0..count {
        let pos = 8 + i * 4;
        let orig = i64::from(read_u32_be(&out, pos).unwrap_or(0));
        let shifted = orig
            .checked_add(delta)
            .ok_or_else(|| "MP4 stco offset overflow.".to_owned())?;
        let new_val = u32::try_from(shifted)
            .map_err(|_| "MP4 stco offset out of 32-bit range after rewrite.".to_owned())?;
        if let Some(dst) = out.get_mut(pos..pos + 4) {
            dst.copy_from_slice(&new_val.to_be_bytes());
        }
    }
    Ok(out)
}

fn adjust_co64(payload: &[u8], delta: i64) -> Result<Vec<u8>, String> {
    if payload.len() < 8 {
        return Err("Truncated MP4 co64 chunk offset table.".into());
    }
    let count = read_u32_be(payload, 4).unwrap_or(0) as usize;
    let expected = 8_usize.saturating_add(count.saturating_mul(8));
    if payload.len() < expected {
        return Err("Truncated MP4 co64 entries.".into());
    }
    let mut out = payload.to_vec();
    for i in 0..count {
        let pos = 8 + i * 8;
        let orig = read_u64_be(&out, pos).unwrap_or(0);
        let shifted = if delta >= 0 {
            orig.checked_add(delta as u64)
        } else {
            orig.checked_sub(delta.unsigned_abs())
        }
        .ok_or_else(|| "MP4 co64 offset out of range after rewrite.".to_owned())?;
        if let Some(dst) = out.get_mut(pos..pos + 8) {
            dst.copy_from_slice(&shifted.to_be_bytes());
        }
    }
    Ok(out)
}

fn build_udta_meta_box(entries: &[([u8; 4], Option<String>, String)]) -> Result<Vec<u8>, String> {
    let mut ilst_body = Vec::new();
    for (fourcc, custom_name, val) in entries {
        let mut item_body = Vec::new();
        if fourcc == b"----" {
            let mut mean = vec![0_u8; 4];
            mean.extend_from_slice(b"com.apple.iTunes");
            item_body.extend_from_slice(&wrap_box(*b"mean", &mean)?);
            let mut name_p = vec![0_u8; 4];
            name_p.extend_from_slice(custom_name.as_deref().unwrap_or("Custom").as_bytes());
            item_body.extend_from_slice(&wrap_box(*b"name", &name_p)?);
        }
        let mut data_p = Vec::with_capacity(8 + val.len());
        data_p.extend_from_slice(&1_u32.to_be_bytes()); // UTF-8 text type = 1
        data_p.extend_from_slice(&0_u32.to_be_bytes()); // locale = 0
        data_p.extend_from_slice(val.as_bytes());
        item_body.extend_from_slice(&wrap_box(*b"data", &data_p)?);
        ilst_body.extend_from_slice(&wrap_box(*fourcc, &item_body)?);
    }

    // Standard ISO `hdlr` box for `mdir` / `appl`
    let mut hdlr_p = vec![0_u8; 4]; // version + flags
    hdlr_p.extend_from_slice(&0_u32.to_be_bytes()); // pre_defined
    hdlr_p.extend_from_slice(b"mdir");
    hdlr_p.extend_from_slice(b"appl");
    hdlr_p.extend_from_slice(&[0_u8; 9]); // reserved + empty NUL name

    let mut meta_p = vec![0_u8; 4]; // FullBox version + flags
    meta_p.extend_from_slice(&wrap_box(*b"hdlr", &hdlr_p)?);
    meta_p.extend_from_slice(&wrap_box(*b"ilst", &ilst_body)?);

    let meta_box = wrap_box(*b"meta", &meta_p)?;
    wrap_box(*b"udta", &meta_box)
}

fn wrap_box(kind: [u8; 4], payload: &[u8]) -> Result<Vec<u8>, String> {
    let total = payload
        .len()
        .checked_add(8)
        .and_then(|n| u32::try_from(n).ok())
        .ok_or_else(|| "MP4 box exceeds 4 GB 32-bit size.".to_owned())?;
    let mut out = Vec::with_capacity(total as usize);
    out.extend_from_slice(&total.to_be_bytes());
    out.extend_from_slice(&kind);
    out.extend_from_slice(payload);
    Ok(out)
}

fn canonical_mp4_fourcc(key: &str) -> Option<[u8; 4]> {
    match key {
        "title" => Some(*b"\xA9nam"),
        "artist" | "author" => Some(*b"\xA9ART"),
        "album" => Some(*b"\xA9alb"),
        "album_artist" => Some(*b"aART"),
        "year" | "datetime" => Some(*b"\xA9day"),
        "genre" => Some(*b"\xA9gen"),
        "composer" => Some(*b"\xA9wrt"),
        "comment" => Some(*b"\xA9cmt"),
        "description" => Some(*b"desc"),
        "copyright" => Some(*b"cprt"),
        "encoder" | "software" => Some(*b"\xA9too"),
        _ => None,
    }
}

fn label_to_canonical(label: &str) -> Option<&'static str> {
    match label.to_ascii_lowercase().as_str() {
        "title" => Some("title"),
        "artist" => Some("artist"),
        "album" => Some("album"),
        "album artist" => Some("album_artist"),
        "year" => Some("year"),
        "genre" => Some("genre"),
        "composer" => Some("composer"),
        "comment" => Some("comment"),
        "description" => Some("description"),
        "copyright" => Some("copyright"),
        "encoder" => Some("encoder"),
        _ => None,
    }
}

fn mp4_atom_label(kind: &[u8; 4]) -> String {
    match kind {
        b"\xA9nam" => "Title".into(),
        b"\xA9ART" => "Artist".into(),
        b"aART" => "Album Artist".into(),
        b"\xA9alb" => "Album".into(),
        b"\xA9day" => "Year".into(),
        b"\xA9gen" => "Genre".into(),
        b"\xA9wrt" => "Composer".into(),
        b"\xA9cmt" => "Comment".into(),
        b"desc" => "Description".into(),
        b"cprt" => "Copyright".into(),
        b"\xA9too" => "Encoder".into(),
        b"\xA9mak" => "Make".into(),
        b"\xA9mod" => "Model".into(),
        b"\xA9swr" => "Software".into(),
        b"\xA9xyz" | b"\xA9XYZ" => "GPS Coordinates".into(),
        other => fourcc_str(other),
    }
}

fn decode_qt_udta_string(payload: &[u8]) -> String {
    // QuickTime international text atom: 2-byte length + 2-byte language + UTF-8 text.
    if payload.len() >= 4 {
        if let Some(len) = read_u16_be(payload, 0) {
            if usize::from(len) <= payload.len().saturating_sub(4) && len > 0 {
                let s =
                    String::from_utf8_lossy(payload.get(4..4 + usize::from(len)).unwrap_or(&[]));
                return s.trim_matches('\0').trim().to_owned();
            }
        }
    }
    String::from_utf8_lossy(payload)
        .trim_matches('\0')
        .trim()
        .to_owned()
}

fn format_mac_epoch(secs_since_1904: u64) -> String {
    const MAC_TO_UNIX: u64 = 2_082_844_800;
    if let Some(unix) = secs_since_1904.checked_sub(MAC_TO_UNIX) {
        let days = unix / 86_400;
        let rem = unix % 86_400;
        let h = rem / 3600;
        let m = (rem % 3600) / 60;
        let s = rem % 60;
        let (y, mo, d) = civil_from_days(days as i64);
        format!("{y:04}-{mo:02}-{d:02} {h:02}:{m:02}:{s:02} UTC")
    } else {
        format!("Mac epoch +{secs_since_1904}s")
    }
}

fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    (y, m as u32, d as u32)
}

fn looks_like_fourcc(s: &[u8]) -> bool {
    s.len() == 4 && s.iter().all(|&b| b == 0xA9 || (0x20..=0x7E).contains(&b))
}

fn fourcc_str(b: &[u8; 4]) -> String {
    b.iter()
        .map(|&ch| {
            if ch == 0xA9 {
                '©'
            } else if (0x20..=0x7E).contains(&ch) {
                char::from(ch)
            } else {
                '?'
            }
        })
        .collect()
}

fn read_u16_be(buf: &[u8], offset: usize) -> Option<u16> {
    let &[a, b] = buf.get(offset..offset + 2)?.as_array::<2>()?;
    Some(u16::from_be_bytes([a, b]))
}

fn read_u32_be(buf: &[u8], offset: usize) -> Option<u32> {
    let &[a, b, c, d] = buf.get(offset..offset + 4)?.as_array::<4>()?;
    Some(u32::from_be_bytes([a, b, c, d]))
}

fn read_u64_be(buf: &[u8], offset: usize) -> Option<u64> {
    let &[a, b, c, d, e, f, g, h] = buf.get(offset..offset + 8)?.as_array::<8>()?;
    Some(u64::from_be_bytes([a, b, c, d, e, f, g, h]))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Build a valid fast-start (`moov` before `mdat`) MP4 with GPS ©xyz, XMP uuid, mvhd timestamp,
    /// and a `stco` pointing to the exact `mdat` media payload offset!
    fn sample_mp4_with_metadata() -> Vec<u8> {
        let ftyp = wrap_box(*b"ftyp", b"isom\x00\x00\x02\x00isommp41").unwrap_or_default();

        // mvhd v0 with non-zero creation/modification timestamps (2026-01-01)
        let mut mvhd_p = vec![0_u8; 100];
        let ts: u32 = 3_850_000_000;
        if let Some(d) = mvhd_p.get_mut(4..8) {
            d.copy_from_slice(&ts.to_be_bytes());
        }
        if let Some(d) = mvhd_p.get_mut(8..12) {
            d.copy_from_slice(&ts.to_be_bytes());
        }
        if let Some(d) = mvhd_p.get_mut(12..16) {
            d.copy_from_slice(&1000_u32.to_be_bytes());
        }
        let mvhd = wrap_box(*b"mvhd", &mvhd_p).unwrap_or_default();

        // Build udta containing ©xyz GPS + ilst Author
        let mut xyz_p = Vec::new();
        let gps_str = b"+10.0000+020.0000/";
        xyz_p.extend_from_slice(&(gps_str.len() as u16).to_be_bytes());
        xyz_p.extend_from_slice(&[0x15, 0xC7]); // lang
        xyz_p.extend_from_slice(gps_str);
        let xyz_box = wrap_box(*b"\xA9xyz", &xyz_p).unwrap_or_default();
        let udta = wrap_box(*b"udta", &xyz_box).unwrap_or_default();

        // Build XMP uuid box
        let mut uuid_p = XMP_UUID.to_vec();
        uuid_p.extend_from_slice(br#"<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator><rdf:Seq><rdf:li>TEST_AUTHOR</rdf:li></rdf:Seq></dc:creator></rdf:Description></rdf:RDF></x:xmpmeta>"#);
        let uuid = wrap_box(*b"uuid", &uuid_p).unwrap_or_default();

        // Placeholder stco pointing to exact mdat payload offset (we compute after measuring moov)
        let make_trak = |chunk_offset: u32| -> Vec<u8> {
            let mut stco_p = vec![0_u8; 12];
            if let Some(d) = stco_p.get_mut(4..8) {
                d.copy_from_slice(&1_u32.to_be_bytes());
            }
            if let Some(d) = stco_p.get_mut(8..12) {
                d.copy_from_slice(&chunk_offset.to_be_bytes());
            }
            let stco = wrap_box(*b"stco", &stco_p).unwrap_or_default();
            let stbl = wrap_box(*b"stbl", &stco).unwrap_or_default();
            let minf = wrap_box(*b"minf", &stbl).unwrap_or_default();
            let mdia = wrap_box(*b"mdia", &minf).unwrap_or_default();
            wrap_box(*b"trak", &mdia).unwrap_or_default()
        };

        let probe_moov_body = [mvhd.as_slice(), make_trak(0).as_slice(), udta.as_slice()].concat();
        let probe_moov = wrap_box(*b"moov", &probe_moov_body).unwrap_or_default();
        let mdat_payload_offset = (ftyp.len() + probe_moov.len() + uuid.len() + 8) as u32;

        let real_moov_body = [
            mvhd.as_slice(),
            make_trak(mdat_payload_offset).as_slice(),
            udta.as_slice(),
        ]
        .concat();
        let real_moov = wrap_box(*b"moov", &real_moov_body).unwrap_or_default();
        let mdat = wrap_box(*b"mdat", b"RAW_VIDEO_FRAMES_12345678").unwrap_or_default();

        [ftyp, real_moov, uuid, mdat].concat()
    }

    #[test]
    fn mp4_inspect_clean_and_edit_update_stco_chunk_offsets_exactly() {
        let mp4 = sample_mp4_with_metadata();
        let ins = inspect(&mp4);
        assert!(ins.is_ok());
        if let Ok(r) = ins {
            assert!(r
                .findings
                .iter()
                .any(|f| f.field.contains("GPS") && f.risk == Risk::High));
            assert!(r
                .findings
                .iter()
                .any(|f| f.value == "TEST_AUTHOR" && f.risk == Risk::High));
            assert!(r
                .findings
                .iter()
                .any(|f| f.field.contains("mvhd Creation Time")));
        }

        let cleaned = clean(&mp4);
        assert!(cleaned.is_ok());
        if let Ok(c) = cleaned {
            let after = inspect(&c.bytes);
            assert!(after.is_ok_and(|a| a.findings.is_empty()));
            assert!(!c.bytes.windows(11).any(|w| w == b"TEST_AUTHOR"));
            assert!(!c.bytes.windows(7).any(|w| w == b"+10.000"));
            // Verify stco chunk offset now points directly at "RAW_VIDEO_FRAMES_12345678"!
            let stco_pos = c.bytes.windows(4).position(|w| w == b"stco");
            assert!(stco_pos.is_some());
            if let Some(pos) = stco_pos {
                let offset = read_u32_be(&c.bytes, pos + 12).unwrap_or(0) as usize;
                assert_eq!(
                    c.bytes.get(offset..offset + 25),
                    Some(b"RAW_VIDEO_FRAMES_12345678".as_slice())
                );
            }
        }

        // Lossless edit + stco verification
        let mut patch = MetadataEditPatch {
            strip_other_tags: true,
            ..MetadataEditPatch::default()
        };
        patch.fields.insert("title".into(), "Field Clip".into());
        patch.fields.insert("artist".into(), "Camera Crew".into());
        let ed = crate::edit(&mp4, "clip.mp4", &patch);
        assert_eq!(ed.report.status, Some(crate::Status::Pass));
        assert!(ed
            .report
            .after
            .iter()
            .any(|f| f.field == "Title" && f.value == "Field Clip"));
        assert!(ed
            .report
            .after
            .iter()
            .any(|f| f.field == "Artist" && f.value == "Camera Crew"));
        if let Some(ed_bytes) = ed.output {
            let stco_pos = ed_bytes.windows(4).position(|w| w == b"stco");
            assert!(stco_pos.is_some());
            if let Some(pos) = stco_pos {
                let offset = read_u32_be(&ed_bytes, pos + 12).unwrap_or(0) as usize;
                assert_eq!(
                    ed_bytes.get(offset..offset + 25),
                    Some(b"RAW_VIDEO_FRAMES_12345678".as_slice())
                );
            }
        }
    }
}
