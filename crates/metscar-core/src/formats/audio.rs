//! Pure-Rust, in-memory audio metadata inspector, lossless cleaner, and lossless editor
//! supporting MP3, M4A, WAV, FLAC, and OGG/Opus.
//!
//! - Uses `lofty` strictly over `std::io::Cursor<Vec<u8>>` (zero filesystem or network I/O).
//! - Leaves raw compressed/PCM audio frames untouched (zero re-encoding).
//! - Includes a first-party RIFF/WAV chunk walker for Broadcast Wave (`bext`), `iXML`,
//!   Adobe XMP (`_PMX`), `LIST/INFO`, and `id3 ` chunks, plus a FLAC `PICTURE` block stripper.

use std::io::Cursor;

use lofty::config::WriteOptions;
use lofty::file::{AudioFile, FileType as LoftyFileType, TaggedFileExt};
use lofty::probe::Probe;
use lofty::tag::{ItemKey, ItemValue, Tag, TagExt, TagType};

use crate::details::base_details;
use crate::formats::{jpeg, png, xmp};
use crate::limits::{MAX_AUDIO_CHUNKS, MAX_STRUCTURE_NODES};
use crate::model::{
    ContentSection, DetailItem, FileDetails, FileType, Finding, MetadataEditPatch, Risk,
    StructureAction, StructureNode,
};
use crate::risk::{build_with_assessment, make_finding, sort_findings, Assessment};

#[derive(Debug)]
pub struct AudioInspect {
    pub findings: Vec<Finding>,
    pub warnings: Vec<String>,
    pub details: FileDetails,
}

#[derive(Debug)]
pub struct AudioClean {
    pub bytes: Vec<u8>,
    pub warnings: Vec<String>,
}

/// Guess an audio container type strictly from its bytes in memory.
pub fn probe_audio_bytes(bytes: &[u8]) -> Option<LoftyFileType> {
    Probe::new(Cursor::new(bytes))
        .guess_file_type()
        .ok()
        .and_then(|p| p.file_type())
}

pub fn inspect(bytes: &[u8], file_type: FileType) -> Result<AudioInspect, String> {
    let mut findings = Vec::new();
    let mut warnings = Vec::new();
    let mut details = base_details(bytes);

    let probe = Probe::new(Cursor::new(bytes))
        .guess_file_type()
        .map_err(|e| format!("Could not probe audio container: {e}"))?;
    let tagged = probe
        .read()
        .map_err(|e| format!("Could not parse {} audio file: {e}", file_type.label()))?;

    let props = tagged.properties();
    let duration_secs = props.duration().as_secs_f64();
    let mut summary = vec![
        DetailItem {
            label: "Container".into(),
            value: file_type.label().into(),
        },
        DetailItem {
            label: "Duration".into(),
            value: if duration_secs > 0.0 {
                format!("{duration_secs:.2} s")
            } else {
                "Unknown / short stream".into()
            },
        },
    ];
    if let Some(br) = props.audio_bitrate() {
        summary.push(DetailItem {
            label: "Audio bitrate".into(),
            value: format!("{br} kbps"),
        });
    }
    if let Some(sr) = props.sample_rate() {
        summary.push(DetailItem {
            label: "Sample rate".into(),
            value: format!("{sr} Hz"),
        });
    }
    if let Some(ch) = props.channels() {
        summary.push(DetailItem {
            label: "Channels".into(),
            value: ch.to_string(),
        });
    }
    if let Some(bd) = props.bit_depth() {
        summary.push(DetailItem {
            label: "Bit depth".into(),
            value: format!("{bd}-bit"),
        });
    }

    let mut tag_blocks: Vec<DetailItem> = Vec::new();
    let mut total_pictures: usize = 0;

    for tag in tagged.tags() {
        let tag_label = tag_type_label(tag.tag_type());
        let item_count = tag.item_count();
        let pic_count = tag.picture_count();
        total_pictures = total_pictures.saturating_add(pic_count as usize);

        if item_count > 0 || pic_count > 0 {
            tag_blocks.push(DetailItem {
                label: tag_label.into(),
                value: format!("{item_count} tag(s), {pic_count} picture(s)"),
            });
            if details.structure.len() < MAX_STRUCTURE_NODES {
                details.structure.push(StructureNode {
                    kind: "Audio Tag".into(),
                    name: tag_label.into(),
                    offset: None,
                    size: 0,
                    detail: format!("{item_count} metadata item(s), {pic_count} embedded image(s)"),
                    action: StructureAction::Removed,
                });
            }
        }

        for item in tag.items() {
            let field_name = item_key_label(item.key());
            let val_str = match item.value() {
                ItemValue::Text(s) => s.clone(),
                ItemValue::Locator(s) => s.clone(),
                ItemValue::Binary(b) => format!("({} binary bytes)", b.len()),
            };
            if val_str.trim().is_empty() {
                continue;
            }
            let mut f = make_finding(findings.len(), tag_label, &field_name, &val_str, tag_label);
            f.removable = true;
            findings.push(f);
        }

        for (p_idx, pic) in tag.pictures().iter().enumerate() {
            let mime = pic
                .mime_type()
                .map_or_else(|| "image/unknown".to_owned(), |m| m.as_str().to_owned());
            findings.push(build_with_assessment(
                findings.len(),
                "Embedded Cover Art",
                &format!("Picture #{} ({mime}, {} bytes)", p_idx + 1, pic.data().len()),
                &format!("{tag_label} Picture"),
                Assessment {
                    category: "Embedded media",
                    risk: Risk::High,
                    removable: true,
                    explanation: "Embedded album artwork inside the audio file that can itself contain camera EXIF, GPS or author tags.",
                },
            ));
            // Also inspect embedded cover art bytes for nested EXIF/GPS!
            let pdata = pic.data();
            if pdata.starts_with(&[0xFF, 0xD8, 0xFF]) {
                if let Ok(img_ins) = jpeg::inspect(pdata) {
                    for mut nf in img_ins.findings {
                        if nf.removable && matches!(nf.risk, Risk::High | Risk::Medium) {
                            nf.location = format!("{tag_label} Cover Art -> {}", nf.location);
                            findings.push(nf);
                        }
                    }
                }
            } else if pdata.starts_with(b"\x89PNG\r\n\x1a\n") {
                if let Ok(img_ins) = png::inspect(pdata) {
                    for mut nf in img_ins.findings {
                        if nf.removable && matches!(nf.risk, Risk::High | Risk::Medium) {
                            nf.location = format!("{tag_label} Cover Art -> {}", nf.location);
                            findings.push(nf);
                        }
                    }
                }
            }
        }
    }

    // Extra container-level inspection for WAV (bext, iXML, _PMX XMP, LIST/INFO, trailing bytes)
    if file_type == FileType::Wav {
        inspect_wav_chunks(bytes, &mut findings, &mut details)?;
    } else if file_type == FileType::Flac {
        inspect_flac_blocks(bytes, &mut findings, &mut details)?;
    } else if details.structure.len() < MAX_STRUCTURE_NODES {
        details.structure.push(StructureNode {
            kind: "Audio Stream".into(),
            name: format!(
                "{} audio frames",
                file_type.extension().to_ascii_uppercase()
            ),
            offset: None,
            size: bytes.len() as u64,
            detail: "Lossless audio payload kept bit-identical on clean".into(),
            action: StructureAction::Kept,
        });
    }

    summary.push(DetailItem {
        label: "Tag containers".into(),
        value: tag_blocks.len().to_string(),
    });
    summary.push(DetailItem {
        label: "Embedded cover images".into(),
        value: total_pictures.to_string(),
    });
    details.summary = summary;

    if !tag_blocks.is_empty() {
        details.contents.push(ContentSection {
            title: "Audio Tag Containers".into(),
            items: tag_blocks,
        });
    }

    sort_findings(&mut findings);
    let _ = &mut warnings;
    Ok(AudioInspect {
        findings,
        warnings,
        details,
    })
}

/// Losslessly strip all metadata tags and cover art from MP3, M4A, WAV, FLAC, or OGG/Opus
/// without re-encoding a single audio frame.
pub fn clean(bytes: &[u8], file_type: FileType) -> Result<AudioClean, String> {
    let _ = inspect(bytes, file_type)?;

    if file_type == FileType::Wav {
        let stripped = strip_wav_metadata_chunks(bytes)?;
        return Ok(AudioClean {
            bytes: stripped,
            warnings: Vec::new(),
        });
    }

    let mut work = bytes.to_vec();
    let tag_types: Vec<TagType> = {
        let probe = Probe::new(Cursor::new(&work))
            .guess_file_type()
            .map_err(|e| format!("Could not probe audio container: {e}"))?;
        let tagged = probe
            .read()
            .map_err(|e| format!("Could not parse audio file: {e}"))?;
        tagged.tags().iter().map(Tag::tag_type).collect()
    };

    let mut cursor = Cursor::new(work);
    for tt in tag_types {
        // For OGG Vorbis/Opus, the VorbisComments packet is mandatory; writing an empty tag
        // clears all user comments and cover art cleanly while keeping the Ogg stream valid.
        if file_type == FileType::Ogg && tt == TagType::VorbisComments {
            let empty = Tag::new(TagType::VorbisComments);
            empty
                .save_to(&mut cursor, WriteOptions::default())
                .map_err(|e| format!("Failed clearing Ogg Vorbis comments: {e}"))?;
        } else {
            tt.remove_from(&mut cursor, WriteOptions::default())
                .map_err(|e| format!("Failed removing {} tag: {e}", tag_type_label(tt)))?;
        }
    }
    work = cursor.into_inner();

    // For FLAC, also strip any standalone PICTURE metadata blocks (type 6) left outside VorbisComments.
    if file_type == FileType::Flac {
        work = strip_flac_picture_blocks(&work)?;
    }

    Ok(AudioClean {
        bytes: work,
        warnings: Vec::new(),
    })
}

/// Lossless opt-in audio tag editor (`name.edited.<ext>`).
/// Writes explicit user-chosen tags without re-encoding audio frames.
pub fn edit(
    bytes: &[u8],
    file_type: FileType,
    patch: &MetadataEditPatch,
) -> Result<AudioClean, String> {
    let _ = inspect(bytes, file_type)?;

    let mut base_bytes = if patch.strip_other_tags {
        clean(bytes, file_type)?.bytes
    } else {
        bytes.to_vec()
    };

    let (primary_type, existing_tag) = {
        let probe = Probe::new(Cursor::new(&base_bytes))
            .guess_file_type()
            .map_err(|e| format!("Could not probe audio container: {e}"))?;
        let tagged = probe
            .read()
            .map_err(|e| format!("Could not parse audio file: {e}"))?;
        let ptype = tagged.primary_tag_type();
        let existing = tagged.primary_tag().cloned();
        (ptype, existing)
    };

    // For WAV, if strip_other_tags == false and we're editing, lofty writes RIFF INFO or ID3v2 cleanly.
    let mut tag = existing_tag.unwrap_or_else(|| Tag::new(primary_type));

    if patch.strip_other_tags || patch.strip_cover_art {
        while !tag.pictures().is_empty() {
            let _ = tag.remove_picture(0);
        }
    }

    for (raw_key, raw_val) in &patch.fields {
        let Some(item_key) = canonical_audio_item_key(raw_key) else {
            continue;
        };
        let trimmed = raw_val.trim();
        if trimmed.is_empty() {
            tag.remove_key(item_key);
            if item_key == ItemKey::RecordingDate {
                tag.remove_key(ItemKey::Year);
            }
        } else {
            if item_key == ItemKey::RecordingDate {
                tag.remove_key(ItemKey::Year);
            }
            tag.insert_text(item_key, trimmed.to_owned());
        }
    }

    let mut warnings = Vec::new();
    for (raw_key, raw_val) in &patch.custom_fields {
        let k = raw_key.trim();
        if k.is_empty() {
            continue;
        }
        let Some(key) = ItemKey::from_key(primary_type, k).or_else(|| canonical_audio_item_key(k))
        else {
            warnings.push(format!(
                "Custom tag '{k}' is not a standard {} tag key and was skipped.",
                tag_type_label(primary_type)
            ));
            continue;
        };
        let trimmed = raw_val.trim();
        if trimmed.is_empty() {
            tag.remove_key(key);
        } else {
            tag.insert_text(key, trimmed.to_owned());
        }
    }

    let mut cursor = Cursor::new(base_bytes);
    if tag.is_empty() && file_type != FileType::Ogg {
        let _ = primary_type.remove_from(&mut cursor, WriteOptions::default());
    } else {
        tag.save_to(&mut cursor, WriteOptions::default())
            .map_err(|e| format!("Failed writing edited {} metadata: {e}", file_type.label()))?;
    }
    base_bytes = cursor.into_inner();

    if file_type == FileType::Flac && (patch.strip_other_tags || patch.strip_cover_art) {
        base_bytes = strip_flac_picture_blocks(&base_bytes)?;
    }

    Ok(AudioClean {
        bytes: base_bytes,
        warnings,
    })
}

fn canonical_audio_item_key(key: &str) -> Option<ItemKey> {
    match key.to_ascii_lowercase().as_str() {
        "title" => Some(ItemKey::TrackTitle),
        "artist" | "author" => Some(ItemKey::TrackArtist),
        "album" => Some(ItemKey::AlbumTitle),
        "album_artist" | "albumartist" => Some(ItemKey::AlbumArtist),
        "track" | "track_number" => Some(ItemKey::TrackNumber),
        "year" | "datetime" | "date" => Some(ItemKey::RecordingDate),
        "genre" => Some(ItemKey::Genre),
        "composer" => Some(ItemKey::Composer),
        "comment" | "description" => Some(ItemKey::Comment),
        "copyright" => Some(ItemKey::CopyrightMessage),
        "encoder" | "software" => Some(ItemKey::EncoderSoftware),
        _ => None,
    }
}

fn tag_type_label(tt: TagType) -> &'static str {
    match tt {
        TagType::Id3v1 => "ID3v1",
        TagType::Id3v2 => "ID3v2",
        TagType::Ape => "APEv2",
        TagType::VorbisComments => "VorbisComments",
        TagType::Mp4Ilst => "MP4 ilst",
        TagType::RiffInfo => "RIFF INFO",
        TagType::AiffText => "AIFF Text",
        _ => "Audio Tag",
    }
}

fn item_key_label(key: ItemKey) -> String {
    match key {
        ItemKey::TrackTitle => "Title".into(),
        ItemKey::TrackArtist => "Artist".into(),
        ItemKey::AlbumTitle => "Album".into(),
        ItemKey::AlbumArtist => "Album Artist".into(),
        ItemKey::TrackNumber => "Track".into(),
        ItemKey::Year | ItemKey::RecordingDate => "Year".into(),
        ItemKey::Genre => "Genre".into(),
        ItemKey::Composer => "Composer".into(),
        ItemKey::Comment => "Comment".into(),
        ItemKey::CopyrightMessage => "Copyright".into(),
        ItemKey::EncoderSoftware => "Encoder".into(),
        ItemKey::EncodedBy => "Encoded By".into(),
        other => format!("{other:?}"),
    }
}

// ==================== Pure-Rust WAV / RIFF Metadata Walker & Stripper ====================

fn is_essential_wav_chunk(id: &[u8; 4]) -> bool {
    matches!(id, b"fmt " | b"fact" | b"data")
}

fn inspect_wav_chunks(
    bytes: &[u8],
    findings: &mut Vec<Finding>,
    details: &mut FileDetails,
) -> Result<(), String> {
    if bytes.len() < 12 || !bytes.starts_with(b"RIFF") || bytes.get(8..12) != Some(b"WAVE") {
        return Err("Invalid WAV RIFF header.".into());
    }
    let riff_declared = read_u32_le(bytes, 4).unwrap_or(0) as usize;
    let riff_end = riff_declared.saturating_add(8).min(bytes.len());
    let mut pos = 12_usize;
    let mut chunk_count = 0_usize;

    while pos + 8 <= riff_end {
        chunk_count += 1;
        if chunk_count > MAX_AUDIO_CHUNKS {
            return Err(format!(
                "WAV container exceeds {MAX_AUDIO_CHUNKS} chunk safety limit."
            ));
        }
        let Some(&id) = bytes.get(pos..pos + 4).and_then(|s| s.as_array::<4>()) else {
            break;
        };
        let Some(size_u32) = read_u32_le(bytes, pos + 4) else {
            break;
        };
        let size = size_u32 as usize;
        let data_start = pos + 8;
        let Some(data_end) = data_start.checked_add(size) else {
            return Err("WAV chunk size overflow.".into());
        };
        if data_end > bytes.len() {
            return Err("Truncated WAV chunk data.".into());
        }
        let payload = bytes.get(data_start..data_end).unwrap_or(&[]);
        let name = String::from_utf8_lossy(&id).into_owned();
        let essential = is_essential_wav_chunk(&id);

        if details.structure.len() < MAX_STRUCTURE_NODES {
            details.structure.push(StructureNode {
                kind: "RIFF Chunk".into(),
                name: name.clone(),
                offset: Some(pos as u64),
                size: (size + 8) as u64,
                detail: if essential {
                    format!("{size} bytes (essential audio chunk)")
                } else {
                    format!("{size} bytes (metadata / ancillary WAV chunk)")
                },
                action: if essential {
                    StructureAction::Kept
                } else {
                    StructureAction::Removed
                },
            });
        }

        if &id == b"bext" {
            let desc = read_c_ascii(payload.get(..256).unwrap_or(&[]));
            let orig = read_c_ascii(payload.get(256..288).unwrap_or(&[]));
            let date = read_c_ascii(payload.get(320..330).unwrap_or(&[]));
            let summary = [desc, orig, date]
                .into_iter()
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join(" · ");
            findings.push(build_with_assessment(
                findings.len(),
                "Broadcast Wave (bext)",
                if summary.is_empty() {
                    "BWF broadcast metadata block"
                } else {
                    &summary
                },
                "WAV bext chunk",
                Assessment {
                    category: "Identity",
                    risk: Risk::High,
                    removable: true,
                    explanation: "Broadcast Wave Extension chunk storing studio originator, recording date/time and project notes.",
                },
            ));
        } else if &id == b"iXML" {
            let snippet =
                String::from_utf8_lossy(payload.get(..payload.len().min(200)).unwrap_or(payload));
            findings.push(build_with_assessment(
                findings.len(),
                "WAV iXML Production Data",
                &snippet,
                "WAV iXML chunk",
                Assessment {
                    category: "Software",
                    risk: Risk::High,
                    removable: true,
                    explanation: "Production XML metadata (project name, scene/take, recorder serial, operator notes).",
                },
            ));
        } else if &id == b"_PMX" {
            if let Ok(scan) = xmp::parse_xmp(payload, "WAV _PMX (XMP)", findings.len()) {
                findings.extend(scan.findings);
            } else {
                findings.push(make_finding(
                    findings.len(),
                    "WAV",
                    "WAV XMP (_PMX)",
                    &format!("{} bytes", payload.len()),
                    "WAV _PMX chunk",
                ));
            }
        } else if !essential && !matches!(&id, b"LIST" | b"id3 " | b"ID3 ") {
            findings.push(build_with_assessment(
                findings.len(),
                &format!("WAV {name} chunk"),
                &format!("{size} bytes"),
                "WAV ancillary chunk",
                Assessment {
                    category: "Technical",
                    risk: Risk::Medium,
                    removable: true,
                    explanation: "Non-essential WAV chunk not needed to play audio.",
                },
            ));
        }

        // RIFF chunks are padded to even byte boundaries.
        let padded = size.saturating_add(size & 1);
        pos = data_start.saturating_add(padded);
    }

    if riff_end < bytes.len() {
        let extra = bytes.len() - riff_end;
        findings.push(build_with_assessment(
            findings.len(),
            "Trailing data after WAV RIFF",
            &format!("{extra} byte(s)"),
            "WAV after RIFF",
            Assessment {
                category: "Hidden data",
                risk: Risk::High,
                removable: true,
                explanation:
                    "Extra bytes appended past the declared WAV RIFF length; stripped on clean.",
            },
        ));
    }

    Ok(())
}

fn strip_wav_metadata_chunks(bytes: &[u8]) -> Result<Vec<u8>, String> {
    if bytes.len() < 12 || !bytes.starts_with(b"RIFF") || bytes.get(8..12) != Some(b"WAVE") {
        return Err("Invalid WAV RIFF header.".into());
    }
    let riff_declared = read_u32_le(bytes, 4).unwrap_or(0) as usize;
    let riff_end = riff_declared.saturating_add(8).min(bytes.len());

    let mut body = Vec::with_capacity(bytes.len());
    let mut pos = 12_usize;
    let mut chunk_count = 0_usize;
    let mut saw_fmt = false;
    let mut saw_data = false;

    while pos + 8 <= riff_end {
        chunk_count += 1;
        if chunk_count > MAX_AUDIO_CHUNKS {
            return Err(format!(
                "WAV container exceeds {MAX_AUDIO_CHUNKS} chunk safety limit."
            ));
        }
        let Some(&id) = bytes.get(pos..pos + 4).and_then(|s| s.as_array::<4>()) else {
            break;
        };
        let Some(size_u32) = read_u32_le(bytes, pos + 4) else {
            break;
        };
        let size = size_u32 as usize;
        let data_start = pos + 8;
        let Some(data_end) = data_start.checked_add(size) else {
            return Err("WAV chunk size overflow.".into());
        };
        if data_end > bytes.len() {
            return Err("Truncated WAV chunk data.".into());
        }
        if is_essential_wav_chunk(&id) {
            if &id == b"fmt " {
                saw_fmt = true;
            }
            if &id == b"data" {
                saw_data = true;
            }
            body.extend_from_slice(&id);
            body.extend_from_slice(&size_u32.to_le_bytes());
            if let Some(slice) = bytes.get(data_start..data_end) {
                body.extend_from_slice(slice);
            }
            if (size & 1) == 1 {
                body.push(0);
            }
        }
        let padded = size.saturating_add(size & 1);
        pos = data_start.saturating_add(padded);
    }

    if !saw_fmt || !saw_data {
        return Err("WAV file is missing required fmt or data audio chunk.".into());
    }

    let riff_size = u32::try_from(4 + body.len())
        .map_err(|_| "Rewritten WAV exceeds 4 GB RIFF limit.".to_owned())?;
    let mut out = Vec::with_capacity(12 + body.len());
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&riff_size.to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(&body);
    Ok(out)
}

// ==================== Pure-Rust FLAC Metadata Block Inspection & Picture Stripper ====================

fn inspect_flac_blocks(
    bytes: &[u8],
    findings: &mut Vec<Finding>,
    details: &mut FileDetails,
) -> Result<(), String> {
    if !bytes.starts_with(b"fLaC") {
        return Err("Missing FLAC signature.".into());
    }
    let mut pos = 4_usize;
    loop {
        let Some(&hdr) = bytes.get(pos) else {
            return Err("Truncated FLAC metadata block header.".into());
        };
        let is_last = (hdr & 0x80) != 0;
        let block_type = hdr & 0x7F;
        let Some(&[b1, b2, b3]) = bytes.get(pos + 1..pos + 4).and_then(|s| s.as_array::<3>())
        else {
            return Err("Truncated FLAC metadata block length.".into());
        };
        let len = ((b1 as usize) << 16) | ((b2 as usize) << 8) | (b3 as usize);
        let next = pos.saturating_add(4).saturating_add(len);
        if next > bytes.len() {
            return Err("Truncated FLAC metadata block payload.".into());
        }
        let (label, action) = match block_type {
            0 => ("STREAMINFO", StructureAction::Kept),
            1 => ("PADDING", StructureAction::Kept),
            2 => ("APPLICATION", StructureAction::Info),
            3 => ("SEEKTABLE", StructureAction::Kept),
            4 => ("VORBIS_COMMENT", StructureAction::Removed),
            5 => ("CUESHEET", StructureAction::Kept),
            6 => ("PICTURE", StructureAction::Removed),
            _ => ("METADATA_BLOCK", StructureAction::Info),
        };
        if details.structure.len() < MAX_STRUCTURE_NODES {
            details.structure.push(StructureNode {
                kind: "FLAC Block".into(),
                name: label.into(),
                offset: Some(pos as u64),
                size: (len + 4) as u64,
                detail: format!("{len} payload bytes"),
                action,
            });
        }
        if block_type == 6 && !findings.iter().any(|f| f.field == "Embedded Cover Art") {
            findings.push(build_with_assessment(
                findings.len(),
                "Embedded Cover Art",
                &format!("FLAC PICTURE block ({len} bytes)"),
                "FLAC PICTURE",
                Assessment {
                    category: "Embedded media",
                    risk: Risk::High,
                    removable: true,
                    explanation: "Embedded album artwork inside FLAC PICTURE metadata block.",
                },
            ));
        }
        pos = next;
        if is_last {
            break;
        }
    }
    if details.structure.len() < MAX_STRUCTURE_NODES {
        details.structure.push(StructureNode {
            kind: "Audio Stream".into(),
            name: "FLAC Audio Frames".into(),
            offset: Some(pos as u64),
            size: bytes.len().saturating_sub(pos) as u64,
            detail: "Lossless FLAC audio frames kept bit-identical".into(),
            action: StructureAction::Kept,
        });
    }
    Ok(())
}

fn strip_flac_picture_blocks(bytes: &[u8]) -> Result<Vec<u8>, String> {
    if !bytes.starts_with(b"fLaC") {
        return Err("Missing FLAC signature.".into());
    }
    let mut blocks: Vec<(u8, &[u8])> = Vec::new();
    let mut pos = 4_usize;
    let mut block_count = 0_usize;
    loop {
        block_count += 1;
        if block_count > MAX_AUDIO_CHUNKS {
            return Err(format!(
                "FLAC stream exceeds {MAX_AUDIO_CHUNKS} metadata block safety limit."
            ));
        }
        let Some(&hdr) = bytes.get(pos) else {
            return Err("Truncated FLAC metadata header.".into());
        };
        let is_last = (hdr & 0x80) != 0;
        let block_type = hdr & 0x7F;
        let Some(&[b1, b2, b3]) = bytes.get(pos + 1..pos + 4).and_then(|s| s.as_array::<3>())
        else {
            return Err("Truncated FLAC metadata length.".into());
        };
        let len = ((b1 as usize) << 16) | ((b2 as usize) << 8) | (b3 as usize);
        let data_start = pos + 4;
        let Some(data_end) = data_start.checked_add(len) else {
            return Err("FLAC block length overflow.".into());
        };
        let Some(payload) = bytes.get(data_start..data_end) else {
            return Err("Truncated FLAC metadata block.".into());
        };
        if block_type != 6 {
            blocks.push((block_type, payload));
        }
        pos = data_end;
        if is_last {
            break;
        }
    }

    let mut out = Vec::with_capacity(bytes.len());
    out.extend_from_slice(b"fLaC");
    let count = blocks.len();
    for (idx, (btype, payload)) in blocks.into_iter().enumerate() {
        let last_bit = if idx + 1 == count { 0x80 } else { 0x00 };
        out.push(last_bit | (btype & 0x7F));
        let len = payload.len();
        out.push(((len >> 16) & 0xFF) as u8);
        out.push(((len >> 8) & 0xFF) as u8);
        out.push((len & 0xFF) as u8);
        out.extend_from_slice(payload);
    }
    if let Some(frames) = bytes.get(pos..) {
        out.extend_from_slice(frames);
    }
    Ok(out)
}

fn read_u32_le(buf: &[u8], offset: usize) -> Option<u32> {
    let &[a, b, c, d] = buf.get(offset..offset + 4)?.as_array::<4>()?;
    Some(u32::from_le_bytes([a, b, c, d]))
}

fn read_c_ascii(slice: &[u8]) -> String {
    let end = slice.iter().position(|&b| b == 0).unwrap_or(slice.len());
    String::from_utf8_lossy(slice.get(..end).unwrap_or(&[]))
        .trim()
        .to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn minimal_wav_with_metadata() -> Vec<u8> {
        let mut body = Vec::new();
        // fmt chunk (16 bytes PCM mono 8000 Hz 16-bit)
        body.extend_from_slice(b"fmt ");
        body.extend_from_slice(&16_u32.to_le_bytes());
        body.extend_from_slice(&1_u16.to_le_bytes()); // PCM
        body.extend_from_slice(&1_u16.to_le_bytes()); // 1 ch
        body.extend_from_slice(&8000_u32.to_le_bytes());
        body.extend_from_slice(&16000_u32.to_le_bytes());
        body.extend_from_slice(&2_u16.to_le_bytes());
        body.extend_from_slice(&16_u16.to_le_bytes());

        // bext chunk (Broadcast Wave with originator)
        let mut bext = vec![0_u8; 602];
        if let Some(dst) = bext.get_mut(..11) {
            dst.copy_from_slice(b"Field Promo");
        }
        if let Some(dst) = bext.get_mut(256..267) {
            dst.copy_from_slice(b"TEST_AUTHOR");
        }
        body.extend_from_slice(b"bext");
        body.extend_from_slice(&(bext.len() as u32).to_le_bytes());
        body.extend_from_slice(&bext);

        // data chunk (8 bytes of exact PCM audio samples)
        let pcm = [0x11_u8, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88];
        body.extend_from_slice(b"data");
        body.extend_from_slice(&(pcm.len() as u32).to_le_bytes());
        body.extend_from_slice(&pcm);

        let mut wav = Vec::new();
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&((4 + body.len()) as u32).to_le_bytes());
        wav.extend_from_slice(b"WAVE");
        wav.extend_from_slice(&body);
        wav
    }

    #[test]
    fn lofty_in_memory_probe_identifies_flac_signature() {
        let flac_head = b"fLaC\x80\x00\x00\x22\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00";
        assert_eq!(probe_audio_bytes(flac_head), Some(LoftyFileType::Flac));
    }

    #[test]
    fn wav_inspect_clean_and_edit_preserve_exact_pcm_samples() {
        let wav = minimal_wav_with_metadata();
        let ins = inspect(&wav, FileType::Wav);
        assert!(ins.is_ok());
        if let Ok(r) = ins {
            assert!(r
                .findings
                .iter()
                .any(|f| f.field == "Broadcast Wave (bext)" && f.value.contains("TEST_AUTHOR")));
        }

        let cleaned = clean(&wav, FileType::Wav);
        assert!(cleaned.is_ok());
        if let Ok(c) = cleaned {
            assert!(!c.bytes.windows(11).any(|w| w == b"TEST_AUTHOR"));
            assert!(c
                .bytes
                .windows(8)
                .any(|w| w == [0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88]));
            let after = inspect(&c.bytes, FileType::Wav);
            assert!(after.is_ok_and(|a| a.findings.is_empty()));
        }

        let mut patch = MetadataEditPatch {
            strip_other_tags: true,
            ..MetadataEditPatch::default()
        };
        patch
            .fields
            .insert("title".into(), "Dawn Field Recording".into());
        patch.fields.insert("artist".into(), "Audio Desk".into());
        let ed = crate::edit(&wav, "field.wav", &patch);
        assert_eq!(ed.report.status, Some(crate::Status::Pass));
        assert!(ed
            .report
            .after
            .iter()
            .any(|f| f.field == "Title" && f.value == "Dawn Field Recording"));
        assert!(ed
            .report
            .after
            .iter()
            .any(|f| f.field == "Artist" && f.value == "Audio Desk"));
    }
}
