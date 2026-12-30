//! `metscar-cli`: a small native wrapper used by the Python verify suite.
//!
//! Usage:
//!   metscar-cli inspect FILE [--json]
//!   metscar-cli clean FILE [--out DIR] [--json]
//!
//! Exit codes: 0 = PASS / PASS_WITH_WARNINGS / inspection ok,
//!             1 = FAIL, 2 = ERROR, 64 = bad usage.
//!
//! The input file is only ever opened for reading. Output files are created
//! with `create_new`, so an existing file is never overwritten.

#![forbid(unsafe_code)]

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::panic;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use metscar_core::{
    limits::MAX_FILE_BYTES, CleanMode, CleanOptions, MetadataEditPatch, PdfSanitizeOptions, Report,
    Status,
};

const USAGE: &str = "MetScar CLI — offline metadata inspection, cleaning and editing\n\nusage:\n  metscar-cli --help\n  metscar-cli inspect FILE [--remove-joiners] [--json]\n  metscar-cli clean FILE [--out DIR] [--mode all|exif|ai|pdf-sanitize] [--approve-all | --approve ID1,ID2] [--remove-joiners] [--json]\n  metscar-cli edit FILE --patch JSON [--out DIR] [--json]";

struct Args {
    command: String,
    file: PathBuf,
    out_dir: Option<PathBuf>,
    mode: CleanMode,
    patch_json: Option<String>,
    approve_all: bool,
    approve_ids: Vec<String>,
    remove_joiners: bool,
    json: bool,
}

fn main() -> ExitCode {
    let raw_args: Vec<String> = std::env::args().skip(1).collect();
    if raw_args.is_empty()
        || raw_args
            .iter()
            .any(|a| matches!(a.as_str(), "-h" | "--help" | "help"))
    {
        println!("{USAGE}");
        return ExitCode::SUCCESS;
    }
    let args = match parse_args(raw_args) {
        Ok(a) => a,
        Err(msg) => {
            eprintln!("{msg}\n{USAGE}");
            return ExitCode::from(64);
        }
    };
    // Any panic in the engine is reported as ERROR, never as success.
    let result = panic::catch_unwind(|| run(&args));
    match result {
        Ok(code) => code,
        Err(_) => {
            let mut report = Report::new(&display_name(&args.file), 0);
            report
                .errors
                .push("Internal error (panic) while processing the file.".into());
            report.status = Some(Status::Error);
            print_report(&report, args.json, None);
            ExitCode::from(2)
        }
    }
}

fn parse_args(raw: Vec<String>) -> Result<Args, String> {
    let mut it = raw.into_iter();
    let command = it.next().ok_or("missing command")?;
    if command != "inspect" && command != "clean" && command != "edit" {
        return Err(format!("unknown command '{command}'"));
    }
    let mut file = None;
    let mut out_dir = None;
    let mut mode = CleanMode::AllMetadata;
    let mut patch_json = None;
    let mut approve_all = false;
    let mut approve_ids = Vec::new();
    let mut remove_joiners = false;
    let mut json = false;
    while let Some(a) = it.next() {
        match a.as_str() {
            "--json" => json = true,
            "--remove-joiners" => remove_joiners = true,
            "--approve-all" if command == "clean" => approve_all = true,
            "--approve" if command == "clean" => {
                let list = it
                    .next()
                    .ok_or("--approve needs comma-separated finding ids")?;
                for id in list.split(',').map(str::trim).filter(|s| !s.is_empty()) {
                    approve_ids.push(id.to_owned());
                }
            }
            "--mode" if command == "clean" => {
                let val = it.next().ok_or("--mode needs all|exif|ai|pdf-sanitize")?;
                mode = match val.as_str() {
                    "all" => CleanMode::AllMetadata,
                    "exif" => CleanMode::ExifOnly,
                    "ai" => CleanMode::AiMetadataOnly,
                    "pdf-sanitize" => CleanMode::PdfSanitize,
                    other => return Err(format!("unknown clean mode '{other}'")),
                };
            }
            "--patch" if command == "edit" => {
                patch_json = Some(it.next().ok_or("--patch needs a JSON string")?);
            }
            "--out" if command == "clean" || command == "edit" => {
                out_dir = Some(PathBuf::from(it.next().ok_or("--out needs a directory")?))
            }
            _ if a.starts_with("--") => return Err(format!("unknown option '{a}'")),
            _ if file.is_none() => file = Some(PathBuf::from(a)),
            _ => return Err("only one FILE is allowed".into()),
        }
    }
    Ok(Args {
        command,
        file: file.ok_or("missing FILE")?,
        out_dir,
        mode,
        patch_json,
        approve_all,
        approve_ids,
        remove_joiners,
        json,
    })
}

fn run(args: &Args) -> ExitCode {
    let name = display_name(&args.file);
    let bytes = match read_input(&args.file) {
        Ok(b) => b,
        Err(msg) => {
            let mut report = Report::new(&name, 0);
            report.errors.push(msg);
            report.status = Some(Status::Error);
            print_report(&report, args.json, None);
            return ExitCode::from(2);
        }
    };

    let mut options = CleanOptions {
        approved_ids: args.approve_ids.clone(),
        remove_joiners: args.remove_joiners,
        mode: args.mode,
        pdf_sanitize: PdfSanitizeOptions::default(),
    };

    if args.command == "inspect" {
        let report = metscar_core::inspect_with_options(&bytes, &name, &options);
        print_report(&report, args.json, None);
        return exit_for(report.status);
    }

    if args.command == "edit" {
        let patch = match args.patch_json.as_deref() {
            Some(s) if !s.trim().is_empty() => match serde_json::from_str::<MetadataEditPatch>(s) {
                Ok(p) => p,
                Err(e) => {
                    let mut report = Report::new(&name, bytes.len() as u64);
                    report.errors.push(format!("Invalid --patch JSON: {e}"));
                    report.status = Some(Status::Error);
                    print_report(&report, args.json, None);
                    return ExitCode::from(2);
                }
            },
            _ => MetadataEditPatch::default(),
        };
        let outcome = metscar_core::edit(&bytes, &name, &patch);
        let mut report = outcome.report;
        let mut written = None;
        if let (Some(out), Some(status)) = (outcome.output, report.status) {
            if status.allows_download() {
                let dir = args
                    .out_dir
                    .clone()
                    .or_else(|| args.file.parent().map(Path::to_path_buf))
                    .unwrap_or_else(|| PathBuf::from("."));
                let path = dir.join(metscar_core::edited_file_name(&name, report.file_type));
                match write_new(&path, &out) {
                    Ok(()) => written = Some(path),
                    Err(msg) => {
                        report.errors.push(msg);
                        report.status = Some(Status::Error);
                    }
                }
            }
        }
        print_report(&report, args.json, written.as_deref());
        return exit_for(report.status);
    }

    if args.approve_all {
        let preview = metscar_core::inspect_with_options(&bytes, &name, &options);
        options.approved_ids = preview
            .before
            .into_iter()
            .filter(|f| f.removable)
            .map(|f| f.id)
            .collect();
    }

    let outcome = metscar_core::clean(&bytes, &name, &options);
    let mut report = outcome.report;
    let mut written = None;
    if let (Some(out), Some(status)) = (outcome.output, report.status) {
        if status.allows_download() {
            let dir = args
                .out_dir
                .clone()
                .or_else(|| args.file.parent().map(Path::to_path_buf))
                .unwrap_or_else(|| PathBuf::from("."));
            let path = dir.join(metscar_core::output_file_name(
                &name,
                report.file_type,
                options.mode,
            ));
            match write_new(&path, &out) {
                Ok(()) => written = Some(path),
                Err(msg) => {
                    report.errors.push(msg);
                    report.status = Some(Status::Error);
                }
            }
        }
    }
    print_report(&report, args.json, written.as_deref());
    exit_for(report.status)
}

fn read_input(path: &Path) -> Result<Vec<u8>, String> {
    let meta = fs::metadata(path).map_err(|e| format!("Cannot read {}: {e}", path.display()))?;
    if !meta.is_file() {
        return Err(format!("{} is not a regular file.", path.display()));
    }
    if meta.len() > MAX_FILE_BYTES {
        // Let the engine produce the standard size message without reading it all.
        return Err(format!(
            "The file is {:.1} MB. MetScar accepts files up to {} MB.",
            meta.len() as f64 / 1_048_576.0,
            MAX_FILE_BYTES / 1_048_576
        ));
    }
    fs::read(path).map_err(|e| format!("Cannot read {}: {e}", path.display()))
}

/// Create the file only if it does not already exist.
fn write_new(path: &Path, data: &[u8]) -> Result<(), String> {
    let mut f = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|e| format!("Will not write {}: {e}", path.display()))?;
    f.write_all(data)
        .map_err(|e| format!("Writing {} failed: {e}", path.display()))
}

fn display_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn exit_for(status: Option<Status>) -> ExitCode {
    match status {
        None | Some(Status::Pass) | Some(Status::PassWithWarnings) => ExitCode::SUCCESS,
        Some(Status::Fail) => ExitCode::from(1),
        Some(Status::Error) => ExitCode::from(2),
    }
}

fn print_report(report: &Report, json: bool, written: Option<&Path>) {
    if json {
        match serde_json::to_string_pretty(report) {
            Ok(s) => println!("{s}"),
            Err(e) => println!("{{\"status\":\"ERROR\",\"errors\":[\"serialise failed: {e}\"]}}"),
        }
        return;
    }
    println!("File:   {}", report.file_name);
    println!("Type:   {}", report.file_type.label());
    println!("Size:   {} bytes", report.size);
    for f in &report.before {
        println!(
            "  [{:?}] {} = {}  ({})",
            f.risk, f.field, f.value, f.explanation
        );
    }
    for w in &report.warnings {
        println!("Warning: {w}");
    }
    for e in &report.errors {
        println!("Error:   {e}");
    }
    if let Some(s) = report.status {
        println!("Status: {s:?}");
    }
    if let Some(p) = written {
        println!("Saved:  {}", p.display());
        println!("No known risky fields found by MetScar.");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vec_s(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| (*s).to_owned()).collect()
    }

    #[test]
    fn parses_inspect_clean_and_edit_arguments() {
        let ins = parse_args(vec_s(&[
            "inspect",
            "photo.jpg",
            "--remove-joiners",
            "--json",
        ]));
        let Ok(ins) = ins else {
            assert!(ins.is_ok(), "inspect args should parse");
            return;
        };
        assert_eq!(ins.command, "inspect");
        assert_eq!(ins.file, PathBuf::from("photo.jpg"));
        assert!(ins.remove_joiners);
        assert!(ins.json);

        let cln = parse_args(vec_s(&[
            "clean",
            "doc.pdf",
            "--mode",
            "pdf-sanitize",
            "--out",
            "out_dir",
            "--approve",
            "f-0, f-1",
            "--approve-all",
            "--json",
        ]));
        let Ok(cln) = cln else {
            assert!(cln.is_ok(), "clean args should parse");
            return;
        };
        assert_eq!(cln.mode, CleanMode::PdfSanitize);
        assert_eq!(cln.out_dir, Some(PathBuf::from("out_dir")));
        assert_eq!(cln.approve_ids, vec_s(&["f-0", "f-1"]));
        assert!(cln.approve_all);

        let ed = parse_args(vec_s(&[
            "edit",
            "song.mp3",
            "--patch",
            r#"{"fields":{"title":"Dawn"}}"#,
            "--out",
            "edited",
        ]));
        let Ok(ed) = ed else {
            assert!(ed.is_ok(), "edit args should parse");
            return;
        };
        assert_eq!(ed.command, "edit");
        assert!(ed.patch_json.is_some());
        assert_eq!(ed.out_dir, Some(PathBuf::from("edited")));
    }

    #[test]
    fn rejects_invalid_cli_commands_and_flags() {
        assert!(parse_args(vec_s(&["bogus", "a.png"])).is_err());
        assert!(parse_args(vec_s(&["inspect"])).is_err());
        assert!(parse_args(vec_s(&["inspect", "a.png", "b.png"])).is_err());
        assert!(parse_args(vec_s(&["clean", "a.png", "--mode", "nope"])).is_err());
        assert!(parse_args(vec_s(&["inspect", "a.png", "--out", "dir"])).is_err());
        assert!(parse_args(vec_s(&["inspect", "a.png", "--unknown"])).is_err());
    }

    #[test]
    fn maps_statuses_to_expected_exit_codes_and_display_names() {
        assert_eq!(exit_for(None), ExitCode::SUCCESS);
        assert_eq!(exit_for(Some(Status::Pass)), ExitCode::SUCCESS);
        assert_eq!(exit_for(Some(Status::PassWithWarnings)), ExitCode::SUCCESS);
        assert_eq!(exit_for(Some(Status::Fail)), ExitCode::from(1));
        assert_eq!(exit_for(Some(Status::Error)), ExitCode::from(2));
        assert_eq!(
            display_name(Path::new("/tmp/sample.clean.png")),
            "sample.clean.png"
        );
    }
}
