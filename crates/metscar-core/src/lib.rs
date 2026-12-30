//! MetScar engine.
//!
//! Bytes in, a report (and for `clean`, new bytes) out. This crate never
//! touches the file system or the network, so the same code runs in the
//! browser (through `metscar-wasm`) and in the native test CLI.

#![forbid(unsafe_code)]

pub mod ai_audit;
pub mod details;
pub mod detect;
pub mod formats;
pub mod limits;
pub mod model;
pub mod risk;
pub mod verify;

pub use ai_audit::{
    AiAuditReport, AiCleanChange, AiCleanOptions, AiCleanOutcome, AiFinding, AiSignalLevel,
    AiStyleMetrics,
};
pub use model::{
    CleanMode, CleanOptions, ContentSection, DetailItem, FileDetails, FileType, Finding,
    MetadataEditPatch, PdfSanitizeOptions, Report, Risk, Status, StructureAction, StructureNode,
};

/// What `clean` returns. `output` is `Some` only for PASS / PASS_WITH_WARNINGS.
#[derive(Debug, Clone)]
pub struct CleanOutcome {
    pub report: Report,
    pub output: Option<Vec<u8>>,
}

/// Look at a file and list what it reveals. Never changes anything.
pub fn inspect(bytes: &[u8], file_name: &str) -> Report {
    inspect_with_options(bytes, file_name, &CleanOptions::default())
}

/// Populate `details_before` lazily on error/unsupported fallback paths so
/// valid files only compute the full-file SHA-256 once inside their format inspector.
fn ensure_details_before(report: &mut Report, bytes: &[u8]) {
    if report.details_before.is_none() {
        report.details_before = Some(details::base_details(bytes));
    }
}

/// Inspect a file with explicit options (e.g. `remove_joiners` for plain text).
pub fn inspect_with_options(bytes: &[u8], file_name: &str, options: &CleanOptions) -> Report {
    let mut report = Report::new(file_name, bytes.len() as u64);
    let detection = match detect::detect(bytes, file_name) {
        Ok(d) => d,
        Err(e) => {
            report.errors.push(e.to_string());
            report.status = Some(Status::Error);
            ensure_details_before(&mut report, bytes);
            return report;
        }
    };
    report.file_type = detection.file_type;
    report.warnings.extend(detection.warnings);

    match detection.file_type {
        FileType::Jpeg => match formats::jpeg::inspect(bytes) {
            Ok(ins) => {
                report.before = ins.findings;
                report.warnings.extend(ins.warnings);
                report.details_before = Some(ins.details);
            }
            Err(e) => {
                report.errors.push(e);
                report.status = Some(Status::Error);
            }
        },
        FileType::Png => match formats::png::inspect(bytes) {
            Ok(ins) => {
                report.before = ins.findings;
                report.warnings.extend(ins.warnings);
                report.details_before = Some(ins.details);
            }
            Err(e) => {
                report.errors.push(e);
                report.status = Some(Status::Error);
            }
        },
        FileType::Docx => match formats::docx::inspect(bytes) {
            Ok(ins) => {
                report.before = ins.findings;
                report.warnings.extend(ins.warnings);
                report.details_before = Some(ins.details);
            }
            Err(e) => {
                report.errors.push(e);
                report.status = Some(Status::Error);
            }
        },
        FileType::Text => match formats::text::inspect(bytes, options.remove_joiners) {
            Ok(ins) => {
                report.before = ins.findings;
                report.warnings.extend(ins.warnings);
                report.details_before = Some(ins.details);
            }
            Err(e) => {
                report.errors.push(e);
                report.status = Some(Status::Error);
            }
        },
        FileType::Pdf => match formats::pdf::inspect(bytes) {
            Ok(ins) => {
                report.before = ins.findings;
                report.warnings.extend(ins.warnings);
                report.details_before = Some(ins.details);
            }
            Err(e) => {
                report.errors.push(e);
                report.status = Some(Status::Error);
            }
        },
        ft @ (FileType::Mp3 | FileType::M4a | FileType::Wav | FileType::Flac | FileType::Ogg) => {
            match formats::audio::inspect(bytes, ft) {
                Ok(ins) => {
                    report.before = ins.findings;
                    report.warnings.extend(ins.warnings);
                    report.details_before = Some(ins.details);
                }
                Err(e) => {
                    report.errors.push(e);
                    report.status = Some(Status::Error);
                }
            }
        }
        FileType::Mp4 => match formats::mp4::inspect(bytes) {
            Ok(ins) => {
                report.before = ins.findings;
                report.warnings.extend(ins.warnings);
                report.details_before = Some(ins.details);
            }
            Err(e) => {
                report.errors.push(e);
                report.status = Some(Status::Error);
            }
        },
        FileType::Webm => match formats::ebml::inspect(bytes) {
            Ok(ins) => {
                report.before = ins.findings;
                report.warnings.extend(ins.warnings);
                report.details_before = Some(ins.details);
            }
            Err(e) => {
                report.errors.push(e);
                report.status = Some(Status::Error);
            }
        },
        other => {
            report.errors.push(not_supported_yet(other));
            report.status = Some(Status::Error);
        }
    }
    ensure_details_before(&mut report, bytes);
    report
}

/// Make a cleaned copy, re-scan it, check that nothing new was added, and decide the status.
pub fn clean(bytes: &[u8], file_name: &str, options: &CleanOptions) -> CleanOutcome {
    let mut report = Report::new(file_name, bytes.len() as u64);
    let detection = match detect::detect(bytes, file_name) {
        Ok(d) => d,
        Err(e) => {
            report.errors.push(e.to_string());
            report.status = Some(Status::Error);
            ensure_details_before(&mut report, bytes);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    report.file_type = detection.file_type;
    report.warnings.extend(detection.warnings);

    let mut outcome = match detection.file_type {
        FileType::Jpeg => clean_image(
            bytes,
            report,
            options.mode,
            formats::jpeg::inspect,
            formats::jpeg::clean_with_mode,
        ),
        FileType::Png => clean_image(
            bytes,
            report,
            options.mode,
            formats::png::inspect,
            formats::png::clean_with_mode,
        ),
        FileType::Docx => clean_docx(bytes, report),
        FileType::Text => clean_text(bytes, report, options),
        FileType::Pdf => clean_pdf(bytes, report, options),
        ft @ (FileType::Mp3 | FileType::M4a | FileType::Wav | FileType::Flac | FileType::Ogg) => {
            clean_audio(bytes, ft, report)
        }
        FileType::Mp4 => clean_video(bytes, report, formats::mp4::inspect, formats::mp4::clean),
        FileType::Webm => clean_video(bytes, report, formats::ebml::inspect, formats::ebml::clean),
        other => {
            report.errors.push(not_supported_yet(other));
            let status = verify::decide_status(false, &report.errors, &[], false);
            report.status = Some(status);
            CleanOutcome {
                report,
                output: None,
            }
        }
    };
    ensure_details_before(&mut outcome.report, bytes);
    outcome
}

fn clean_image<FInspect, FClean>(
    bytes: &[u8],
    mut report: Report,
    mode: CleanMode,
    inspect_fn: FInspect,
    clean_fn: FClean,
) -> CleanOutcome
where
    FInspect: Fn(&[u8]) -> Result<formats::jpeg::ImageInspect, String>,
    FClean: Fn(&[u8], CleanMode) -> Result<formats::jpeg::ImageClean, String>,
{
    let before_scan = match inspect_fn(bytes) {
        Ok(s) => s,
        Err(e) => {
            report.errors.push(e);
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    let before_orientation = before_scan.orientation;
    report.before = before_scan.findings;
    report.details_before = Some(before_scan.details);

    let cleaned = match clean_fn(bytes, mode) {
        Ok(c) => c,
        Err(e) => {
            report.errors.push(e);
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    report.warnings.extend(cleaned.warnings);

    // Mandatory verification: parse the cleaned bytes all over again.
    let mut after_scan = match inspect_fn(&cleaned.bytes) {
        Ok(s) => s,
        Err(e) => {
            report
                .errors
                .push(format!("Verification re-scan failed: {e}"));
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };

    if let Err(e) = verify::check_no_added_metadata(
        &report.before,
        before_orientation,
        &after_scan.findings,
        after_scan.orientation,
    ) {
        report.errors.push(e);
    }

    // For targeted clean modes, mark intentionally untouched non-target findings as non-removable
    // so they surface honestly as PASS_WITH_WARNINGS while any surviving target finding still FAILS.
    if mode == CleanMode::ExifOnly {
        for f in &mut after_scan.findings {
            let is_exif_target = f.location.contains("EXIF")
                || f.location.contains("eXIf")
                || matches!(
                    f.field.as_str(),
                    "JFIF Thumbnail" | "JFXX Thumbnail" | "MPF Multi-Picture Data"
                );
            if !is_exif_target && f.removable {
                f.removable = false;
                f.explanation = format!(
                    "{} Kept because EXIF Remover targets EXIF, GPS and thumbnails.",
                    f.explanation
                );
            }
        }
    } else if mode == CleanMode::AiMetadataOnly {
        for f in &mut after_scan.findings {
            let is_ai_target = f.category == "AI Provenance"
                || f.category == "Provenance"
                || formats::jpeg::looks_like_ai_text(&f.value);
            if !is_ai_target && f.removable {
                f.removable = false;
                f.explanation = format!(
                    "{} Kept because AI Metadata Remover targets AI-generation tags and C2PA provenance.",
                    f.explanation
                );
            }
        }
    }

    report.after = after_scan.findings;
    report.details_after = Some(after_scan.details);
    let status = verify::decide_status(
        true,
        &report.errors,
        &report.after,
        !report.warnings.is_empty(),
    );
    report.status = Some(status);

    CleanOutcome {
        output: if status.allows_download() {
            Some(cleaned.bytes)
        } else {
            None
        },
        report,
    }
}

fn clean_docx(bytes: &[u8], mut report: Report) -> CleanOutcome {
    let before_scan = match formats::docx::inspect(bytes) {
        Ok(s) => s,
        Err(e) => {
            report.errors.push(e);
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    report.before = before_scan.findings;
    report.details_before = Some(before_scan.details);

    let cleaned = match formats::docx::clean(bytes) {
        Ok(c) => c,
        Err(e) => {
            report.errors.push(e);
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    report.warnings.extend(cleaned.warnings);

    // Mandatory verification: parse the cleaned DOCX from scratch.
    let after_scan = match formats::docx::inspect(&cleaned.bytes) {
        Ok(s) => s,
        Err(e) => {
            report
                .errors
                .push(format!("Verification re-scan failed: {e}"));
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };

    if let Err(e) = verify::check_no_added_document_metadata(&report.before, &after_scan.findings) {
        report.errors.push(e);
    }

    report.after = after_scan.findings;
    report.details_after = Some(after_scan.details);
    let status = verify::decide_status(
        true,
        &report.errors,
        &report.after,
        !report.warnings.is_empty(),
    );
    report.status = Some(status);

    CleanOutcome {
        output: if status.allows_download() {
            Some(cleaned.bytes)
        } else {
            None
        },
        report,
    }
}

fn clean_text(bytes: &[u8], mut report: Report, options: &CleanOptions) -> CleanOutcome {
    let before_scan = match formats::text::inspect(bytes, options.remove_joiners) {
        Ok(s) => s,
        Err(e) => {
            report.errors.push(e);
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    report.before = before_scan.findings;
    report.details_before = Some(before_scan.details);

    let cleaned = match formats::text::clean(bytes, options) {
        Ok(c) => c,
        Err(e) => {
            report.errors.push(e);
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    report.warnings.extend(cleaned.warnings);

    // Mandatory verification: re-scan the cleaned text bytes from scratch.
    let mut after_scan = match formats::text::inspect(&cleaned.bytes, options.remove_joiners) {
        Ok(s) => s,
        Err(e) => {
            report
                .errors
                .push(format!("Verification re-scan failed: {e}"));
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };

    // Account for findings the user intentionally left unticked vs approved removals.
    let approved: std::collections::HashSet<&str> =
        options.approved_ids.iter().map(String::as_str).collect();
    let mut unapproved_counts: std::collections::HashMap<(String, String), usize> =
        std::collections::HashMap::new();
    for b in &report.before {
        if !approved.contains(b.id.as_str()) {
            *unapproved_counts
                .entry((b.field.clone(), b.value.clone()))
                .or_insert(0) += 1;
        }
    }

    for f in &mut after_scan.findings {
        let key = (f.field.clone(), f.value.clone());
        if let Some(cnt) = unapproved_counts.get_mut(&key) {
            if *cnt > 0 {
                *cnt -= 1;
                f.removable = false;
                f.explanation = format!(
                    "{} Kept because you did not select it for removal.",
                    f.explanation
                );
            }
        }
    }

    report.after = after_scan.findings;
    report.details_after = Some(after_scan.details);
    let status = verify::decide_status(
        true,
        &report.errors,
        &report.after,
        !report.warnings.is_empty(),
    );
    report.status = Some(status);

    CleanOutcome {
        output: if status.allows_download() {
            Some(cleaned.bytes)
        } else {
            None
        },
        report,
    }
}

fn clean_pdf(bytes: &[u8], mut report: Report, options: &CleanOptions) -> CleanOutcome {
    let before_scan = match formats::pdf::inspect(bytes) {
        Ok(s) => s,
        Err(e) => {
            report.errors.push(e);
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    report.before = before_scan.findings;
    report.details_before = Some(before_scan.details);

    let cleaned = if options.mode == CleanMode::PdfSanitize {
        formats::pdf::sanitize(bytes, &options.pdf_sanitize)
    } else {
        formats::pdf::clean(bytes)
    };
    let cleaned = match cleaned {
        Ok(c) => c,
        Err(e) => {
            report.errors.push(e);
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    report.warnings.extend(cleaned.warnings);

    // Mandatory verification: parse the rewritten PDF from scratch.
    let mut after_scan = match formats::pdf::inspect(&cleaned.bytes) {
        Ok(s) => s,
        Err(e) => {
            report
                .errors
                .push(format!("Verification re-scan failed: {e}"));
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };

    if let Err(e) = verify::check_no_added_document_metadata(&report.before, &after_scan.findings) {
        report.errors.push(e);
    }

    // If PdfSanitize ran with strip_metadata == false, mark intentionally kept metadata non-removable.
    if options.mode == CleanMode::PdfSanitize && !options.pdf_sanitize.strip_metadata {
        for f in &mut after_scan.findings {
            if f.removable && matches!(f.location.as_str(), "PDF /Info" | "PDF /PieceInfo")
                || f.location.starts_with("PDF XMP")
            {
                f.removable = false;
                f.explanation = format!(
                    "{} Kept because metadata stripping was unchecked in Sanitize PDF.",
                    f.explanation
                );
            }
        }
    }

    report.after = after_scan.findings;
    report.details_after = Some(after_scan.details);
    let status = verify::decide_status(
        true,
        &report.errors,
        &report.after,
        !report.warnings.is_empty(),
    );
    report.status = Some(status);

    CleanOutcome {
        output: if status.allows_download() {
            Some(cleaned.bytes)
        } else {
            None
        },
        report,
    }
}

/// Explicitly edit metadata fields into a brand-new copy (`name.edited.<ext>`),
/// then re-parse from scratch to verify the edited container is valid.
/// Never touches the input bytes and stays strictly separated from `clean()`.
pub fn edit(bytes: &[u8], file_name: &str, patch: &MetadataEditPatch) -> CleanOutcome {
    let mut report = Report::new(file_name, bytes.len() as u64);
    let detection = match detect::detect(bytes, file_name) {
        Ok(d) => d,
        Err(e) => {
            report.errors.push(e.to_string());
            report.status = Some(Status::Error);
            ensure_details_before(&mut report, bytes);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    report.file_type = detection.file_type;
    report.warnings.extend(detection.warnings);

    let mut outcome = match detection.file_type {
        FileType::Jpeg => edit_image(
            bytes,
            report,
            patch,
            formats::jpeg::inspect,
            formats::jpeg::edit,
        ),
        FileType::Png => edit_image(
            bytes,
            report,
            patch,
            formats::png::inspect,
            formats::png::edit,
        ),
        FileType::Pdf => edit_pdf(bytes, report, patch),
        FileType::Docx => edit_docx(bytes, report, patch),
        ft @ (FileType::Mp3 | FileType::M4a | FileType::Wav | FileType::Flac | FileType::Ogg) => {
            edit_audio(bytes, ft, report, patch)
        }
        FileType::Mp4 => edit_video(
            bytes,
            report,
            patch,
            formats::mp4::inspect,
            formats::mp4::edit,
        ),
        FileType::Webm => edit_video(
            bytes,
            report,
            patch,
            formats::ebml::inspect,
            formats::ebml::edit,
        ),
        other => {
            report.errors.push(format!(
                "Metadata editing for {} files is not supported yet.",
                other.label()
            ));
            report.status = Some(Status::Error);
            CleanOutcome {
                report,
                output: None,
            }
        }
    };
    ensure_details_before(&mut outcome.report, bytes);
    outcome
}

fn edit_image<FInspect, FEdit>(
    bytes: &[u8],
    mut report: Report,
    patch: &MetadataEditPatch,
    inspect_fn: FInspect,
    edit_fn: FEdit,
) -> CleanOutcome
where
    FInspect: Fn(&[u8]) -> Result<formats::jpeg::ImageInspect, String>,
    FEdit: Fn(&[u8], &MetadataEditPatch) -> Result<formats::jpeg::ImageClean, String>,
{
    let before_scan = match inspect_fn(bytes) {
        Ok(s) => s,
        Err(e) => {
            report.errors.push(e);
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    let before_orientation = before_scan.orientation;
    report.before = before_scan.findings;
    report.details_before = Some(before_scan.details);

    let edited = match edit_fn(bytes, patch) {
        Ok(c) => c,
        Err(e) => {
            report.errors.push(e);
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    report.warnings.extend(edited.warnings);

    // Mandatory verification: parse the edited copy from scratch.
    let after_scan = match inspect_fn(&edited.bytes) {
        Ok(s) => s,
        Err(e) => {
            report
                .errors
                .push(format!("Verification re-scan after edit failed: {e}"));
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };

    if let Err(e) = verify::verify_edit(
        patch,
        before_orientation,
        &after_scan.findings,
        after_scan.orientation,
    ) {
        report.errors.push(e);
    }

    report.after = after_scan.findings;
    report.details_after = Some(after_scan.details);
    let status = verify::decide_edit_status(true, &report.errors, !report.warnings.is_empty());
    report.status = Some(status);

    CleanOutcome {
        output: if status.allows_download() {
            Some(edited.bytes)
        } else {
            None
        },
        report,
    }
}

fn edit_pdf(bytes: &[u8], mut report: Report, patch: &MetadataEditPatch) -> CleanOutcome {
    let before_scan = match formats::pdf::inspect(bytes) {
        Ok(s) => s,
        Err(e) => {
            report.errors.push(e);
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    report.before = before_scan.findings;
    report.details_before = Some(before_scan.details);

    let edited = match formats::pdf::edit(bytes, patch) {
        Ok(c) => c,
        Err(e) => {
            report.errors.push(e);
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    report.warnings.extend(edited.warnings);

    let after_scan = match formats::pdf::inspect(&edited.bytes) {
        Ok(s) => s,
        Err(e) => {
            report
                .errors
                .push(format!("Verification re-scan after edit failed: {e}"));
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };

    if let Err(e) = verify::verify_edit(patch, None, &after_scan.findings, None) {
        report.errors.push(e);
    }

    report.after = after_scan.findings;
    report.details_after = Some(after_scan.details);
    let status = verify::decide_edit_status(true, &report.errors, !report.warnings.is_empty());
    report.status = Some(status);

    CleanOutcome {
        output: if status.allows_download() {
            Some(edited.bytes)
        } else {
            None
        },
        report,
    }
}

fn edit_docx(bytes: &[u8], mut report: Report, patch: &MetadataEditPatch) -> CleanOutcome {
    let before_scan = match formats::docx::inspect(bytes) {
        Ok(s) => s,
        Err(e) => {
            report.errors.push(e);
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    report.before = before_scan.findings;
    report.details_before = Some(before_scan.details);

    let edited = match formats::docx::edit(bytes, patch) {
        Ok(c) => c,
        Err(e) => {
            report.errors.push(e);
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    report.warnings.extend(edited.warnings);

    let after_scan = match formats::docx::inspect(&edited.bytes) {
        Ok(s) => s,
        Err(e) => {
            report
                .errors
                .push(format!("Verification re-scan after edit failed: {e}"));
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };

    if let Err(e) = verify::verify_edit(patch, None, &after_scan.findings, None) {
        report.errors.push(e);
    }

    let has_non_removable_risk = after_scan
        .findings
        .iter()
        .any(|f| !f.removable && f.risk != Risk::Low);
    report.after = after_scan.findings;
    report.details_after = Some(after_scan.details);
    let status = verify::decide_edit_status(
        true,
        &report.errors,
        !report.warnings.is_empty() || has_non_removable_risk,
    );
    report.status = Some(status);

    CleanOutcome {
        output: if status.allows_download() {
            Some(edited.bytes)
        } else {
            None
        },
        report,
    }
}

fn clean_audio(bytes: &[u8], file_type: FileType, mut report: Report) -> CleanOutcome {
    let before_scan = match formats::audio::inspect(bytes, file_type) {
        Ok(s) => s,
        Err(e) => {
            report.errors.push(e);
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    report.before = before_scan.findings;
    report.details_before = Some(before_scan.details);

    let cleaned = match formats::audio::clean(bytes, file_type) {
        Ok(c) => c,
        Err(e) => {
            report.errors.push(e);
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    report.warnings.extend(cleaned.warnings);

    let after_scan = match formats::audio::inspect(&cleaned.bytes, file_type) {
        Ok(s) => s,
        Err(e) => {
            report
                .errors
                .push(format!("Verification re-scan failed: {e}"));
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };

    if let Err(e) = verify::check_no_added_document_metadata(&report.before, &after_scan.findings) {
        report.errors.push(e);
    }

    report.after = after_scan.findings;
    report.details_after = Some(after_scan.details);
    let status = verify::decide_status(
        true,
        &report.errors,
        &report.after,
        !report.warnings.is_empty(),
    );
    report.status = Some(status);

    CleanOutcome {
        output: if status.allows_download() {
            Some(cleaned.bytes)
        } else {
            None
        },
        report,
    }
}

fn edit_audio(
    bytes: &[u8],
    file_type: FileType,
    mut report: Report,
    patch: &MetadataEditPatch,
) -> CleanOutcome {
    let before_scan = match formats::audio::inspect(bytes, file_type) {
        Ok(s) => s,
        Err(e) => {
            report.errors.push(e);
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    report.before = before_scan.findings;
    report.details_before = Some(before_scan.details);

    let edited = match formats::audio::edit(bytes, file_type, patch) {
        Ok(c) => c,
        Err(e) => {
            report.errors.push(e);
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    report.warnings.extend(edited.warnings);

    let after_scan = match formats::audio::inspect(&edited.bytes, file_type) {
        Ok(s) => s,
        Err(e) => {
            report
                .errors
                .push(format!("Verification re-scan after edit failed: {e}"));
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };

    if let Err(e) = verify::verify_edit(patch, None, &after_scan.findings, None) {
        report.errors.push(e);
    }

    report.after = after_scan.findings;
    report.details_after = Some(after_scan.details);
    let status = verify::decide_edit_status(true, &report.errors, !report.warnings.is_empty());
    report.status = Some(status);

    CleanOutcome {
        output: if status.allows_download() {
            Some(edited.bytes)
        } else {
            None
        },
        report,
    }
}

fn clean_video<FInspect, FClean>(
    bytes: &[u8],
    mut report: Report,
    inspect_fn: FInspect,
    clean_fn: FClean,
) -> CleanOutcome
where
    FInspect: Fn(&[u8]) -> Result<formats::mp4::VideoInspect, String>,
    FClean: Fn(&[u8]) -> Result<formats::mp4::VideoClean, String>,
{
    let before_scan = match inspect_fn(bytes) {
        Ok(s) => s,
        Err(e) => {
            report.errors.push(e);
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    report.before = before_scan.findings;
    report.details_before = Some(before_scan.details);

    let cleaned = match clean_fn(bytes) {
        Ok(c) => c,
        Err(e) => {
            report.errors.push(e);
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    report.warnings.extend(cleaned.warnings);

    let after_scan = match inspect_fn(&cleaned.bytes) {
        Ok(s) => s,
        Err(e) => {
            report
                .errors
                .push(format!("Verification re-scan failed: {e}"));
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };

    if let Err(e) = verify::check_no_added_document_metadata(&report.before, &after_scan.findings) {
        report.errors.push(e);
    }

    report.after = after_scan.findings;
    report.details_after = Some(after_scan.details);
    let status = verify::decide_status(
        true,
        &report.errors,
        &report.after,
        !report.warnings.is_empty(),
    );
    report.status = Some(status);

    CleanOutcome {
        output: if status.allows_download() {
            Some(cleaned.bytes)
        } else {
            None
        },
        report,
    }
}

fn edit_video<FInspect, FEdit>(
    bytes: &[u8],
    mut report: Report,
    patch: &MetadataEditPatch,
    inspect_fn: FInspect,
    edit_fn: FEdit,
) -> CleanOutcome
where
    FInspect: Fn(&[u8]) -> Result<formats::mp4::VideoInspect, String>,
    FEdit: Fn(&[u8], &MetadataEditPatch) -> Result<formats::mp4::VideoClean, String>,
{
    let before_scan = match inspect_fn(bytes) {
        Ok(s) => s,
        Err(e) => {
            report.errors.push(e);
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    report.before = before_scan.findings;
    report.details_before = Some(before_scan.details);

    let edited = match edit_fn(bytes, patch) {
        Ok(c) => c,
        Err(e) => {
            report.errors.push(e);
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };
    report.warnings.extend(edited.warnings);

    let after_scan = match inspect_fn(&edited.bytes) {
        Ok(s) => s,
        Err(e) => {
            report
                .errors
                .push(format!("Verification re-scan after edit failed: {e}"));
            report.status = Some(Status::Error);
            return CleanOutcome {
                report,
                output: None,
            };
        }
    };

    if let Err(e) = verify::verify_edit(patch, None, &after_scan.findings, None) {
        report.errors.push(e);
    }

    report.after = after_scan.findings;
    report.details_after = Some(after_scan.details);
    let status = verify::decide_edit_status(true, &report.errors, !report.warnings.is_empty());
    report.status = Some(status);

    CleanOutcome {
        output: if status.allows_download() {
            Some(edited.bytes)
        } else {
            None
        },
        report,
    }
}

/// `photo.JPG` + Jpeg -> `photo.clean.jpg`
pub fn clean_file_name(file_name: &str, file_type: FileType) -> String {
    suffixed_file_name(file_name, file_type, "clean")
}

/// `report.pdf` + Pdf -> `report.sanitized.pdf`
pub fn sanitized_file_name(file_name: &str, file_type: FileType) -> String {
    suffixed_file_name(file_name, file_type, "sanitized")
}

/// `photo.JPG` + Jpeg -> `photo.edited.jpg`
pub fn edited_file_name(file_name: &str, file_type: FileType) -> String {
    suffixed_file_name(file_name, file_type, "edited")
}

/// Select the clean/sanitize output filename for the given `CleanMode`.
pub fn output_file_name(file_name: &str, file_type: FileType, mode: CleanMode) -> String {
    match mode {
        CleanMode::PdfSanitize => sanitized_file_name(file_name, file_type),
        CleanMode::AllMetadata | CleanMode::ExifOnly | CleanMode::AiMetadataOnly => {
            clean_file_name(file_name, file_type)
        }
    }
}

fn is_windows_reserved_stem(stem: &str) -> bool {
    let first = stem.split('.').next().unwrap_or("");
    matches!(
        first.to_ascii_lowercase().as_str(),
        "con"
            | "prn"
            | "aux"
            | "nul"
            | "com1"
            | "com2"
            | "com3"
            | "com4"
            | "com5"
            | "com6"
            | "com7"
            | "com8"
            | "com9"
            | "lpt1"
            | "lpt2"
            | "lpt3"
            | "lpt4"
            | "lpt5"
            | "lpt6"
            | "lpt7"
            | "lpt8"
            | "lpt9"
    )
}

fn is_unsafe_filename_char(ch: char) -> bool {
    let code = ch as u32;
    code <= 0x1F
        || code == 0x7F
        || (0x202A..=0x202E).contains(&code)
        || (0x2066..=0x2069).contains(&code)
}

fn suffixed_file_name(file_name: &str, file_type: FileType, tag: &str) -> String {
    let last_seg = file_name
        .rsplit(['/', '\\'])
        .find(|s| !s.is_empty())
        .unwrap_or("");

    // Strip any Windows drive prefix such as "C:photo.jpg"
    let no_drive = match last_seg.as_bytes() {
        [first, b':', ..] if first.is_ascii_alphabetic() => last_seg.get(2..).unwrap_or(last_seg),
        _ => last_seg,
    };

    // Remove control & BiDi override characters and replace Windows-forbidden chars
    let mut cleaned = String::with_capacity(no_drive.len());
    for ch in no_drive.chars() {
        if is_unsafe_filename_char(ch) {
            continue;
        }
        if matches!(ch, '<' | '>' | ':' | '"' | '|' | '?' | '*') {
            cleaned.push('_');
        } else {
            cleaned.push(ch);
        }
    }
    let cleaned = cleaned.trim_matches(' ').trim_end_matches(['.', ' ']);

    let raw_stem = match cleaned.rsplit_once('.') {
        Some((stem, _)) if !stem.is_empty() => stem,
        _ => cleaned,
    };
    let raw_stem = raw_stem.trim_end_matches(['.', ' ']);

    let mut stem = if raw_stem.is_empty() || raw_stem.trim_matches(['.', ' ']).is_empty() {
        "file".to_owned()
    } else {
        raw_stem.to_owned()
    };

    if is_windows_reserved_stem(&stem) {
        stem.insert(0, '_');
    }

    if stem.chars().count() > limits::MAX_FILENAME_STEM_CHARS {
        stem = stem
            .chars()
            .take(limits::MAX_FILENAME_STEM_CHARS)
            .collect::<String>()
            .trim_end_matches(['.', ' '])
            .to_owned();
        if stem.is_empty() || stem.trim_matches(['.', ' ']).is_empty() {
            stem = "file".to_owned();
        }
    }

    format!("{stem}.{tag}.{}", file_type.extension())
}

fn not_supported_yet(t: FileType) -> String {
    format!("{} files are not supported yet.", t.label())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unsupported_types_report_error_not_pass() {
        let r = inspect(&[0x00, 0x01, 0x02, 0x03], "a.bin");
        assert_eq!(r.file_type, FileType::Unknown);
        assert_eq!(r.status, Some(Status::Error));
    }

    #[test]
    fn clean_never_returns_output_on_error() {
        let out = clean(&[0x00, 0x01, 0x02, 0x03], "a.bin", &CleanOptions::default());
        assert_eq!(out.report.status, Some(Status::Error));
        assert!(out.output.is_none());

        // Truncated JPEG header -> ERROR and no output bytes.
        let bad_jpg = clean(
            &[0xFF, 0xD8, 0xFF, 0xE0],
            "bad.jpg",
            &CleanOptions::default(),
        );
        assert_eq!(bad_jpg.report.status, Some(Status::Error));
        assert!(bad_jpg.output.is_none());
    }

    #[test]
    fn empty_file_is_error() {
        let r = inspect(b"", "a.txt");
        assert_eq!(r.status, Some(Status::Error));
        assert_eq!(r.file_type, FileType::Unknown);
    }

    #[test]
    fn clean_names() {
        assert_eq!(
            clean_file_name("photo.JPG", FileType::Jpeg),
            "photo.clean.jpg"
        );
        assert_eq!(
            clean_file_name("my report.v2.pdf", FileType::Pdf),
            "my report.v2.clean.pdf"
        );
        assert_eq!(clean_file_name("noext", FileType::Text), "noext.clean.txt");
        assert_eq!(
            clean_file_name(r"C:\x\.bashrc", FileType::Text),
            ".bashrc.clean.txt"
        );
        assert_eq!(clean_file_name("", FileType::Png), "file.clean.png");
        assert_eq!(
            edited_file_name("photo.JPG", FileType::Jpeg),
            "photo.edited.jpg"
        );
        assert_eq!(
            sanitized_file_name("report.pdf", FileType::Pdf),
            "report.sanitized.pdf"
        );
        assert_eq!(
            output_file_name("report.pdf", FileType::Pdf, CleanMode::PdfSanitize),
            "report.sanitized.pdf"
        );
    }

    #[test]
    fn edit_fails_closed_for_unimplemented_formats() {
        let res = edit(b"hello world", "notes.txt", &MetadataEditPatch::default());
        assert_eq!(res.report.status, Some(Status::Error));
        assert!(res.output.is_none());
    }

    #[test]
    fn clean_options_json_stays_backward_compatible() {
        let legacy: Result<CleanOptions, _> =
            serde_json::from_str(r#"{"approved_ids":["f-0"],"remove_joiners":false}"#);
        assert!(legacy.is_ok());
        if let Ok(opts) = legacy {
            assert_eq!(opts.mode, CleanMode::AllMetadata);
            assert!(opts.pdf_sanitize.strip_javascript);
        }
    }

    #[test]
    fn report_json_shape() {
        let r = inspect(b"", "a.txt");
        let json = serde_json::to_string(&r).unwrap_or_default();
        assert!(json.contains("\"status\":\"ERROR\""));
        assert!(json.contains("\"file_type\":\"unknown\""));
    }

    #[test]
    fn preserves_details_before_and_after_across_success_error_and_clean_paths() {
        // 1. Success inspect path: details_before populated once with exact SHA-256 & magic hex.
        let txt = b"Contact: audit.user@example.org\nPlain line.\n";
        let expected_in_sha = details::sha256_hex(txt);
        let ins = inspect(txt, "notes.txt");
        assert_eq!(ins.file_type, FileType::Text);
        assert!(ins.errors.is_empty());
        assert_eq!(
            ins.details_before.as_ref().map(|d| d.sha256.as_str()),
            Some(expected_in_sha.as_str())
        );
        assert_eq!(ins.details_after, None);

        // 2. Unsupported binary error fallback: details_before still populated with exact hash & magic hex.
        let bin = &[0x00, 0x01, 0x02, 0x03];
        let expected_bin_sha = details::sha256_hex(bin);
        let bad_ins = inspect(bin, "mystery.bin");
        assert_eq!(bad_ins.status, Some(Status::Error));
        assert_eq!(
            bad_ins.details_before.as_ref().map(|d| d.sha256.as_str()),
            Some(expected_bin_sha.as_str())
        );
        assert_eq!(
            bad_ins
                .details_before
                .as_ref()
                .map(|d| d.magic_hex.as_str()),
            Some("00 01 02 03")
        );

        // 3. Corrupt/truncated JPEG error fallback on both inspect and clean: details_before intact.
        let bad_jpg = &[0xFF, 0xD8, 0xFF, 0xE0];
        let expected_jpg_sha = details::sha256_hex(bad_jpg);
        let bad_jpg_ins = inspect(bad_jpg, "broken.jpg");
        assert_eq!(bad_jpg_ins.file_type, FileType::Jpeg);
        assert_eq!(bad_jpg_ins.status, Some(Status::Error));
        assert_eq!(
            bad_jpg_ins
                .details_before
                .as_ref()
                .map(|d| d.sha256.as_str()),
            Some(expected_jpg_sha.as_str())
        );
        let bad_jpg_cln = clean(bad_jpg, "broken.jpg", &CleanOptions::default());
        assert_eq!(bad_jpg_cln.report.status, Some(Status::Error));
        assert!(bad_jpg_cln.output.is_none());
        assert_eq!(
            bad_jpg_cln
                .report
                .details_before
                .as_ref()
                .map(|d| d.sha256.as_str()),
            Some(expected_jpg_sha.as_str())
        );
        assert_eq!(bad_jpg_cln.report.details_after, None);

        // 4. Clean before/after path: details_before matches input bytes, details_after matches output bytes.
        let approved_ids: Vec<String> = ins
            .before
            .iter()
            .filter(|f| f.removable)
            .map(|f| f.id.clone())
            .collect();
        let cln = clean(
            txt,
            "notes.txt",
            &CleanOptions {
                approved_ids,
                ..CleanOptions::default()
            },
        );
        assert_eq!(cln.report.status, Some(Status::Pass));
        assert_eq!(
            cln.report
                .details_before
                .as_ref()
                .map(|d| d.sha256.as_str()),
            Some(expected_in_sha.as_str())
        );
        let out_bytes = cln.output.as_deref().unwrap_or(&[]);
        let expected_out_sha = details::sha256_hex(out_bytes);
        assert_ne!(expected_out_sha, expected_in_sha);
        assert_eq!(
            cln.report.details_after.as_ref().map(|d| d.sha256.as_str()),
            Some(expected_out_sha.as_str())
        );
    }

    #[test]
    fn sanitizes_hostile_derived_output_filenames() {
        assert_eq!(
            clean_file_name("../../etc/passwd.txt", FileType::Text),
            "passwd.clean.txt"
        );
        assert_eq!(clean_file_name("..", FileType::Png), "file.clean.png");
        assert_eq!(
            clean_file_name("C:drive_relative.jpg", FileType::Jpeg),
            "drive_relative.clean.jpg"
        );
        assert_eq!(clean_file_name("CON.jpg", FileType::Jpeg), "_CON.clean.jpg");
        assert_eq!(clean_file_name("nul.pdf", FileType::Pdf), "_nul.clean.pdf");
        assert_eq!(
            clean_file_name("bad\x00name\r\n\u{202E}gpj.png", FileType::Png),
            "badnamegpj.clean.png"
        );
        assert_eq!(
            clean_file_name("a<b>c:d\"e|f?g*h.txt", FileType::Text),
            "a_b_c_d_e_f_g_h.clean.txt"
        );
        let huge = format!("{}.pdf", "x".repeat(300));
        let out = sanitized_file_name(&huge, FileType::Pdf);
        assert!(out.len() <= limits::MAX_FILENAME_STEM_CHARS + ".sanitized.pdf".len());
        assert!(out.ends_with(".sanitized.pdf"));
    }

    #[test]
    fn rejects_oversized_declared_image_dimensions_and_truncated_parsers() {
        // 1. PNG with 50,000 x 50,000 IHDR (valid CRC) -> rejected cleanly before decode.
        let mut big_png = Vec::from(&b"\x89PNG\r\n\x1a\n"[..]);
        let mut ihdr = [0_u8; 13];
        ihdr[0..4].copy_from_slice(&50_000_u32.to_be_bytes());
        ihdr[4..8].copy_from_slice(&50_000_u32.to_be_bytes());
        ihdr[8] = 8;
        ihdr[9] = 2;
        let mut hasher = crc32fast::Hasher::new();
        hasher.update(b"IHDR");
        hasher.update(&ihdr);
        let crc = hasher.finalize();
        big_png.extend_from_slice(&13_u32.to_be_bytes());
        big_png.extend_from_slice(b"IHDR");
        big_png.extend_from_slice(&ihdr);
        big_png.extend_from_slice(&crc.to_be_bytes());
        let png_rep = inspect(&big_png, "pixel_bomb.png");
        assert_eq!(png_rep.status, Some(Status::Error));
        assert!(
            png_rep.errors.iter().any(|e| e.contains("safety limit")),
            "expected dimension limit error, got: {:?}",
            png_rep.errors
        );

        // 2. JPEG with 40,000 x 40,000 SOF0 header -> rejected cleanly without panic.
        let mut big_jpg = vec![0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x0B, 8];
        big_jpg.extend_from_slice(&40_000_u16.to_be_bytes()); // height
        big_jpg.extend_from_slice(&40_000_u16.to_be_bytes()); // width
        big_jpg.extend_from_slice(&[1, 1, 0x11, 0]);
        big_jpg.extend_from_slice(&[0xFF, 0xDA, 0x00, 0x08, 1, 1, 0, 0, 63, 0, 0x00, 0xFF, 0xD9]);
        let jpg_rep = inspect(&big_jpg, "pixel_bomb.jpg");
        assert_eq!(jpg_rep.status, Some(Status::Error));
        assert!(
            jpg_rep.errors.iter().any(|e| e.contains("safety limit")),
            "expected JPEG dimension limit error, got: {:?}",
            jpg_rep.errors
        );

        // 3. Truncated PDF, WAV, MP4, WebM fail closed with ERROR (never PASS or panic).
        for (bytes, name) in [
            (b"%PDF-1.7\n1 0 obj\n<< /Type".as_slice(), "trunc.pdf"),
            (
                b"RIFF\xFF\xFF\xFF\x7FWAVEfmt \x10\x00\x00\x00".as_slice(),
                "trunc.wav",
            ),
            (
                b"\x00\x00\x00\x14ftypisom\x00\x00\x02\x00isom\x00\x00\x10\x00moov".as_slice(),
                "trunc.mp4",
            ),
            (
                &[0x1A, 0x45, 0xDF, 0xA3, 0x9F, 0x42, 0x86][..],
                "trunc.webm",
            ),
        ] {
            let r = inspect(bytes, name);
            assert_eq!(
                r.status,
                Some(Status::Error),
                "truncated {name} must return ERROR"
            );
        }

        // 4. Oversized AI audit text (> 2 MB) fails closed cleanly.
        let huge_text = "a".repeat(limits::MAX_AI_TEXT_BYTES + 16);
        let ai_rep = ai_audit::audit_text(&huge_text);
        assert!(
            ai_rep.errors.iter().any(|e| e.contains("safety limit")),
            "oversized AI text should report safety limit error: {:?}",
            ai_rep.errors
        );
    }
}
