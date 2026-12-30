//! Photoshop Image Resource Blocks (`APP13`) and IPTC-NAA IIM parser.

use crate::model::{Finding, Risk};
use crate::risk::{build_with_assessment, make_finding, Assessment};

const PHOTOSHOP_HEADER: &[u8] = b"Photoshop 3.0\0";

/// Parse a JPEG `APP13` segment (`Photoshop 3.0\0` + `8BIM` blocks, including IPTC `0x0404`).
/// Always emits at least one removable finding so an `APP13` block is never invisible.
pub fn parse_app13(payload: &[u8], location: &str, start_id: usize) -> Vec<Finding> {
    let mut findings = Vec::new();
    let Some(mut rest) = payload.strip_prefix(PHOTOSHOP_HEADER) else {
        findings.push(build_with_assessment(
            start_id,
            "APP13 Metadata",
            &format!("{} bytes", payload.len()),
            location,
            Assessment {
                category: "Software",
                risk: Risk::Medium,
                removable: true,
                explanation: "Application metadata block inside APP13 that is not needed to display the image.",
            },
        ));
        return findings;
    };

    while rest.len() >= 12 {
        let Some(sig) = rest.get(..4) else { break };
        if !matches!(sig, b"8BIM" | b"PHUT" | b"DCSR" | b"AgHg") {
            break;
        }
        let Some(res_id) = read_u16_be(rest, 4) else {
            break;
        };
        let Some(&name_len) = rest.get(6) else { break };
        // Pascal string (1 + name_len bytes), padded to an even byte count.
        let name_block = 1 + usize::from(name_len);
        let padded_name = name_block + (name_block % 2);
        let size_offset = 6 + padded_name;
        let Some(data_len_u32) = read_u32_be(rest, size_offset) else {
            break;
        };
        let data_len = data_len_u32 as usize;
        let data_start = size_offset + 4;
        let Some(data_end) = data_start.checked_add(data_len) else {
            break;
        };
        let Some(block_data) = rest.get(data_start..data_end) else {
            break;
        };

        match res_id {
            0x0404 => parse_iptc_iim(block_data, location, start_id, &mut findings),
            0x0409 | 0x040C => findings.push(build_with_assessment(
                start_id + findings.len(),
                "Photoshop Thumbnail",
                &format!("{} bytes", block_data.len()),
                location,
                Assessment {
                    category: "Embedded media",
                    risk: Risk::High,
                    removable: true,
                    explanation: "Embedded Photoshop preview thumbnail that can reveal an earlier or uncropped version of the image.",
                },
            )),
            0x040D => findings.push(make_finding(
                start_id + findings.len(),
                "IPTC",
                "GPSInfo",
                &format!("{} bytes", block_data.len()),
                location,
            )),
            _ => {}
        }

        let padded_data = data_len + (data_len % 2);
        let Some(next_start) = data_start.checked_add(padded_data) else {
            break;
        };
        rest = rest.get(next_start..).unwrap_or(&[]);
    }

    if findings.is_empty() {
        findings.push(build_with_assessment(
            start_id,
            "Photoshop / IPTC Block",
            &format!("{} bytes", payload.len()),
            location,
            Assessment {
                category: "Software",
                risk: Risk::Medium,
                removable: true,
                explanation: "Photoshop image resource metadata block inside APP13.",
            },
        ));
    }

    findings
}

fn parse_iptc_iim(data: &[u8], location: &str, start_id: usize, findings: &mut Vec<Finding>) {
    let mut pos = 0_usize;
    while let Some(&marker) = data.get(pos) {
        if marker != 0x1C {
            break;
        }
        let Some(&record) = data.get(pos + 1) else {
            break;
        };
        let Some(&dataset) = data.get(pos + 2) else {
            break;
        };
        let Some(raw_len) = read_u16_be(data, pos + 3) else {
            break;
        };

        let (val_start, val_len) = if raw_len & 0x8000 == 0 {
            (pos + 5, usize::from(raw_len))
        } else {
            // Extended dataset length tag: lower 15 bits give byte count of the length field.
            let len_bytes = usize::from(raw_len & 0x7FFF);
            if len_bytes == 0 || len_bytes > 4 {
                break;
            }
            let Some(slice) = data.get(pos + 5..pos + 5 + len_bytes) else {
                break;
            };
            let mut n = 0_usize;
            for &b in slice {
                n = (n << 8) | usize::from(b);
            }
            (pos + 5 + len_bytes, n)
        };

        let Some(val_end) = val_start.checked_add(val_len) else {
            break;
        };
        let Some(val_bytes) = data.get(val_start..val_end) else {
            break;
        };
        pos = val_end;

        // Record 1 dataset 90 is just the character-set indicator (e.g. ESC % G for UTF-8).
        if (record, dataset) == (1, 90) {
            continue;
        }

        let name = iptc_dataset_name(record, dataset);
        let value = decode_iptc_text(val_bytes);
        findings.push(make_finding(
            start_id + findings.len(),
            "IPTC",
            &name,
            &value,
            location,
        ));
    }
}

fn iptc_dataset_name(record: u8, dataset: u8) -> String {
    match (record, dataset) {
        (2, 5) => "ObjectName".into(),
        (2, 15) => "Category".into(),
        (2, 25) => "Keywords".into(),
        (2, 40) => "SpecialInstructions".into(),
        (2, 55) => "DateCreated".into(),
        (2, 60) => "TimeCreated".into(),
        (2, 62) => "DigitalCreationDate".into(),
        (2, 63) => "DigitalCreationTime".into(),
        (2, 65) => "OriginatingProgram".into(),
        (2, 80) => "By-line".into(),
        (2, 85) => "By-lineTitle".into(),
        (2, 90) => "City".into(),
        (2, 92) => "Sub-location".into(),
        (2, 95) => "Province-State".into(),
        (2, 100) => "Country-PrimaryLocationCode".into(),
        (2, 101) => "Country-PrimaryLocationName".into(),
        (2, 103) => "OriginalTransmissionReference".into(),
        (2, 105) => "Headline".into(),
        (2, 110) => "Credit".into(),
        (2, 115) => "Source".into(),
        (2, 116) => "CopyrightNotice".into(),
        (2, 118) => "Contact".into(),
        (2, 120) => "Caption-Abstract".into(),
        (2, 122) => "Writer-Editor".into(),
        _ => format!("IPTC-{record}:{dataset}"),
    }
}

fn decode_iptc_text(bytes: &[u8]) -> String {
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

    #[test]
    fn parses_iptc_byline_and_city_as_high_risk() {
        // Build a minimal Photoshop 3.0 APP13 with 8BIM 0x0404 containing 2:80 (By-line) and 2:90 (City).
        let mut iptc = Vec::new();
        iptc.extend_from_slice(&[0x1C, 2, 80, 0x00, 11]);
        iptc.extend_from_slice(b"TEST_AUTHOR");
        iptc.extend_from_slice(&[0x1C, 2, 90, 0x00, 9]);
        iptc.extend_from_slice(b"Bengaluru");

        let mut app13 = Vec::from(PHOTOSHOP_HEADER);
        app13.extend_from_slice(b"8BIM");
        app13.extend_from_slice(&0x0404_u16.to_be_bytes());
        app13.extend_from_slice(&[0, 0]); // empty Pascal name + pad
        app13.extend_from_slice(&(iptc.len() as u32).to_be_bytes());
        app13.extend_from_slice(&iptc);
        if iptc.len() % 2 == 1 {
            app13.push(0);
        }

        let findings = parse_app13(&app13, "JPEG APP13 (IPTC)", 0);
        assert!(findings
            .iter()
            .any(|f| f.field == "By-line" && f.value == "TEST_AUTHOR" && f.risk == Risk::High));
        assert!(findings
            .iter()
            .any(|f| f.field == "City" && f.value == "Bengaluru" && f.risk == Risk::High));
    }
}
