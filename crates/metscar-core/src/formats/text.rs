//! Plain text inspector and selective cleaner.
//!
//! - Reports emails, phone numbers (including Indian formats and E.164), and
//!   invisible or bidi control characters with 1-based line and column.
//! - Preserves `U+200C` (ZWNJ) and `U+200D` (ZWJ) by default so Kannada,
//!   other Indic scripts and emoji remain intact.
//! - Removes ONLY the findings explicitly approved in `CleanOptions.approved_ids`.
//! - Preserves original encoding (UTF-8, UTF-8 BOM, UTF-16 LE/BE BOM) and line endings.

use std::collections::HashSet;
use std::sync::OnceLock;

use regex::Regex;

use crate::details::{base_details, truncate_preview};
use crate::detect::{text_encoding, TextEncoding};
use crate::model::{
    CleanOptions, ContentSection, DetailItem, FileDetails, Finding, Risk, StructureAction,
    StructureNode,
};
use crate::risk::sanitize_value;

#[derive(Debug)]
pub struct TextInspect {
    pub findings: Vec<Finding>,
    pub warnings: Vec<String>,
    pub details: FileDetails,
}

#[derive(Debug)]
pub struct TextClean {
    pub bytes: Vec<u8>,
    pub warnings: Vec<String>,
    pub removed_count: usize,
}

#[derive(Debug, Clone)]
struct SpanFinding {
    start: usize,
    end: usize,
    finding: Finding,
}

pub fn inspect(bytes: &[u8], include_joiners: bool) -> Result<TextInspect, String> {
    let (enc, text) = decode_text(bytes)?;
    let spans = scan_text(&text, include_joiners)?;
    let findings: Vec<Finding> = spans.into_iter().map(|s| s.finding).collect();
    let details = build_text_details(bytes, enc, &text, &findings);
    Ok(TextInspect {
        findings,
        warnings: Vec::new(),
        details,
    })
}

fn build_text_details(
    bytes: &[u8],
    enc: TextEncoding,
    text: &str,
    findings: &[Finding],
) -> FileDetails {
    let mut details = base_details(bytes);
    let enc_label = match enc {
        TextEncoding::Utf8 => "UTF-8 (no BOM)",
        TextEncoding::Utf8Bom => "UTF-8 with BOM",
        TextEncoding::Utf16Le => "UTF-16 Little Endian (BOM)",
        TextEncoding::Utf16Be => "UTF-16 Big Endian (BOM)",
    };
    let crlf_count = text.matches("\r\n").count();
    let lf_only = text.matches('\n').count().saturating_sub(crlf_count);
    let eol_label = match (crlf_count > 0, lf_only > 0) {
        (true, true) => format!("Mixed ({crlf_count} CRLF, {lf_only} LF)"),
        (true, false) => format!("CRLF ({crlf_count} line break(s))"),
        (false, true) => format!("LF ({lf_only} line break(s))"),
        (false, false) => "None (single line)".into(),
    };
    let line_count = text.lines().count().max(usize::from(!text.is_empty()));
    let word_count = text.split_whitespace().count();
    let char_count = text.chars().count();
    let non_ascii = text.chars().filter(|c| !c.is_ascii()).count();
    let joiners = text
        .chars()
        .filter(|&c| c == '\u{200C}' || c == '\u{200D}')
        .count();

    details.summary = vec![
        DetailItem {
            label: "Encoding".into(),
            value: enc_label.into(),
        },
        DetailItem {
            label: "Line endings".into(),
            value: eol_label,
        },
        DetailItem {
            label: "Lines".into(),
            value: line_count.to_string(),
        },
        DetailItem {
            label: "Words".into(),
            value: word_count.to_string(),
        },
        DetailItem {
            label: "Characters".into(),
            value: char_count.to_string(),
        },
        DetailItem {
            label: "Non-ASCII Unicode chars".into(),
            value: non_ascii.to_string(),
        },
        DetailItem {
            label: "Joiners (U+200C / U+200D)".into(),
            value: format!("{joiners} (preserved by default)"),
        },
        DetailItem {
            label: "Flagged patterns".into(),
            value: findings.len().to_string(),
        },
    ];
    details.contents.push(ContentSection {
        title: "Character Breakdown".into(),
        items: vec![
            DetailItem {
                label: "ASCII characters".into(),
                value: char_count.saturating_sub(non_ascii).to_string(),
            },
            DetailItem {
                label: "Non-ASCII characters".into(),
                value: non_ascii.to_string(),
            },
            DetailItem {
                label: "ZWNJ / ZWJ joiners".into(),
                value: joiners.to_string(),
            },
        ],
    });
    details.structure = vec![
        StructureNode {
            kind: "Encoding".into(),
            name: enc_label.into(),
            offset: Some(0),
            size: bytes.len() as u64,
            detail: "Original encoding and BOM preserved byte-for-byte".into(),
            action: StructureAction::Kept,
        },
        StructureNode {
            kind: "Body".into(),
            name: format!("{line_count} line(s), {word_count} word(s)"),
            offset: None,
            size: text.len() as u64,
            detail: format!(
                "{} flagged finding(s) available for selective removal",
                findings.len()
            ),
            action: if findings.is_empty() {
                StructureAction::Kept
            } else {
                StructureAction::Info
            },
        },
    ];

    let (preview, truncated) = truncate_preview(text);
    if !preview.is_empty() {
        details.text_preview = Some(preview);
        if truncated {
            details.text_preview_note = Some("Preview truncated to 4,000 characters.".into());
        }
    }
    details
}

pub fn clean(bytes: &[u8], options: &CleanOptions) -> Result<TextClean, String> {
    let (enc, text) = decode_text(bytes)?;
    let spans = scan_text(&text, options.remove_joiners)?;

    let approved: HashSet<&str> = options.approved_ids.iter().map(String::as_str).collect();
    let mut to_remove: Vec<(usize, usize)> = spans
        .iter()
        .filter(|s| approved.contains(s.finding.id.as_str()))
        .map(|s| (s.start, s.end))
        .collect();

    let mut warnings = Vec::new();
    if to_remove.is_empty() {
        if !spans.is_empty() {
            warnings.push(
                "No findings were ticked for removal; the cleaned copy keeps the original text unchanged.".into(),
            );
        }
        return Ok(TextClean {
            bytes: encode_text(enc, &text),
            warnings,
            removed_count: 0,
        });
    }

    // Merge overlapping/adjacent ranges so splicing never crosses a UTF-8 char boundary.
    to_remove.sort_by_key(|&(start, end)| (start, end));
    let mut merged: Vec<(usize, usize)> = Vec::with_capacity(to_remove.len());
    for (start, end) in to_remove {
        if let Some(last) = merged.last_mut() {
            if start <= last.1 {
                if end > last.1 {
                    last.1 = end;
                }
                continue;
            }
        }
        merged.push((start, end));
    }

    let removed_count = merged.len();
    let mut out = String::with_capacity(text.len());
    let mut cursor = 0_usize;
    for (start, end) in merged {
        if let Some(prefix) = text.get(cursor..start) {
            out.push_str(prefix);
        }
        cursor = end;
    }
    if let Some(tail) = text.get(cursor..) {
        out.push_str(tail);
    }

    Ok(TextClean {
        bytes: encode_text(enc, &out),
        warnings,
        removed_count,
    })
}

fn scan_text(text: &str, include_joiners: bool) -> Result<Vec<SpanFinding>, String> {
    let line_starts = build_line_starts(text);
    let mut spans = Vec::new();

    // 1. Emails
    let email_re = email_regex()?;
    for m in email_re.find_iter(text) {
        let (line, col) = line_col(text, &line_starts, m.start());
        spans.push(SpanFinding {
            start: m.start(),
            end: m.end(),
            finding: Finding {
                id: format!("txt-email-{}-{}", m.start(), m.end()),
                category: "Contact".into(),
                field: "Email address".into(),
                value: sanitize_value(m.as_str()),
                risk: Risk::High,
                removable: true,
                location: format!("Line {line}, column {col}"),
                explanation: "Personal or work email address found in the text.".into(),
            },
        });
    }

    // 2. Phone numbers (Indian formats + international E.164)
    let phone_re = phone_regex()?;
    for m in phone_re.find_iter(text) {
        if !valid_phone_boundaries(text, m.start(), m.end()) {
            continue;
        }
        let matched = m.as_str();
        if !valid_phone_digits(matched) {
            continue;
        }
        // Avoid double-reporting digits inside an already matched email.
        if spans.iter().any(|s| m.start() < s.end && m.end() > s.start) {
            continue;
        }
        let (line, col) = line_col(text, &line_starts, m.start());
        spans.push(SpanFinding {
            start: m.start(),
            end: m.end(),
            finding: Finding {
                id: format!("txt-phone-{}-{}", m.start(), m.end()),
                category: "Contact".into(),
                field: "Phone number".into(),
                value: sanitize_value(matched),
                risk: Risk::High,
                removable: true,
                location: format!("Line {line}, column {col}"),
                explanation: "Phone number found in the text that could identify or contact you."
                    .into(),
            },
        });
    }

    // 3. Invisible and bidi control characters
    for (byte_idx, ch) in text.char_indices() {
        let Some((label, risk, explanation)) = classify_hidden_char(ch, include_joiners) else {
            continue;
        };
        let end = byte_idx + ch.len_utf8();
        let (line, col) = line_col(text, &line_starts, byte_idx);
        let code_point = format!("U+{:04X}", ch as u32);
        spans.push(SpanFinding {
            start: byte_idx,
            end,
            finding: Finding {
                id: format!("txt-char-{byte_idx}-{end}"),
                category: "Hidden characters".into(),
                field: format!("{label} ({code_point})"),
                value: code_point,
                risk,
                removable: true,
                location: format!("Line {line}, column {col}"),
                explanation: explanation.into(),
            },
        });
    }

    // Sort highest risk first, then document order (byte start).
    spans.sort_by(|a, b| {
        a.finding
            .risk
            .cmp(&b.finding.risk)
            .then_with(|| a.start.cmp(&b.start))
            .then_with(|| a.end.cmp(&b.end))
    });

    Ok(spans)
}

fn classify_hidden_char(
    ch: char,
    include_joiners: bool,
) -> Option<(&'static str, Risk, &'static str)> {
    let cp = ch as u32;
    match cp {
        // Bidi overrides & isolates (can disguise displayed text order)
        0x202A..=0x202E | 0x2066..=0x2069 => Some((
            "Bidi override/isolate character",
            Risk::High,
            "Bidirectional control character that can reorder how text looks on screen.",
        )),
        0x200E | 0x200F | 0x061C => Some((
            "Bidi direction mark",
            Risk::Medium,
            "Invisible text-direction mark that is rarely needed in plain text.",
        )),
        // Zero-width / invisible characters (commonly used for invisible watermarking)
        0x200B => Some((
            "Zero-width space",
            Risk::Medium,
            "Invisible space character that can be used for hidden text watermarks.",
        )),
        0x2060 => Some((
            "Word joiner",
            Risk::Medium,
            "Invisible no-break character that is hidden in normal text views.",
        )),
        0xFEFF => Some((
            "Interior zero-width no-break space",
            Risk::Medium,
            "Hidden BOM/ZWNBSP character appearing inside the text body.",
        )),
        0x00AD => Some((
            "Soft hyphen",
            Risk::Medium,
            "Invisible hyphenation hint that can be used to fingerprint copied text.",
        )),
        0x2061..=0x2064 | 0x180E => Some((
            "Invisible formatting character",
            Risk::Medium,
            "Invisible Unicode formatting character hidden in normal text views.",
        )),
        0xE0000..=0xE007F => Some((
            "Unicode tag character",
            Risk::High,
            "Invisible Unicode tag character often used to hide watermarks or secret metadata in text.",
        )),
        // ZWNJ / ZWJ: preserved by default for Kannada, Indic scripts and emoji.
        0x200C if include_joiners => Some((
            "Zero-width non-joiner (ZWNJ)",
            Risk::Low,
            "Joiner control needed by Kannada, other Indic scripts and some emoji; only remove if unintended.",
        )),
        0x200D if include_joiners => Some((
            "Zero-width joiner (ZWJ)",
            Risk::Low,
            "Joiner control needed by Kannada, other Indic scripts and emoji sequences; only remove if unintended.",
        )),
        _ => None,
    }
}

fn email_regex() -> Result<&'static Regex, String> {
    static RE: OnceLock<Result<Regex, String>> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)\b[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,24}\b")
            .map_err(|e| format!("Failed compiling email regex: {e}"))
    })
    .as_ref()
    .map_err(Clone::clone)
}

fn phone_regex() -> Result<&'static Regex, String> {
    static RE: OnceLock<Result<Regex, String>> = OnceLock::new();
    RE.get_or_init(|| {
        // Branch 1: Indian mobile with +91 or 0 prefix
        // Branch 2: Standalone 10-digit Indian mobile starting with 6-9 (optional space/hyphen)
        // Branch 3: International E.164 with '+' prefix
        Regex::new(
            r"(?:\+91[\s\-]?|0)[6-9]\d{4}[\s\-]?\d{5}|[6-9]\d{4}[\s\-]?\d{5}|\+[1-9]\d{0,2}[\s.\-]?(?:\(\d{1,4}\)[\s.\-]?)?\d{2,5}[\s.\-]?\d{2,5}(?:[\s.\-]?\d{2,5})?",
        )
        .map_err(|e| format!("Failed compiling phone regex: {e}"))
    })
    .as_ref()
    .map_err(Clone::clone)
}

fn valid_phone_boundaries(text: &str, start: usize, end: usize) -> bool {
    let before_ok = text
        .get(..start)
        .and_then(|s| s.chars().next_back())
        .is_none_or(|c| !c.is_ascii_alphanumeric() && c != '.' && c != '_' && c != '+');
    let after_ok = text
        .get(end..)
        .and_then(|s| s.chars().next())
        .is_none_or(|c| !c.is_ascii_alphanumeric() && c != '.' && c != '_');
    before_ok && after_ok
}

fn valid_phone_digits(matched: &str) -> bool {
    let digits = matched.chars().filter(char::is_ascii_digit).count();
    if matched.starts_with('+') {
        (8..=15).contains(&digits)
    } else if matched.starts_with('0') {
        digits == 11
    } else {
        digits == 10
    }
}

fn decode_text(bytes: &[u8]) -> Result<(TextEncoding, String), String> {
    let Some(enc) = text_encoding(bytes) else {
        return Err("Unsupported or binary text encoding.".into());
    };
    let text = match enc {
        TextEncoding::Utf8 => std::str::from_utf8(bytes)
            .map(str::to_owned)
            .map_err(|e| format!("Invalid UTF-8 text: {e}"))?,
        TextEncoding::Utf8Bom => {
            let body = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
            std::str::from_utf8(body)
                .map(str::to_owned)
                .map_err(|e| format!("Invalid UTF-8 text: {e}"))?
        }
        TextEncoding::Utf16Le => {
            let body = bytes.strip_prefix(&[0xFF, 0xFE]).unwrap_or(bytes);
            decode_utf16(body, true)?
        }
        TextEncoding::Utf16Be => {
            let body = bytes.strip_prefix(&[0xFE, 0xFF]).unwrap_or(bytes);
            decode_utf16(body, false)?
        }
    };
    Ok((enc, text))
}

fn decode_utf16(body: &[u8], little_endian: bool) -> Result<String, String> {
    let (pairs, rem) = body.as_chunks::<2>();
    if !rem.is_empty() {
        return Err("Truncated UTF-16 byte sequence.".into());
    }
    let units = pairs.iter().map(|&[a, b]| {
        if little_endian {
            u16::from_le_bytes([a, b])
        } else {
            u16::from_be_bytes([a, b])
        }
    });
    let mut out = String::with_capacity(pairs.len());
    for res in char::decode_utf16(units) {
        let ch = res.map_err(|e| format!("Invalid UTF-16 surrogate: {e}"))?;
        out.push(ch);
    }
    Ok(out)
}

fn encode_text(enc: TextEncoding, text: &str) -> Vec<u8> {
    match enc {
        TextEncoding::Utf8 => text.as_bytes().to_vec(),
        TextEncoding::Utf8Bom => {
            let mut out = Vec::with_capacity(3 + text.len());
            out.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
            out.extend_from_slice(text.as_bytes());
            out
        }
        TextEncoding::Utf16Le => {
            let mut out = Vec::with_capacity(2 + text.len() * 2);
            out.extend_from_slice(&[0xFF, 0xFE]);
            for u in text.encode_utf16() {
                out.extend_from_slice(&u.to_le_bytes());
            }
            out
        }
        TextEncoding::Utf16Be => {
            let mut out = Vec::with_capacity(2 + text.len() * 2);
            out.extend_from_slice(&[0xFE, 0xFF]);
            for u in text.encode_utf16() {
                out.extend_from_slice(&u.to_be_bytes());
            }
            out
        }
    }
}

fn build_line_starts(text: &str) -> Vec<usize> {
    let mut starts = vec![0_usize];
    for (idx, b) in text.bytes().enumerate() {
        if b == b'\n' {
            starts.push(idx + 1);
        }
    }
    starts
}

fn line_col(text: &str, line_starts: &[usize], byte_pos: usize) -> (usize, usize) {
    let line_idx = line_starts
        .partition_point(|&s| s <= byte_pos)
        .saturating_sub(1);
    let line_start = line_starts.get(line_idx).copied().unwrap_or(0);
    let col = text
        .get(line_start..byte_pos)
        .map_or(1, |slice| slice.chars().count() + 1);
    (line_idx + 1, col)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_emails_indian_phones_and_invisible_chars_with_line_and_column() {
        let sample = "Line 1: alice@example.com\r\nCall +91 98765 43210 or 9876543210\r\nHidden\u{200B}word\u{202E}end\r\n";
        let ins = inspect(sample.as_bytes(), false);
        assert!(ins.is_ok());
        if let Ok(r) = ins {
            assert!(r.findings.iter().any(|f| f.field == "Email address"
                && f.value == "alice@example.com"
                && f.location == "Line 1, column 9"));
            assert!(r.findings.iter().any(|f| f.field == "Phone number"
                && f.value == "+91 98765 43210"
                && f.location == "Line 2, column 6"));
            assert!(r.findings.iter().any(|f| f.field == "Phone number"
                && f.value == "9876543210"
                && f.location == "Line 2, column 25"));
            assert!(r
                .findings
                .iter()
                .any(|f| f.value == "U+200B" && f.location == "Line 3, column 7"));
            assert!(r.findings.iter().any(|f| f.value == "U+202E"
                && f.risk == Risk::High
                && f.location == "Line 3, column 12"));
        }
    }

    #[test]
    fn preserves_kannada_zwj_zwnj_by_default_and_byte_exact_utf16_bom() {
        // Kannada text with U+200C and U+200D + emoji ZWJ sequence + CRLF
        let kannada = "ಕನ್ನಡ\u{200D}ಪಠ್ಯ\u{200C} test 👩\u{200D}💻\r\n";
        let ins = inspect(kannada.as_bytes(), false);
        assert!(ins.is_ok());
        if let Ok(r) = ins {
            assert!(
                r.findings.is_empty(),
                "joiners must not be flagged by default: {:?}",
                r.findings
            );
        }

        // Opt-in remove_joiners reports them
        let opt_in = inspect(kannada.as_bytes(), true);
        assert!(opt_in.is_ok_and(|r| r.findings.len() == 3));

        // UTF-16 LE BOM round-trip stays byte-for-byte identical when nothing removed
        let mut utf16 = vec![0xFF, 0xFE];
        for u in kannada.encode_utf16() {
            utf16.extend_from_slice(&u.to_le_bytes());
        }
        let cleaned = clean(&utf16, &CleanOptions::default());
        assert!(cleaned.is_ok());
        if let Ok(c) = cleaned {
            assert_eq!(c.bytes, utf16);
        }
    }

    #[test]
    fn removes_only_approved_ids_and_preserves_crlf() {
        let sample = "Email: a@b.co\r\nPhone: 9876543210\r\n";
        let ins = inspect(sample.as_bytes(), false);
        assert!(ins.is_ok());
        if let Ok(r) = ins {
            let email_id = r
                .findings
                .iter()
                .find(|f| f.field == "Email address")
                .map(|f| f.id.clone())
                .unwrap_or_default();
            let opts = CleanOptions {
                approved_ids: vec![email_id],
                remove_joiners: false,
                ..CleanOptions::default()
            };
            let cleaned = clean(sample.as_bytes(), &opts);
            assert!(cleaned.is_ok());
            if let Ok(c) = cleaned {
                assert_eq!(
                    String::from_utf8_lossy(&c.bytes),
                    "Email: \r\nPhone: 9876543210\r\n"
                );
            }
        }
    }
}
