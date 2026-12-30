//! EXIF / TIFF reader and minimal Orientation-only EXIF builder.

use crate::model::{Finding, Risk};
use crate::risk::{build_with_assessment, make_finding, Assessment};

#[derive(Debug, Default)]
pub struct ExifScan {
    pub findings: Vec<Finding>,
    /// Valid TIFF orientation `1..=8` from the primary image IFD, if present.
    pub orientation: Option<u16>,
}

/// Parse a raw TIFF/EXIF slice (without the 6-byte `Exif\0\0` JPEG APP1 prefix).
/// Any malformed TIFF structure returns `Err`, so corrupt EXIF never passes silently.
pub fn parse_tiff_exif(tiff: &[u8], location_prefix: &str, start_id: usize) -> Result<ExifScan, String> {
    if tiff.is_empty() {
        return Err("Empty EXIF metadata block.".into());
    }
    let parsed = exif::Reader::new()
        .read_raw(tiff.to_vec())
        .map_err(|e| format!("Malformed EXIF block in {location_prefix}: {e}"))?;

    let mut scan = ExifScan::default();
    let mut has_thumb_data = false;

    for field in parsed.fields() {
        if field.ifd_num == exif::In::PRIMARY && field.tag == exif::Tag::Orientation {
            if let Some(v) = field.value.get_uint(0) {
                if (1..=8).contains(&v) {
                    if let Ok(code) = u16::try_from(v) {
                        scan.orientation = Some(code);
                    }
                }
            }
        }

        if field.ifd_num == exif::In::THUMBNAIL
            && matches!(
                field.tag,
                exif::Tag::JPEGInterchangeFormat
                    | exif::Tag::JPEGInterchangeFormatLength
                    | exif::Tag::StripOffsets
            )
            && field.value.get_uint(0).unwrap_or(0) > 0
        {
            has_thumb_data = true;
            continue;
        }

        let source = match field.tag.context() {
            exif::Context::Gps => "EXIF GPS",
            _ => "EXIF",
        };
        let location = match field.ifd_num {
            exif::In::PRIMARY => match field.tag.context() {
                exif::Context::Gps => format!("{location_prefix} (GPS)"),
                _ => location_prefix.to_owned(),
            },
            exif::In::THUMBNAIL => format!("{location_prefix} (IFD1 thumbnail)"),
            other => format!("{location_prefix} (IFD {})", other.index()),
        };

        let tag_name = field.tag.to_string();
        let value_str = format_field_value(field, &parsed);
        let mut finding = make_finding(start_id + scan.findings.len(), source, &tag_name, &value_str, &location);

        // An Orientation tag on an IFD1 thumbnail is removable along with the thumbnail.
        if field.ifd_num != exif::In::PRIMARY && field.tag == exif::Tag::Orientation {
            finding.removable = true;
        }
        scan.findings.push(finding);
    }

    if has_thumb_data {
        scan.findings.push(build_with_assessment(
            start_id + scan.findings.len(),
            "EXIF Thumbnail",
            "Embedded thumbnail image inside EXIF IFD1",
            &format!("{location_prefix} (IFD1)"),
            Assessment {
                category: "Embedded media",
                risk: Risk::High,
                removable: true,
                explanation: "Embedded preview image inside EXIF that can still show an uncropped version of the photo.",
            },
        ));
    }

    // If a valid TIFF header had zero fields at all, still report the EXIF block so it isn't invisible.
    if scan.findings.is_empty() {
        scan.findings.push(build_with_assessment(
            start_id,
            "Empty EXIF IFD",
            "0 tags",
            location_prefix,
            Assessment {
                category: "Technical",
                risk: Risk::Low,
                removable: true,
                explanation: "Empty EXIF container block that is not needed to display the image.",
            },
        ));
    }

    Ok(scan)
}

fn format_field_value(field: &exif::Field, exif: &exif::Exif) -> String {
    match &field.value {
        exif::Value::Ascii(items) => {
            let parts: Vec<String> = items
                .iter()
                .map(|bytes| String::from_utf8_lossy(bytes).trim_matches('\0').trim().to_owned())
                .filter(|s| !s.is_empty())
                .collect();
            if parts.is_empty() {
                "(empty)".into()
            } else {
                parts.join("; ")
            }
        }
        exif::Value::Undefined(bytes, _) => format!("{} bytes", bytes.len()),
        _ => {
            // For Orientation, include the numeric code (1..=8) so before/after checks are exact.
            if field.tag == exif::Tag::Orientation {
                if let Some(v) = field.value.get_uint(0) {
                    return format!("{v} ({})", orientation_label(v));
                }
            }
            field.display_value().with_unit(exif).to_string()
        }
    }
}

fn orientation_label(code: u32) -> &'static str {
    match code {
        1 => "Horizontal / normal",
        2 => "Mirror horizontal",
        3 => "Rotate 180",
        4 => "Mirror vertical",
        5 => "Mirror horizontal and rotate 270 CW",
        6 => "Rotate 90 CW",
        7 => "Mirror horizontal and rotate 90 CW",
        8 => "Rotate 270 CW",
        _ => "Unknown",
    }
}

/// Build a minimal 26-byte big-endian TIFF block containing ONLY `Orientation` (`1..=8`).
/// Returns `None` for out-of-range codes.
pub fn build_minimal_orientation_tiff(orientation: u16) -> Option<[u8; 26]> {
    if !(1..=8).contains(&orientation) {
        return None;
    }
    let [hi, lo] = orientation.to_be_bytes();
    Some([
        b'M', b'M', 0x00, 0x2A, // Big-endian TIFF magic
        0x00, 0x00, 0x00, 0x08, // IFD0 offset = 8
        0x00, 0x01,             // 1 entry in IFD0
        0x01, 0x12,             // Tag 0x0112 (Orientation)
        0x00, 0x03,             // Type 3 (SHORT)
        0x00, 0x00, 0x00, 0x01, // Count = 1
        hi, lo, 0x00, 0x00,     // Big-endian SHORT value left-aligned in 4-byte slot
        0x00, 0x00, 0x00, 0x00, // Next IFD offset = 0
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn minimal_orientation_round_trips_with_zero_extra_tags() {
        for code in 1_u16..=8 {
            let bytes = build_minimal_orientation_tiff(code);
            assert!(bytes.is_some());
            if let Some(tiff) = bytes {
                let scan = parse_tiff_exif(&tiff, "JPEG APP1 (EXIF)", 0);
                assert!(scan.is_ok());
                if let Ok(s) = scan {
                    assert_eq!(s.orientation, Some(code));
                    assert_eq!(s.findings.len(), 1);
                    assert_eq!(s.findings.first().map(|f| f.field.as_str()), Some("Orientation"));
                    assert_eq!(s.findings.first().map(|f| f.removable), Some(false));
                }
            }
        }
        assert!(build_minimal_orientation_tiff(0).is_none());
        assert!(build_minimal_orientation_tiff(9).is_none());
    }

    #[test]
    fn malformed_exif_returns_err() {
        assert!(parse_tiff_exif(b"not-a-tiff", "EXIF", 0).is_err());
        assert!(parse_tiff_exif(b"", "EXIF", 0).is_err());
    }
}
