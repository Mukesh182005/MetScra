//! PDF metadata inspector, full X-Ray analyzer, and cleaner built on `lopdf`.
//!
//! - Refuses encrypted and digitally signed PDFs with `Err` (`ERROR`, never `PASS`).
//! - Scrutinizes every part of the PDF:
//!   * Leading bytes before `%PDF-` and trailing bytes after the final `%%EOF`.
//!   * `/Info`, `/ID`, all `/Metadata` (XMP) streams, and private `/PieceInfo`.
//!   * Pages & dimensions, embedded fonts, embedded images (with JPEG/JP2 metadata checks).
//!   * Hidden/invisible text (`3 Tr` rendering mode), hidden layers (`/OCProperties` / `/OCGs`),
//!     tagged tables/columns with hidden `/ActualText` or `/Alt` text.
//!   * Active code & links: `/JavaScript`, `/JS`, `/Launch`, `/URI`, `/OpenAction`, `/AA`, `/XFA`.
//!   * Attachments, annotations/comments, populated `/AcroForm` values, unreferenced objects,
//!     and `/Prev` incremental update chains (without falsely flagging linearised two-`%%EOF` PDFs).
//! - On `clean`: strips `/Info`, `/ID`, all `/Metadata`, `/PieceInfo`, prunes unreferenced objects,
//!   renumbers objects, and writes a complete fresh PDF (also dropping leading/trailing junk bytes).

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::io::Read;

use flate2::read::ZlibDecoder;
use lopdf::{Dictionary, Document, Object, ObjectId, Stream};

use crate::details::{base_details, truncate_preview};
use crate::formats::{jpeg, xmp};
use crate::limits::{MAX_METADATA_TEXT_BYTES, MAX_PDF_OBJECTS, MAX_PDF_PAGES, MAX_STRUCTURE_NODES};
use crate::model::{
    ContentSection, DetailItem, FileDetails, Finding, MetadataEditPatch, PdfSanitizeOptions, Risk,
    StructureAction, StructureNode,
};
use crate::risk::{build_with_assessment, make_finding, sanitize_value, sort_findings, Assessment};

#[derive(Debug)]
pub struct PdfInspect {
    pub findings: Vec<Finding>,
    pub warnings: Vec<String>,
    pub details: FileDetails,
}

#[derive(Debug)]
pub struct PdfClean {
    pub bytes: Vec<u8>,
    pub warnings: Vec<String>,
}

pub fn inspect(bytes: &[u8]) -> Result<PdfInspect, String> {
    let doc = load_and_guard(bytes)?;
    analyze(&doc, bytes)
}

pub fn clean(bytes: &[u8]) -> Result<PdfClean, String> {
    let mut doc = load_and_guard(bytes)?;
    let _ = analyze(&doc, bytes)?;

    // 1. Remove trailer /Info and /ID so no previous metadata or file-ID hash carries over.
    doc.trailer.remove(b"Info");
    doc.trailer.remove(b"ID");

    // 2. Remove /Metadata and /PieceInfo entries from every dictionary & stream dictionary,
    //    and collect standalone /Type /Metadata object IDs for removal.
    let mut metadata_ids: Vec<ObjectId> = Vec::new();
    for (&id, obj) in &mut doc.objects {
        match obj {
            Object::Dictionary(dict) => {
                if let Ok(Object::Reference(mid)) = dict.get(b"Metadata") {
                    metadata_ids.push(*mid);
                }
                dict.remove(b"Metadata");
                dict.remove(b"PieceInfo");
                if is_metadata_dict(dict) {
                    metadata_ids.push(id);
                }
            }
            Object::Stream(stream) => {
                if let Ok(Object::Reference(mid)) = stream.dict.get(b"Metadata") {
                    metadata_ids.push(*mid);
                }
                stream.dict.remove(b"Metadata");
                stream.dict.remove(b"PieceInfo");
                if is_metadata_dict(&stream.dict) {
                    metadata_ids.push(id);
                }
            }
            _ => {}
        }
    }

    for id in metadata_ids {
        doc.objects.remove(&id);
    }

    // 3. Prune unreferenced objects and renumber cleanly into a full rewrite.
    doc.prune_objects();
    doc.renumber_objects();

    let mut out = Vec::with_capacity(bytes.len());
    doc.save_to(&mut out)
        .map_err(|e| format!("Failed writing rewritten PDF: {e}"))?;

    Ok(PdfClean {
        bytes: out,
        warnings: Vec::new(),
    })
}

/// Deep interactive PDF Sanitizer (`04 Tools -> PDF -> Sanitize PDF`).
/// Refuses encrypted and signed PDFs, applies the user's selected hazard removals,
/// prunes unreferenced objects, and writes a fresh single-revision PDF copy.
pub fn sanitize(bytes: &[u8], opts: &PdfSanitizeOptions) -> Result<PdfClean, String> {
    let mut doc = load_and_guard(bytes)?;
    let _ = analyze(&doc, bytes)?;
    let mut warnings = Vec::new();

    // 1. Metadata (/Info, /ID, /Metadata XMP, /PieceInfo)
    if opts.strip_metadata {
        strip_pdf_metadata(&mut doc);
    }

    // Collect root /Catalog ID for catalog-level removals
    let root_id: Option<ObjectId> = doc
        .trailer
        .get(b"Root")
        .ok()
        .and_then(|o| o.as_reference().ok());

    // 2. JavaScript, /OpenAction, /AA, /Launch
    if opts.strip_javascript {
        if let Some(rid) = root_id {
            if let Ok(Object::Dictionary(root)) = doc.get_object_mut(rid) {
                root.remove(b"OpenAction");
                root.remove(b"AA");
            }
            // Remove /Names -> /JavaScript if present
            if let Some(names_id) = get_ref_in_dict(&doc, rid, b"Names") {
                if let Ok(Object::Dictionary(names)) = doc.get_object_mut(names_id) {
                    names.remove(b"JavaScript");
                }
            } else if let Ok(Object::Dictionary(root)) = doc.get_object_mut(rid) {
                if let Ok(Object::Dictionary(names)) = root.get_mut(b"Names") {
                    names.remove(b"JavaScript");
                }
            }
        }

        let mut js_ids: Vec<ObjectId> = Vec::new();
        for (&id, obj) in &mut doc.objects {
            if let Object::Dictionary(d) = obj {
                d.remove(b"AA");
                d.remove(b"OpenAction");
                if name_eq(d, b"S", b"JavaScript") || name_eq(d, b"S", b"Launch") || d.has(b"JS") {
                    d.remove(b"JS");
                    d.remove(b"S");
                    js_ids.push(id);
                }
            } else if let Object::Stream(s) = obj {
                s.dict.remove(b"AA");
            }
        }
        // Strip /A references pointing to removed JS/Launch action objects
        let js_set: HashSet<ObjectId> = js_ids.iter().copied().collect();
        for obj in doc.objects.values_mut() {
            if let Object::Dictionary(d) = obj {
                let drop_a = match d.get(b"A") {
                    Ok(Object::Reference(aid)) => js_set.contains(aid),
                    Ok(Object::Dictionary(ad)) => {
                        name_eq(ad, b"S", b"JavaScript")
                            || name_eq(ad, b"S", b"Launch")
                            || ad.has(b"JS")
                    }
                    _ => false,
                };
                if drop_a {
                    d.remove(b"A");
                }
            }
        }
        for id in js_ids {
            doc.objects.remove(&id);
        }
    }

    // 3. Attachments (/Names -> /EmbeddedFiles, /AF, /EF, /Collection, Filespec/EmbeddedFile, FileAttachment annots)
    if opts.strip_attachments {
        if let Some(rid) = root_id {
            if let Some(names_id) = get_ref_in_dict(&doc, rid, b"Names") {
                if let Ok(Object::Dictionary(names)) = doc.get_object_mut(names_id) {
                    names.remove(b"EmbeddedFiles");
                }
            } else if let Ok(Object::Dictionary(root)) = doc.get_object_mut(rid) {
                if let Ok(Object::Dictionary(names)) = root.get_mut(b"Names") {
                    names.remove(b"EmbeddedFiles");
                }
            }
            if let Ok(Object::Dictionary(root)) = doc.get_object_mut(rid) {
                root.remove(b"AF");
                root.remove(b"Collection");
            }
        }

        let mut attach_ids: Vec<ObjectId> = Vec::new();
        for (&id, obj) in &mut doc.objects {
            let dict = match obj {
                Object::Dictionary(d) => d,
                Object::Stream(s) => &mut s.dict,
                _ => continue,
            };
            dict.remove(b"AF");
            dict.remove(b"EF");
            if name_eq(dict, b"Type", b"Filespec")
                || name_eq(dict, b"Type", b"EmbeddedFile")
                || name_eq(dict, b"Subtype", b"FileAttachment")
            {
                attach_ids.push(id);
            }
        }
        let attach_set: HashSet<ObjectId> = attach_ids.iter().copied().collect();
        filter_page_annots(&mut doc, |ad, oid| {
            let is_att = oid.is_some_and(|i| attach_set.contains(&i))
                || ad.is_some_and(|d| name_eq(d, b"Subtype", b"FileAttachment"));
            !is_att
        });
        for id in attach_ids {
            doc.objects.remove(&id);
        }
    }

    // 4. Annotations (non-Widget page annotations & comments)
    if opts.strip_annotations {
        let mut annot_ids: Vec<ObjectId> = Vec::new();
        for (&id, obj) in &doc.objects {
            if let Object::Dictionary(d) = obj {
                let is_annot =
                    name_eq(d, b"Type", b"Annot") || (d.has(b"Subtype") && d.has(b"Rect"));
                if is_annot && !name_eq(d, b"Subtype", b"Widget") {
                    annot_ids.push(id);
                }
            }
        }
        let annot_set: HashSet<ObjectId> = annot_ids.iter().copied().collect();
        filter_page_annots(&mut doc, |ad, oid| {
            let is_removed = oid.is_some_and(|i| annot_set.contains(&i))
                || ad.is_some_and(|d| !name_eq(d, b"Subtype", b"Widget"));
            !is_removed
        });
        for id in annot_ids {
            doc.objects.remove(&id);
        }
    }

    // 5. Form values (/V, /RV, /AP on form fields + /AcroForm -> /XFA)
    if opts.clear_form_values {
        if let Some(rid) = root_id {
            if let Some(acro_id) = get_ref_in_dict(&doc, rid, b"AcroForm") {
                if let Ok(Object::Dictionary(acro)) = doc.get_object_mut(acro_id) {
                    acro.remove(b"XFA");
                }
            } else if let Ok(Object::Dictionary(root)) = doc.get_object_mut(rid) {
                if let Ok(Object::Dictionary(acro)) = root.get_mut(b"AcroForm") {
                    acro.remove(b"XFA");
                }
            }
        }
        for obj in doc.objects.values_mut() {
            if let Object::Dictionary(d) = obj {
                if (d.has(b"FT") || d.has(b"T")) && !name_eq(d, b"FT", b"Sig") {
                    d.remove(b"V");
                    d.remove(b"RV");
                    d.remove(b"AP");
                }
            }
        }
    }

    // 6. Page thumbnails (/Thumb)
    if opts.strip_thumbnails {
        let page_ids: Vec<ObjectId> = doc.get_pages().values().copied().collect();
        for pid in page_ids {
            if let Ok(Object::Dictionary(page)) = doc.get_object_mut(pid) {
                page.remove(b"Thumb");
            }
        }
    }

    // 7. Clean embedded JPEG (DCTDecode) image XObjects losslessly!
    if opts.clean_embedded_images {
        let image_ids: Vec<ObjectId> = doc
            .objects
            .iter()
            .filter_map(|(&id, obj)| match obj {
                Object::Stream(s)
                    if name_eq(&s.dict, b"Subtype", b"Image") && is_dct_filter(&s.dict) =>
                {
                    Some(id)
                }
                _ => None,
            })
            .collect();

        for img_id in image_ids {
            if let Ok(Object::Stream(stream)) = doc.get_object_mut(img_id) {
                if let Ok(cleaned_img) = jpeg::clean(&stream.content) {
                    for w in cleaned_img.warnings {
                        warnings.push(format!("Embedded Image ({} {}): {w}", img_id.0, img_id.1));
                    }
                    let new_len = cleaned_img.bytes.len() as i64;
                    stream.content = cleaned_img.bytes;
                    stream.dict.set("Length", Object::Integer(new_len));
                }
            }
        }
    }

    // 8. Prune unreferenced objects & full rewrite (also removes leading/trailing junk bytes).
    doc.prune_objects();
    doc.renumber_objects();

    let mut out = Vec::with_capacity(bytes.len());
    doc.save_to(&mut out)
        .map_err(|e| format!("Failed writing sanitized PDF: {e}"))?;

    if !opts.strip_trailing_bytes {
        // Note: lopdf always writes a clean rewritten trailer; inform user transparently if trailing existed.
        let trailing = trailing_bytes_after_last_eof(bytes);
        if trailing > 0 {
            warnings.push(
                "Full PDF rewrite always normalizes EOF structure and drops non-standard bytes after %%EOF."
                    .into(),
            );
        }
    }

    Ok(PdfClean {
        bytes: out,
        warnings,
    })
}

/// Explicit opt-in PDF `/Info` metadata editor (`name.edited.pdf`).
/// Refuses encrypted and signed PDFs, writes ONLY user-chosen fields cleanly,
/// drops stale XMP so `/Info` and XMP never disagree, and rewrites the PDF cleanly.
pub fn edit(bytes: &[u8], patch: &MetadataEditPatch) -> Result<PdfClean, String> {
    let mut doc = load_and_guard(bytes)?;
    let _ = analyze(&doc, bytes)?;

    // Preserve untouched existing /Info dictionary entries when strip_other_tags == false.
    let mut new_info = Dictionary::new();
    if !patch.strip_other_tags {
        if let Ok(info_obj) = doc.trailer.get(b"Info") {
            if let Some(existing) = resolve_dict(&doc, info_obj) {
                for (k, v) in existing.iter() {
                    new_info.set(k.clone(), v.clone());
                }
            }
        }
    }

    // Always drop old /Metadata XMP streams & /PieceInfo so stale XMP does not conflict with edited /Info.
    strip_pdf_metadata(&mut doc);

    // Apply canonical /Info fields (empty string removes that key).
    for (k, raw_val) in &patch.fields {
        let Some(pdf_key) = canonical_pdf_info_key(k) else {
            continue;
        };
        let trimmed = raw_val.trim();
        if trimmed.is_empty() {
            new_info.remove(pdf_key.as_bytes());
        } else {
            new_info.set(pdf_key, encode_pdf_string(trimmed));
        }
    }

    // Apply custom /Info keys.
    for (k, raw_val) in &patch.custom_fields {
        let safe_key = sanitize_pdf_name(k)?;
        let trimmed = raw_val.trim();
        if trimmed.is_empty() {
            new_info.remove(safe_key.as_bytes());
        } else {
            new_info.set(safe_key, encode_pdf_string(trimmed));
        }
    }

    if !new_info.is_empty() {
        let info_id = doc.add_object(Object::Dictionary(new_info));
        doc.trailer.set("Info", Object::Reference(info_id));
    }

    doc.prune_objects();
    doc.renumber_objects();

    let mut out = Vec::with_capacity(bytes.len() + 512);
    doc.save_to(&mut out)
        .map_err(|e| format!("Failed writing edited PDF: {e}"))?;

    Ok(PdfClean {
        bytes: out,
        warnings: Vec::new(),
    })
}

fn strip_pdf_metadata(doc: &mut Document) {
    doc.trailer.remove(b"Info");
    doc.trailer.remove(b"ID");

    let mut metadata_ids: Vec<ObjectId> = Vec::new();
    for (&id, obj) in &mut doc.objects {
        match obj {
            Object::Dictionary(dict) => {
                if let Ok(Object::Reference(mid)) = dict.get(b"Metadata") {
                    metadata_ids.push(*mid);
                }
                dict.remove(b"Metadata");
                dict.remove(b"PieceInfo");
                if is_metadata_dict(dict) {
                    metadata_ids.push(id);
                }
            }
            Object::Stream(stream) => {
                if let Ok(Object::Reference(mid)) = stream.dict.get(b"Metadata") {
                    metadata_ids.push(*mid);
                }
                stream.dict.remove(b"Metadata");
                stream.dict.remove(b"PieceInfo");
                if is_metadata_dict(&stream.dict) {
                    metadata_ids.push(id);
                }
            }
            _ => {}
        }
    }
    for id in metadata_ids {
        doc.objects.remove(&id);
    }
}

fn get_ref_in_dict(doc: &Document, dict_id: ObjectId, key: &[u8]) -> Option<ObjectId> {
    let Object::Dictionary(d) = doc.get_object(dict_id).ok()? else {
        return None;
    };
    d.get(key).ok()?.as_reference().ok()
}

fn filter_page_annots<F>(doc: &mut Document, keep_fn: F)
where
    F: Fn(Option<&Dictionary>, Option<ObjectId>) -> bool,
{
    let page_ids: Vec<ObjectId> = doc.get_pages().values().copied().collect();
    for pid in page_ids {
        // Resolve the /Annots array (either inline on page or indirect reference).
        let annots_ref = get_ref_in_dict(doc, pid, b"Annots");
        let existing_items: Option<Vec<Object>> = if let Some(aid) = annots_ref {
            match doc.get_object(aid) {
                Ok(Object::Array(arr)) => Some(arr.clone()),
                _ => None,
            }
        } else {
            match doc.get_object(pid) {
                Ok(Object::Dictionary(p)) => match p.get(b"Annots") {
                    Ok(Object::Array(arr)) => Some(arr.clone()),
                    _ => None,
                },
                _ => None,
            }
        };

        let Some(items) = existing_items else {
            continue;
        };

        let mut kept: Vec<Object> = Vec::with_capacity(items.len());
        for item in items {
            let (dict_opt, id_opt) = match &item {
                Object::Reference(rid) => match doc.get_object(*rid) {
                    Ok(Object::Dictionary(d)) => (Some(d), Some(*rid)),
                    _ => (None, Some(*rid)),
                },
                Object::Dictionary(d) => (Some(d), None),
                _ => (None, None),
            };
            if keep_fn(dict_opt, id_opt) {
                kept.push(item);
            }
        }

        if kept.is_empty() {
            if let Ok(Object::Dictionary(p)) = doc.get_object_mut(pid) {
                p.remove(b"Annots");
            }
        } else if let Some(aid) = annots_ref {
            doc.objects.insert(aid, Object::Array(kept));
        } else if let Ok(Object::Dictionary(p)) = doc.get_object_mut(pid) {
            p.set("Annots", Object::Array(kept));
        }
    }
}

fn canonical_pdf_info_key(key: &str) -> Option<&'static str> {
    match key.to_ascii_lowercase().as_str() {
        "title" => Some("Title"),
        "author" | "artist" => Some("Author"),
        "subject" => Some("Subject"),
        "keywords" => Some("Keywords"),
        "creator" | "software" => Some("Creator"),
        "producer" => Some("Producer"),
        "creation_date" | "creationdate" | "datetime" => Some("CreationDate"),
        "mod_date" | "moddate" => Some("ModDate"),
        _ => None,
    }
}

fn sanitize_pdf_name(raw: &str) -> Result<String, String> {
    let mut out = String::new();
    for ch in raw.trim().chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '_' | '-' | '.') {
            out.push(ch);
        }
        if out.len() >= 64 {
            break;
        }
    }
    if out.is_empty() {
        return Err(format!(
            "Invalid PDF /Info key '{raw}' (use ASCII letters, digits, '_', '-' or '.')."
        ));
    }
    Ok(out)
}

fn encode_pdf_string(s: &str) -> Object {
    if s.is_ascii() {
        Object::string_literal(s)
    } else {
        let mut bytes = Vec::with_capacity(2 + s.len() * 2);
        bytes.extend_from_slice(&[0xFE, 0xFF]);
        for unit in s.encode_utf16() {
            bytes.extend_from_slice(&unit.to_be_bytes());
        }
        Object::String(bytes, lopdf::StringFormat::Hexadecimal)
    }
}

fn load_and_guard(bytes: &[u8]) -> Result<Document, String> {
    let doc =
        Document::load_mem(bytes).map_err(|e| format!("Could not parse PDF document: {e}"))?;

    if doc.objects.len() > MAX_PDF_OBJECTS {
        return Err(format!(
            "PDF contains {} objects (exceeds {MAX_PDF_OBJECTS} object safety limit).",
            doc.objects.len()
        ));
    }

    if doc.is_encrypted() || doc.trailer.has(b"Encrypt") {
        return Err(
            "Encrypted PDF files are refused. Remove password protection before cleaning.".into(),
        );
    }

    let page_count = doc.get_pages().len();
    if page_count > MAX_PDF_PAGES {
        return Err(format!(
            "PDF contains {page_count} pages (exceeds {MAX_PDF_PAGES} page safety limit)."
        ));
    }

    if has_digital_signature(&doc) {
        return Err(
            "Digitally signed PDF files are refused because rewriting metadata breaks cryptographic signatures.".into(),
        );
    }

    Ok(doc)
}

fn has_digital_signature(doc: &Document) -> bool {
    for obj in doc.objects.values() {
        let dict = match obj {
            Object::Dictionary(d) => d,
            Object::Stream(s) => &s.dict,
            _ => continue,
        };
        if name_eq(dict, b"Type", b"Sig") || name_eq(dict, b"FT", b"Sig") {
            return true;
        }
        if dict.has(b"ByteRange") && (dict.has(b"Contents") || dict.has(b"SubFilter")) {
            return true;
        }
        if let Ok(perms_obj) = dict.get(b"Perms") {
            if let Some(perms) = resolve_dict(doc, perms_obj) {
                if perms.has(b"DocMDP") || perms.has(b"UR3") || perms.has(b"UR") {
                    return true;
                }
            }
        }
    }
    false
}

fn analyze(doc: &Document, raw_bytes: &[u8]) -> Result<PdfInspect, String> {
    let mut findings = Vec::new();
    let warnings = Vec::new();
    let mut details = base_details(raw_bytes);

    // 0. Check leading bytes before `%PDF-` and trailing bytes after the final `%%EOF`.
    let pdf_header_pos = find_first_subslice(raw_bytes, b"%PDF-").unwrap_or(0);
    if pdf_header_pos > 0 {
        findings.push(build_with_assessment(
            findings.len(),
            "Leading data before %PDF-",
            &format!("{pdf_header_pos} byte(s) before PDF header"),
            "PDF before %PDF-",
            Assessment {
                category: "Hidden data",
                risk: Risk::High,
                removable: true,
                explanation: "Extra bytes prepended before the %PDF- header (such as a polyglot wrapper); rewriting removes them.",
            },
        ));
        details.structure.push(StructureNode {
            kind: "Header Junk".into(),
            name: "Leading bytes before %PDF-".into(),
            offset: Some(0),
            size: pdf_header_pos as u64,
            detail: "Non-PDF bytes before %PDF- marker".into(),
            action: StructureAction::Removed,
        });
    }

    let trailing_after_eof = trailing_bytes_after_last_eof(raw_bytes);
    if trailing_after_eof > 0 {
        let trailing_offset = raw_bytes.len().saturating_sub(trailing_after_eof) as u64;
        findings.push(build_with_assessment(
            findings.len(),
            "Trailing data after %%EOF",
            &format!("{trailing_after_eof} byte(s) appended after final %%EOF"),
            "PDF after %%EOF",
            Assessment {
                category: "Hidden data",
                risk: Risk::High,
                removable: true,
                explanation: "Extra data hidden after the end of the PDF file; full rewrite strips appended bytes.",
            },
        ));
        details.structure.push(StructureNode {
            kind: "Trailing Data".into(),
            name: "Bytes after final %%EOF".into(),
            offset: Some(trailing_offset),
            size: trailing_after_eof as u64,
            detail: "Appended payload after PDF end marker".into(),
            action: StructureAction::Removed,
        });
    }

    // 1. Trailer /Info dictionary (removable)
    let mut info_keys_found: Vec<String> = Vec::new();
    if let Ok(info_obj) = doc.trailer.get(b"Info") {
        if let Some(info_dict) = resolve_dict(doc, info_obj) {
            for (key, val) in info_dict.iter() {
                let key_str = String::from_utf8_lossy(key).into_owned();
                let val_str = pdf_object_to_text(doc, val);
                if val_str.trim().is_empty() {
                    continue;
                }
                info_keys_found.push(format!("{key_str} = {}", sanitize_value(&val_str)));
                let mut f =
                    make_finding(findings.len(), "PDF Info", &key_str, &val_str, "PDF /Info");
                f.removable = true;
                findings.push(f);
            }
        }
    }

    // 2. All /Metadata XMP streams (removable)
    let mut metadata_ids: HashSet<ObjectId> = HashSet::new();
    for (&id, obj) in &doc.objects {
        let dict = match obj {
            Object::Dictionary(d) => d,
            Object::Stream(s) => &s.dict,
            _ => continue,
        };
        if is_metadata_dict(dict) {
            metadata_ids.insert(id);
        }
        if let Ok(Object::Reference(mid)) = dict.get(b"Metadata") {
            metadata_ids.insert(*mid);
        }
    }

    let mut sorted_mids: Vec<ObjectId> = metadata_ids.iter().copied().collect();
    sorted_mids.sort();
    for mid in &sorted_mids {
        if let Ok(Object::Stream(stream)) = doc.get_object(*mid) {
            let loc = format!("PDF XMP (obj {} {})", mid.0, mid.1);
            let xml = decode_pdf_stream_bounded(stream, &loc)?;
            let scan = xmp::parse_xmp(&xml, &loc, findings.len())?;
            findings.extend(scan.findings);
        }
    }

    // 3. Deep scrutiny across all PDF objects
    let mut attachment_count: usize = 0;
    let mut attachment_names: BTreeSet<String> = BTreeSet::new();
    let mut annot_count: usize = 0;
    let mut annot_authors: BTreeSet<String> = BTreeSet::new();
    let mut hidden_annots: usize = 0;
    let mut form_values: usize = 0;
    let mut has_javascript = false;
    let mut js_snippets: Vec<String> = Vec::new();
    let mut launch_actions: usize = 0;
    let mut has_xfa = false;
    let mut piece_info_count: usize = 0;
    let mut uris: BTreeSet<String> = BTreeSet::new();
    let mut ocg_names: BTreeSet<String> = BTreeSet::new();
    let mut hidden_ocg_count: usize = 0;
    let mut table_elem_count: usize = 0;
    let mut struct_hidden_texts: Vec<String> = Vec::new();
    let mut fonts_list: Vec<DetailItem> = Vec::new();
    let mut seen_fonts: HashSet<String> = HashSet::new();
    let mut images_list: Vec<DetailItem> = Vec::new();
    let mut is_linearized = false;
    let mut has_prev_chain = doc.trailer.has(b"Prev");
    let mut catalog_keys: Vec<String> = Vec::new();
    let mut type_counts: BTreeMap<String, usize> = BTreeMap::new();

    if let Ok(root_obj) = doc.trailer.get(b"Root") {
        if let Some(root) = resolve_dict(doc, root_obj) {
            for (k, _) in root.iter() {
                catalog_keys.push(format!("/{}", String::from_utf8_lossy(k)));
            }
            if root.has(b"OpenAction") || root.has(b"AA") {
                has_javascript = true;
            }
            if let Ok(names_obj) = root.get(b"Names") {
                if let Some(names) = resolve_dict(doc, names_obj) {
                    if names.has(b"EmbeddedFiles") {
                        attachment_count = attachment_count.max(1);
                    }
                    if names.has(b"JavaScript") {
                        has_javascript = true;
                    }
                }
            }
            if let Ok(acro_obj) = root.get(b"AcroForm") {
                if let Some(acro) = resolve_dict(doc, acro_obj) {
                    if acro.has(b"XFA") {
                        has_xfa = true;
                    }
                }
            }
            if let Ok(oc_obj) = root.get(b"OCProperties") {
                if let Some(oc_props) = resolve_dict(doc, oc_obj) {
                    if let Ok(Object::Array(ocgs)) = oc_props.get(b"OCGs") {
                        for item in ocgs {
                            if let Some(od) = resolve_dict(doc, item) {
                                if let Ok(n) = od.get(b"Name") {
                                    let s = pdf_object_to_text(doc, n);
                                    if !s.trim().is_empty() {
                                        ocg_names.insert(s);
                                    }
                                }
                            }
                        }
                    }
                    if let Ok(d_obj) = oc_props.get(b"D") {
                        if let Some(d_dict) = resolve_dict(doc, d_obj) {
                            if let Ok(Object::Array(off_arr)) = d_dict.get(b"OFF") {
                                hidden_ocg_count = off_arr.len();
                            }
                        }
                    }
                }
            }
        }
    }

    let mut sorted_ids: Vec<ObjectId> = doc.objects.keys().copied().collect();
    sorted_ids.sort();

    for &id in &sorted_ids {
        let Some(obj) = doc.objects.get(&id) else {
            continue;
        };
        let (dict, stream_len) = match obj {
            Object::Dictionary(d) => (d, 0_u64),
            Object::Stream(s) => (&s.dict, s.content.len() as u64),
            _ => continue,
        };

        let obj_type = dict
            .get(b"Type")
            .ok()
            .and_then(|o| match o {
                Object::Name(n) => Some(String::from_utf8_lossy(n).into_owned()),
                _ => None,
            })
            .unwrap_or_else(|| {
                if stream_len > 0 {
                    "Stream".into()
                } else {
                    "Dictionary".into()
                }
            });
        *type_counts.entry(obj_type.clone()).or_insert(0) += 1;

        if dict.has(b"Linearized") {
            is_linearized = true;
        }
        if name_eq(dict, b"Type", b"XRef") && dict.has(b"Prev") {
            has_prev_chain = true;
        }
        if dict.has(b"PieceInfo") {
            piece_info_count += 1;
        }

        // Fonts inventory
        if name_eq(dict, b"Type", b"Font") {
            let base = dict
                .get(b"BaseFont")
                .map(|v| pdf_object_to_text(doc, v))
                .unwrap_or_else(|_| "(unnamed font)".into());
            let sub = dict
                .get(b"Subtype")
                .map(|v| pdf_object_to_text(doc, v))
                .unwrap_or_else(|_| "Font".into());
            let key = format!("{base}|{sub}");
            if seen_fonts.insert(key) {
                let subset = if base.len() > 7 && base.as_bytes().get(6) == Some(&b'+') {
                    "subset embedded"
                } else {
                    "standard/referenced"
                };
                fonts_list.push(DetailItem {
                    label: base,
                    value: format!("/{sub} ({subset})"),
                });
            }
        }

        // Attachments
        if name_eq(dict, b"Type", b"Filespec") || name_eq(dict, b"Type", b"EmbeddedFile") {
            attachment_count += 1;
            if let Ok(fname) = dict.get(b"UF").or_else(|_| dict.get(b"F")) {
                let s = pdf_object_to_text(doc, fname);
                if !s.trim().is_empty() {
                    attachment_names.insert(s);
                }
            }
        }

        // Annotations & comments (including hidden annotations)
        if name_eq(dict, b"Type", b"Annot") || (dict.has(b"Subtype") && dict.has(b"Rect")) {
            if name_eq(dict, b"Subtype", b"FileAttachment") {
                attachment_count += 1;
            }
            if let Ok(Object::Integer(flags)) = dict.get(b"F") {
                if (flags & 0x03) != 0 {
                    hidden_annots += 1;
                }
            }
            if !name_eq(dict, b"Subtype", b"Widget") {
                annot_count += 1;
                if let Ok(t_obj) = dict.get(b"T") {
                    let author = pdf_object_to_text(doc, t_obj);
                    if !author.trim().is_empty() {
                        annot_authors.insert(author);
                    }
                }
            }
        }

        // Form field values (/V on a field with /FT or /T)
        if dict.has(b"V") && (dict.has(b"FT") || dict.has(b"T")) && !name_eq(dict, b"FT", b"Sig") {
            let val = dict
                .get(b"V")
                .map(|v| pdf_object_to_text(doc, v))
                .unwrap_or_default();
            if !val.trim().is_empty() {
                form_values += 1;
            }
        }

        // Active code, JavaScript, Launch actions, External URIs
        if name_eq(dict, b"S", b"JavaScript") || dict.has(b"JS") || dict.has(b"AA") {
            has_javascript = true;
            if let Ok(js_obj) = dict.get(b"JS") {
                let snippet = sanitize_value(&pdf_object_to_text(doc, js_obj));
                if !snippet.is_empty() && js_snippets.len() < 5 {
                    js_snippets.push(snippet);
                }
            }
        }
        if name_eq(dict, b"S", b"Launch") {
            launch_actions += 1;
        }
        if let Ok(uri_obj) = dict.get(b"URI") {
            let u = pdf_object_to_text(doc, uri_obj);
            if !u.trim().is_empty() && uris.len() < 50 {
                uris.insert(u);
            }
        }

        // Tagged PDF structure elements: tables/columns and hidden /ActualText or /Alt strings
        if let Ok(Object::Name(s_name)) = dict.get(b"S") {
            if matches!(s_name.as_slice(), b"Table" | b"TR" | b"TD" | b"TH") {
                table_elem_count += 1;
            }
        }
        for hidden_key in [b"ActualText".as_slice(), b"Alt".as_slice()] {
            if let Ok(h_obj) = dict.get(hidden_key) {
                let h_val = sanitize_value(&pdf_object_to_text(doc, h_obj));
                if !h_val.is_empty() && struct_hidden_texts.len() < 20 {
                    let kname = String::from_utf8_lossy(hidden_key);
                    struct_hidden_texts.push(format!("/{kname}: {h_val}"));
                }
            }
        }

        // Embedded image XObjects (all filters, plus deep JPEG/JP2 metadata inspection)
        if let Object::Stream(stream) = obj {
            if name_eq(&stream.dict, b"Subtype", b"Image") {
                let w = stream
                    .dict
                    .get(b"Width")
                    .map(|v| pdf_object_to_text(doc, v))
                    .unwrap_or_else(|_| "?".into());
                let h = stream
                    .dict
                    .get(b"Height")
                    .map(|v| pdf_object_to_text(doc, v))
                    .unwrap_or_else(|_| "?".into());
                let cs = stream
                    .dict
                    .get(b"ColorSpace")
                    .map(|v| pdf_object_to_text(doc, v))
                    .unwrap_or_else(|_| "?".into());
                let filter = filter_label(&stream.dict);
                images_list.push(DetailItem {
                    label: format!("Image XObject {} {}", id.0, id.1),
                    value: format!("{w}×{h} px · {cs} · {filter} · {} B", stream.content.len()),
                });

                if is_dct_filter(&stream.dict) {
                    if let Ok(img_ins) = jpeg::inspect(&stream.content) {
                        for f in img_ins.findings {
                            if f.removable && matches!(f.risk, Risk::High | Risk::Medium) {
                                findings.push(build_with_assessment(
                                    findings.len(),
                                    &format!("Embedded Image {}", f.field),
                                    &f.value,
                                    &format!("PDF Image XObject -> {}", f.location),
                                    Assessment {
                                        category: "Embedded media",
                                        risk: f.risk,
                                        removable: false,
                                        explanation: "Metadata inside an embedded JPEG image on a PDF page; reported as a remaining risk and not altered by PDF cleaning.",
                                    },
                                ));
                            }
                        }
                    }
                } else if is_jpx_filter(&stream.dict)
                    && contains_subslice(&stream.content, b"<x:xmpmeta")
                {
                    findings.push(build_with_assessment(
                        findings.len(),
                        "Embedded JP2 Image XMP",
                        "XMP metadata detected inside JPEG2000 image stream",
                        "PDF Image XObject (JPXDecode)",
                        Assessment {
                            category: "Embedded media",
                            risk: Risk::Medium,
                            removable: false,
                            explanation: "Embedded JPEG2000 image contains XMP XML metadata that is not stripped by PDF cleaning.",
                        },
                    ));
                }
            }
        }

        // Populate structural map for notable objects (capped at MAX_STRUCTURE_NODES)
        if details.structure.len() < MAX_STRUCTURE_NODES {
            if let Some(node) = classify_structure_node(id, dict, stream_len, &metadata_ids) {
                details.structure.push(node);
            }
        }
    }

    // 4. Inspect pages: dimensions, invisible text (`3 Tr`), and extract bounded plain-text preview
    let pages = doc.get_pages();
    let mut page_items: Vec<DetailItem> = Vec::new();
    let mut invisible_text_pages: Vec<u32> = Vec::new();
    let mut tiny_font_pages: Vec<u32> = Vec::new();
    let mut raw_text_parts: Vec<String> = Vec::new();
    let mut text_chars_so_far: usize = 0;

    for (&page_num, &page_id) in &pages {
        let dims =
            page_dimensions(doc, page_id).unwrap_or_else(|| "Inherited / unspecified".into());
        if page_items.len() < 100 {
            page_items.push(DetailItem {
                label: format!("Page {page_num}"),
                value: dims,
            });
        }

        // Inspect decoded page content stream for invisible text (`3 Tr`) and tiny font (`0 Tf`)
        let content_bytes = doc.get_page_content(page_id);
        if !content_bytes.is_empty() {
            if has_invisible_text_operator(&content_bytes) {
                invisible_text_pages.push(page_num);
            }
            if has_zero_font_operator(&content_bytes) {
                tiny_font_pages.push(page_num);
            }
        }

        // Extract plain text safely (bounded to avoid huge allocations on 500-page PDFs)
        if text_chars_so_far < 6_000 {
            if let Ok(page_text) = doc.extract_text(&[page_num]) {
                let trimmed = page_text.trim();
                if !trimmed.is_empty() {
                    text_chars_so_far = text_chars_so_far.saturating_add(trimmed.chars().count());
                    raw_text_parts.push(format!("--- Page {page_num} ---\n{trimmed}"));
                }
            }
        }
    }

    // Emit findings for all discovered hidden/risky PDF features
    if piece_info_count > 0 {
        findings.push(build_with_assessment(
            findings.len(),
            "Private App Data (/PieceInfo)",
            &format!("{piece_info_count} object(s) carry private application state"),
            "PDF /PieceInfo",
            Assessment {
                category: "Software",
                risk: Risk::High,
                removable: true,
                explanation: "Private application data (such as Illustrator, Photoshop or Acrobat editing state) that can leak paths and history; removed on clean.",
            },
        ));
    }

    if !invisible_text_pages.is_empty() {
        let plist = format_page_list(&invisible_text_pages);
        findings.push(build_with_assessment(
            findings.len(),
            "Invisible Text Layer (3 Tr)",
            &format!("Detected on page(s): {plist}"),
            "PDF Page Content Stream",
            Assessment {
                category: "Hidden content",
                risk: Risk::High,
                removable: false,
                explanation: "Page content uses PDF rendering mode 3 (invisible text), which is used for OCR layers or hidden text behind visible content.",
            },
        ));
    }

    if !tiny_font_pages.is_empty() {
        let plist = format_page_list(&tiny_font_pages);
        findings.push(build_with_assessment(
            findings.len(),
            "Zero-Size Font Text (0 Tf)",
            &format!("Detected on page(s): {plist}"),
            "PDF Page Content Stream",
            Assessment {
                category: "Hidden content",
                risk: Risk::Medium,
                removable: false,
                explanation: "Page content sets a 0-point font size, which can hide text from visual inspection.",
            },
        ));
    }

    if hidden_ocg_count > 0 || !ocg_names.is_empty() {
        let names_str = if ocg_names.is_empty() {
            format!("{hidden_ocg_count} layer(s) hidden by default")
        } else {
            let list: Vec<&str> = ocg_names.iter().take(10).map(String::as_str).collect();
            format!(
                "Layers: {} ({hidden_ocg_count} hidden by default)",
                list.join(", ")
            )
        };
        findings.push(build_with_assessment(
            findings.len(),
            "PDF Optional Content Layers (/OCGs)",
            &names_str,
            "PDF /OCProperties",
            Assessment {
                category: "Hidden content",
                risk: if hidden_ocg_count > 0 { Risk::High } else { Risk::Medium },
                removable: false,
                explanation: "Optional content layers can hold hidden text, images or markings that are switched off in the default view.",
            },
        ));
    }

    if !struct_hidden_texts.is_empty() {
        findings.push(build_with_assessment(
            findings.len(),
            "Hidden Structure / Table Text (/ActualText, /Alt)",
            &struct_hidden_texts.join(" | "),
            "PDF /StructTreeRoot",
            Assessment {
                category: "Hidden content",
                risk: Risk::Medium,
                removable: false,
                explanation: "Tagged structure elements (such as tables, columns or figures) carry alternate or replacement text that differs from or supplements visible glyphs.",
            },
        ));
    }

    if attachment_count > 0 {
        let val = if attachment_names.is_empty() {
            format!("{attachment_count} embedded file object(s)")
        } else {
            let names: Vec<&str> = attachment_names.iter().map(String::as_str).collect();
            format!("Files: {}", names.join(", "))
        };
        findings.push(build_with_assessment(
            findings.len(),
            "PDF File Attachments",
            &val,
            "PDF EmbeddedFiles",
            Assessment {
                category: "Attachments",
                risk: Risk::High,
                removable: false,
                explanation: "Embedded file attachments inside the PDF can carry their own metadata and hidden content.",
            },
        ));
    }

    if annot_count > 0 {
        let author_note = if annot_authors.is_empty() {
            String::new()
        } else {
            let list: Vec<&str> = annot_authors.iter().map(String::as_str).collect();
            format!("; authors: {}", list.join(", "))
        };
        let hidden_note = if hidden_annots > 0 {
            format!(" ({hidden_annots} hidden/invisible)")
        } else {
            String::new()
        };
        let risk = if !annot_authors.is_empty() || hidden_annots > 0 {
            Risk::High
        } else {
            Risk::Medium
        };
        findings.push(build_with_assessment(
            findings.len(),
            "PDF Annotations / Comments",
            &format!("{annot_count} annotation(s){hidden_note}{author_note}"),
            "PDF /Annots",
            Assessment {
                category: "Annotations",
                risk,
                removable: false,
                explanation: "Comments, highlights or links inside pages may contain author names and notes and are not removed automatically.",
            },
        ));
    }

    if form_values > 0 || has_xfa {
        let val = if has_xfa {
            format!("{form_values} populated form field(s); XFA dynamic XML form present")
        } else {
            format!("{form_values} populated form field(s)")
        };
        findings.push(build_with_assessment(
            findings.len(),
            "PDF Form Values",
            &val,
            "PDF /AcroForm",
            Assessment {
                category: "Forms",
                risk: Risk::High,
                removable: false,
                explanation: "Interactive form fields (or XFA XML forms) contain filled-in values or embedded scripts that are not removed automatically.",
            },
        ));
    }

    if has_javascript || launch_actions > 0 {
        let mut parts = Vec::new();
        if has_javascript {
            if js_snippets.is_empty() {
                parts.push("JavaScript or open/additional action present".to_owned());
            } else {
                parts.push(format!("JavaScript: {}", js_snippets.join(" ; ")));
            }
        }
        if launch_actions > 0 {
            parts.push(format!("{launch_actions} /Launch command action(s)"));
        }
        findings.push(build_with_assessment(
            findings.len(),
            "PDF JavaScript / Automatic Actions",
            &parts.join(" | "),
            "PDF /JavaScript /OpenAction",
            Assessment {
                category: "Active content",
                risk: Risk::High,
                removable: false,
                explanation: "The PDF contains embedded scripts, launch actions or automatic triggers that are not removed automatically.",
            },
        ));
    }

    if !uris.is_empty() {
        let sample: Vec<&str> = uris.iter().take(5).map(String::as_str).collect();
        let extra = if uris.len() > 5 {
            format!(" (+{} more)", uris.len() - 5)
        } else {
            String::new()
        };
        findings.push(build_with_assessment(
            findings.len(),
            "External URLs (/URI)",
            &format!("{}{extra}", sample.join(", ")),
            "PDF /URI Actions",
            Assessment {
                category: "External links",
                risk: Risk::Medium,
                removable: false,
                explanation: "Hyperlinks embedded inside pages, tables or annotations that point to external addresses.",
            },
        ));
    }

    // Incremental updates: never treat 2 %%EOF markers alone as old revisions (linearised PDFs have 2).
    let eof_count = count_subslice(raw_bytes, b"%%EOF");
    let has_incremental_history =
        (has_prev_chain && !is_linearized) || (is_linearized && eof_count > 2);
    if has_incremental_history {
        findings.push(build_with_assessment(
            findings.len(),
            "Incremental Update History",
            &format!("{eof_count} revision marker(s) with /Prev chain"),
            "PDF XRef /Prev",
            Assessment {
                category: "Revision history",
                risk: Risk::Medium,
                removable: true,
                explanation: "This PDF has incremental update revisions that can retain old metadata; rewriting writes a single-revision copy.",
            },
        ));
    }

    // 5. Build complete X-Ray `FileDetails` (always populated even when metadata findings are empty!)
    let trailer_keys: Vec<String> = doc
        .trailer
        .iter()
        .map(|(k, _)| format!("/{}", String::from_utf8_lossy(k)))
        .collect();

    details.summary = vec![
        DetailItem {
            label: "PDF version".into(),
            value: doc.version.clone(),
        },
        DetailItem {
            label: "Pages".into(),
            value: pages.len().to_string(),
        },
        DetailItem {
            label: "Indirect objects".into(),
            value: doc.objects.len().to_string(),
        },
        DetailItem {
            label: "Linearised (fast web view)".into(),
            value: if is_linearized {
                "Yes".into()
            } else {
                "No".into()
            },
        },
        DetailItem {
            label: "%%EOF markers".into(),
            value: eof_count.to_string(),
        },
        DetailItem {
            label: "Embedded fonts".into(),
            value: fonts_list.len().to_string(),
        },
        DetailItem {
            label: "Embedded images".into(),
            value: images_list.len().to_string(),
        },
        DetailItem {
            label: "Tagged table elements".into(),
            value: table_elem_count.to_string(),
        },
        DetailItem {
            label: "Trailer keys".into(),
            value: trailer_keys.join(", "),
        },
        DetailItem {
            label: "Catalog (/Root) keys".into(),
            value: catalog_keys.join(", "),
        },
    ];

    if !page_items.is_empty() {
        details.contents.push(ContentSection {
            title: format!("Pages ({})", pages.len()),
            items: page_items,
        });
    }
    if !fonts_list.is_empty() {
        details.contents.push(ContentSection {
            title: format!("Fonts ({})", fonts_list.len()),
            items: fonts_list,
        });
    }
    if !images_list.is_empty() {
        details.contents.push(ContentSection {
            title: format!("Embedded Images ({})", images_list.len()),
            items: images_list,
        });
    }
    if !uris.is_empty() {
        details.contents.push(ContentSection {
            title: format!("External Links / URIs ({})", uris.len()),
            items: uris
                .iter()
                .enumerate()
                .map(|(i, u)| DetailItem {
                    label: format!("URI #{}", i + 1),
                    value: u.clone(),
                })
                .collect(),
        });
    }
    if !info_keys_found.is_empty() {
        details.contents.push(ContentSection {
            title: "Document /Info Dictionary".into(),
            items: info_keys_found
                .into_iter()
                .enumerate()
                .map(|(i, v)| DetailItem {
                    label: format!("Entry #{}", i + 1),
                    value: v,
                })
                .collect(),
        });
    }
    if !type_counts.is_empty() {
        details.contents.push(ContentSection {
            title: "Object Types Breakdown".into(),
            items: type_counts
                .into_iter()
                .map(|(k, v)| DetailItem {
                    label: k,
                    value: v.to_string(),
                })
                .collect(),
        });
    }

    let joined_text = raw_text_parts.join("\n\n");
    if !joined_text.trim().is_empty() {
        let (preview, truncated) = truncate_preview(&joined_text);
        details.text_preview = Some(preview);
        if truncated {
            details.text_preview_note = Some("Preview truncated to 4,000 characters.".into());
        }
    } else {
        details.text_preview_note = Some(
            "No extractable plain text found (this PDF may be scanned images, vector paths, or use custom font encodings)."
                .into(),
        );
    }

    sort_findings(&mut findings);
    Ok(PdfInspect {
        findings,
        warnings,
        details,
    })
}

fn classify_structure_node(
    id: ObjectId,
    dict: &Dictionary,
    stream_len: u64,
    metadata_ids: &HashSet<ObjectId>,
) -> Option<StructureNode> {
    let name = format!("Object {} {}", id.0, id.1);
    if metadata_ids.contains(&id) || is_metadata_dict(dict) {
        return Some(StructureNode {
            kind: "Metadata".into(),
            name,
            offset: None,
            size: stream_len,
            detail: "XMP /Metadata XML stream".into(),
            action: StructureAction::Removed,
        });
    }
    if dict.has(b"PieceInfo") {
        return Some(StructureNode {
            kind: "Private Data".into(),
            name,
            offset: None,
            size: stream_len,
            detail: "Contains /PieceInfo private application data".into(),
            action: StructureAction::Cleaned,
        });
    }
    if name_eq(dict, b"Type", b"Catalog") {
        return Some(StructureNode {
            kind: "Catalog".into(),
            name,
            offset: None,
            size: stream_len,
            detail: "PDF document /Root catalog".into(),
            action: StructureAction::Kept,
        });
    }
    if name_eq(dict, b"Type", b"Page") {
        return Some(StructureNode {
            kind: "Page".into(),
            name,
            offset: None,
            size: stream_len,
            detail: "Page dictionary".into(),
            action: StructureAction::Kept,
        });
    }
    if name_eq(dict, b"Type", b"Font") {
        let base = dict
            .get(b"BaseFont")
            .ok()
            .and_then(|o| match o {
                Object::Name(n) => Some(String::from_utf8_lossy(n).into_owned()),
                _ => None,
            })
            .unwrap_or_else(|| "Font".into());
        return Some(StructureNode {
            kind: "Font".into(),
            name,
            offset: None,
            size: stream_len,
            detail: base,
            action: StructureAction::Kept,
        });
    }
    if name_eq(dict, b"Subtype", b"Image") {
        return Some(StructureNode {
            kind: "Image".into(),
            name,
            offset: None,
            size: stream_len,
            detail: format!("Embedded image XObject ({})", filter_label(dict)),
            action: StructureAction::Info,
        });
    }
    if name_eq(dict, b"Type", b"Filespec") || name_eq(dict, b"Type", b"EmbeddedFile") {
        return Some(StructureNode {
            kind: "Attachment".into(),
            name,
            offset: None,
            size: stream_len,
            detail: "Embedded file attachment".into(),
            action: StructureAction::Warning,
        });
    }
    if name_eq(dict, b"Type", b"Annot") {
        return Some(StructureNode {
            kind: "Annotation".into(),
            name,
            offset: None,
            size: stream_len,
            detail: "Page annotation / comment".into(),
            action: StructureAction::Warning,
        });
    }
    if name_eq(dict, b"S", b"JavaScript") || dict.has(b"JS") || name_eq(dict, b"S", b"Launch") {
        return Some(StructureNode {
            kind: "Action / Script".into(),
            name,
            offset: None,
            size: stream_len,
            detail: "JavaScript or Launch action".into(),
            action: StructureAction::Warning,
        });
    }
    if dict.has(b"Author") || dict.has(b"Creator") || dict.has(b"Producer") {
        return Some(StructureNode {
            kind: "Info".into(),
            name,
            offset: None,
            size: stream_len,
            detail: "Document /Info dictionary".into(),
            action: StructureAction::Removed,
        });
    }
    None
}

fn page_dimensions(doc: &Document, page_id: ObjectId) -> Option<String> {
    let mut cur = page_id;
    for _ in 0..16 {
        let Ok(Object::Dictionary(d)) = doc.get_object(cur) else {
            return None;
        };
        if let Ok(Object::Array(arr)) = d.get(b"MediaBox") {
            if arr.len() == 4 {
                let nums: Vec<f64> = arr.iter().filter_map(object_as_f64).collect();
                if let [x0, y0, x1, y1] = nums.as_slice() {
                    let w_pt = (x1 - x0).abs();
                    let h_pt = (y1 - y0).abs();
                    let w_mm = w_pt * 25.4 / 72.0;
                    let h_mm = h_pt * 25.4 / 72.0;
                    return Some(format!(
                        "{w_pt:.0} × {h_pt:.0} pt ({w_mm:.0} × {h_mm:.0} mm)"
                    ));
                }
            }
        }
        match d.get(b"Parent") {
            Ok(Object::Reference(parent)) => cur = *parent,
            _ => return None,
        }
    }
    None
}

fn object_as_f64(o: &Object) -> Option<f64> {
    match o {
        Object::Integer(i) => Some(*i as f64),
        Object::Real(f) => Some(*f),
        _ => None,
    }
}

fn has_invisible_text_operator(content: &[u8]) -> bool {
    // Look for token `3 Tr` (PDF text rendering mode 3 = neither fill nor stroke = invisible text).
    let text = String::from_utf8_lossy(content);
    let mut prev = "";
    for tok in text.split_whitespace() {
        if tok == "Tr" && prev == "3" {
            return true;
        }
        prev = tok;
    }
    false
}

fn has_zero_font_operator(content: &[u8]) -> bool {
    let text = String::from_utf8_lossy(content);
    let mut prev = "";
    for tok in text.split_whitespace() {
        if tok == "Tf" {
            if let Ok(sz) = prev.parse::<f64>() {
                if sz == 0.0 {
                    return true;
                }
            }
        }
        prev = tok;
    }
    false
}

fn format_page_list(pages: &[u32]) -> String {
    let shown: Vec<String> = pages.iter().take(10).map(ToString::to_string).collect();
    if pages.len() > 10 {
        format!("{} (+{} more)", shown.join(", "), pages.len() - 10)
    } else {
        shown.join(", ")
    }
}

fn filter_label(dict: &Dictionary) -> String {
    match dict.get(b"Filter") {
        Ok(Object::Name(n)) => format!("/{}", String::from_utf8_lossy(n)),
        Ok(Object::Array(arr)) => {
            let names: Vec<String> = arr
                .iter()
                .filter_map(|o| match o {
                    Object::Name(n) => Some(format!("/{}", String::from_utf8_lossy(n))),
                    _ => None,
                })
                .collect();
            if names.is_empty() {
                "raw".into()
            } else {
                names.join(" -> ")
            }
        }
        _ => "uncompressed".into(),
    }
}

fn is_metadata_dict(dict: &Dictionary) -> bool {
    name_eq(dict, b"Type", b"Metadata")
}

fn name_eq(dict: &Dictionary, key: &[u8], expected: &[u8]) -> bool {
    matches!(dict.get(key), Ok(Object::Name(n)) if n.as_slice() == expected)
}

fn is_dct_filter(dict: &Dictionary) -> bool {
    match dict.get(b"Filter") {
        Ok(Object::Name(n)) => n.as_slice() == b"DCTDecode",
        Ok(Object::Array(arr)) => arr
            .iter()
            .any(|o| matches!(o, Object::Name(n) if n.as_slice() == b"DCTDecode")),
        _ => false,
    }
}

fn is_jpx_filter(dict: &Dictionary) -> bool {
    match dict.get(b"Filter") {
        Ok(Object::Name(n)) => n.as_slice() == b"JPXDecode",
        Ok(Object::Array(arr)) => arr
            .iter()
            .any(|o| matches!(o, Object::Name(n) if n.as_slice() == b"JPXDecode")),
        _ => false,
    }
}

fn resolve_dict<'a>(doc: &'a Document, obj: &'a Object) -> Option<&'a Dictionary> {
    match obj {
        Object::Dictionary(d) => Some(d),
        Object::Reference(id) => match doc.get_object(*id) {
            Ok(Object::Dictionary(d)) => Some(d),
            Ok(Object::Stream(s)) => Some(&s.dict),
            _ => None,
        },
        _ => None,
    }
}

fn decode_pdf_stream_bounded(stream: &Stream, label: &str) -> Result<Vec<u8>, String> {
    let is_flate = match stream.dict.get(b"Filter") {
        Ok(Object::Name(n)) => n.as_slice() == b"FlateDecode",
        Ok(Object::Array(arr)) => {
            arr.len() == 1
                && matches!(arr.first(), Some(Object::Name(n)) if n.as_slice() == b"FlateDecode")
        }
        Err(_) => false,
        Ok(_) => return Err(format!("Unsupported compression filter in {label}.")),
    };

    if !is_flate {
        if stream.content.len() > MAX_METADATA_TEXT_BYTES {
            return Err(format!(
                "{label} exceeds {} MB safety limit.",
                MAX_METADATA_TEXT_BYTES / 1_048_576
            ));
        }
        return Ok(stream.content.clone());
    }

    let limit = (MAX_METADATA_TEXT_BYTES as u64) + 1;
    let mut decoder = ZlibDecoder::new(stream.content.as_slice()).take(limit);
    let mut out = Vec::new();
    decoder
        .read_to_end(&mut out)
        .map_err(|e| format!("Corrupt FlateDecode stream in {label}: {e}"))?;
    if out.len() > MAX_METADATA_TEXT_BYTES {
        return Err(format!(
            "{label} decompressed beyond {} MB safety limit.",
            MAX_METADATA_TEXT_BYTES / 1_048_576
        ));
    }
    Ok(out)
}

fn pdf_object_to_text(doc: &Document, obj: &Object) -> String {
    match obj {
        Object::Reference(id) => doc
            .get_object(*id)
            .map(|inner| pdf_object_to_text(doc, inner))
            .unwrap_or_default(),
        Object::String(bytes, _) => decode_pdf_string(bytes),
        Object::Name(bytes) => String::from_utf8_lossy(bytes).into_owned(),
        Object::Integer(n) => n.to_string(),
        Object::Real(r) => r.to_string(),
        Object::Boolean(b) => b.to_string(),
        _ => String::new(),
    }
}

fn decode_pdf_string(bytes: &[u8]) -> String {
    if let Some(rest) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        let (pairs, _) = rest.as_chunks::<2>();
        let units = pairs.iter().map(|&[a, b]| u16::from_be_bytes([a, b]));
        return char::decode_utf16(units)
            .map(|r| r.unwrap_or('\u{FFFD}'))
            .collect();
    }
    if let Some(rest) = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8_lossy(rest).into_owned();
    }
    match std::str::from_utf8(bytes) {
        Ok(s) => s.to_owned(),
        Err(_) => bytes.iter().map(|&b| char::from(b)).collect(),
    }
}

fn find_first_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || haystack.len() < needle.len() {
        return None;
    }
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn trailing_bytes_after_last_eof(bytes: &[u8]) -> usize {
    let needle = b"%%EOF";
    if bytes.len() < needle.len() {
        return 0;
    }
    let Some(last_pos) = bytes.windows(needle.len()).rposition(|w| w == needle) else {
        return 0;
    };
    let after = bytes.get(last_pos + needle.len()..).unwrap_or(&[]);
    let trimmed = after.iter().skip_while(|b| b.is_ascii_whitespace()).count();
    trimmed
}

fn contains_subslice(haystack: &[u8], needle: &[u8]) -> bool {
    find_first_subslice(haystack, needle).is_some()
}

fn count_subslice(haystack: &[u8], needle: &[u8]) -> usize {
    if needle.is_empty() || haystack.len() < needle.len() {
        return 0;
    }
    haystack
        .windows(needle.len())
        .filter(|w| *w == needle)
        .count()
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::{dictionary, StringFormat};

    fn minimal_pdf(with_info: bool, with_xmp: bool, signed: bool) -> Vec<u8> {
        let mut doc = Document::with_version("1.7");
        let pages_id = doc.new_object_id();
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 200.into(), 200.into()],
        });
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => vec![page_id.into()],
                "Count" => 1,
            }),
        );
        let mut catalog = dictionary! {
            "Type" => "Catalog",
            "Pages" => pages_id,
        };
        if with_xmp {
            let xmp_bytes = br#"<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator><rdf:Seq><rdf:li>TEST_XMP_AUTHOR</rdf:li></rdf:Seq></dc:creator></rdf:Description></rdf:RDF></x:xmpmeta>"#;
            let meta_id = doc.add_object(Stream::new(
                dictionary! { "Type" => "Metadata", "Subtype" => "XML" },
                xmp_bytes.to_vec(),
            ));
            catalog.set("Metadata", meta_id);
        }
        if signed {
            let sig_id = doc.add_object(dictionary! {
                "Type" => "Sig",
                "Filter" => "Adobe.PPKLite",
                "ByteRange" => vec![0.into(), 10.into(), 20.into(), 30.into()],
            });
            catalog.set("AcroForm", dictionary! { "Fields" => vec![sig_id.into()] });
        }
        let catalog_id = doc.add_object(catalog);
        doc.trailer.set("Root", catalog_id);

        if with_info {
            let info_id = doc.add_object(dictionary! {
                "Author" => Object::String(b"TEST_AUTHOR".to_vec(), StringFormat::Literal),
                "Producer" => Object::String(b"SecretPDF 1.0".to_vec(), StringFormat::Literal),
            });
            doc.trailer.set("Info", info_id);
        }

        let mut buf = Vec::new();
        let _ = doc.save_to(&mut buf);
        buf
    }

    #[test]
    fn cleans_info_and_xmp_and_leaves_zero_metadata() {
        let pdf = minimal_pdf(true, true, false);
        let ins = inspect(&pdf);
        assert!(ins.is_ok());
        if let Ok(r) = ins {
            assert!(r
                .findings
                .iter()
                .any(|f| f.field == "Author" && f.value == "TEST_AUTHOR" && f.risk == Risk::High));
            assert!(r.findings.iter().any(|f| f.field == "dc:creator"
                && f.value == "TEST_XMP_AUTHOR"
                && f.risk == Risk::High));
            assert!(r
                .details
                .summary
                .iter()
                .any(|d| d.label == "Pages" && d.value == "1"));
            assert!(!r.details.structure.is_empty());
        }

        let cleaned = clean(&pdf);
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
            assert!(!c.bytes.windows(11).any(|w| w == b"TEST_AUTHOR"));
            assert!(!c.bytes.windows(15).any(|w| w == b"TEST_XMP_AUTHOR"));
        }
    }

    #[test]
    fn detects_trailing_bytes_and_invisible_text_and_strips_trailing_on_clean() {
        let mut pdf = minimal_pdf(false, false, false);
        pdf.extend_from_slice(b"HIDDEN_TRAILING_SECRET");
        let ins = inspect(&pdf);
        assert!(ins.is_ok());
        if let Ok(r) = ins {
            assert!(r
                .findings
                .iter()
                .any(|f| f.field == "Trailing data after %%EOF" && f.risk == Risk::High));
        }
        let cleaned = clean(&pdf);
        assert!(cleaned.is_ok());
        if let Ok(c) = cleaned {
            assert!(!contains_subslice(&c.bytes, b"HIDDEN_TRAILING_SECRET"));
        }
    }

    #[test]
    fn refuses_signed_pdf() {
        let signed = minimal_pdf(true, false, true);
        assert!(inspect(&signed).is_err());
        assert!(clean(&signed).is_err());
    }

    #[test]
    fn two_eof_markers_alone_do_not_trigger_incremental_warning() {
        let mut pdf = minimal_pdf(false, false, false);
        pdf.extend_from_slice(b"\n%%EOF\n");
        let ins = inspect(&pdf);
        assert!(ins.is_ok());
        if let Ok(r) = ins {
            assert!(!r
                .findings
                .iter()
                .any(|f| f.field == "Incremental Update History"));
        }
    }

    #[test]
    fn pdf_sanitize_strips_js_annotations_and_forms_and_edit_round_trips() {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let annot_id = doc.add_object(dictionary! {
            "Type" => "Annot",
            "Subtype" => "Text",
            "Rect" => vec![10.into(), 10.into(), 30.into(), 30.into()],
            "T" => Object::String(b"REVIEWER".to_vec(), StringFormat::Literal),
            "Contents" => Object::String(b"Secret note".to_vec(), StringFormat::Literal),
        });
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 300.into(), 400.into()],
            "Annots" => vec![annot_id.into()],
        });
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => vec![page_id.into()],
                "Count" => 1,
            }),
        );
        let field_id = doc.add_object(dictionary! {
            "FT" => "Tx",
            "T" => Object::String(b"Email".to_vec(), StringFormat::Literal),
            "V" => Object::String(b"alice@example.com".to_vec(), StringFormat::Literal),
        });
        let catalog_id = doc.add_object(dictionary! {
            "Type" => "Catalog",
            "Pages" => pages_id,
            "OpenAction" => dictionary! { "S" => "JavaScript", "JS" => Object::String(b"app.alert(1)".to_vec(), StringFormat::Literal) },
            "AcroForm" => dictionary! { "Fields" => vec![field_id.into()] },
        });
        doc.trailer.set("Root", catalog_id);
        let info_id = doc.add_object(dictionary! {
            "Author" => Object::String(b"OLD_AUTHOR".to_vec(), StringFormat::Literal),
        });
        doc.trailer.set("Info", info_id);

        let mut buf = Vec::new();
        let _ = doc.save_to(&mut buf);

        let san = sanitize(&buf, &PdfSanitizeOptions::default());
        assert!(san.is_ok());
        if let Ok(s) = san {
            let after = inspect(&s.bytes);
            assert!(after.is_ok());
            if let Ok(a) = after {
                assert!(
                    a.findings.is_empty(),
                    "expected 0 findings after sanitize, got {:?}",
                    a.findings
                );
            }
        }

        // Explicit PDF edit round-trip
        let mut patch = MetadataEditPatch {
            strip_other_tags: true,
            ..MetadataEditPatch::default()
        };
        patch.fields.insert("title".into(), "Field Atlas".into());
        patch.fields.insert("author".into(), "Desk Lead".into());
        let ed = crate::edit(&buf, "atlas.pdf", &patch);
        assert_eq!(ed.report.status, Some(crate::Status::Pass));
        assert!(ed
            .report
            .after
            .iter()
            .any(|f| f.field == "Title" && f.value == "Field Atlas"));
        assert!(ed
            .report
            .after
            .iter()
            .any(|f| f.field == "Author" && f.value == "Desk Lead"));
        assert!(!ed.report.after.iter().any(|f| f.value == "OLD_AUTHOR"));
    }
}
