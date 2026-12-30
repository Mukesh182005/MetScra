//! Thin wasm-bindgen layer. All logic lives in `metscar-core`.
//!
//! Reports cross the boundary as JSON strings, parsed in the Web Worker into
//! the generated TypeScript types.
//!
//! Panics: on `wasm32-unknown-unknown` a panic aborts the module (it cannot be
//! caught here). The panic hook logs it, the worker's call throws, and the web
//! app turns that into ERROR and restarts the worker.

#![forbid(unsafe_code)]

use metscar_core::{AiCleanOptions, CleanOptions, MetadataEditPatch, Report, Status};
use wasm_bindgen::prelude::*;

#[wasm_bindgen(start)]
pub fn start() {
    console_error_panic_hook::set_once();
}

/// Engine version, shown in the UI footer.
#[wasm_bindgen]
pub fn version() -> String {
    env!("CARGO_PKG_VERSION").to_owned()
}

/// Inspect a file. Returns a JSON `Report`.
#[wasm_bindgen]
pub fn inspect(bytes: &[u8], file_name: &str) -> String {
    to_json(&metscar_core::inspect(bytes, file_name))
}

/// Inspect a file with explicit JSON `CleanOptions` (e.g. `remove_joiners`).
#[wasm_bindgen]
pub fn inspect_with_options(bytes: &[u8], file_name: &str, options_json: &str) -> String {
    let options = if options_json.trim().is_empty() {
        Ok(CleanOptions::default())
    } else {
        serde_json::from_str::<CleanOptions>(options_json)
    };
    match options {
        Ok(o) => to_json(&metscar_core::inspect_with_options(bytes, file_name, &o)),
        Err(e) => {
            let mut report = Report::new(file_name, bytes.len() as u64);
            report.errors.push(format!("Invalid inspect options: {e}"));
            report.status = Some(Status::Error);
            to_json(&report)
        }
    }
}

/// Result of a clean: JSON report plus the cleaned bytes (only on PASS).
#[wasm_bindgen]
pub struct CleanResult {
    report_json: String,
    output: Option<Vec<u8>>,
    output_name: String,
}

#[wasm_bindgen]
impl CleanResult {
    #[wasm_bindgen(getter)]
    pub fn report_json(&self) -> String {
        self.report_json.clone()
    }

    /// Take ownership of the cleaned bytes, moving the `Vec<u8>` out of `CleanResult`
    /// without an extra Rust-side clone.
    ///
    /// Returns `None` (`undefined` in JS) when download is not allowed, or if
    /// `take_output()` has already been called on this handle (subsequent calls
    /// never panic and always return `None`).
    ///
    /// `report_json` and `output_name` remain readable both before and after
    /// calling `take_output()`. Across the `wasm-bindgen` boundary, returning
    /// `Option<Vec<u8>>` still copies bytes once from WASM linear memory into a
    /// standalone JS `Uint8Array`; this eliminates the Rust `Vec::clone()` and
    /// pairs with the Web Worker transfer check to avoid a second JS copy.
    #[wasm_bindgen]
    pub fn take_output(&mut self) -> Option<Vec<u8>> {
        self.output.take()
    }

    #[wasm_bindgen(getter)]
    pub fn output_name(&self) -> String {
        self.output_name.clone()
    }
}

/// Clean a file. `options_json` is a JSON `CleanOptions` (may be empty).
#[wasm_bindgen]
pub fn clean(bytes: &[u8], file_name: &str, options_json: &str) -> CleanResult {
    let options = if options_json.trim().is_empty() {
        Ok(CleanOptions::default())
    } else {
        serde_json::from_str::<CleanOptions>(options_json)
    };
    let options = match options {
        Ok(o) => o,
        Err(e) => {
            let mut report = Report::new(file_name, bytes.len() as u64);
            report.errors.push(format!("Invalid clean options: {e}"));
            report.status = Some(Status::Error);
            return CleanResult {
                report_json: to_json(&report),
                output: None,
                output_name: String::new(),
            };
        }
    };
    let outcome = metscar_core::clean(bytes, file_name, &options);
    let allowed = outcome.report.status.is_some_and(Status::allows_download);
    let output_name =
        metscar_core::output_file_name(file_name, outcome.report.file_type, options.mode);
    CleanResult {
        report_json: to_json(&outcome.report),
        // Belt and braces: never hand bytes out unless the status allows it.
        output: if allowed { outcome.output } else { None },
        output_name,
    }
}

/// Explicitly edit metadata fields into a verified new copy (`name.edited.<ext>`).
#[wasm_bindgen]
pub fn edit(bytes: &[u8], file_name: &str, patch_json: &str) -> CleanResult {
    let patch = if patch_json.trim().is_empty() {
        Ok(MetadataEditPatch::default())
    } else {
        serde_json::from_str::<MetadataEditPatch>(patch_json)
    };
    let patch = match patch {
        Ok(p) => p,
        Err(e) => {
            let mut report = Report::new(file_name, bytes.len() as u64);
            report.errors.push(format!("Invalid edit patch: {e}"));
            report.status = Some(Status::Error);
            return CleanResult {
                report_json: to_json(&report),
                output: None,
                output_name: String::new(),
            };
        }
    };
    let outcome = metscar_core::edit(bytes, file_name, &patch);
    let allowed = outcome.report.status.is_some_and(Status::allows_download);
    let output_name = metscar_core::edited_file_name(file_name, outcome.report.file_type);
    CleanResult {
        report_json: to_json(&outcome.report),
        output: if allowed { outcome.output } else { None },
        output_name,
    }
}

/// Audit pasted text offline for AI-writing & AI-humanizer pattern signals. Returns JSON `AiAuditReport`.
#[wasm_bindgen]
pub fn audit_ai_text(text: &str) -> String {
    let report = metscar_core::ai_audit::audit_text(text);
    serde_json::to_string(&report).unwrap_or_else(|e| {
        format!(
            "{{\"ai_score\":0,\"humanizer_score\":0,\"flagged_word_pct\":0,\"flagged_sentence_pct\":0,\"level\":\"low\",\"verdict\":\"Serialization error\",\
             \"metrics\":{{\"word_count\":0,\"sentence_count\":0,\"paragraph_count\":0,\"avg_sentence_words\":0,\
             \"burstiness_cv\":0,\"rhythm_oscillation\":0,\"em_dashes_per_100_words\":0,\"hidden_unicode_count\":0,\
             \"direct_ai_hit_count\":0,\"humanizer_hit_count\":0,\"formatting_hit_count\":0,\"auto_cleanable_count\":0}},\
             \"category_counts\":{{}},\"sentences\":[],\"findings\":[],\"warnings\":[],\"errors\":[\"Could not serialise AI audit report: {}\"]}}",
            e.to_string().replace(['"', '\\'], "'")
        )
    })
}

/// Clean deterministic AI-writing patterns, hidden LLM Unicode & humanizer crutches, then re-audit.
#[wasm_bindgen]
pub fn clean_ai_text(text: &str, options_json: &str) -> String {
    let options = if options_json.trim().is_empty() {
        Ok(AiCleanOptions::default())
    } else {
        serde_json::from_str::<AiCleanOptions>(options_json)
    };
    let options = match options {
        Ok(o) => o,
        Err(e) => {
            let mut before = metscar_core::ai_audit::audit_text(text);
            before.errors.push(format!("Invalid AI clean options: {e}"));
            let fallback = metscar_core::AiCleanOutcome {
                cleaned_text: text.to_owned(),
                after: before.clone(),
                before,
                changes: Vec::new(),
                diff: Vec::new(),
            };
            return serde_json::to_string(&fallback).unwrap_or_default();
        }
    };
    let outcome = metscar_core::ai_audit::clean_text(text, &options);
    serde_json::to_string(&outcome).unwrap_or_default()
}

fn to_json(report: &Report) -> String {
    serde_json::to_string(report).unwrap_or_else(|e| {
        format!(
            "{{\"file_name\":\"\",\"file_type\":\"unknown\",\"size\":0,\"before\":[],\"after\":[],\
             \"details_before\":null,\"details_after\":null,\"status\":\"ERROR\",\"warnings\":[],\
             \"errors\":[\"Could not serialise report: {}\"]}}",
            e.to_string().replace(['"', '\\'], "'")
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn minimal_wav_with_author() -> Vec<u8> {
        let mut body = Vec::new();
        // fmt chunk (16 bytes PCM mono 8 kHz 16-bit)
        body.extend_from_slice(b"fmt ");
        body.extend_from_slice(&16_u32.to_le_bytes());
        body.extend_from_slice(&1_u16.to_le_bytes());
        body.extend_from_slice(&1_u16.to_le_bytes());
        body.extend_from_slice(&8000_u32.to_le_bytes());
        body.extend_from_slice(&16000_u32.to_le_bytes());
        body.extend_from_slice(&2_u16.to_le_bytes());
        body.extend_from_slice(&16_u16.to_le_bytes());
        // iXML metadata chunk
        let ixml = b"<BWFXML><PROJECT>TEST_AUTHOR</PROJECT></BWFXML>";
        body.extend_from_slice(b"iXML");
        body.extend_from_slice(&(ixml.len() as u32).to_le_bytes());
        body.extend_from_slice(ixml);
        if ixml.len() % 2 == 1 {
            body.push(0);
        }
        // data chunk
        let pcm = [1_u8, 2, 3, 4, 5, 6, 7, 8];
        body.extend_from_slice(b"data");
        body.extend_from_slice(&(pcm.len() as u32).to_le_bytes());
        body.extend_from_slice(&pcm);

        let mut wav = Vec::with_capacity(12 + body.len());
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&((4 + body.len()) as u32).to_le_bytes());
        wav.extend_from_slice(b"WAVE");
        wav.extend_from_slice(&body);
        wav
    }

    #[test]
    fn take_output_moves_once_and_preserves_report_regardless_of_read_order() {
        let wav = minimal_wav_with_author();

        // Order A: read take_output() BEFORE report_json() and output_name()
        let mut res_a = clean(&wav, "take.wav", "");
        let bytes_a = res_a.take_output();
        assert!(bytes_a.is_some());
        // Second call must never panic and must return None.
        assert!(res_a.take_output().is_none());
        let report_a = res_a.report_json();
        let name_a = res_a.output_name();
        assert!(report_a.contains("\"status\":\"PASS\""));
        assert_eq!(name_a, "take.clean.wav");

        // Order B: read report_json() and output_name() BEFORE take_output()
        let mut res_b = clean(&wav, "take.wav", "");
        let report_b = res_b.report_json();
        let name_b = res_b.output_name();
        let bytes_b = res_b.take_output();
        assert!(res_b.take_output().is_none());
        assert_eq!(report_a, report_b);
        assert_eq!(name_a, name_b);
        assert_eq!(bytes_a, bytes_b);
    }

    #[test]
    fn take_output_returns_none_on_error_and_edit_refusal() {
        let mut broken = clean(b"\x89PNG\r\n\x1a\n", "broken.png", "");
        assert!(broken.report_json().contains("\"status\":\"ERROR\""));
        assert!(broken.take_output().is_none());
        assert!(broken.take_output().is_none());

        let mut refused_edit = edit(b"plain text", "note.txt", "{}");
        assert!(refused_edit.report_json().contains("\"status\":\"ERROR\""));
        assert!(refused_edit.take_output().is_none());
    }
}
