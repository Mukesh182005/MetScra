//! Pure-Rust, `#![forbid(unsafe_code)]` EBML / WebM / Matroska (MKV) metadata inspector,
//! lossless in-place `Void`-padded metadata cleaner, and lossless `Tags` editor.
//!
//! Replacing `Tags`, `Attachments`, and sensitive `Info` fields (`Title`, `MuxingApp`,
//! `WritingApp`, `DateUTC`, `SegmentUID`) IN-PLACE with exact-byte-length EBML `Void` (`0xEC`)
//! elements eliminates 100% of sensitive bytes without shifting any `Cluster` or `Cue` byte offsets!

use crate::details::base_details;
use crate::formats::mp4::{VideoClean, VideoInspect};
use crate::limits::MAX_STRUCTURE_NODES;
use crate::model::{
    ContentSection, DetailItem, Finding, MetadataEditPatch, Risk, StructureAction, StructureNode,
};
use crate::risk::{build_with_assessment, make_finding, sort_findings, Assessment};

// Standard EBML / Matroska / WebM element IDs
const ID_EBML: u32 = 0x1A45_DFA3;
const ID_DOC_TYPE: u32 = 0x4282;
const ID_SEGMENT: u32 = 0x1853_8067;
const ID_INFO: u32 = 0x1549_A966;
const ID_TRACKS: u32 = 0x1654_AE6B;
const ID_CLUSTER: u32 = 0x1F43_B675;
const ID_CUES: u32 = 0x1C53_BB6B;
const ID_SEEK_HEAD: u32 = 0x114D_9B74;
const ID_TAGS: u32 = 0x1254_C367;
const ID_TAG: u32 = 0x7373;
const ID_SIMPLE_TAG: u32 = 0x67C8;
const ID_TAG_NAME: u32 = 0x45A3;
const ID_TAG_STRING: u32 = 0x4487;
const ID_ATTACHMENTS: u32 = 0x1941_A469;
const ID_ATTACHED_FILE: u32 = 0x61A7;
const ID_FILE_NAME: u32 = 0x466E;
const ID_VOID: u32 = 0xEC;

// Sensitive Info children
const ID_TITLE: u32 = 0x7BA9;
const ID_MUXING_APP: u32 = 0x4D80;
const ID_WRITING_APP: u32 = 0x5741;
const ID_DATE_UTC: u32 = 0x4461;
const ID_SEGMENT_UID: u32 = 0x73A4;

const MAX_ELEMENTS: usize = 8192;

#[derive(Debug, Clone, Copy)]
struct EbmlElem {
    id: u32,
    start: usize,
    data_start: usize,
    data_end: usize,
    size_unknown: bool,
}

fn read_vint_id(buf: &[u8], pos: usize) -> Option<(u32, usize)> {
    let first = *buf.get(pos)?;
    if first == 0 {
        return None;
    }
    let width = first.leading_zeros() as usize + 1;
    if width > 4 || pos + width > buf.len() {
        return None;
    }
    let mut val = 0_u32;
    for i in 0..width {
        val = (val << 8) | u32::from(*buf.get(pos + i)?);
    }
    Some((val, width))
}

fn read_vint_size(buf: &[u8], pos: usize) -> Option<(u64, usize, bool)> {
    let first = *buf.get(pos)?;
    if first == 0 {
        return None;
    }
    let width = first.leading_zeros() as usize + 1;
    if width > 8 || pos + width > buf.len() {
        return None;
    }
    let mask = if width == 8 { 0_u8 } else { 0xFF_u8 >> width };
    let mut val = u64::from(first & mask);
    for i in 1..width {
        val = (val << 8) | u64::from(*buf.get(pos + i)?);
    }
    let all_ones = (1_u64 << (width * 7)) - 1;
    let unknown = val == all_ones;
    Some((val, width, unknown))
}

fn read_elem(buf: &[u8], pos: usize, limit: usize) -> Result<EbmlElem, String> {
    let (id, id_len) =
        read_vint_id(buf, pos).ok_or_else(|| "Corrupt EBML element ID.".to_owned())?;
    let (size, size_len, unknown) =
        read_vint_size(buf, pos + id_len).ok_or_else(|| "Corrupt EBML element size.".to_owned())?;
    let data_start = pos + id_len + size_len;
    let data_end = if unknown {
        limit
    } else {
        let sz = usize::try_from(size).map_err(|_| "EBML element size overflow.".to_owned())?;
        let end = data_start
            .checked_add(sz)
            .ok_or_else(|| "EBML element end overflow.".to_owned())?;
        if end > limit {
            return Err("Truncated EBML element payload.".into());
        }
        end
    };
    Ok(EbmlElem {
        id,
        start: pos,
        data_start,
        data_end,
        size_unknown: unknown,
    })
}

fn parse_children(buf: &[u8], start: usize, end: usize) -> Result<Vec<EbmlElem>, String> {
    let mut elems = Vec::new();
    let mut pos = start;
    while pos < end {
        if elems.len() >= MAX_ELEMENTS {
            return Err("EBML container exceeds safety element limit.".into());
        }
        let el = read_elem(buf, pos, end)?;
        pos = el.data_end;
        elems.push(el);
        if el.size_unknown {
            break;
        }
    }
    Ok(elems)
}

pub fn inspect(bytes: &[u8]) -> Result<VideoInspect, String> {
    if !bytes.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]) {
        return Err("Missing EBML header signature.".into());
    }

    let top = parse_children(bytes, 0, bytes.len())?;
    let mut findings = Vec::new();
    let mut details = base_details(bytes);
    let mut doc_type = String::from("webm/matroska");
    let mut cluster_count: usize = 0;
    let mut saw_segment = false;

    for el in &top {
        if el.id == ID_EBML {
            let hdr_children = parse_children(bytes, el.data_start, el.data_end)?;
            for hc in hdr_children {
                if hc.id == ID_DOC_TYPE {
                    let dt = String::from_utf8_lossy(
                        bytes.get(hc.data_start..hc.data_end).unwrap_or(&[]),
                    )
                    .trim_matches('\0')
                    .trim()
                    .to_owned();
                    if !dt.is_empty() {
                        doc_type = dt;
                    }
                }
            }
            if details.structure.len() < MAX_STRUCTURE_NODES {
                details.structure.push(StructureNode {
                    kind: "EBML Header".into(),
                    name: format!("EBML ({doc_type})"),
                    offset: Some(el.start as u64),
                    size: (el.data_end - el.start) as u64,
                    detail: format!("DocType: {doc_type}"),
                    action: StructureAction::Kept,
                });
            }
        } else if el.id == ID_SEGMENT {
            saw_segment = true;
            let seg_children = parse_children(bytes, el.data_start, el.data_end)?;
            for sc in seg_children {
                let (name, action) = match sc.id {
                    ID_SEEK_HEAD => ("SeekHead", StructureAction::Kept),
                    ID_INFO => ("Info", StructureAction::Cleaned),
                    ID_TRACKS => ("Tracks", StructureAction::Kept),
                    ID_CLUSTER => {
                        cluster_count += 1;
                        ("Cluster", StructureAction::Kept)
                    }
                    ID_CUES => ("Cues", StructureAction::Kept),
                    ID_TAGS => ("Tags", StructureAction::Removed),
                    ID_ATTACHMENTS => ("Attachments", StructureAction::Removed),
                    ID_VOID => ("Void", StructureAction::Info),
                    _ => ("Element", StructureAction::Kept),
                };
                if details.structure.len() < MAX_STRUCTURE_NODES
                    && (sc.id != ID_CLUSTER || cluster_count <= 4)
                {
                    details.structure.push(StructureNode {
                        kind: "EBML Element".into(),
                        name: name.into(),
                        offset: Some(sc.start as u64),
                        size: (sc.data_end - sc.start) as u64,
                        detail: format!("{} payload bytes", sc.data_end - sc.data_start),
                        action,
                    });
                }

                if sc.id == ID_INFO {
                    inspect_info(bytes, sc.data_start, sc.data_end, &mut findings)?;
                } else if sc.id == ID_TAGS {
                    inspect_tags(bytes, sc.data_start, sc.data_end, &mut findings)?;
                } else if sc.id == ID_ATTACHMENTS {
                    inspect_attachments(bytes, sc.data_start, sc.data_end, &mut findings)?;
                }
            }
        }
    }

    if !saw_segment {
        return Err("WebM/MKV file is missing required Segment element.".into());
    }

    details.summary = vec![
        DetailItem {
            label: "EBML DocType".into(),
            value: doc_type.clone(),
        },
        DetailItem {
            label: "Media clusters".into(),
            value: cluster_count.to_string(),
        },
        DetailItem {
            label: "Metadata findings".into(),
            value: findings.len().to_string(),
        },
    ];
    details.contents.push(ContentSection {
        title: "EBML Container Summary".into(),
        items: vec![
            DetailItem {
                label: "Format".into(),
                value: doc_type,
            },
            DetailItem {
                label: "Clusters (untouched)".into(),
                value: cluster_count.to_string(),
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

fn inspect_info(
    bytes: &[u8],
    start: usize,
    end: usize,
    findings: &mut Vec<Finding>,
) -> Result<(), String> {
    for c in parse_children(bytes, start, end)? {
        let slice = bytes.get(c.data_start..c.data_end).unwrap_or(&[]);
        match c.id {
            ID_TITLE => {
                let val = decode_utf8(slice);
                if !val.is_empty() {
                    let mut f = make_finding(
                        findings.len(),
                        "EBML Info",
                        "Title",
                        &val,
                        "WebM/MKV Info/Title",
                    );
                    f.removable = true;
                    findings.push(f);
                }
            }
            ID_MUXING_APP => {
                let val = decode_utf8(slice);
                if !val.is_empty() {
                    let mut f = make_finding(
                        findings.len(),
                        "EBML Info",
                        "Software",
                        &val,
                        "WebM/MKV Info/MuxingApp",
                    );
                    f.removable = true;
                    findings.push(f);
                }
            }
            ID_WRITING_APP => {
                let val = decode_utf8(slice);
                if !val.is_empty() {
                    let mut f = make_finding(
                        findings.len(),
                        "EBML Info",
                        "Encoder",
                        &val,
                        "WebM/MKV Info/WritingApp",
                    );
                    f.removable = true;
                    findings.push(f);
                }
            }
            ID_DATE_UTC => {
                let val = if slice.len() == 8 {
                    let mut arr = [0_u8; 8];
                    arr.copy_from_slice(slice);
                    let ns = i64::from_be_bytes(arr);
                    format!("Matroska DateUTC ({ns} ns from 2001-01-01)")
                } else {
                    format!("({} bytes)", slice.len())
                };
                let mut f = make_finding(
                    findings.len(),
                    "EBML Info",
                    "DateTime",
                    &val,
                    "WebM/MKV Info/DateUTC",
                );
                f.removable = true;
                findings.push(f);
            }
            ID_SEGMENT_UID => {
                let hex: String = slice.iter().map(|b| format!("{b:02x}")).collect();
                findings.push(build_with_assessment(
                    findings.len(),
                    "Segment UniqueID",
                    &hex,
                    "WebM/MKV Info/SegmentUID",
                    Assessment {
                        category: "Device & IDs",
                        risk: Risk::High,
                        removable: true,
                        explanation: "Unique 128-bit identifier linking this file to a specific muxing session.",
                    },
                ));
            }
            _ => {}
        }
    }
    Ok(())
}

fn inspect_tags(
    bytes: &[u8],
    start: usize,
    end: usize,
    findings: &mut Vec<Finding>,
) -> Result<(), String> {
    for tag in parse_children(bytes, start, end)? {
        if tag.id != ID_TAG {
            continue;
        }
        for child in parse_children(bytes, tag.data_start, tag.data_end)? {
            if child.id != ID_SIMPLE_TAG {
                continue;
            }
            let mut tname = String::new();
            let mut tval = String::new();
            for st in parse_children(bytes, child.data_start, child.data_end)? {
                let slice = bytes.get(st.data_start..st.data_end).unwrap_or(&[]);
                if st.id == ID_TAG_NAME {
                    tname = decode_utf8(slice);
                } else if st.id == ID_TAG_STRING {
                    tval = decode_utf8(slice);
                }
            }
            if !tname.is_empty() && !tval.is_empty() {
                let mut f = make_finding(
                    findings.len(),
                    "EBML Tags",
                    &tname,
                    &tval,
                    "WebM/MKV Tags/SimpleTag",
                );
                f.removable = true;
                findings.push(f);
            }
        }
    }
    Ok(())
}

fn inspect_attachments(
    bytes: &[u8],
    start: usize,
    end: usize,
    findings: &mut Vec<Finding>,
) -> Result<(), String> {
    let mut names = Vec::new();
    for att in parse_children(bytes, start, end)? {
        if att.id == ID_ATTACHED_FILE {
            for fchild in parse_children(bytes, att.data_start, att.data_end)? {
                if fchild.id == ID_FILE_NAME {
                    names.push(decode_utf8(
                        bytes.get(fchild.data_start..fchild.data_end).unwrap_or(&[]),
                    ));
                }
            }
        }
    }
    let val = if names.is_empty() {
        "Embedded Matroska attachment(s)".to_owned()
    } else {
        format!("Files: {}", names.join(", "))
    };
    findings.push(build_with_assessment(
        findings.len(),
        "Embedded Attachments",
        &val,
        "WebM/MKV Attachments",
        Assessment {
            category: "Attachments",
            risk: Risk::High,
            removable: true,
            explanation: "Files attached inside the Matroska/WebM container (cover art, fonts, or documents).",
        },
    ));
    Ok(())
}

/// Losslessly clean WebM / MKV by overwriting `Tags`, `Attachments`, and sensitive `Info` fields
/// in-place with exact-byte-length EBML `Void` (`0xEC`) padding (zero Cluster/Cue offset shift!).
pub fn clean(bytes: &[u8]) -> Result<VideoClean, String> {
    let _ = inspect(bytes)?;
    let mut out = bytes.to_vec();

    let top = parse_children(bytes, 0, bytes.len())?;
    for el in top {
        if el.id != ID_SEGMENT {
            continue;
        }
        for sc in parse_children(bytes, el.data_start, el.data_end)? {
            if sc.id == ID_TAGS || sc.id == ID_ATTACHMENTS {
                overwrite_with_void(&mut out, sc.start, sc.data_end)?;
            } else if sc.id == ID_INFO {
                for ic in parse_children(bytes, sc.data_start, sc.data_end)? {
                    if matches!(
                        ic.id,
                        ID_TITLE | ID_MUXING_APP | ID_WRITING_APP | ID_DATE_UTC | ID_SEGMENT_UID
                    ) {
                        overwrite_with_void(&mut out, ic.start, ic.data_end)?;
                    }
                }
            }
        }
    }

    Ok(VideoClean {
        bytes: out,
        warnings: Vec::new(),
    })
}

/// Lossless opt-in WebM / MKV metadata editor (`name.edited.webm`):
/// cleans existing metadata in-place with `Void` when `strip_other_tags` is true, then appends a
/// clean `Tags` block at the end of `Segment` (updating `Segment` size without shifting any Cluster).
pub fn edit(bytes: &[u8], patch: &MetadataEditPatch) -> Result<VideoClean, String> {
    let ins = inspect(bytes)?;

    let mut base = if patch.strip_other_tags {
        clean(bytes)?.bytes
    } else {
        // Always void old Tags before appending merged Tags so keys don't duplicate.
        let mut buf = bytes.to_vec();
        for el in parse_children(bytes, 0, bytes.len())? {
            if el.id == ID_SEGMENT {
                for sc in parse_children(bytes, el.data_start, el.data_end)? {
                    if sc.id == ID_TAGS {
                        overwrite_with_void(&mut buf, sc.start, sc.data_end)?;
                    }
                }
            }
        }
        buf
    };

    let mut tags: std::collections::BTreeMap<String, String> = std::collections::BTreeMap::new();
    if !patch.strip_other_tags {
        for f in &ins.findings {
            if f.location == "WebM/MKV Tags/SimpleTag" {
                tags.insert(f.field.clone(), f.value.clone());
            }
        }
    }
    for (k, v) in &patch.fields {
        let mkv_key = canonical_mkv_tag_name(k);
        let trimmed = v.trim();
        if trimmed.is_empty() {
            tags.remove(mkv_key);
        } else {
            tags.insert(mkv_key.to_owned(), trimmed.to_owned());
        }
    }
    for (k, v) in &patch.custom_fields {
        let name = k.trim();
        let trimmed = v.trim();
        if !name.is_empty() {
            if trimmed.is_empty() {
                tags.remove(name);
            } else {
                tags.insert(name.to_owned(), trimmed.to_owned());
            }
        }
    }

    if tags.is_empty() {
        return Ok(VideoClean {
            bytes: base,
            warnings: Vec::new(),
        });
    }

    let tags_elem = build_tags_element(&tags);

    // Find Segment element to append Tags cleanly and update Segment's declared size.
    let top = parse_children(&base, 0, base.len())?;
    let seg = top
        .into_iter()
        .find(|e| e.id == ID_SEGMENT)
        .ok_or_else(|| "Missing WebM/MKV Segment element.".to_owned())?;

    let mut out = Vec::with_capacity(base.len() + tags_elem.len() + 16);
    if let Some(before_seg) = base.get(..seg.start) {
        out.extend_from_slice(before_seg);
    }
    let seg_payload = base
        .get(seg.data_start..seg.data_end)
        .ok_or_else(|| "Truncated Segment slice.".to_owned())?;
    let new_seg_len = seg_payload.len() + tags_elem.len();

    out.extend_from_slice(&ID_SEGMENT.to_be_bytes());
    if seg.size_unknown {
        out.push(0xFF); // Keep unknown-size marker
    } else {
        let size_width = seg.data_start - seg.start - 4;
        // Preserve original Segment VINT width if it fits so NO internal SeekHead/Cue offset shifts!
        if let Some(vint) = encode_vint_fixed_width(new_seg_len as u64, size_width) {
            out.extend_from_slice(&vint);
        } else {
            out.extend_from_slice(&encode_vint_size(new_seg_len as u64));
        }
    }
    out.extend_from_slice(seg_payload);
    out.extend_from_slice(&tags_elem);
    if let Some(after_seg) = base.get(seg.data_end..) {
        out.extend_from_slice(after_seg);
    }

    base = out;
    Ok(VideoClean {
        bytes: base,
        warnings: Vec::new(),
    })
}

/// Overwrite `[start..end)` in-place with an exact-byte-length EBML `Void` (`0xEC`) element.
fn overwrite_with_void(buf: &mut [u8], start: usize, end: usize) -> Result<(), String> {
    let total = end.saturating_sub(start);
    if total < 2 {
        return Err("EBML element too small (< 2 bytes) for in-place Void overwrite.".into());
    }
    let Some(slot) = buf.get_mut(start..end) else {
        return Err("EBML Void range out of bounds.".into());
    };
    slot.fill(0);
    // ID = 0xEC (1 byte); choose smallest VINT width `w` (1..=8) such that 1 + w + payload == total.
    let mut chosen: Option<(usize, Vec<u8>)> = None;
    for w in 1..=8 {
        if total > w {
            let payload_len = (total - 1 - w) as u64;
            if let Some(vint) = encode_vint_fixed_width(payload_len, w) {
                chosen = Some((w, vint));
                break;
            }
        }
    }
    let Some((w, vint)) = chosen else {
        return Err("Cannot encode EBML Void size.".into());
    };
    if let Some(id_byte) = slot.first_mut() {
        *id_byte = ID_VOID as u8;
    }
    if let Some(dst) = slot.get_mut(1..1 + w) {
        dst.copy_from_slice(&vint);
    }
    Ok(())
}

fn build_tags_element(tags: &std::collections::BTreeMap<String, String>) -> Vec<u8> {
    let mut tag_body = Vec::new();
    for (k, v) in tags {
        let mut st_body = Vec::new();
        st_body.extend_from_slice(&encode_ebml_elem(ID_TAG_NAME, k.as_bytes()));
        st_body.extend_from_slice(&encode_ebml_elem(ID_TAG_STRING, v.as_bytes()));
        tag_body.extend_from_slice(&encode_ebml_elem(ID_SIMPLE_TAG, &st_body));
    }
    let tag_el = encode_ebml_elem(ID_TAG, &tag_body);
    encode_ebml_elem(ID_TAGS, &tag_el)
}

fn encode_ebml_elem(id: u32, payload: &[u8]) -> Vec<u8> {
    let id_bytes = encode_id(id);
    let size_bytes = encode_vint_size(payload.len() as u64);
    let mut out = Vec::with_capacity(id_bytes.len() + size_bytes.len() + payload.len());
    out.extend_from_slice(&id_bytes);
    out.extend_from_slice(&size_bytes);
    out.extend_from_slice(payload);
    out
}

fn encode_id(id: u32) -> Vec<u8> {
    if id <= 0xFF {
        vec![id as u8]
    } else if id <= 0xFFFF {
        (id as u16).to_be_bytes().to_vec()
    } else if id <= 0xFF_FFFF {
        let b = id.to_be_bytes();
        vec![b[1], b[2], b[3]]
    } else {
        id.to_be_bytes().to_vec()
    }
}

fn encode_vint_size(val: u64) -> Vec<u8> {
    for w in 1..=8 {
        if let Some(v) = encode_vint_fixed_width(val, w) {
            return v;
        }
    }
    vec![0xFF]
}

fn encode_vint_fixed_width(val: u64, width: usize) -> Option<Vec<u8>> {
    if !(1..=8).contains(&width) {
        return None;
    }
    let max_val = (1_u64 << (width * 7)) - 2; // reserve all-ones for unknown size
    if val > max_val {
        return None;
    }
    let mut bytes = vec![0_u8; width];
    let mut v = val;
    for i in (0..width).rev() {
        if let Some(slot) = bytes.get_mut(i) {
            *slot = (v & 0xFF) as u8;
        }
        v >>= 8;
    }
    let marker = 1_u8 << (8 - width);
    if let Some(first) = bytes.first_mut() {
        *first |= marker;
    }
    Some(bytes)
}

fn canonical_mkv_tag_name(key: &str) -> &'static str {
    match key.to_ascii_lowercase().as_str() {
        "title" => "TITLE",
        "artist" | "author" => "ARTIST",
        "album" => "ALBUM",
        "year" | "datetime" => "DATE_RELEASED",
        "genre" => "GENRE",
        "composer" => "COMPOSER",
        "comment" => "COMMENT",
        "description" => "DESCRIPTION",
        "copyright" => "COPYRIGHT",
        "encoder" | "software" => "ENCODER",
        _ => "COMMENT",
    }
}

fn decode_utf8(slice: &[u8]) -> String {
    String::from_utf8_lossy(slice)
        .trim_matches('\0')
        .trim()
        .to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn minimal_webm_with_metadata() -> Vec<u8> {
        let ebml_body = encode_ebml_elem(ID_DOC_TYPE, b"webm");
        let ebml = encode_ebml_elem(ID_EBML, &ebml_body);

        let mut info_body = Vec::new();
        info_body.extend_from_slice(&encode_ebml_elem(0x2AD7B1, &1_000_000_u32.to_be_bytes())); // TimestampScale
        info_body.extend_from_slice(&encode_ebml_elem(ID_TITLE, b"Secret WebM Title"));
        info_body.extend_from_slice(&encode_ebml_elem(ID_MUXING_APP, b"SecretMuxer 1.0"));
        info_body.extend_from_slice(&encode_ebml_elem(ID_WRITING_APP, b"SecretWriter 2.0"));
        let info = encode_ebml_elem(ID_INFO, &info_body);

        let mut tag_map = std::collections::BTreeMap::new();
        tag_map.insert("ARTIST".to_owned(), "TEST_AUTHOR".to_owned());
        let tags = build_tags_element(&tag_map);

        let cluster = encode_ebml_elem(ID_CLUSTER, b"WEBM_CLUSTER_BYTES_12345");
        let seg_body = [info, tags, cluster].concat();
        // Use 4-byte fixed VINT width for Segment size like real muxers
        let mut seg = Vec::new();
        seg.extend_from_slice(&ID_SEGMENT.to_be_bytes());
        seg.extend_from_slice(
            &encode_vint_fixed_width(seg_body.len() as u64, 4).unwrap_or_default(),
        );
        seg.extend_from_slice(&seg_body);

        [ebml, seg].concat()
    }

    #[test]
    fn webm_clean_voids_metadata_without_shifting_cluster_and_edit_round_trips() {
        let webm = minimal_webm_with_metadata();
        let orig_cluster_pos = webm
            .windows(24)
            .position(|w| w == b"WEBM_CLUSTER_BYTES_12345");
        assert!(orig_cluster_pos.is_some());

        let ins = inspect(&webm);
        assert!(ins.is_ok());
        if let Ok(r) = ins {
            assert!(r.findings.iter().any(|f| f.value == "Secret WebM Title"));
            assert!(r
                .findings
                .iter()
                .any(|f| f.value == "TEST_AUTHOR" && f.risk == Risk::High));
        }

        let cleaned = clean(&webm);
        assert!(cleaned.is_ok());
        if let Ok(c) = cleaned {
            assert_eq!(c.bytes.len(), webm.len());
            assert_eq!(
                c.bytes
                    .windows(24)
                    .position(|w| w == b"WEBM_CLUSTER_BYTES_12345"),
                orig_cluster_pos
            );
            assert!(!c.bytes.windows(11).any(|w| w == b"TEST_AUTHOR"));
            assert!(!c.bytes.windows(17).any(|w| w == b"Secret WebM Title"));
            assert!(inspect(&c.bytes).is_ok_and(|a| a.findings.is_empty()));
        }

        let mut patch = MetadataEditPatch {
            strip_other_tags: true,
            ..MetadataEditPatch::default()
        };
        patch.fields.insert("title".into(), "Clean WebM".into());
        patch.fields.insert("artist".into(), "Field Desk".into());
        let ed = crate::edit(&webm, "clip.webm", &patch);
        assert_eq!(ed.report.status, Some(crate::Status::Pass));
        assert!(ed.report.after.iter().any(|f| f.value == "Clean WebM"));
        assert!(ed.report.after.iter().any(|f| f.value == "Field Desk"));
    }
}
