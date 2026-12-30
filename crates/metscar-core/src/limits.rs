//! Hard limits that protect against huge or hostile files.

/// Largest file MetScar will process: 50 MB.
pub const MAX_FILE_BYTES: u64 = 50 * 1024 * 1024;

/// How many bytes at the start of a PDF may come before `%PDF-`.
pub const PDF_HEADER_SEARCH: usize = 1024;

/// Most entries a DOCX zip may contain.
pub const MAX_ZIP_ENTRIES: usize = 2_000;

/// Largest total uncompressed size allowed when reading a DOCX archive (200 MB).
pub const MAX_ZIP_TOTAL_UNCOMPRESSED: u64 = 200 * 1024 * 1024;

/// Largest single uncompressed entry allowed in a DOCX archive (50 MB).
pub const MAX_ZIP_ENTRY_UNCOMPRESSED: u64 = 50 * 1024 * 1024;

/// Maximum decompression ratio allowed per ZIP entry (for entries above `ZIP_RATIO_MIN_BYTES`).
pub const MAX_ZIP_RATIO: u64 = 100;

/// Small XML entries (<= 4 KB) can legitimately compress >100x; only enforce ratio above this.
pub const ZIP_RATIO_MIN_BYTES: u64 = 4_096;

/// Cap on decompressed metadata text (e.g. PNG zTXt / iTXt or XMP) to block decompression bombs.
pub const MAX_METADATA_TEXT_BYTES: usize = 4 * 1024 * 1024;

/// Maximum characters kept in `Finding::value` for display.
pub const MAX_FINDING_VALUE_CHARS: usize = 240;

/// Maximum characters included in a plain-text content preview (`FileDetails::text_preview`).
pub const MAX_TEXT_PREVIEW_CHARS: usize = 4_000;

/// Maximum rows included in `FileDetails::structure` before summarizing the remainder.
pub const MAX_STRUCTURE_NODES: usize = 500;

/// Maximum width or height (in pixels) accepted for JPEG/PNG headers before downstream decode.
pub const MAX_IMAGE_DIMENSION: u32 = 32_768;

/// Maximum total pixel count (width × height) accepted for JPEG/PNG headers (100 megapixels).
pub const MAX_IMAGE_PIXELS: u64 = 100_000_000;

/// Maximum chunks or segments walked inside a single PNG or JPEG file.
pub const MAX_IMAGE_SEGMENTS: usize = 16_384;

/// Maximum PDF indirect objects accepted before deep traversal.
pub const MAX_PDF_OBJECTS: usize = 50_000;

/// Maximum PDF pages accepted before deep traversal.
pub const MAX_PDF_PAGES: usize = 2_000;

/// Maximum container chunks or metadata blocks walked in WAV/FLAC audio files.
pub const MAX_AUDIO_CHUNKS: usize = 8_192;

/// Largest text payload accepted by the offline AI audit/clean engine (2 MB).
pub const MAX_AI_TEXT_BYTES: usize = 2 * 1024 * 1024;

/// Maximum character count kept in a derived output filename stem (before `.clean.<ext>`).
pub const MAX_FILENAME_STEM_CHARS: usize = 120;
