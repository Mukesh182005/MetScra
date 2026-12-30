//! DOCX (OOXML ZIP) metadata inspector, full X-Ray analyzer, and cleaner.
//!
//! - Guards against zip bombs, path traversal, duplicate names and encrypted entries.
//! - Scrutinizes every part of the DOCX:
//!   * Trailing bytes appended after the ZIP End-of-Central-Directory (EOCD).
//!   * `docProps/core.xml`, `docProps/app.xml`, `docProps/custom.xml`, `docProps/thumbnail.*`.
//!   * Embedded JPEG/PNG images in `word/media/` (cleaned) and non-image media.
//!   * Hidden text runs (`<w:vanish/>`, `<w:webHidden/>`), field codes (`<w:instrText>`),
//!     embedded OLE/ActiveX/VBA macros (`word/embeddings/`, `word/activeX/`, `vbaProject.bin`).
//!   * Comments, tracked changes, `w:rsid*`, `word/people.xml`, external links, `customXml/`.
//!   * Complete ZIP entry table, document stats (paragraphs, tables, headers/footers), and plain-text preview.

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::io::{Cursor, Read, Write};

use quick_xml::events::Event;
use quick_xml::{Reader, Writer};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, DateTime, ZipArchive, ZipWriter};

use crate::details::{base_details, truncate_preview};
use crate::formats::{jpeg, png};
use crate::limits::{
    MAX_STRUCTURE_NODES, MAX_ZIP_ENTRIES, MAX_ZIP_ENTRY_UNCOMPRESSED, MAX_ZIP_RATIO,
    MAX_ZIP_TOTAL_UNCOMPRESSED, ZIP_RATIO_MIN_BYTES,
};
use crate::model::{
    ContentSection, DetailItem, FileDetails, Finding, MetadataEditPatch, Risk, StructureAction,
    StructureNode,
};
use crate::risk::{build_with_assessment, make_finding, sanitize_value, sort_findings, Assessment};

const EMPTY_CORE_XML: &[u8] = br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"/>"#;

const EMPTY_APP_XML: &[u8] = br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"/>"#;

const EMPTY_CUSTOM_XML: &[u8] = br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties"/>"#;

const JPEG_MAGIC: &[u8] = &[0xFF, 0xD8, 0xFF];
const PNG_MAGIC: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

#[derive(Debug)]
pub struct DocxInspect {
    pub findings: Vec<Finding>,
    pub warnings: Vec<String>,
    pub details: FileDetails,
}

#[derive(Debug)]
pub struct DocxClean {
    pub bytes: Vec<u8>,
    pub warnings: Vec<String>,
}

struct SafeEntry {
    name: String,
    compression: CompressionMethod,
    compressed_size: u64,
    modified_label: String,
    is_dir: bool,
    data: Vec<u8>,
}

pub fn inspect(bytes: &[u8]) -> Result<DocxInspect, String> {
    let entries = read_validated_entries(bytes)?;
    analyze_entries(bytes, &entries, false)
}

pub fn clean(bytes: &[u8]) -> Result<DocxClean, String> {
    let entries = read_validated_entries(bytes)?;
    let _ = analyze_entries(bytes, &entries, true)?;

    let removed_thumbs: Vec<String> = entries
        .iter()
        .filter(|e| is_thumbnail_entry(&e.name))
        .map(|e| e.name.clone())
        .collect();

    let fixed_time = DateTime::from_date_and_time(1980, 1, 1, 0, 0, 0).unwrap_or_default();
    let mut warnings = Vec::new();
    let mut out_cursor = Cursor::new(Vec::with_capacity(bytes.len()));

    {
        let mut writer = ZipWriter::new(&mut out_cursor);
        for entry in &entries {
            if is_thumbnail_entry(&entry.name) {
                continue;
            }

            let method = match entry.compression {
                CompressionMethod::Stored => CompressionMethod::Stored,
                _ => CompressionMethod::Deflated,
            };
            let opts = SimpleFileOptions::default()
                .compression_method(method)
                .last_modified_time(fixed_time);

            if entry.is_dir {
                writer
                    .add_directory(&entry.name, opts)
                    .map_err(|e| format!("Failed writing DOCX directory '{}': {e}", entry.name))?;
                continue;
            }

            let lower = entry.name.to_ascii_lowercase();
            let new_data: Vec<u8> = if lower == "docprops/core.xml" {
                EMPTY_CORE_XML.to_vec()
            } else if lower == "docprops/app.xml" {
                EMPTY_APP_XML.to_vec()
            } else if lower == "docprops/custom.xml" {
                EMPTY_CUSTOM_XML.to_vec()
            } else if lower == "_rels/.rels" && !removed_thumbs.is_empty() {
                strip_thumbnail_rels(&entry.data, &removed_thumbs)?
            } else if lower == "[content_types].xml" && !removed_thumbs.is_empty() {
                strip_thumbnail_content_types(&entry.data, &removed_thumbs)?
            } else if lower.starts_with("word/media/") {
                if entry.data.starts_with(JPEG_MAGIC) {
                    let cleaned = jpeg::clean(&entry.data).map_err(|e| {
                        format!("Failed cleaning embedded JPEG '{}': {e}", entry.name)
                    })?;
                    for w in cleaned.warnings {
                        warnings.push(format!("{}: {w}", entry.name));
                    }
                    cleaned.bytes
                } else if entry.data.starts_with(PNG_MAGIC) {
                    let cleaned = png::clean(&entry.data).map_err(|e| {
                        format!("Failed cleaning embedded PNG '{}': {e}", entry.name)
                    })?;
                    for w in cleaned.warnings {
                        warnings.push(format!("{}: {w}", entry.name));
                    }
                    cleaned.bytes
                } else {
                    entry.data.clone()
                }
            } else {
                entry.data.clone()
            };

            writer
                .start_file(&entry.name, opts)
                .map_err(|e| format!("Failed starting DOCX entry '{}': {e}", entry.name))?;
            writer
                .write_all(&new_data)
                .map_err(|e| format!("Failed writing DOCX entry '{}': {e}", entry.name))?;
        }
        writer
            .finish()
            .map_err(|e| format!("Failed finalizing cleaned DOCX archive: {e}"))?;
    }

    Ok(DocxClean {
        bytes: out_cursor.into_inner(),
        warnings,
    })
}

/// Explicit opt-in DOCX metadata editor (`name.edited.docx`).
/// Rewrites `docProps/core.xml`, `docProps/app.xml`, and `docProps/custom.xml` with strict XML
/// escaping, normalizes ZIP timestamps to `1980-01-01`, keeps OOXML relationships valid, and
/// strips thumbnail + cleans embedded images when `patch.strip_other_tags` is true.
pub fn edit(bytes: &[u8], patch: &MetadataEditPatch) -> Result<DocxClean, String> {
    let entries = read_validated_entries(bytes)?;
    let _ = analyze_entries(bytes, &entries, true)?;

    // Gather existing properties when strip_other_tags == false so untouched fields persist.
    let mut core_map: BTreeMap<String, String> = BTreeMap::new();
    let mut app_map: BTreeMap<String, String> = BTreeMap::new();
    let mut custom_map: BTreeMap<String, String> = BTreeMap::new();

    if !patch.strip_other_tags {
        for entry in &entries {
            let lower = entry.name.to_ascii_lowercase();
            if lower == "docprops/core.xml" {
                let mut tmp = Vec::new();
                parse_simple_props(&entry.data, "DOCX core", "DOCX docProps/core.xml", &mut tmp)?;
                for f in tmp {
                    if let Some(k) = core_tag_to_canonical(&f.field) {
                        core_map.insert(k.to_owned(), f.value);
                    }
                }
            } else if lower == "docprops/app.xml" {
                let mut tmp = Vec::new();
                parse_simple_props(&entry.data, "DOCX app", "DOCX docProps/app.xml", &mut tmp)?;
                for f in tmp {
                    if let Some(k) = app_tag_to_canonical(&f.field) {
                        app_map.insert(k.to_owned(), f.value);
                    }
                }
            } else if lower == "docprops/custom.xml" {
                let mut tmp = Vec::new();
                parse_custom_props(&entry.data, &mut tmp)?;
                for f in tmp {
                    custom_map.insert(f.field, f.value);
                }
            }
        }
    }

    // Apply canonical core & app edits (empty string clears the key).
    for (k, raw_val) in &patch.fields {
        let low = k.to_ascii_lowercase();
        let trimmed = raw_val.trim();
        let canonical = match low.as_str() {
            "title" => Some(("core", "title")),
            "subject" => Some(("core", "subject")),
            "author" | "creator" | "artist" => Some(("core", "author")),
            "keywords" => Some(("core", "keywords")),
            "description" | "comment" => Some(("core", "description")),
            "last_modified_by" | "lastmodifiedby" => Some(("core", "last_modified_by")),
            "category" => Some(("core", "category")),
            "company" => Some(("app", "company")),
            "manager" => Some(("app", "manager")),
            "application" | "software" => Some(("app", "application")),
            _ => None,
        };
        if let Some((bucket, canon_key)) = canonical {
            let map = if bucket == "core" {
                &mut core_map
            } else {
                &mut app_map
            };
            if trimmed.is_empty() {
                map.remove(canon_key);
            } else {
                map.insert(canon_key.to_owned(), trimmed.to_owned());
            }
        }
    }

    for (k, raw_val) in &patch.custom_fields {
        let name = k.trim();
        if name.is_empty() {
            continue;
        }
        let trimmed = raw_val.trim();
        if trimmed.is_empty() {
            custom_map.remove(name);
        } else {
            custom_map.insert(name.to_owned(), trimmed.to_owned());
        }
    }

    let core_xml = build_core_xml(&core_map);
    let app_xml = build_app_xml(&app_map);
    let custom_xml = build_custom_xml(&custom_map);

    let has_core_entry = entries
        .iter()
        .any(|e| e.name.eq_ignore_ascii_case("docProps/core.xml"));
    let has_app_entry = entries
        .iter()
        .any(|e| e.name.eq_ignore_ascii_case("docProps/app.xml"));
    let has_custom_entry = entries
        .iter()
        .any(|e| e.name.eq_ignore_ascii_case("docProps/custom.xml"));
    let need_add_core = !has_core_entry && !core_map.is_empty();
    let need_add_app = !has_app_entry && !app_map.is_empty();
    let need_add_custom = !has_custom_entry && !custom_map.is_empty();

    let removed_thumbs: Vec<String> = if patch.strip_other_tags {
        entries
            .iter()
            .filter(|e| is_thumbnail_entry(&e.name))
            .map(|e| e.name.clone())
            .collect()
    } else {
        Vec::new()
    };

    let fixed_time = DateTime::from_date_and_time(1980, 1, 1, 0, 0, 0).unwrap_or_default();
    let mut warnings = Vec::new();
    let mut out_cursor = Cursor::new(Vec::with_capacity(bytes.len() + 1024));

    {
        let mut writer = ZipWriter::new(&mut out_cursor);
        let default_opts = SimpleFileOptions::default()
            .compression_method(CompressionMethod::Deflated)
            .last_modified_time(fixed_time);

        for entry in &entries {
            if patch.strip_other_tags && is_thumbnail_entry(&entry.name) {
                continue;
            }
            let method = match entry.compression {
                CompressionMethod::Stored => CompressionMethod::Stored,
                _ => CompressionMethod::Deflated,
            };
            let opts = SimpleFileOptions::default()
                .compression_method(method)
                .last_modified_time(fixed_time);

            if entry.is_dir {
                writer
                    .add_directory(&entry.name, opts)
                    .map_err(|e| format!("Failed writing DOCX directory '{}': {e}", entry.name))?;
                continue;
            }

            let lower = entry.name.to_ascii_lowercase();
            let mut new_data: Vec<u8> = if lower == "docprops/core.xml" {
                core_xml.clone()
            } else if lower == "docprops/app.xml" {
                app_xml.clone()
            } else if lower == "docprops/custom.xml" {
                custom_xml.clone()
            } else if lower == "_rels/.rels" {
                let mut rels = if !removed_thumbs.is_empty() {
                    strip_thumbnail_rels(&entry.data, &removed_thumbs)?
                } else {
                    entry.data.clone()
                };
                if need_add_core {
                    rels = ensure_root_rel(
                        &rels,
                        "rIdMetScarCore",
                        "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
                        "docProps/core.xml",
                    );
                }
                if need_add_app {
                    rels = ensure_root_rel(
                        &rels,
                        "rIdMetScarApp",
                        "http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties",
                        "docProps/app.xml",
                    );
                }
                if need_add_custom {
                    rels = ensure_root_rel(
                        &rels,
                        "rIdMetScarCustom",
                        "http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties",
                        "docProps/custom.xml",
                    );
                }
                rels
            } else if lower == "[content_types].xml" {
                let mut ct = if !removed_thumbs.is_empty() {
                    strip_thumbnail_content_types(&entry.data, &removed_thumbs)?
                } else {
                    entry.data.clone()
                };
                if need_add_core {
                    ct = ensure_content_type_override(
                        &ct,
                        "/docProps/core.xml",
                        "application/vnd.openxmlformats-package.core-properties+xml",
                    );
                }
                if need_add_app {
                    ct = ensure_content_type_override(
                        &ct,
                        "/docProps/app.xml",
                        "application/vnd.openxmlformats-officedocument.extended-properties+xml",
                    );
                }
                if need_add_custom {
                    ct = ensure_content_type_override(
                        &ct,
                        "/docProps/custom.xml",
                        "application/vnd.openxmlformats-officedocument.custom-properties+xml",
                    );
                }
                ct
            } else if patch.strip_other_tags && lower.starts_with("word/media/") {
                if entry.data.starts_with(JPEG_MAGIC) {
                    let cleaned = jpeg::clean(&entry.data).map_err(|e| {
                        format!("Failed cleaning embedded JPEG '{}': {e}", entry.name)
                    })?;
                    for w in cleaned.warnings {
                        warnings.push(format!("{}: {w}", entry.name));
                    }
                    cleaned.bytes
                } else if entry.data.starts_with(PNG_MAGIC) {
                    let cleaned = png::clean(&entry.data).map_err(|e| {
                        format!("Failed cleaning embedded PNG '{}': {e}", entry.name)
                    })?;
                    for w in cleaned.warnings {
                        warnings.push(format!("{}: {w}", entry.name));
                    }
                    cleaned.bytes
                } else {
                    entry.data.clone()
                }
            } else {
                entry.data.clone()
            };

            // Avoid unused mut warning
            if new_data.is_empty() && entry.data.is_empty() {
                new_data = Vec::new();
            }

            writer
                .start_file(&entry.name, opts)
                .map_err(|e| format!("Failed starting DOCX entry '{}': {e}", entry.name))?;
            writer
                .write_all(&new_data)
                .map_err(|e| format!("Failed writing DOCX entry '{}': {e}", entry.name))?;
        }

        if need_add_core {
            writer
                .start_file("docProps/core.xml", default_opts)
                .map_err(|e| format!("Failed adding docProps/core.xml: {e}"))?;
            writer
                .write_all(&core_xml)
                .map_err(|e| format!("Failed writing docProps/core.xml: {e}"))?;
        }
        if need_add_app {
            writer
                .start_file("docProps/app.xml", default_opts)
                .map_err(|e| format!("Failed adding docProps/app.xml: {e}"))?;
            writer
                .write_all(&app_xml)
                .map_err(|e| format!("Failed writing docProps/app.xml: {e}"))?;
        }
        if need_add_custom {
            writer
                .start_file("docProps/custom.xml", default_opts)
                .map_err(|e| format!("Failed adding docProps/custom.xml: {e}"))?;
            writer
                .write_all(&custom_xml)
                .map_err(|e| format!("Failed writing docProps/custom.xml: {e}"))?;
        }

        writer
            .finish()
            .map_err(|e| format!("Failed finalizing edited DOCX archive: {e}"))?;
    }

    Ok(DocxClean {
        bytes: out_cursor.into_inner(),
        warnings,
    })
}

fn core_tag_to_canonical(tag: &str) -> Option<&'static str> {
    let local = tag.rsplit_once(':').map_or(tag, |(_, n)| n);
    match local.to_ascii_lowercase().as_str() {
        "title" => Some("title"),
        "subject" => Some("subject"),
        "creator" => Some("author"),
        "keywords" => Some("keywords"),
        "description" => Some("description"),
        "lastmodifiedby" => Some("last_modified_by"),
        "category" => Some("category"),
        _ => None,
    }
}

fn app_tag_to_canonical(tag: &str) -> Option<&'static str> {
    let local = tag.rsplit_once(':').map_or(tag, |(_, n)| n);
    match local.to_ascii_lowercase().as_str() {
        "company" => Some("company"),
        "manager" => Some("manager"),
        "application" => Some("application"),
        _ => None,
    }
}

fn escape_ooxml(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c if c.is_control() && c != '\n' && c != '\r' && c != '\t' => out.push(' '),
            c => out.push(c),
        }
    }
    out
}

fn build_core_xml(map: &BTreeMap<String, String>) -> Vec<u8> {
    if map.is_empty() {
        return EMPTY_CORE_XML.to_vec();
    }
    let mut xml = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n\
<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\" \
xmlns:dc=\"http://purl.org/dc/elements/1.1/\" \
xmlns:dcterms=\"http://purl.org/dc/terms/\" \
xmlns:dcmitype=\"http://purl.org/dc/dcmitype/\" \
xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\">",
    );
    let pairs = [
        ("title", "dc:title"),
        ("subject", "dc:subject"),
        ("author", "dc:creator"),
        ("keywords", "cp:keywords"),
        ("description", "dc:description"),
        ("last_modified_by", "cp:lastModifiedBy"),
        ("category", "cp:category"),
    ];
    for (k, tag) in pairs {
        if let Some(val) = map.get(k) {
            if !val.trim().is_empty() {
                xml.push('<');
                xml.push_str(tag);
                xml.push('>');
                xml.push_str(&escape_ooxml(val.trim()));
                xml.push_str("</");
                xml.push_str(tag);
                xml.push('>');
            }
        }
    }
    xml.push_str("</cp:coreProperties>");
    xml.into_bytes()
}

fn build_app_xml(map: &BTreeMap<String, String>) -> Vec<u8> {
    if map.is_empty() {
        return EMPTY_APP_XML.to_vec();
    }
    let mut xml = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n\
<Properties xmlns=\"http://schemas.openxmlformats.org/officeDocument/2006/extended-properties\">",
    );
    let pairs = [
        ("application", "Application"),
        ("company", "Company"),
        ("manager", "Manager"),
    ];
    for (k, tag) in pairs {
        if let Some(val) = map.get(k) {
            if !val.trim().is_empty() {
                xml.push('<');
                xml.push_str(tag);
                xml.push('>');
                xml.push_str(&escape_ooxml(val.trim()));
                xml.push_str("</");
                xml.push_str(tag);
                xml.push('>');
            }
        }
    }
    xml.push_str("</Properties>");
    xml.into_bytes()
}

fn build_custom_xml(map: &BTreeMap<String, String>) -> Vec<u8> {
    if map.is_empty() {
        return EMPTY_CUSTOM_XML.to_vec();
    }
    let mut xml = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n\
<Properties xmlns=\"http://schemas.openxmlformats.org/officeDocument/2006/custom-properties\" \
xmlns:vt=\"http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes\">",
    );
    let mut pid: usize = 2;
    for (k, v) in map {
        let name = k.trim();
        let val = v.trim();
        if name.is_empty() || val.is_empty() {
            continue;
        }
        xml.push_str("<property fmtid=\"{D5CDD505-2E9C-101B-9397-08002B2CF9AE}\" pid=\"");
        xml.push_str(&pid.to_string());
        xml.push_str("\" name=\"");
        xml.push_str(&escape_ooxml(name));
        xml.push_str("\"><vt:lpwstr>");
        xml.push_str(&escape_ooxml(val));
        xml.push_str("</vt:lpwstr></property>");
        pid += 1;
    }
    xml.push_str("</Properties>");
    xml.into_bytes()
}

fn ensure_root_rel(rels_xml: &[u8], id: &str, rel_type: &str, target: &str) -> Vec<u8> {
    let text = String::from_utf8_lossy(rels_xml);
    if text
        .to_ascii_lowercase()
        .contains(&target.to_ascii_lowercase())
    {
        return rels_xml.to_vec();
    }
    let tag = format!("<Relationship Id=\"{id}\" Type=\"{rel_type}\" Target=\"{target}\"/>");
    if let Some(idx) = text.rfind("</Relationships>") {
        let mut out = String::with_capacity(text.len() + tag.len());
        out.push_str(&text[..idx]);
        out.push_str(&tag);
        out.push_str(&text[idx..]);
        out.into_bytes()
    } else {
        rels_xml.to_vec()
    }
}

fn ensure_content_type_override(ct_xml: &[u8], part_name: &str, content_type: &str) -> Vec<u8> {
    let text = String::from_utf8_lossy(ct_xml);
    if text
        .to_ascii_lowercase()
        .contains(&part_name.to_ascii_lowercase())
    {
        return ct_xml.to_vec();
    }
    let tag = format!("<Override PartName=\"{part_name}\" ContentType=\"{content_type}\"/>");
    if let Some(idx) = text.rfind("</Types>") {
        let mut out = String::with_capacity(text.len() + tag.len());
        out.push_str(&text[..idx]);
        out.push_str(&tag);
        out.push_str(&text[idx..]);
        out.into_bytes()
    } else {
        ct_xml.to_vec()
    }
}

fn read_validated_entries(bytes: &[u8]) -> Result<Vec<SafeEntry>, String> {
    let mut archive = ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| format!("Invalid DOCX ZIP archive: {e}"))?;

    if archive.len() > MAX_ZIP_ENTRIES {
        return Err(format!(
            "DOCX archive contains {} entries (limit is {MAX_ZIP_ENTRIES}).",
            archive.len()
        ));
    }

    // Compare against the ZIP Central Directory entry count so exact duplicates are always rejected.
    if let Some((cd_count, _)) = zip_eocd_info(bytes) {
        if cd_count != archive.len() {
            return Err(format!(
                "DOCX archive contains duplicate entry names ({cd_count} directory records for {} unique names).",
                archive.len()
            ));
        }
    }

    let mut seen_names: HashSet<String> = HashSet::with_capacity(archive.len());
    let mut total_uncompressed: u64 = 0;
    let mut entries = Vec::with_capacity(archive.len());
    let mut has_content_types = false;
    let mut has_document = false;

    for idx in 0..archive.len() {
        let entry = archive
            .by_index(idx)
            .map_err(|e| format!("Could not read DOCX entry #{idx}: {e}"))?;

        let name = entry
            .name()
            .map_err(|e| format!("DOCX entry #{idx} has an unreadable filename: {e}"))?
            .into_owned();

        if entry.encrypted() {
            return Err(format!("DOCX entry '{name}' is encrypted."));
        }

        validate_entry_name(&name)?;

        let lower = name.to_ascii_lowercase();
        if !seen_names.insert(lower.clone()) {
            return Err(format!(
                "DOCX archive contains a duplicate entry name '{name}'."
            ));
        }
        if lower == "[content_types].xml" {
            has_content_types = true;
        }
        if lower == "word/document.xml" {
            has_document = true;
        }

        let declared_size = entry.size();
        let compressed_size = entry.compressed_size();
        if declared_size > MAX_ZIP_ENTRY_UNCOMPRESSED {
            return Err(format!(
                "DOCX entry '{name}' exceeds {} MB single-entry safety limit.",
                MAX_ZIP_ENTRY_UNCOMPRESSED / 1_048_576
            ));
        }
        check_zip_ratio(&name, declared_size, compressed_size)?;

        let is_dir = entry.is_dir();
        let compression = entry.compression();
        let modified_label = entry.last_modified().map_or_else(
            || "unknown".into(),
            |dt| {
                format!(
                    "{:04}-{:02}-{:02} {:02}:{:02}:{:02}",
                    dt.year(),
                    dt.month(),
                    dt.day(),
                    dt.hour(),
                    dt.minute(),
                    dt.second()
                )
            },
        );

        if is_dir {
            entries.push(SafeEntry {
                name,
                compression,
                compressed_size,
                modified_label,
                is_dir: true,
                data: Vec::new(),
            });
            continue;
        }

        let remaining_total = MAX_ZIP_TOTAL_UNCOMPRESSED.saturating_sub(total_uncompressed);
        let read_cap = remaining_total.min(MAX_ZIP_ENTRY_UNCOMPRESSED);
        let mut limited = entry.take(read_cap.saturating_add(1));
        let mut data = Vec::new();
        limited
            .read_to_end(&mut data)
            .map_err(|e| format!("Could not decompress DOCX entry '{name}': {e}"))?;

        let actual_size = data.len() as u64;
        if actual_size > MAX_ZIP_ENTRY_UNCOMPRESSED {
            return Err(format!(
                "DOCX entry '{name}' decompressed beyond {} MB limit.",
                MAX_ZIP_ENTRY_UNCOMPRESSED / 1_048_576
            ));
        }
        total_uncompressed = total_uncompressed.saturating_add(actual_size);
        if total_uncompressed > MAX_ZIP_TOTAL_UNCOMPRESSED {
            return Err(format!(
                "DOCX archive decompressed beyond {} MB total safety limit.",
                MAX_ZIP_TOTAL_UNCOMPRESSED / 1_048_576
            ));
        }
        check_zip_ratio(&name, actual_size, compressed_size)?;

        entries.push(SafeEntry {
            name,
            compression,
            compressed_size,
            modified_label,
            is_dir: false,
            data,
        });
    }

    if !has_content_types || !has_document {
        return Err("ZIP archive is missing required DOCX parts ([Content_Types].xml or word/document.xml).".into());
    }

    Ok(entries)
}

fn validate_entry_name(name: &str) -> Result<(), String> {
    if name.is_empty() {
        return Err("DOCX archive contains an entry with an empty path.".into());
    }
    if name.starts_with('/') || name.starts_with('\\') || name.contains('\\') || name.contains('\0')
    {
        return Err(format!("Unsafe path '{name}' in DOCX archive."));
    }
    if name.split('/').any(|seg| seg == "..") {
        return Err(format!("Path traversal '..' found in DOCX entry '{name}'."));
    }
    if name.as_bytes().get(1) == Some(&b':') {
        return Err(format!(
            "Unsafe drive-prefixed path '{name}' in DOCX archive."
        ));
    }
    Ok(())
}

fn check_zip_ratio(name: &str, uncompressed: u64, compressed: u64) -> Result<(), String> {
    if uncompressed <= ZIP_RATIO_MIN_BYTES {
        return Ok(());
    }
    if compressed == 0 || uncompressed / compressed > MAX_ZIP_RATIO {
        return Err(format!(
            "DOCX entry '{name}' exceeds {MAX_ZIP_RATIO}:1 compression ratio safety limit (possible zip bomb)."
        ));
    }
    Ok(())
}

/// Returns `(cd_entry_count, trailing_bytes_after_eocd)` from the ZIP EOCD.
fn zip_eocd_info(bytes: &[u8]) -> Option<(usize, usize)> {
    if bytes.len() < 22 {
        return None;
    }
    let min_pos = bytes.len().saturating_sub(22 + 65_535);
    let mut pos = bytes.len() - 22;
    loop {
        if bytes.get(pos..pos + 4) == Some(b"PK\x05\x06") {
            let &[c0, c1] = bytes.get(pos + 20..pos + 22)?.as_array::<2>()?;
            let comment_len = usize::from(u16::from_le_bytes([c0, c1]));
            let eocd_end = pos + 22 + comment_len;
            if eocd_end <= bytes.len() {
                let &[e0, e1] = bytes.get(pos + 10..pos + 12)?.as_array::<2>()?;
                let count = u16::from_le_bytes([e0, e1]);
                if count != 0xFFFF {
                    return Some((usize::from(count), bytes.len() - eocd_end));
                }
            }
        }
        if pos == min_pos {
            return None;
        }
        pos -= 1;
    }
}

fn is_thumbnail_entry(name: &str) -> bool {
    name.to_ascii_lowercase().starts_with("docprops/thumbnail.")
}

struct WordXmlScan {
    tracked_count: usize,
    tracked_authors: BTreeSet<String>,
    rsid_count: usize,
    paragraph_count: usize,
    table_count: usize,
    hidden_runs: Vec<String>,
    field_codes: Vec<String>,
    plain_text: String,
}

fn analyze_entries(
    raw_bytes: &[u8],
    entries: &[SafeEntry],
    for_clean: bool,
) -> Result<DocxInspect, String> {
    let mut findings = Vec::new();
    let mut warnings = Vec::new();
    let mut details = base_details(raw_bytes);

    // Check trailing bytes appended after the ZIP End-of-Central-Directory.
    if let Some((_, trailing)) = zip_eocd_info(raw_bytes) {
        if trailing > 0 {
            findings.push(build_with_assessment(
                findings.len(),
                "Trailing data after ZIP archive",
                &format!("{trailing} byte(s) appended after DOCX ZIP end marker"),
                "DOCX after ZIP EOCD",
                Assessment {
                    category: "Hidden data",
                    risk: Risk::High,
                    removable: true,
                    explanation: "Extra data hidden after the end of the DOCX ZIP archive; rewriting removes appended bytes.",
                },
            ));
            details.structure.push(StructureNode {
                kind: "Trailing Data".into(),
                name: "Bytes after ZIP EOCD".into(),
                offset: Some(raw_bytes.len().saturating_sub(trailing) as u64),
                size: trailing as u64,
                detail: "Appended payload after ZIP end-of-central-directory".into(),
                action: StructureAction::Removed,
            });
        }
    }

    let mut rsid_total: usize = 0;
    let mut rsid_files: usize = 0;
    let mut custom_xml_count: usize = 0;
    let mut external_targets: BTreeSet<(String, String)> = BTreeSet::new();
    let mut total_uncompressed: u64 = 0;
    let mut total_compressed: u64 = 0;
    let mut total_paragraphs: usize = 0;
    let mut total_tables: usize = 0;
    let mut media_items: Vec<DetailItem> = Vec::new();
    let mut embedded_objects: Vec<String> = Vec::new();
    let mut hidden_text_snippets: Vec<String> = Vec::new();
    let mut field_code_snippets: Vec<String> = Vec::new();
    let mut body_text_parts: Vec<String> = Vec::new();

    for entry in entries {
        total_uncompressed = total_uncompressed.saturating_add(entry.data.len() as u64);
        total_compressed = total_compressed.saturating_add(entry.compressed_size);

        if details.structure.len() < MAX_STRUCTURE_NODES {
            let (action, note) = classify_docx_entry_action(entry);
            details.structure.push(StructureNode {
                kind: if entry.is_dir {
                    "Folder".into()
                } else {
                    "ZIP Entry".into()
                },
                name: entry.name.clone(),
                offset: None,
                size: entry.data.len() as u64,
                detail: format!(
                    "{} compressed · {} · {note}",
                    entry.compressed_size, entry.modified_label
                ),
                action,
            });
        }

        if entry.is_dir {
            continue;
        }
        let lower = entry.name.to_ascii_lowercase();

        if lower == "docprops/core.xml" {
            parse_simple_props(
                &entry.data,
                "DOCX core",
                "DOCX docProps/core.xml",
                &mut findings,
            )?;
        } else if lower == "docprops/app.xml" {
            parse_simple_props(
                &entry.data,
                "DOCX app",
                "DOCX docProps/app.xml",
                &mut findings,
            )?;
        } else if lower == "docprops/custom.xml" {
            parse_custom_props(&entry.data, &mut findings)?;
        } else if is_thumbnail_entry(&entry.name) {
            findings.push(build_with_assessment(
                findings.len(),
                "Document Thumbnail",
                &format!("{} ({} bytes)", entry.name, entry.data.len()),
                &entry.name,
                Assessment {
                    category: "Embedded media",
                    risk: Risk::High,
                    removable: true,
                    explanation: "Embedded preview thumbnail inside the DOCX package that can show document pages.",
                },
            ));
        } else if lower.starts_with("word/media/") {
            let media_kind = if entry.data.starts_with(JPEG_MAGIC) {
                "JPEG (cleaned)"
            } else if entry.data.starts_with(PNG_MAGIC) {
                "PNG (cleaned)"
            } else {
                "Other binary (untouched)"
            };
            media_items.push(DetailItem {
                label: entry.name.clone(),
                value: format!("{} bytes · {media_kind}", entry.data.len()),
            });
            inspect_media_entry(entry, for_clean, &mut findings, &mut warnings)?;
        } else if lower.starts_with("word/embeddings/")
            || lower.starts_with("word/activex/")
            || lower.ends_with("vbaproject.bin")
        {
            embedded_objects.push(format!("{} ({} bytes)", entry.name, entry.data.len()));
        } else if lower.starts_with("customxml/") {
            custom_xml_count += 1;
        } else if lower.ends_with(".rels") {
            collect_external_rels(&entry.data, &entry.name, &mut external_targets)?;
        } else if lower == "word/people.xml" {
            inspect_people_xml(&entry.data, &mut findings)?;
        } else if lower.starts_with("word/comments") && lower.ends_with(".xml") {
            inspect_comments_xml(&entry.data, &entry.name, &mut findings)?;
        } else if lower.starts_with("word/") && lower.ends_with(".xml") {
            let scan = scan_word_xml_deep(&entry.data, &entry.name)?;
            total_paragraphs = total_paragraphs.saturating_add(scan.paragraph_count);
            total_tables = total_tables.saturating_add(scan.table_count);

            if !scan.plain_text.trim().is_empty()
                && (lower == "word/document.xml"
                    || lower.starts_with("word/header")
                    || lower.starts_with("word/footer")
                    || lower == "word/footnotes.xml"
                    || lower == "word/endnotes.xml")
            {
                body_text_parts.push(format!("[{}]\n{}", entry.name, scan.plain_text.trim()));
            }

            for h in scan.hidden_runs {
                if hidden_text_snippets.len() < 15 {
                    hidden_text_snippets.push(h);
                }
            }
            for fc in scan.field_codes {
                if field_code_snippets.len() < 20 {
                    field_code_snippets.push(fc);
                }
            }

            if scan.tracked_count > 0 {
                let author_note = if scan.tracked_authors.is_empty() {
                    String::new()
                } else {
                    let list: Vec<&str> = scan.tracked_authors.iter().map(String::as_str).collect();
                    format!("; authors: {}", list.join(", "))
                };
                findings.push(build_with_assessment(
                    findings.len(),
                    "Tracked Changes",
                    &format!("{} tracked insertion/deletion(s){author_note}", scan.tracked_count),
                    &entry.name,
                    Assessment {
                        category: "Revision history",
                        risk: Risk::High,
                        removable: false,
                        explanation: "Tracked insertions and deletions retain previous text and author names; accept or reject them in Word before sharing.",
                    },
                ));
            }
            if scan.rsid_count > 0 {
                rsid_total = rsid_total.saturating_add(scan.rsid_count);
                rsid_files += 1;
            }
        }
    }

    if !embedded_objects.is_empty() {
        findings.push(build_with_assessment(
            findings.len(),
            "Embedded OLE Objects / Macros",
            &embedded_objects.join(", "),
            "word/embeddings/ or vbaProject.bin",
            Assessment {
                category: "Active content",
                risk: Risk::High,
                removable: false,
                explanation: "Embedded files, ActiveX controls or VBA macros inside the document can hold hidden code or sensitive files and are not removed automatically.",
            },
        ));
    }

    if !hidden_text_snippets.is_empty() {
        findings.push(build_with_assessment(
            findings.len(),
            "Hidden Text Runs (<w:vanish/>)",
            &hidden_text_snippets.join(" | "),
            "word/*.xml",
            Assessment {
                category: "Hidden content",
                risk: Risk::High,
                removable: false,
                explanation: "Text marked with Word's Hidden property (<w:vanish/>) is invisible on screen by default but stays inside the file.",
            },
        ));
    }

    if !field_code_snippets.is_empty() {
        findings.push(build_with_assessment(
            findings.len(),
            "Word Field Codes (<w:instrText>)",
            &field_code_snippets.join(" | "),
            "word/*.xml",
            Assessment {
                category: "Active content",
                risk: Risk::Medium,
                removable: false,
                explanation: "Embedded Word field instructions (such as HYPERLINK, INCLUDEPICTURE, DDE or DOCPROPERTY) can contain paths, URLs or commands.",
            },
        ));
    }

    if rsid_total > 0 {
        findings.push(build_with_assessment(
            findings.len(),
            "Revision Session IDs (rsid)",
            &format!("{rsid_total} rsid marker(s) across {rsid_files} XML part(s)"),
            "word/*.xml",
            Assessment {
                category: "Revision history",
                risk: Risk::Medium,
                removable: false,
                explanation: "Word stores per-session revision IDs (rsid) across document XML, which can link drafts from the same editing history.",
            },
        ));
    }

    if custom_xml_count > 0 {
        findings.push(build_with_assessment(
            findings.len(),
            "Custom XML Data",
            &format!("{custom_xml_count} file(s) in customXml/"),
            "customXml/",
            Assessment {
                category: "Custom XML",
                risk: Risk::Medium,
                removable: false,
                explanation: "Custom XML data parts added by templates or add-ins are not removed automatically because document fields may depend on them.",
            },
        ));
    }

    for (rels_name, target) in &external_targets {
        findings.push(build_with_assessment(
            findings.len(),
            "External Link / Resource",
            target,
            rels_name,
            Assessment {
                category: "External links",
                risk: Risk::Medium,
                removable: false,
                explanation: "External relationship target (hyperlink or remote template/image) that could expose URLs or trigger network requests when opened.",
            },
        ));
    }

    // Build X-Ray FileDetails
    let ratio = if total_compressed > 0 {
        format!(
            "{:.1}x",
            total_uncompressed as f64 / total_compressed as f64
        )
    } else {
        "n/a".into()
    };
    details.summary = vec![
        DetailItem {
            label: "ZIP entries".into(),
            value: entries.len().to_string(),
        },
        DetailItem {
            label: "Uncompressed size".into(),
            value: format!("{total_uncompressed} bytes"),
        },
        DetailItem {
            label: "Compression ratio".into(),
            value: ratio,
        },
        DetailItem {
            label: "Paragraphs".into(),
            value: total_paragraphs.to_string(),
        },
        DetailItem {
            label: "Tables".into(),
            value: total_tables.to_string(),
        },
        DetailItem {
            label: "Embedded media".into(),
            value: media_items.len().to_string(),
        },
        DetailItem {
            label: "External links".into(),
            value: external_targets.len().to_string(),
        },
        DetailItem {
            label: "Custom XML parts".into(),
            value: custom_xml_count.to_string(),
        },
    ];

    if !media_items.is_empty() {
        details.contents.push(ContentSection {
            title: format!("Embedded Media ({})", media_items.len()),
            items: media_items,
        });
    }
    if !external_targets.is_empty() {
        details.contents.push(ContentSection {
            title: format!("External Relationships ({})", external_targets.len()),
            items: external_targets
                .iter()
                .map(|(r, t)| DetailItem {
                    label: r.clone(),
                    value: t.clone(),
                })
                .collect(),
        });
    }

    let joined_text = body_text_parts.join("\n\n");
    if !joined_text.trim().is_empty() {
        let (preview, truncated) = truncate_preview(&joined_text);
        details.text_preview = Some(preview);
        if truncated {
            details.text_preview_note = Some("Preview truncated to 4,000 characters.".into());
        }
    }

    sort_findings(&mut findings);
    Ok(DocxInspect {
        findings,
        warnings,
        details,
    })
}

fn classify_docx_entry_action(entry: &SafeEntry) -> (StructureAction, &'static str) {
    let lower = entry.name.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "docprops/core.xml" | "docprops/app.xml" | "docprops/custom.xml"
    ) {
        (StructureAction::Emptied, "Properties emptied")
    } else if is_thumbnail_entry(&entry.name) {
        (StructureAction::Removed, "Thumbnail removed")
    } else if lower.starts_with("word/media/") {
        if entry.data.starts_with(JPEG_MAGIC) || entry.data.starts_with(PNG_MAGIC) {
            (StructureAction::Cleaned, "Embedded image metadata cleaned")
        } else {
            (StructureAction::Warning, "Non-JPEG/PNG media untouched")
        }
    } else if lower.starts_with("word/comments")
        || lower == "word/people.xml"
        || lower.starts_with("customxml/")
        || lower.starts_with("word/embeddings/")
        || lower.starts_with("word/activex/")
        || lower.ends_with("vbaproject.bin")
    {
        (StructureAction::Warning, "Reported as remaining risk")
    } else {
        (StructureAction::Kept, "Copied with 1980-01-01 timestamp")
    }
}

fn inspect_media_entry(
    entry: &SafeEntry,
    for_clean: bool,
    findings: &mut Vec<Finding>,
    warnings: &mut Vec<String>,
) -> Result<(), String> {
    if entry.data.starts_with(JPEG_MAGIC) {
        let ins = jpeg::inspect(&entry.data)
            .map_err(|e| format!("Corrupt embedded JPEG '{}': {e}", entry.name))?;
        if !for_clean {
            for w in ins.warnings {
                warnings.push(format!("{}: {w}", entry.name));
            }
        }
        for mut f in ins.findings {
            f.location = format!("{} -> {}", entry.name, f.location);
            findings.push(f);
        }
    } else if entry.data.starts_with(PNG_MAGIC) {
        let ins = png::inspect(&entry.data)
            .map_err(|e| format!("Corrupt embedded PNG '{}': {e}", entry.name))?;
        if !for_clean {
            for w in ins.warnings {
                warnings.push(format!("{}: {w}", entry.name));
            }
        }
        for mut f in ins.findings {
            f.location = format!("{} -> {}", entry.name, f.location);
            findings.push(f);
        }
    } else {
        findings.push(build_with_assessment(
            findings.len(),
            "Unsupported Embedded Media",
            &format!("{} ({} bytes)", entry.name, entry.data.len()),
            &entry.name,
            Assessment {
                category: "Embedded media",
                risk: Risk::Medium,
                removable: false,
                explanation:
                    "Embedded media file is not JPEG or PNG, so MetScar left it unchanged.",
            },
        ));
    }
    Ok(())
}

/// Parse `docProps/core.xml` or `docProps/app.xml`: direct children of the root element.
fn parse_simple_props(
    xml: &[u8],
    source: &str,
    location: &str,
    findings: &mut Vec<Finding>,
) -> Result<(), String> {
    let mut reader = Reader::from_reader(xml);
    reader.config_mut().check_end_names = true;

    let mut buf = Vec::new();
    let mut stack: Vec<String> = Vec::new();
    let mut text_acc = String::new();
    let mut values_for_top: Vec<String> = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                text_acc.clear();
                let qname = e.name();
                let tag = qname.as_ref().to_owned();
                if stack.len() == 1 {
                    values_for_top.clear();
                }
                stack.push(tag);
            }
            Ok(Event::Empty(_)) => {}
            Ok(Event::Text(t)) => {
                let s: &str = t.as_ref();
                text_acc.push_str(s);
            }
            Ok(Event::CData(c)) => {
                let s: &str = c.as_ref();
                text_acc.push_str(s);
            }
            Ok(Event::GeneralRef(r)) => {
                let ent: &str = r.as_ref();
                push_xml_entity(&mut text_acc, ent);
            }
            Ok(Event::End(e)) => {
                let qname = e.name();
                let end_tag: &str = qname.as_ref();
                let popped = stack.pop();
                if popped.as_deref() != Some(end_tag) {
                    return Err(format!(
                        "Malformed XML in {location}: mismatched </{end_tag}>."
                    ));
                }
                let trimmed = text_acc.trim();
                if !trimmed.is_empty() {
                    values_for_top.push(trimmed.to_owned());
                }
                text_acc.clear();
                if stack.len() == 1 && !values_for_top.is_empty() {
                    let combined = values_for_top.join(", ");
                    let mut f = make_finding(findings.len(), source, end_tag, &combined, location);
                    f.removable = true;
                    findings.push(f);
                    values_for_top.clear();
                }
            }
            Ok(Event::Eof) => {
                if !stack.is_empty() {
                    return Err(format!("Truncated XML in {location}."));
                }
                break;
            }
            Ok(_) => {}
            Err(e) => return Err(format!("Malformed XML in {location}: {e}")),
        }
        buf.clear();
    }
    Ok(())
}

/// Parse `docProps/custom.xml`: `<property name="..."><vt:...>value</vt:...></property>`.
fn parse_custom_props(xml: &[u8], findings: &mut Vec<Finding>) -> Result<(), String> {
    let location = "DOCX docProps/custom.xml";
    let mut reader = Reader::from_reader(xml);
    reader.config_mut().check_end_names = true;

    let mut buf = Vec::new();
    let mut stack: Vec<String> = Vec::new();
    let mut current_prop: Option<String> = None;
    let mut text_acc = String::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                text_acc.clear();
                let qname = e.name();
                let tag = qname.as_ref().to_owned();
                if local_name(&tag) == "property" {
                    let mut name_val = String::from("(unnamed custom property)");
                    for attr_res in e.attributes() {
                        let attr = attr_res.map_err(|err| {
                            format!("Malformed XML attribute in {location}: {err}")
                        })?;
                        if attr.key.as_ref() == "name" {
                            name_val = attr.value.as_ref().to_owned();
                        }
                    }
                    current_prop = Some(name_val);
                }
                stack.push(tag);
            }
            Ok(Event::Empty(e)) => {
                let qname = e.name();
                if local_name(qname.as_ref()) == "property" {
                    let mut name_val = String::from("(unnamed custom property)");
                    for attr_res in e.attributes() {
                        let attr = attr_res.map_err(|err| {
                            format!("Malformed XML attribute in {location}: {err}")
                        })?;
                        if attr.key.as_ref() == "name" {
                            name_val = attr.value.as_ref().to_owned();
                        }
                    }
                    let mut f = make_finding(
                        findings.len(),
                        "DOCX custom",
                        &name_val,
                        "(empty)",
                        location,
                    );
                    if f.risk == Risk::Low {
                        f.risk = Risk::Medium;
                    }
                    f.removable = true;
                    findings.push(f);
                }
            }
            Ok(Event::Text(t)) => text_acc.push_str(t.as_ref()),
            Ok(Event::CData(c)) => text_acc.push_str(c.as_ref()),
            Ok(Event::GeneralRef(r)) => push_xml_entity(&mut text_acc, r.as_ref()),
            Ok(Event::End(e)) => {
                let qname = e.name();
                let end_tag: &str = qname.as_ref();
                if stack.pop().as_deref() != Some(end_tag) {
                    return Err(format!("Malformed XML in {location}."));
                }
                if local_name(end_tag) == "property" {
                    if let Some(prop_name) = current_prop.take() {
                        let val = text_acc.trim();
                        let display = if val.is_empty() { "(empty)" } else { val };
                        let mut f = make_finding(
                            findings.len(),
                            "DOCX custom",
                            &prop_name,
                            display,
                            location,
                        );
                        if f.risk == Risk::Low {
                            f.risk = Risk::Medium;
                        }
                        f.removable = true;
                        findings.push(f);
                    }
                    text_acc.clear();
                }
            }
            Ok(Event::Eof) => {
                if !stack.is_empty() {
                    return Err(format!("Truncated XML in {location}."));
                }
                break;
            }
            Ok(_) => {}
            Err(e) => return Err(format!("Malformed XML in {location}: {e}")),
        }
        buf.clear();
    }
    Ok(())
}

fn inspect_comments_xml(
    xml: &[u8],
    entry_name: &str,
    findings: &mut Vec<Finding>,
) -> Result<(), String> {
    let mut reader = Reader::from_reader(xml);
    let mut buf = Vec::new();
    let mut count: usize = 0;
    let mut authors: BTreeSet<String> = BTreeSet::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                let qname = e.name();
                if local_name(qname.as_ref()) == "comment" {
                    count += 1;
                    for attr_res in e.attributes() {
                        let attr = attr_res
                            .map_err(|err| format!("Malformed XML in {entry_name}: {err}"))?;
                        if local_name(attr.key.as_ref()) == "author" {
                            let a = attr.value.as_ref().trim();
                            if !a.is_empty() {
                                authors.insert(a.to_owned());
                            }
                        }
                    }
                }
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(e) => return Err(format!("Malformed XML in {entry_name}: {e}")),
        }
        buf.clear();
    }

    if count > 0 || entry_name.eq_ignore_ascii_case("word/comments.xml") {
        let author_note = if authors.is_empty() {
            String::new()
        } else {
            let list: Vec<&str> = authors.iter().map(String::as_str).collect();
            format!("; authors: {}", list.join(", "))
        };
        let label = if count > 0 {
            format!("{count} comment(s){author_note}")
        } else {
            "Comments part present".into()
        };
        findings.push(build_with_assessment(
            findings.len(),
            "Document Comments",
            &label,
            entry_name,
            Assessment {
                category: "Comments",
                risk: Risk::High,
                removable: false,
                explanation: "Review comments and author names inside the document are not removed automatically; delete them in Word before sharing.",
            },
        ));
    }
    Ok(())
}

fn inspect_people_xml(xml: &[u8], findings: &mut Vec<Finding>) -> Result<(), String> {
    let mut reader = Reader::from_reader(xml);
    let mut buf = Vec::new();
    let mut people: BTreeSet<String> = BTreeSet::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                let qname = e.name();
                if local_name(qname.as_ref()) == "person" {
                    for attr_res in e.attributes() {
                        let attr = attr_res
                            .map_err(|err| format!("Malformed XML in word/people.xml: {err}"))?;
                        if local_name(attr.key.as_ref()) == "author" {
                            let a = attr.value.as_ref().trim();
                            if !a.is_empty() {
                                people.insert(a.to_owned());
                            }
                        }
                    }
                }
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(e) => return Err(format!("Malformed XML in word/people.xml: {e}")),
        }
        buf.clear();
    }

    let val = if people.is_empty() {
        "word/people.xml present".into()
    } else {
        let list: Vec<&str> = people.iter().map(String::as_str).collect();
        format!("Authors: {}", list.join(", "))
    };
    findings.push(build_with_assessment(
        findings.len(),
        "Document People List",
        &val,
        "word/people.xml",
        Assessment {
            category: "Identity",
            risk: Risk::High,
            removable: false,
            explanation: "Lists people who authored or commented on the document; not removed automatically because comments or revisions may reference it.",
        },
    ));
    Ok(())
}

/// Deep scan of a Word XML part: tracked changes, rsid, paragraphs, tables,
/// hidden runs (`<w:vanish/>`), field codes (`<w:instrText>`), and bounded plain-text extraction.
fn scan_word_xml_deep(xml: &[u8], entry_name: &str) -> Result<WordXmlScan, String> {
    let mut reader = Reader::from_reader(xml);
    let mut buf = Vec::new();
    let mut out = WordXmlScan {
        tracked_count: 0,
        tracked_authors: BTreeSet::new(),
        rsid_count: 0,
        paragraph_count: 0,
        table_count: 0,
        hidden_runs: Vec::new(),
        field_codes: Vec::new(),
        plain_text: String::new(),
    };

    let mut in_run = false;
    let mut run_is_hidden = false;
    let mut run_text = String::new();
    let mut in_text_elem = false;
    let mut in_instr_elem = false;
    let mut instr_acc = String::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let qname = e.name();
                let local = local_name(qname.as_ref());
                handle_word_tag_attrs(&e, local, entry_name, &mut out)?;
                match local {
                    "p" => out.paragraph_count += 1,
                    "tbl" => out.table_count += 1,
                    "r" => {
                        in_run = true;
                        run_is_hidden = false;
                        run_text.clear();
                    }
                    "vanish" | "webHidden" if in_run => run_is_hidden = true,
                    "t" | "delText" => in_text_elem = true,
                    "instrText" => {
                        in_instr_elem = true;
                        instr_acc.clear();
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(e)) => {
                let qname = e.name();
                let local = local_name(qname.as_ref());
                handle_word_tag_attrs(&e, local, entry_name, &mut out)?;
                match local {
                    "p" => out.paragraph_count += 1,
                    "tbl" => out.table_count += 1,
                    "vanish" | "webHidden" if in_run => run_is_hidden = true,
                    "tab" if out.plain_text.len() < 6_000 => out.plain_text.push('\t'),
                    "br" | "cr" if out.plain_text.len() < 6_000 => out.plain_text.push('\n'),
                    _ => {}
                }
            }
            Ok(Event::Text(t)) => {
                let s: &str = t.as_ref();
                if in_text_elem {
                    if in_run {
                        run_text.push_str(s);
                    }
                    if out.plain_text.len() < 6_000 {
                        out.plain_text.push_str(s);
                    }
                } else if in_instr_elem {
                    instr_acc.push_str(s);
                }
            }
            Ok(Event::GeneralRef(r)) => {
                let ent: &str = r.as_ref();
                if in_text_elem {
                    if in_run {
                        push_xml_entity(&mut run_text, ent);
                    }
                    if out.plain_text.len() < 6_000 {
                        push_xml_entity(&mut out.plain_text, ent);
                    }
                } else if in_instr_elem {
                    push_xml_entity(&mut instr_acc, ent);
                }
            }
            Ok(Event::End(e)) => {
                let qname = e.name();
                let local = local_name(qname.as_ref());
                match local {
                    "t" | "delText" => in_text_elem = false,
                    "instrText" => {
                        in_instr_elem = false;
                        let cleaned = sanitize_value(&instr_acc);
                        if !cleaned.is_empty() && out.field_codes.len() < 20 {
                            out.field_codes.push(cleaned);
                        }
                        instr_acc.clear();
                    }
                    "r" => {
                        if run_is_hidden {
                            let cleaned = sanitize_value(&run_text);
                            if !cleaned.is_empty() && out.hidden_runs.len() < 15 {
                                out.hidden_runs.push(cleaned);
                            }
                        }
                        in_run = false;
                        run_is_hidden = false;
                        run_text.clear();
                    }
                    "p" | "tr" if out.plain_text.len() < 6_000 => out.plain_text.push('\n'),
                    "tc" if out.plain_text.len() < 6_000 => out.plain_text.push('\t'),
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(e) => return Err(format!("Malformed XML in {entry_name}: {e}")),
        }
        buf.clear();
    }

    Ok(out)
}

fn handle_word_tag_attrs(
    e: &quick_xml::events::BytesStart<'_>,
    local: &str,
    entry_name: &str,
    out: &mut WordXmlScan,
) -> Result<(), String> {
    let is_tracked = matches!(local, "ins" | "del" | "moveFrom" | "moveTo");
    if is_tracked {
        out.tracked_count += 1;
    }
    if local == "rsid" || local == "rsidRoot" {
        out.rsid_count += 1;
    }
    for attr_res in e.attributes() {
        let attr = attr_res.map_err(|err| format!("Malformed XML in {entry_name}: {err}"))?;
        let a_local = local_name(attr.key.as_ref());
        if a_local.starts_with("rsid") {
            out.rsid_count += 1;
        }
        if is_tracked && a_local == "author" {
            let author = attr.value.as_ref().trim();
            if !author.is_empty() {
                out.tracked_authors.insert(author.to_owned());
            }
        }
    }
    Ok(())
}

fn collect_external_rels(
    xml: &[u8],
    rels_name: &str,
    out: &mut BTreeSet<(String, String)>,
) -> Result<(), String> {
    let mut reader = Reader::from_reader(xml);
    let mut buf = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                let qname = e.name();
                if local_name(qname.as_ref()) != "Relationship" {
                    continue;
                }
                let mut is_external = false;
                let mut target = String::new();
                for attr_res in e.attributes() {
                    let attr =
                        attr_res.map_err(|err| format!("Malformed XML in {rels_name}: {err}"))?;
                    match attr.key.as_ref() {
                        "TargetMode" if attr.value.as_ref().eq_ignore_ascii_case("External") => {
                            is_external = true;
                        }
                        "Target" => {
                            target = attr.value.as_ref().to_owned();
                        }
                        _ => {}
                    }
                }
                if is_external && !target.is_empty() {
                    out.insert((rels_name.to_owned(), target));
                }
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(e) => return Err(format!("Malformed XML in {rels_name}: {e}")),
        }
        buf.clear();
    }
    Ok(())
}

fn strip_thumbnail_rels(xml: &[u8], removed_thumbs: &[String]) -> Result<Vec<u8>, String> {
    let thumb_lowers: Vec<String> = removed_thumbs
        .iter()
        .map(|s| s.to_ascii_lowercase())
        .collect();
    filter_xml_elements(xml, "_rels/.rels", |tag, attrs| {
        if local_name(tag) != "Relationship" {
            return true;
        }
        let mut is_thumb = false;
        for (k, v) in attrs {
            let v_low = v.to_ascii_lowercase();
            let v_trimmed = v_low.trim_start_matches('/');
            if (k == "Type" && v_low.ends_with("/metadata/thumbnail"))
                || (k == "Target" && thumb_lowers.iter().any(|t| t == v_trimmed))
            {
                is_thumb = true;
            }
        }
        !is_thumb
    })
}

fn strip_thumbnail_content_types(xml: &[u8], removed_thumbs: &[String]) -> Result<Vec<u8>, String> {
    let thumb_lowers: Vec<String> = removed_thumbs
        .iter()
        .map(|s| s.to_ascii_lowercase())
        .collect();
    filter_xml_elements(xml, "[Content_Types].xml", |tag, attrs| {
        if local_name(tag) != "Override" {
            return true;
        }
        for (k, v) in attrs {
            if k == "PartName" {
                let norm = v.to_ascii_lowercase();
                let trimmed = norm.trim_start_matches('/');
                if thumb_lowers.iter().any(|t| t == trimmed) {
                    return false;
                }
            }
        }
        true
    })
}

fn filter_xml_elements<F>(xml: &[u8], location: &str, keep: F) -> Result<Vec<u8>, String>
where
    F: Fn(&str, &[(String, String)]) -> bool,
{
    let mut reader = Reader::from_reader(xml);
    let mut writer = Writer::new(Cursor::new(Vec::with_capacity(xml.len())));
    let mut buf = Vec::new();
    let mut skip_depth: usize = 0;

    loop {
        let ev = reader
            .read_event_into(&mut buf)
            .map_err(|e| format!("Malformed XML in {location}: {e}"))?;
        match ev {
            Event::Eof => break,
            Event::Start(ref e) => {
                if skip_depth > 0 {
                    skip_depth += 1;
                } else {
                    let qname = e.name();
                    let attrs = collect_attrs(e, location)?;
                    if keep(qname.as_ref(), &attrs) {
                        writer
                            .write_event(Event::Start(e.to_owned()))
                            .map_err(|err| format!("Failed writing XML for {location}: {err}"))?;
                    } else {
                        skip_depth = 1;
                    }
                }
            }
            Event::End(ref e) => {
                if skip_depth > 0 {
                    skip_depth -= 1;
                } else {
                    writer
                        .write_event(Event::End(e.to_owned()))
                        .map_err(|err| format!("Failed writing XML for {location}: {err}"))?;
                }
            }
            Event::Empty(ref e) => {
                if skip_depth == 0 {
                    let qname = e.name();
                    let attrs = collect_attrs(e, location)?;
                    if keep(qname.as_ref(), &attrs) {
                        writer
                            .write_event(Event::Empty(e.to_owned()))
                            .map_err(|err| format!("Failed writing XML for {location}: {err}"))?;
                    }
                }
            }
            other => {
                if skip_depth == 0 {
                    writer
                        .write_event(other.into_owned())
                        .map_err(|err| format!("Failed writing XML for {location}: {err}"))?;
                }
            }
        }
        buf.clear();
    }
    Ok(writer.into_inner().into_inner())
}

fn collect_attrs(
    e: &quick_xml::events::BytesStart<'_>,
    location: &str,
) -> Result<Vec<(String, String)>, String> {
    let mut out = Vec::new();
    for attr_res in e.attributes() {
        let attr =
            attr_res.map_err(|err| format!("Malformed XML attribute in {location}: {err}"))?;
        out.push((attr.key.as_ref().to_owned(), attr.value.as_ref().to_owned()));
    }
    Ok(out)
}

fn local_name(qname: &str) -> &str {
    qname.rsplit_once(':').map_or(qname, |(_, local)| local)
}

fn push_xml_entity(out: &mut String, entity: &str) {
    match entity {
        "amp" => out.push('&'),
        "lt" => out.push('<'),
        "gt" => out.push('>'),
        "quot" => out.push('"'),
        "apos" => out.push('\''),
        _ => {
            let decoded = if let Some(hex) = entity
                .strip_prefix("#x")
                .or_else(|| entity.strip_prefix("#X"))
            {
                u32::from_str_radix(hex, 16).ok().and_then(char::from_u32)
            } else if let Some(dec) = entity.strip_prefix('#') {
                dec.parse::<u32>().ok().and_then(char::from_u32)
            } else {
                None
            };
            if let Some(ch) = decoded {
                out.push(ch);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build_zip(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut cursor = Cursor::new(Vec::new());
        {
            let mut z = ZipWriter::new(&mut cursor);
            let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
            for (name, data) in files {
                let _ = z.start_file(*name, opts);
                let _ = z.write_all(data);
            }
            let _ = z.finish();
        }
        cursor.into_inner()
    }

    #[test]
    fn cleans_docprops_thumbnail_and_preserves_valid_rels_and_1980_timestamps() {
        let content_types = br#"<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/docProps/thumbnail.jpeg" ContentType="image/jpeg"/>
</Types>"#;
        let rels = br#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail" Target="docProps/thumbnail.jpeg"/>
</Relationships>"#;
        let core = br#"<?xml version="1.0" encoding="UTF-8"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:creator>TEST_AUTHOR</dc:creator>
  <cp:lastModifiedBy>TEST_EDITOR</cp:lastModifiedBy>
</cp:coreProperties>"#;
        let app = br#"<?xml version="1.0" encoding="UTF-8"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
  <Company>Secret Corp</Company>
  <Application>Microsoft Office Word</Application>
</Properties>"#;
        let custom = br#"<?xml version="1.0" encoding="UTF-8"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">
  <property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="ProjectCode"><vt:lpwstr>ALPHA-9</vt:lpwstr></property>
</Properties>"#;
        let doc = br#"<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p></w:body></w:document>"#;

        let docx = build_zip(&[
            ("[Content_Types].xml", content_types),
            ("_rels/.rels", rels),
            ("docProps/core.xml", core),
            ("docProps/app.xml", app),
            ("docProps/custom.xml", custom),
            ("docProps/thumbnail.jpeg", b"fake-thumb"),
            ("word/document.xml", doc),
        ]);

        let before = inspect(&docx);
        assert!(before.is_ok());
        if let Ok(ins) = before {
            assert!(ins.findings.iter().any(|f| f.field == "dc:creator"
                && f.value == "TEST_AUTHOR"
                && f.risk == Risk::High));
            assert!(ins
                .findings
                .iter()
                .any(|f| f.field == "Company" && f.value == "Secret Corp" && f.risk == Risk::High));
            assert!(ins
                .findings
                .iter()
                .any(|f| f.field == "ProjectCode" && f.value == "ALPHA-9"));
            assert!(ins
                .findings
                .iter()
                .any(|f| f.field == "Document Thumbnail" && f.risk == Risk::High));
            assert!(ins
                .details
                .text_preview
                .as_deref()
                .is_some_and(|t| t.contains("Hello")));
            assert_eq!(ins.details.structure.len(), 7);
        }

        let cleaned = clean(&docx);
        assert!(cleaned.is_ok());
        if let Ok(c) = cleaned {
            let after = inspect(&c.bytes);
            assert!(after.is_ok());
            if let Ok(a) = after {
                assert!(
                    a.findings.is_empty(),
                    "expected 0 findings after clean, got {:?}",
                    a.findings
                );
            }
            let mut z = ZipArchive::new(Cursor::new(&c.bytes)).ok();
            assert!(z.is_some());
            if let Some(ref mut archive) = z {
                for i in 0..archive.len() {
                    if let Ok(mut entry) = archive.by_index(i) {
                        let ename = entry.name().map(|c| c.into_owned()).unwrap_or_default();
                        assert!(!ename.contains("thumbnail"));
                        if let Some(dt) = entry.last_modified() {
                            assert_eq!((dt.year(), dt.month(), dt.day()), (1980, 1, 1));
                        }
                        if ename == "_rels/.rels" || ename == "[Content_Types].xml" {
                            let mut txt = String::new();
                            let _ = entry.read_to_string(&mut txt);
                            assert!(!txt.contains("thumbnail"));
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn reports_comments_tracked_changes_rsid_hidden_text_field_codes_and_macros() {
        let content_types = br#"<Types/>"#;
        let doc =
            br#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
          <w:body>
            <w:p w:rsidR="00AA11BB">
              <w:ins w:author="TEST_AUTHOR"><w:r><w:t>Added</w:t></w:r></w:ins>
              <w:r><w:rPr><w:vanish/></w:rPr><w:t>SECRET_HIDDEN_TEXT</w:t></w:r>
              <w:r><w:instrText>INCLUDEPICTURE "C:\\Users\\alice\\secret.png"</w:instrText></w:r>
            </w:p>
          </w:body>
        </w:document>"#;
        let comments =
            br#"<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
          <w:comment w:id="0" w:author="REVIEWER_A"/>
        </w:comments>"#;
        let doc_rels = br#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.invalid/secret" TargetMode="External"/>
        </Relationships>"#;

        let docx = build_zip(&[
            ("[Content_Types].xml", content_types),
            ("word/document.xml", doc),
            ("word/comments.xml", comments),
            ("word/_rels/document.xml.rels", doc_rels),
            ("word/vbaProject.bin", b"fake-vba"),
            ("customXml/item1.xml", b"<root/>"),
        ]);

        let ins = inspect(&docx);
        assert!(ins.is_ok());
        if let Ok(r) = ins {
            assert!(r
                .findings
                .iter()
                .any(|f| f.field == "Document Comments" && !f.removable && f.risk == Risk::High));
            assert!(r
                .findings
                .iter()
                .any(|f| f.field == "Tracked Changes" && !f.removable && f.risk == Risk::High));
            assert!(r
                .findings
                .iter()
                .any(|f| f.field == "Hidden Text Runs (<w:vanish/>)"
                    && f.value.contains("SECRET_HIDDEN_TEXT")));
            assert!(r
                .findings
                .iter()
                .any(|f| f.field == "Word Field Codes (<w:instrText>)"
                    && f.value.contains("INCLUDEPICTURE")));
            assert!(r
                .findings
                .iter()
                .any(|f| f.field == "Embedded OLE Objects / Macros" && f.risk == Risk::High));
            assert!(r
                .findings
                .iter()
                .any(|f| f.field == "Revision Session IDs (rsid)" && !f.removable));
            assert!(r
                .findings
                .iter()
                .any(|f| f.field == "External Link / Resource" && !f.removable));
            assert!(r
                .findings
                .iter()
                .any(|f| f.field == "Custom XML Data" && !f.removable));
        }
    }

    #[test]
    fn rejects_path_traversal_duplicates_and_zip_bomb() {
        let traversal = build_zip(&[
            ("[Content_Types].xml", b"<Types/>"),
            ("word/document.xml", b"<w:document/>"),
            ("../evil.txt", b"boom"),
        ]);
        assert!(inspect(&traversal).is_err());

        let dup = build_zip(&[
            ("[Content_Types].xml", b"<Types/>"),
            ("word/document.xml", b"<w:document/>"),
            ("word/DOCUMENT.xml", b"<w:document/>"),
        ]);
        assert!(inspect(&dup).is_err());

        let mut fake_dup = build_zip(&[
            ("[Content_Types].xml", b"<Types/>"),
            ("word/document.xml", b"<w:document/>"),
        ]);
        if let Some(count_byte) = fake_dup
            .len()
            .checked_sub(12)
            .and_then(|i| fake_dup.get_mut(i))
        {
            *count_byte = count_byte.saturating_add(1);
        }
        assert!(inspect(&fake_dup).is_err());

        let zeros = vec![0_u8; 2 * 1024 * 1024];
        let bomb = build_zip(&[
            ("[Content_Types].xml", b"<Types/>"),
            ("word/document.xml", b"<w:document/>"),
            ("word/bomb.xml", &zeros),
        ]);
        let res = inspect(&bomb);
        assert!(res.is_err());
        if let Err(msg) = res {
            assert!(msg.contains("zip bomb") || msg.contains("ratio"));
        }
    }

    #[test]
    fn docx_edit_updates_core_app_and_custom_xml_and_preserves_timestamps() {
        let docx = build_zip(&[
            (
                "[Content_Types].xml",
                br#"<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>"#,
            ),
            (
                "_rels/.rels",
                br#"<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>"#,
            ),
            ("word/document.xml", br#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Body</w:t></w:r></w:p></w:body></w:document>"#),
            ("docProps/core.xml", br#"<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>OLD_CREATOR</dc:creator></cp:coreProperties>"#),
        ]);

        let mut patch = MetadataEditPatch {
            strip_other_tags: true,
            ..MetadataEditPatch::default()
        };
        patch.fields.insert("title".into(), "Q4 & Final".into());
        patch
            .fields
            .insert("author".into(), "Editorial Desk".into());
        patch.fields.insert("company".into(), "Field Studio".into());
        patch
            .custom_fields
            .insert("Release".into(), "2026-R4".into());

        let out = crate::edit(&docx, "brief.docx", &patch);
        assert_eq!(out.report.status, Some(crate::Status::Pass));
        assert!(out.output.is_some());
        assert!(out
            .report
            .after
            .iter()
            .any(|f| f.field == "dc:title" && f.value == "Q4 & Final"));
        assert!(out
            .report
            .after
            .iter()
            .any(|f| f.field == "dc:creator" && f.value == "Editorial Desk"));
        assert!(out
            .report
            .after
            .iter()
            .any(|f| f.field == "Company" && f.value == "Field Studio"));
        assert!(out
            .report
            .after
            .iter()
            .any(|f| f.field == "Release" && f.value == "2026-R4"));
        assert!(!out.report.after.iter().any(|f| f.value == "OLD_CREATOR"));
    }
}
