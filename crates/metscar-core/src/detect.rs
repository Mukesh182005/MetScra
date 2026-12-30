//! Work out the real file type from the bytes. The file name is only used to
//! warn when the extension does not match the content.

use std::io::Cursor;

use crate::limits::{MAX_FILE_BYTES, MAX_ZIP_ENTRIES, PDF_HEADER_SEARCH};
use crate::model::FileType;

const JPEG_MAGIC: &[u8] = &[0xFF, 0xD8, 0xFF];
const PNG_MAGIC: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
const ZIP_MAGIC: &[u8] = b"PK\x03\x04";
const PDF_MAGIC: &[u8] = b"%PDF-";
const BINARY_PRECHECK_BYTES: usize = 8 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DetectError {
    Empty,
    TooLarge { size: u64 },
    Unsupported(String),
}

impl std::fmt::Display for DetectError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            DetectError::Empty => write!(f, "The file is empty."),
            DetectError::TooLarge { size } => write!(
                f,
                "The file is {:.1} MB. MetScar accepts files up to {} MB.",
                *size as f64 / 1_048_576.0,
                MAX_FILE_BYTES / 1_048_576
            ),
            DetectError::Unsupported(why) => write!(f, "Unsupported file: {why}"),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Detection {
    pub file_type: FileType,
    pub warnings: Vec<String>,
}

/// Text encodings MetScar can read and write back unchanged.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextEncoding {
    Utf8,
    Utf8Bom,
    Utf16Le,
    Utf16Be,
}

pub fn detect(bytes: &[u8], file_name: &str) -> Result<Detection, DetectError> {
    let size = bytes.len() as u64;
    if size == 0 {
        return Err(DetectError::Empty);
    }
    if size > MAX_FILE_BYTES {
        return Err(DetectError::TooLarge { size });
    }

    let file_type = sniff(bytes)?;
    let mut warnings = Vec::new();
    if let Some(expected) = type_from_extension(file_name) {
        if expected != file_type {
            warnings.push(format!(
                "The name says {} but the content is a {}. MetScar trusts the content.",
                expected.label(),
                file_type.label()
            ));
        }
    }
    Ok(Detection {
        file_type,
        warnings,
    })
}

fn sniff(bytes: &[u8]) -> Result<FileType, DetectError> {
    if bytes.starts_with(JPEG_MAGIC) {
        return Ok(FileType::Jpeg);
    }
    if bytes.starts_with(PNG_MAGIC) {
        return Ok(FileType::Png);
    }
    if bytes.starts_with(b"fLaC") {
        return Ok(FileType::Flac);
    }
    if bytes.starts_with(b"OggS") {
        return Ok(FileType::Ogg);
    }
    if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WAVE") {
        return Ok(FileType::Wav);
    }
    if bytes.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]) {
        return Ok(FileType::Webm);
    }
    if bytes.len() >= 12 && bytes.get(4..8) == Some(b"ftyp") {
        if let Some(brand) = bytes.get(8..12) {
            if matches!(brand, b"M4A " | b"M4B " | b"M4P ") {
                return Ok(FileType::M4a);
            }
            return Ok(FileType::Mp4);
        }
    }
    if bytes.starts_with(b"ID3") {
        return Ok(FileType::Mp3);
    }
    // Check UTF-16 BOM text BEFORE raw MPEG sync because UTF-16 LE BOM (0xFF 0xFE)
    // shares the top 11 sync bits with an MPEG frame header!
    if (bytes.starts_with(&[0xFF, 0xFE]) || bytes.starts_with(&[0xFE, 0xFF]))
        && text_encoding(bytes).is_some()
    {
        return Ok(FileType::Text);
    }
    if is_mpeg_audio_sync(bytes) {
        return Ok(FileType::Mp3);
    }
    let head = bytes
        .get(..bytes.len().min(PDF_HEADER_SEARCH))
        .unwrap_or(bytes);
    if find(head, PDF_MAGIC).is_some() {
        return Ok(FileType::Pdf);
    }
    if bytes.starts_with(ZIP_MAGIC) {
        return if is_docx(bytes)? {
            Ok(FileType::Docx)
        } else {
            Err(DetectError::Unsupported(
                "this is a ZIP archive but not a Word (DOCX) document.".into(),
            ))
        };
    }
    if text_encoding(bytes).is_some() {
        return Ok(FileType::Text);
    }
    Err(DetectError::Unsupported(
        "the content does not match JPEG, PNG, PDF, DOCX, audio, video or text.".into(),
    ))
}

fn is_mpeg_audio_sync(bytes: &[u8]) -> bool {
    let Some(&[b0, b1, b2, _]) = bytes.get(..4).and_then(|s| s.as_array::<4>()) else {
        return false;
    };
    let sync = b0 == 0xFF && (b1 & 0xE0) == 0xE0;
    let valid_version = (b1 & 0x18) != 0x08;
    let valid_layer = (b1 & 0x06) != 0x00;
    let valid_bitrate = (b2 & 0xF0) != 0xF0;
    let valid_rate = (b2 & 0x0C) != 0x0C;
    sync && valid_version && valid_layer && valid_bitrate && valid_rate
}

/// A DOCX is a zip that contains both `[Content_Types].xml` and `word/document.xml`.
fn is_docx(bytes: &[u8]) -> Result<bool, DetectError> {
    let archive = zip::ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| DetectError::Unsupported(format!("the ZIP structure is broken ({e}).")))?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err(DetectError::Unsupported(format!(
            "the archive has more than {MAX_ZIP_ENTRIES} entries."
        )));
    }
    let mut has_types = false;
    let mut has_document = false;
    for name in archive.file_names() {
        let name = name.map_err(|e| {
            DetectError::Unsupported(format!("the ZIP has an unreadable entry name ({e})."))
        })?;
        match name.as_ref() {
            "[Content_Types].xml" => has_types = true,
            "word/document.xml" => has_document = true,
            _ => {}
        }
    }
    Ok(has_types && has_document)
}

/// Returns the encoding if the bytes are text MetScar can round-trip.
pub fn text_encoding(bytes: &[u8]) -> Option<TextEncoding> {
    if let Some(rest) = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]) {
        return valid_utf8_text(rest).then_some(TextEncoding::Utf8Bom);
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        return valid_utf16(rest, true).then_some(TextEncoding::Utf16Le);
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        return valid_utf16(rest, false).then_some(TextEncoding::Utf16Be);
    }
    valid_utf8_text(bytes).then_some(TextEncoding::Utf8)
}

/// Fast bounded pre-check over the first 8 KiB for non-UTF-16 buffers.
/// In UTF-8, bytes `< 0x20` can only represent ASCII C0 control characters
/// (never multi-byte sequences), so spotting a NUL or disallowed C0 control
/// byte in the prefix rejects large unknown binary blobs without scanning
/// the entire buffer.
fn has_binary_control_in_prefix(bytes: &[u8]) -> bool {
    let prefix = bytes
        .get(..bytes.len().min(BINARY_PRECHECK_BYTES))
        .unwrap_or(bytes);
    prefix.iter().any(|&b| is_binary_control_byte(b))
}

#[inline]
fn is_binary_control_byte(b: u8) -> bool {
    b < 0x20 && !matches!(b, b'\t' | b'\n' | b'\r' | 0x0C)
}

fn valid_utf8_text(bytes: &[u8]) -> bool {
    if has_binary_control_in_prefix(bytes) {
        return false;
    }
    if std::str::from_utf8(bytes).is_err() {
        return false;
    }
    !bytes
        .get(BINARY_PRECHECK_BYTES..)
        .unwrap_or(&[])
        .iter()
        .any(|&b| is_binary_control_byte(b))
}

fn valid_utf16(bytes: &[u8], little_endian: bool) -> bool {
    let (pairs, rem) = bytes.as_chunks::<2>();
    if !rem.is_empty() {
        return false;
    }
    let units = pairs.iter().map(|&[a, b]| {
        if little_endian {
            u16::from_le_bytes([a, b])
        } else {
            u16::from_be_bytes([a, b])
        }
    });
    let mut ok = true;
    for c in char::decode_utf16(units) {
        match c {
            Ok(ch) if !is_binary_control(ch) => {}
            _ => {
                ok = false;
                break;
            }
        }
    }
    ok
}

/// NUL and other C0 controls (except tab, LF, CR, form feed) mean "binary".
fn is_binary_control(c: char) -> bool {
    (c as u32) < 0x20 && !matches!(c, '\t' | '\n' | '\r' | '\x0C')
}

fn type_from_extension(file_name: &str) -> Option<FileType> {
    let ext = file_name.rsplit_once('.')?.1.to_ascii_lowercase();
    match ext.as_str() {
        "jpg" | "jpeg" | "jpe" | "jfif" => Some(FileType::Jpeg),
        "png" => Some(FileType::Png),
        "pdf" => Some(FileType::Pdf),
        "docx" => Some(FileType::Docx),
        "txt" | "text" | "md" | "csv" | "log" => Some(FileType::Text),
        "mp3" => Some(FileType::Mp3),
        "m4a" | "m4b" | "m4p" => Some(FileType::M4a),
        "wav" | "wave" => Some(FileType::Wav),
        "flac" => Some(FileType::Flac),
        "ogg" | "oga" | "opus" => Some(FileType::Ogg),
        "mp4" | "mov" | "m4v" | "3gp" => Some(FileType::Mp4),
        "webm" | "mkv" => Some(FileType::Webm),
        _ => None,
    }
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn docx_bytes(with_document: bool) -> Vec<u8> {
        let mut buf = Cursor::new(Vec::new());
        {
            let mut z = zip::ZipWriter::new(&mut buf);
            let opts = zip::write::SimpleFileOptions::default();
            z.start_file("[Content_Types].xml", opts).ok();
            z.write_all(b"<Types/>").ok();
            if with_document {
                z.start_file("word/document.xml", opts).ok();
                z.write_all(b"<w:document/>").ok();
            }
            z.finish().ok();
        }
        buf.into_inner()
    }

    fn kind(bytes: &[u8], name: &str) -> Result<FileType, DetectError> {
        detect(bytes, name).map(|d| d.file_type)
    }

    #[test]
    fn detects_each_supported_type() {
        assert_eq!(
            kind(&[0xFF, 0xD8, 0xFF, 0xE0, 0, 0], "a.jpg"),
            Ok(FileType::Jpeg)
        );
        assert_eq!(kind(PNG_MAGIC, "a.png"), Ok(FileType::Png));
        assert_eq!(kind(b"%PDF-1.7\n", "a.pdf"), Ok(FileType::Pdf));
        assert_eq!(kind(&docx_bytes(true), "a.docx"), Ok(FileType::Docx));
        assert_eq!(
            kind("hello ಕನ್ನಡ\r\n".as_bytes(), "a.txt"),
            Ok(FileType::Text)
        );
    }

    #[test]
    fn pdf_header_may_follow_junk_bytes() {
        let mut b = vec![b' '; 100];
        b.extend_from_slice(b"%PDF-1.4");
        assert_eq!(kind(&b, "x.pdf"), Ok(FileType::Pdf));
    }

    #[test]
    fn renamed_file_is_detected_by_content_and_warned() {
        let d = detect(b"%PDF-1.7\n", "photo.jpg");
        let d = d.as_ref().map_err(|e| e.to_string());
        assert_eq!(d.map(|d| d.file_type), Ok(FileType::Pdf));
        let warned = detect(b"%PDF-1.7\n", "photo.jpg").map(|d| d.warnings.len());
        assert_eq!(warned, Ok(1));
    }

    #[test]
    fn matching_extension_gives_no_warning() {
        assert_eq!(
            detect(b"%PDF-1.7", "doc.PDF").map(|d| d.warnings.len()),
            Ok(0)
        );
    }

    #[test]
    fn plain_zip_is_not_docx() {
        assert!(matches!(
            kind(&docx_bytes(false), "a.docx"),
            Err(DetectError::Unsupported(_))
        ));
    }

    #[test]
    fn broken_zip_is_unsupported_not_a_panic() {
        assert!(matches!(
            kind(b"PK\x03\x04garbage", "a.docx"),
            Err(DetectError::Unsupported(_))
        ));
    }

    #[test]
    fn empty_and_oversized_are_rejected() {
        assert_eq!(kind(b"", "a.txt"), Err(DetectError::Empty));
        let big = vec![b'a'; (MAX_FILE_BYTES + 1) as usize];
        assert!(matches!(
            kind(&big, "a.txt"),
            Err(DetectError::TooLarge { .. })
        ));
    }

    #[test]
    fn binary_is_unsupported() {
        let err = detect(&[0, 1, 2, 3, 0xFE], "a.bin");
        assert_eq!(
            err.as_ref().err().map(ToString::to_string).as_deref(),
            Some(
                "Unsupported file: the content does not match JPEG, PNG, PDF, DOCX, audio, video or text."
            )
        );
        assert!(matches!(
            kind(b"abc\0def", "a.txt"),
            Err(DetectError::Unsupported(_))
        ));
    }

    #[test]
    fn binary_precheck_rejects_large_unknown_binary_and_preserves_valid_large_and_utf16_text() {
        // Large unknown binary with early NUL (inside 8 KiB pre-check window)
        let mut early_nul = vec![b'A'; 64 * 1024];
        if let Some(b) = early_nul.get_mut(128) {
            *b = 0x00;
        }
        assert!(matches!(
            kind(&early_nul, "blob.bin"),
            Err(DetectError::Unsupported(_))
        ));

        // Large unknown binary with NUL AFTER 8 KiB pre-check window must still be rejected
        let mut late_nul = vec![b'A'; 64 * 1024];
        if let Some(b) = late_nul.get_mut(20 * 1024) {
            *b = 0x00;
        }
        assert!(matches!(
            kind(&late_nul, "late.bin"),
            Err(DetectError::Unsupported(_))
        ));

        // Large valid UTF-8 text (> 8 KiB) containing allowed whitespace controls and Unicode
        let chunk = "Line\twith\ttabs, form-feed\x0C, punctuation! ಕನ್ನಡ\u{200D}ಪಠ್ಯ\r\n";
        let large_text = chunk.repeat(400);
        assert!(large_text.len() > BINARY_PRECHECK_BYTES);
        assert_eq!(kind(large_text.as_bytes(), "large.txt"), Ok(FileType::Text));

        // Large valid UTF-8 BOM text (> 8 KiB)
        let mut large_bom = b"\xEF\xBB\xBF".to_vec();
        large_bom.extend_from_slice(large_text.as_bytes());
        assert_eq!(kind(&large_bom, "bom.txt"), Ok(FileType::Text));
        assert_eq!(text_encoding(&large_bom), Some(TextEncoding::Utf8Bom));

        // Large UTF-16 LE BOM and UTF-16 BE BOM text (> 8 KiB) still detected cleanly
        let mut utf16_le = vec![0xFF, 0xFE];
        let mut utf16_be = vec![0xFE, 0xFF];
        for ch in "Hello\tWorld\r\n".repeat(1000).encode_utf16() {
            utf16_le.extend_from_slice(&ch.to_le_bytes());
            utf16_be.extend_from_slice(&ch.to_be_bytes());
        }
        assert!(utf16_le.len() > BINARY_PRECHECK_BYTES);
        assert_eq!(kind(&utf16_le, "le.txt"), Ok(FileType::Text));
        assert_eq!(text_encoding(&utf16_le), Some(TextEncoding::Utf16Le));
        assert_eq!(kind(&utf16_be, "be.txt"), Ok(FileType::Text));
        assert_eq!(text_encoding(&utf16_be), Some(TextEncoding::Utf16Be));

        // Truncated binary headers must return Unsupported cleanly without panicking
        for truncated in [
            &[0x89, b'P', b'N', b'G'][..],
            &[0xFF, 0xD8][..],
            &b"RIFF\x04\x00"[..],
            &[0x1A, 0x45][..],
            &[0xFF, 0xFE, 0x00][..], // odd-length truncated UTF-16 LE
        ] {
            assert!(matches!(
                kind(truncated, "truncated.bin"),
                Err(DetectError::Unsupported(_))
            ));
        }
    }

    #[test]
    fn text_encodings() {
        assert_eq!(
            text_encoding(b"\xEF\xBB\xBFhi"),
            Some(TextEncoding::Utf8Bom)
        );
        assert_eq!(
            text_encoding(b"\xFF\xFEh\0i\0"),
            Some(TextEncoding::Utf16Le)
        );
        assert_eq!(
            text_encoding(b"\xFE\xFF\0h\0i"),
            Some(TextEncoding::Utf16Be)
        );
        assert_eq!(text_encoding(b"\xFF\xFEh"), None); // odd length
        assert_eq!(text_encoding(&[0xC3, 0x28]), None); // invalid UTF-8
    }

    #[test]
    fn detects_all_audio_and_video_magic_signatures() {
        // MP3 (ID3 header + raw MPEG frame sync)
        assert_eq!(
            kind(b"ID3\x04\x00\x00\x00\x00\x00\x00", "track.mp3"),
            Ok(FileType::Mp3)
        );
        assert_eq!(
            kind(&[0xFF, 0xFB, 0x90, 0xC4, 0, 0], "raw.mp3"),
            Ok(FileType::Mp3)
        );
        // M4A (ISO-BMFF ftyp with M4A brand)
        assert_eq!(
            kind(b"\x00\x00\x00\x14ftypM4A \x00\x00\x00\x00M4A ", "voice.m4a"),
            Ok(FileType::M4a)
        );
        // WAV (RIFF....WAVE)
        assert_eq!(
            kind(b"RIFF\x24\x00\x00\x00WAVEfmt ", "clip.wav"),
            Ok(FileType::Wav)
        );
        // FLAC
        assert_eq!(
            kind(b"fLaC\x80\x00\x00\x22", "master.flac"),
            Ok(FileType::Flac)
        );
        // OGG / Opus
        assert_eq!(kind(b"OggS\x00\x02\x00\x00", "note.ogg"), Ok(FileType::Ogg));
        // MP4 / MOV video (ISO-BMFF ftyp non-M4A brand)
        assert_eq!(
            kind(b"\x00\x00\x00\x14ftypisom\x00\x00\x02\x00isom", "video.mp4"),
            Ok(FileType::Mp4)
        );
        assert_eq!(
            kind(b"\x00\x00\x00\x14ftypqt  \x00\x00\x00\x00qt  ", "shot.mov"),
            Ok(FileType::Mp4)
        );
        // WebM / MKV (EBML)
        assert_eq!(
            kind(&[0x1A, 0x45, 0xDF, 0xA3, 0x9F, 0x42, 0x86], "clip.webm"),
            Ok(FileType::Webm)
        );
        assert_eq!(
            kind(&[0x1A, 0x45, 0xDF, 0xA3, 0x9F, 0x42, 0x86], "clip.mkv"),
            Ok(FileType::Webm)
        );
    }

    #[test]
    fn audio_video_negative_truncated_and_utf16_disambiguation() {
        // UTF-16 LE BOM (0xFF 0xFE) must NOT be misclassified as raw MPEG audio sync
        assert_eq!(kind(b"\xFF\xFEH\x00i\x00", "notes.txt"), Ok(FileType::Text));
        // RIFF WEBP must NOT be misclassified as WAV
        assert!(matches!(
            kind(b"RIFF\x24\x00\x00\x00WEBPVP8 ", "pic.webp"),
            Err(DetectError::Unsupported(_))
        ));
        // Truncated ftyp (< 12 bytes) must NOT panic or match MP4
        assert!(matches!(
            kind(b"\x00\x00\x00\x08ftyp", "tiny.mp4"),
            Err(DetectError::Unsupported(_))
        ));
        // Renamed WAV disguised as .mp4 triggers warning and trusts WAV content
        let d = detect(b"RIFF\x24\x00\x00\x00WAVEfmt ", "disguised.mp4");
        assert_eq!(d.as_ref().map(|x| x.file_type), Ok(FileType::Wav));
        assert_eq!(d.as_ref().map(|x| x.warnings.len()), Ok(1));
    }
}
