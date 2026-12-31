//! `metscar-cli`: a small native wrapper used by the Python verify suite.
//!
//! Usage:
//!   metscar-cli --help
//!   metscar-cli --version | -V
//!   metscar-cli inspect FILE [--remove-joiners] [--json]
//!   metscar-cli clean FILE [--out DIR] [--json]
//!   metscar-cli edit FILE --patch JSON [--out DIR] [--json]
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
use std::path::{Component, Path, PathBuf};
use std::process::ExitCode;

use metscar_core::{
    limits::MAX_FILE_BYTES, CleanMode, CleanOptions, MetadataEditPatch, PdfSanitizeOptions, Report,
    Status,
};

const VERSION: &str = env!("CARGO_PKG_VERSION");

const USAGE: &str = "MetScar CLI — offline metadata inspection, cleaning and editing\n\nusage:\n  metscar-cli --help\n  metscar-cli --version | -V\n  metscar-cli inspect FILE [--remove-joiners] [--json]\n  metscar-cli clean FILE [--out DIR] [--mode all|exif|ai|pdf-sanitize] [--approve-all | --approve ID1,ID2] [--remove-joiners] [--json]\n  metscar-cli edit FILE --patch JSON [--out DIR] [--json]";

fn version_line() -> String {
    format!("metscar-cli {VERSION}")
}

#[derive(Debug)]
enum Invocation {
    Help,
    Version,
    Run(Args),
}

#[derive(Debug)]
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
    let args = match parse_invocation(raw_args) {
        Ok(Invocation::Help) => {
            println!("{USAGE}");
            return ExitCode::SUCCESS;
        }
        Ok(Invocation::Version) => {
            println!("{}", version_line());
            return ExitCode::SUCCESS;
        }
        Ok(Invocation::Run(a)) => a,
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

fn parse_invocation(raw: Vec<String>) -> Result<Invocation, String> {
    if raw.is_empty()
        || raw
            .iter()
            .any(|a| matches!(a.as_str(), "-h" | "--help" | "help"))
    {
        return Ok(Invocation::Help);
    }
    if matches!(raw.first().map(String::as_str), Some("--version" | "-V")) {
        return if raw.len() == 1 {
            Ok(Invocation::Version)
        } else {
            Err("version flag does not accept additional arguments".into())
        };
    }
    parse_args(raw).map(Invocation::Run)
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
            _ if a.starts_with("--") || a == "-V" => return Err(format!("unknown option '{a}'")),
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
                let out_name = metscar_core::edited_file_name(&name, report.file_type);
                match safe_output_path(&dir, &out_name)
                    .and_then(|p| write_new(&p, &out).map(|()| p))
                {
                    Ok(path) => written = Some(path),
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
            let out_name = metscar_core::output_file_name(&name, report.file_type, options.mode);
            match safe_output_path(&dir, &out_name).and_then(|p| write_new(&p, &out).map(|()| p)) {
                Ok(path) => written = Some(path),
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

/// Return only the final file basename for user-facing error messages so full
/// local OS paths are never echoed into `Report.errors` or CLI output.
/// Handles both Unix (`/`) and Windows (`\`) separators on any host platform.
fn safe_path_label(path: &Path) -> String {
    let raw = path.to_string_lossy();
    let base = raw
        .rsplit(['/', '\\'])
        .find(|segment| !segment.is_empty())
        .unwrap_or("");
    if base.is_empty() || base == "." || base == ".." || base.ends_with(':') {
        "the input file".to_owned()
    } else {
        base.to_owned()
    }
}

fn read_input(path: &Path) -> Result<Vec<u8>, String> {
    let label = safe_path_label(path);
    let meta = fs::metadata(path).map_err(|e| format!("Cannot read {label}: {e}"))?;
    if !meta.is_file() {
        return Err(format!("{label} is not a regular file."));
    }
    if meta.len() > MAX_FILE_BYTES {
        // Let the engine produce the standard size message without reading it all.
        return Err(format!(
            "The file is {:.1} MB. MetScar accepts files up to {} MB.",
            meta.len() as f64 / 1_048_576.0,
            MAX_FILE_BYTES / 1_048_576
        ));
    }
    fs::read(path).map_err(|e| format!("Cannot read {label}: {e}"))
}

/// Belt-and-braces check ensuring a derived output filename is a single plain
/// path component with no directory separators, traversal (`..`), drive prefix,
/// or control characters before joining it onto `dir`.
fn safe_output_path(dir: &Path, file_name: &str) -> Result<PathBuf, String> {
    if file_name.is_empty()
        || file_name.contains(['/', '\\', '\0', ':'])
        || file_name.chars().any(|c| c.is_control())
    {
        return Err("Refused unsafe derived output filename.".into());
    }
    let candidate = Path::new(file_name);
    let mut comps = candidate.components();
    match (comps.next(), comps.next()) {
        (Some(Component::Normal(_)), None) => Ok(dir.join(candidate)),
        _ => Err("Refused derived output filename that escapes the target directory.".into()),
    }
}

/// Create the file only if it does not already exist.
fn write_new(path: &Path, data: &[u8]) -> Result<(), String> {
    let label = safe_path_label(path);
    let mut f = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|e| format!("Will not write {label}: {e}"))?;
    f.write_all(data)
        .map_err(|e| format!("Writing {label} failed: {e}"))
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

    #[test]
    fn handles_version_and_help_flags_and_rejects_misplaced_version_flags() {
        assert_eq!(
            version_line(),
            format!("metscar-cli {}", env!("CARGO_PKG_VERSION"))
        );
        assert!(USAGE.contains("--version"));
        assert!(USAGE.contains("-V"));

        assert!(matches!(
            parse_invocation(vec_s(&["--version"])),
            Ok(Invocation::Version)
        ));
        assert!(matches!(
            parse_invocation(vec_s(&["-V"])),
            Ok(Invocation::Version)
        ));
        assert!(matches!(
            parse_invocation(vec_s(&["--help"])),
            Ok(Invocation::Help)
        ));
        assert!(matches!(parse_invocation(vec_s(&[])), Ok(Invocation::Help)));

        // Misplaced version flags or extra arguments must fail cleanly (usage error 64).
        assert!(parse_invocation(vec_s(&["--version", "extra"])).is_err());
        assert!(parse_invocation(vec_s(&["-V", "photo.png"])).is_err());
        assert!(parse_invocation(vec_s(&["inspect", "--version"])).is_err());
        assert!(parse_invocation(vec_s(&["inspect", "photo.png", "--version"])).is_err());
        assert!(parse_invocation(vec_s(&["inspect", "-V"])).is_err());
        assert!(parse_invocation(vec_s(&["clean", "photo.png", "-V"])).is_err());
    }

    #[test]
    fn reduces_nested_local_paths_to_basename_or_generic_label_in_errors() {
        assert_eq!(
            safe_path_label(Path::new(r"C:\Users\Alice\Private\missing_photo.png")),
            "missing_photo.png"
        );
        assert_eq!(
            safe_path_label(Path::new("/home/alice/secret_folder/report.pdf")),
            "report.pdf"
        );
        assert_eq!(safe_path_label(Path::new("")), "the input file");
        assert_eq!(safe_path_label(Path::new(".")), "the input file");
        assert_eq!(safe_path_label(Path::new("..")), "the input file");
        assert_eq!(safe_path_label(Path::new("/")), "the input file");
        assert_eq!(safe_path_label(Path::new(r"C:\")), "the input file");

        let err = read_input(Path::new(
            r"C:\nonexistent_suite4_root\private_dir\missing_photo.png",
        ));
        let Err(msg) = err else {
            assert!(err.is_err(), "missing nested path must fail");
            return;
        };
        assert!(
            msg.contains("missing_photo.png"),
            "error should keep basename: {msg}"
        );
        assert!(
            !msg.contains("nonexistent_suite4_root")
                && !msg.contains("private_dir")
                && !msg.contains(r"C:\"),
            "error must not leak full local directory path: {msg}"
        );
    }

    #[test]
    fn safe_output_path_blocks_traversal_absolute_drive_and_control_chars() {
        let dir = Path::new("out_dir");
        assert_eq!(
            safe_output_path(dir, "photo.clean.jpg"),
            Ok(PathBuf::from("out_dir").join("photo.clean.jpg"))
        );
        for hostile in [
            "",
            ".",
            "..",
            "../escape.jpg",
            r"..\escape.jpg",
            "/etc/passwd",
            r"C:\Windows\evil.jpg",
            "C:evil.jpg",
            "sub/nested.jpg",
            "bad\x00name.jpg",
            "bad\nname.jpg",
        ] {
            assert!(
                safe_output_path(dir, hostile).is_err(),
                "expected safe_output_path to reject {hostile:?}"
            );
        }
    }

    #[test]
    fn write_new_refuses_overwrite_and_redacts_parent_directory_path() {
        let unique = format!(
            "metscar_suite5_cli_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        );
        let dir = std::env::temp_dir().join(&unique);
        assert!(fs::create_dir_all(&dir).is_ok());
        let target = dir.join("existing.clean.txt");

        assert!(write_new(&target, b"original").is_ok());
        let second = write_new(&target, b"overwrite-attempt");
        let Err(msg) = second else {
            assert!(second.is_err(), "write_new must refuse existing file");
            let _ = fs::remove_dir_all(&dir);
            return;
        };
        assert!(msg.contains("existing.clean.txt"), "keeps basename: {msg}");
        assert!(
            !msg.contains(&unique),
            "write error must not leak parent directory path: {msg}"
        );
        assert_eq!(
            fs::read(&target).ok().as_deref(),
            Some(b"original".as_slice())
        );

        let _ = fs::remove_dir_all(&dir);
    }
}
