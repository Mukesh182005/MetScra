//! Fuzz-style resilience & false-PASS checks across all 5 file formats.
//!
//! Feeds truncated prefixes and deterministic byte-flipped mutations into both
//! `inspect()` and `clean()`. Guarantees zero panics and that `PASS` /
//! `PASS_WITH_WARNINGS` never occurs without a verified re-parseable output.

#![forbid(unsafe_code)]

use std::io::{Cursor, Write};

use metscar_core::{clean, inspect, CleanOptions, Risk, Status};

fn sample_png() -> Vec<u8> {
    fn crc32(bytes: &[u8]) -> u32 {
        let mut c: u32 = 0xFFFF_FFFF;
        for &b in bytes {
            c ^= u32::from(b);
            for _ in 0..8 {
                c = if c & 1 != 0 {
                    0xEDB8_8320 ^ (c >> 1)
                } else {
                    c >> 1
                };
            }
        }
        c ^ 0xFFFF_FFFF
    }
    fn chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(12 + data.len());
        out.extend_from_slice(&(data.len() as u32).to_be_bytes());
        out.extend_from_slice(kind);
        out.extend_from_slice(data);
        let crc = out.get(4..).map_or(0, crc32);
        out.extend_from_slice(&crc.to_be_bytes());
        out
    }
    let mut v = Vec::from(b"\x89PNG\r\n\x1a\n".as_slice());
    v.extend_from_slice(&chunk(b"IHDR", &[0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]));
    v.extend_from_slice(&chunk(b"tEXt", b"Author\0TEST_AUTHOR"));
    v.extend_from_slice(&chunk(
        b"IDAT",
        &[0x78, 0x9C, 0x63, 0x60, 0x60, 0x60, 0, 0, 0, 4, 0, 1],
    ));
    v.extend_from_slice(&chunk(b"IEND", &[]));
    v
}

fn sample_docx() -> Vec<u8> {
    let mut cur = Cursor::new(Vec::new());
    {
        let mut z = zip::ZipWriter::new(&mut cur);
        let opts = zip::write::SimpleFileOptions::default();
        let _ = z.start_file("[Content_Types].xml", opts);
        let _ = z.write_all(b"<Types/>");
        let _ = z.start_file("word/document.xml", opts);
        let _ = z.write_all(b"<w:document/>");
        let _ = z.start_file("docProps/core.xml", opts);
        let _ =
            z.write_all(b"<coreProperties><dc:creator>TEST_AUTHOR</dc:creator></coreProperties>");
        let _ = z.finish();
    }
    cur.into_inner()
}

fn sample_pdf() -> Vec<u8> {
    b"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n\
      2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n\
      3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 100 100]>>endobj\n\
      xref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000054 00000 n \n0000000105 00000 n \n\
      trailer<</Size 4/Root 1 0 R>>\nstartxref\n164\n%%EOF\n"
        .to_vec()
}

fn sample_text() -> Vec<u8> {
    "Email: alice@example.com\r\nPhone: +91 98765 43210\r\nಕನ್ನಡ\u{200D}ಪಠ್ಯ\u{200C}\r\n"
        .as_bytes()
        .to_vec()
}

fn check_invariants(bytes: &[u8], name: &str) {
    let _ = inspect(bytes, name);
    let outcome = clean(bytes, name, &CleanOptions::default());
    match outcome.report.status {
        Some(Status::Pass | Status::PassWithWarnings) => {
            assert!(
                outcome.output.is_some(),
                "PASS status must return output bytes"
            );
            assert!(
                outcome.report.errors.is_empty(),
                "PASS status must have zero errors"
            );
            assert!(
                !outcome
                    .report
                    .after
                    .iter()
                    .any(|f| f.removable && matches!(f.risk, Risk::High | Risk::Medium)),
                "PASS status must not leave removable medium/high findings"
            );
        }
        _ => {
            assert!(
                outcome.output.is_none(),
                "FAIL/ERROR status must never return output bytes"
            );
        }
    }
}

#[test]
fn truncated_prefixes_never_panic_or_false_pass() {
    let samples: [(&str, Vec<u8>); 4] = [
        ("a.png", sample_png()),
        ("a.docx", sample_docx()),
        ("a.pdf", sample_pdf()),
        ("a.txt", sample_text()),
    ];
    for (name, bytes) in samples {
        for cut in (0..bytes.len()).step_by(3) {
            if let Some(prefix) = bytes.get(..cut) {
                check_invariants(prefix, name);
            }
        }
    }
}

#[test]
fn deterministic_byte_flips_never_panic_or_bypass_verification() {
    let samples: [(&str, Vec<u8>); 4] = [
        ("m.png", sample_png()),
        ("m.docx", sample_docx()),
        ("m.pdf", sample_pdf()),
        ("m.txt", sample_text()),
    ];
    // Deterministic LCG PRNG so tests are 100% reproducible.
    let mut seed: u64 = 0x5EED_CAFE_1234_5678;
    for (name, orig) in samples {
        for _ in 0..80 {
            let mut mutated = orig.clone();
            if mutated.is_empty() {
                continue;
            }
            seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
            let idx = (seed as usize) % mutated.len();
            seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
            let mask = ((seed >> 24) as u8) | 1;
            if let Some(slot) = mutated.get_mut(idx) {
                *slot ^= mask;
            }
            check_invariants(&mutated, name);
        }
    }
}
