//! Shared X-Ray helpers: SHA-256 fingerprinting, magic-byte hex preview,
//! and bounded plain-text preview sanitization.

use sha2::{Digest, Sha256};

use crate::limits::MAX_TEXT_PREVIEW_CHARS;
use crate::model::FileDetails;

/// Compute the lowercase hex SHA-256 digest of a byte slice.
pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

/// Format up to the first 16 bytes of a file as uppercase hex pairs (`25 50 44 46 ...`).
pub fn magic_hex(bytes: &[u8]) -> String {
    let head = bytes.get(..bytes.len().min(16)).unwrap_or(bytes);
    let mut out = String::with_capacity(head.len().saturating_mul(3));
    for (idx, &b) in head.iter().enumerate() {
        if idx > 0 {
            out.push(' ');
        }
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02X}");
    }
    out
}

/// Create a baseline `FileDetails` containing SHA-256 and magic-byte hex preview.
pub fn base_details(bytes: &[u8]) -> FileDetails {
    FileDetails {
        sha256: sha256_hex(bytes),
        magic_hex: magic_hex(bytes),
        summary: Vec::new(),
        contents: Vec::new(),
        structure: Vec::new(),
        text_preview: None,
        text_preview_note: None,
    }
}

/// Sanitize and cap extracted plain text for safe UI display.
/// Returns `(preview, was_truncated)`.
pub fn truncate_preview(raw: &str) -> (String, bool) {
    let mut out = String::new();
    let mut count = 0_usize;
    let mut truncated = false;

    for ch in raw.chars() {
        let safe = if ch == '\n' || ch == '\t' {
            ch
        } else if ch == '\r' {
            continue;
        } else if ch.is_control() {
            ' '
        } else {
            ch
        };
        if count >= MAX_TEXT_PREVIEW_CHARS {
            truncated = true;
            break;
        }
        out.push(safe);
        count += 1;
    }

    (out, truncated)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_matches_standard_vectors() {
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn magic_hex_caps_at_16_bytes() {
        assert_eq!(magic_hex(b"%PDF-1.7"), "25 50 44 46 2D 31 2E 37");
        let long = [0xAB_u8; 32];
        assert_eq!(magic_hex(&long).split(' ').count(), 16);
    }

    #[test]
    fn truncate_preview_respects_cap_and_strips_controls() {
        let (p, trunc) = truncate_preview("Hello\x00World\r\nLine2");
        assert!(!trunc);
        assert_eq!(p, "Hello World\nLine2");

        let huge = "a".repeat(MAX_TEXT_PREVIEW_CHARS + 50);
        let (p2, trunc2) = truncate_preview(&huge);
        assert!(trunc2);
        assert_eq!(p2.chars().count(), MAX_TEXT_PREVIEW_CHARS);
    }
}
