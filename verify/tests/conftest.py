"""Shared helpers for the verify suite.

Builds the Rust CLI once, finds ExifTool, and generates test files that
contain only fake planted values (TEST_AUTHOR, GPS 10 N 20 E).
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import zipfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
TIMEOUT = 120


def _cargo_target_dir() -> Path:
    out = subprocess.run(
        ["cargo", "metadata", "--format-version", "1", "--no-deps"],
        cwd=ROOT, capture_output=True, text=True, check=True, timeout=TIMEOUT,
    )
    return Path(json.loads(out.stdout)["target_directory"])


@pytest.fixture(scope="session")
def cli() -> Path:
    subprocess.run(
        ["cargo", "build", "-q", "-p", "metscar-cli"],
        cwd=ROOT, check=True, timeout=600,
    )
    exe = _cargo_target_dir() / "debug" / ("metscar-cli.exe" if os.name == "nt" else "metscar-cli")
    assert exe.is_file(), f"CLI not built at {exe}"
    return exe


def run_cli(cli: Path, *args: str | Path) -> tuple[int, dict]:
    """Run the CLI with --json. Never uses a shell."""
    proc = subprocess.run(
        [str(cli), *map(str, args), "--json"],
        capture_output=True, text=True, timeout=TIMEOUT, check=False,
    )
    return proc.returncode, json.loads(proc.stdout)


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def find_exiftool() -> str | None:
    found = shutil.which("exiftool")
    if found:
        return found
    local = Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "ExifTool" / "ExifTool.exe"
    return str(local) if local.is_file() else None


_EXIFTOOL_VERSION_CACHE: str | None = None


def get_exiftool_version() -> str:
    """Return the detected ExifTool version string (cached per test session)."""
    global _EXIFTOOL_VERSION_CACHE
    if _EXIFTOOL_VERSION_CACHE is not None:
        return _EXIFTOOL_VERSION_CACHE
    exe = find_exiftool()
    if not exe:
        _EXIFTOOL_VERSION_CACHE = "not installed"
        return _EXIFTOOL_VERSION_CACHE
    try:
        proc = subprocess.run(
            [exe, "-ver"],
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
        ver = proc.stdout.strip() or f"unknown (exit {proc.returncode})"
    except Exception as exc:  # pragma: no cover - diagnostic fallback
        ver = f"error ({type(exc).__name__})"
    _EXIFTOOL_VERSION_CACHE = ver
    return _EXIFTOOL_VERSION_CACHE


def pytest_report_header(config: pytest.Config) -> list[str]:  # noqa: ARG001
    """Show ExifTool version in every verifier run header for drift traceability."""
    return [f"exiftool: {get_exiftool_version()}"]


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item: pytest.Item, call: pytest.CallInfo):  # noqa: ARG001
    """Attach the ExifTool version to verifier failure reports."""
    outcome = yield
    report = outcome.get_result()
    if report.failed:
        report.sections.append(("Verifier toolchain", f"ExifTool version: {get_exiftool_version()}\n"))


@pytest.fixture(scope="session")
def exiftool() -> str:
    exe = find_exiftool()
    if not exe:
        pytest.skip("ExifTool not installed")
    return exe


# ---------- sample builders (fake data only) ----------

def make_jpeg(path: Path) -> Path:
    from PIL import Image
    Image.new("RGB", (16, 16), (200, 50, 50)).save(path, "JPEG")
    return path


def make_png(path: Path) -> Path:
    from PIL import Image
    Image.new("RGB", (16, 16), (50, 200, 50)).save(path, "PNG")
    return path


def make_pdf(path: Path) -> Path:
    import pikepdf
    pdf = pikepdf.new()
    pdf.add_blank_page()
    pdf.docinfo["/Author"] = "TEST_AUTHOR"
    pdf.save(path)
    return path


def make_docx(path: Path) -> Path:
    import docx
    d = docx.Document()
    d.add_paragraph("Hello")
    d.core_properties.author = "TEST_AUTHOR"
    d.save(path)
    return path


def make_text(path: Path) -> Path:
    path.write_bytes("Contact test@example.com\r\nಕನ್ನಡ\u200dಪಠ್ಯ\r\n".encode("utf-8"))
    return path


def make_plain_zip(path: Path) -> Path:
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("hello.txt", "hi")
    return path
