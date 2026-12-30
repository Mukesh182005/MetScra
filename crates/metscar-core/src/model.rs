//! Data shapes shared by the engine, the CLI and the web app.
//!
//! Everything here is serialised to JSON with serde. When the optional
//! `ts-export` feature is enabled (`cargo test --workspace --all-features`),
//! `ts-rs` generates the matching TypeScript types into `web/src/generated/`,
//! so the Rust and TypeScript definitions cannot drift apart.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
#[cfg(feature = "ts-export")]
use ts_rs::TS;

/// How much a finding could reveal about the person who made the file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts-export", derive(TS), ts(export))]
pub enum Risk {
    High,
    Medium,
    Low,
}

/// Result of a clean + re-scan. Inspection alone has no status.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
#[cfg_attr(feature = "ts-export", derive(TS), ts(export))]
pub enum Status {
    Pass,
    PassWithWarnings,
    Fail,
    Error,
}

impl Status {
    /// Download is offered only for the two PASS statuses.
    pub fn allows_download(self) -> bool {
        matches!(self, Status::Pass | Status::PassWithWarnings)
    }
}

/// File type detected from the file's bytes (never from its name).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts-export", derive(TS), ts(export))]
pub enum FileType {
    Jpeg,
    Png,
    Pdf,
    Docx,
    Text,
    Mp3,
    M4a,
    Wav,
    Flac,
    Ogg,
    Mp4,
    Webm,
    Unknown,
}

impl FileType {
    pub fn label(self) -> &'static str {
        match self {
            FileType::Jpeg => "JPEG image",
            FileType::Png => "PNG image",
            FileType::Pdf => "PDF document",
            FileType::Docx => "Word document (DOCX)",
            FileType::Text => "Text file",
            FileType::Mp3 => "MP3 audio",
            FileType::M4a => "M4A audio",
            FileType::Wav => "WAV audio",
            FileType::Flac => "FLAC audio",
            FileType::Ogg => "OGG / Opus audio",
            FileType::Mp4 => "MP4 / MOV video",
            FileType::Webm => "WebM / MKV video",
            FileType::Unknown => "Unknown",
        }
    }

    /// File extension used for the `name.clean.ext` download.
    pub fn extension(self) -> &'static str {
        match self {
            FileType::Jpeg => "jpg",
            FileType::Png => "png",
            FileType::Pdf => "pdf",
            FileType::Docx => "docx",
            FileType::Text => "txt",
            FileType::Mp3 => "mp3",
            FileType::M4a => "m4a",
            FileType::Wav => "wav",
            FileType::Flac => "flac",
            FileType::Ogg => "ogg",
            FileType::Mp4 => "mp4",
            FileType::Webm => "webm",
            FileType::Unknown => "bin",
        }
    }
}

/// One discovered fact inside a file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS), ts(export))]
pub struct Finding {
    /// Stable id, used by the user to approve removals (e.g. text findings).
    pub id: String,
    pub category: String,
    pub field: String,
    pub value: String,
    pub risk: Risk,
    pub removable: bool,
    pub location: String,
    pub explanation: String,
}

/// One label/value fact in the File X-Ray overview or contents section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS), ts(export))]
pub struct DetailItem {
    pub label: String,
    pub value: String,
}

/// What MetScar does (or did) with a structural part of the file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts-export", derive(TS), ts(export))]
pub enum StructureAction {
    Kept,
    Removed,
    Cleaned,
    Emptied,
    Warning,
    Info,
}

/// One structural entry in a file (JPEG segment, PNG chunk, PDF object/section, DOCX ZIP entry).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS), ts(export))]
pub struct StructureNode {
    pub kind: String,
    pub name: String,
    #[cfg_attr(feature = "ts-export", ts(type = "number | null"))]
    pub offset: Option<u64>,
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub size: u64,
    pub detail: String,
    pub action: StructureAction,
}

/// A named group of content details (e.g., PDF Pages, Embedded Fonts, DOCX Stats).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS), ts(export))]
pub struct ContentSection {
    pub title: String,
    pub items: Vec<DetailItem>,
}

/// Full X-Ray details of a file: identity, summary, contents, structure map, and safe text preview.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS), ts(export))]
pub struct FileDetails {
    pub sha256: String,
    pub magic_hex: String,
    pub summary: Vec<DetailItem>,
    pub contents: Vec<ContentSection>,
    pub structure: Vec<StructureNode>,
    pub text_preview: Option<String>,
    pub text_preview_note: Option<String>,
}

/// Everything MetScar knows about one file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS), ts(export))]
pub struct Report {
    pub file_name: String,
    pub file_type: FileType,
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub size: u64,
    pub before: Vec<Finding>,
    pub after: Vec<Finding>,
    /// Full X-Ray details of the original input file.
    pub details_before: Option<FileDetails>,
    /// Full X-Ray details of the cleaned copy (populated after `clean`).
    pub details_after: Option<FileDetails>,
    /// `None` for an inspection, `Some` after a clean attempt.
    pub status: Option<Status>,
    pub warnings: Vec<String>,
    pub errors: Vec<String>,
}

impl Report {
    pub fn new(file_name: &str, size: u64) -> Self {
        Report {
            file_name: file_name.to_owned(),
            file_type: FileType::Unknown,
            size,
            before: Vec::new(),
            after: Vec::new(),
            details_before: None,
            details_after: None,
            status: None,
            warnings: Vec::new(),
            errors: Vec::new(),
        }
    }
}

/// Targeted cleaning mode used by `02 Cleaner` and `04 Tools` sub-options.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts-export", derive(TS), ts(export))]
pub enum CleanMode {
    #[default]
    AllMetadata,
    ExifOnly,
    AiMetadataOnly,
    PdfSanitize,
}

/// Granular deep-sanitization options for `04 Tools -> PDF -> Sanitize PDF`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
#[cfg_attr(feature = "ts-export", derive(TS), ts(export))]
pub struct PdfSanitizeOptions {
    pub strip_metadata: bool,
    pub strip_javascript: bool,
    pub strip_attachments: bool,
    pub strip_annotations: bool,
    pub clear_form_values: bool,
    pub strip_thumbnails: bool,
    pub clean_embedded_images: bool,
    pub strip_trailing_bytes: bool,
}

impl Default for PdfSanitizeOptions {
    fn default() -> Self {
        Self {
            strip_metadata: true,
            strip_javascript: true,
            strip_attachments: true,
            strip_annotations: true,
            clear_form_values: true,
            strip_thumbnails: true,
            clean_embedded_images: true,
            strip_trailing_bytes: true,
        }
    }
}

/// Choices the user makes before cleaning or sanitizing.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
#[cfg_attr(feature = "ts-export", derive(TS), ts(export))]
pub struct CleanOptions {
    /// Ids of findings the user ticked (used by the text handler).
    pub approved_ids: Vec<String>,
    /// Also remove U+200C / U+200D. Off by default: Indic scripts and emoji need them.
    pub remove_joiners: bool,
    /// Targeted clean/sanitize mode (defaults to `all_metadata`).
    pub mode: CleanMode,
    /// Granular toggles used when `mode == CleanMode::PdfSanitize`.
    pub pdf_sanitize: PdfSanitizeOptions,
}

/// Explicit user-requested metadata edit payload (`name.edited.<ext>`).
/// Strictly separated from Cleaners/Removers so the Cleaner zero-addition guarantee stays intact.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
#[cfg_attr(feature = "ts-export", derive(TS), ts(export))]
pub struct MetadataEditPatch {
    /// When true, remove all unedited removable tags before writing the user's fields.
    pub strip_other_tags: bool,
    /// When true, remove embedded cover artwork (APIC / covr / PICTURE) on Audio/Video.
    pub strip_cover_art: bool,
    /// Canonical editable metadata keys (e.g. title, author, artist, album, copyright, comment).
    /// Empty string clears that field; omitted keys stay unchanged unless `strip_other_tags` is true.
    pub fields: BTreeMap<String, String>,
    /// Extra user-defined key/value pairs (DOCX custom.xml, PNG tEXt, Vorbis/ID3 custom tags).
    pub custom_fields: BTreeMap<String, String>,
}
