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
