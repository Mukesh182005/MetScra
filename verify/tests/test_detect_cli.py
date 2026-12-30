"""CLI detection, guardrails and static safety rules."""

from __future__ import annotations

from pathlib import Path

import pytest

from conftest import (
    make_docx,
    make_jpeg,
    make_pdf,
    make_plain_zip,
    make_png,
    make_text,
    run_cli,
    sha256,
)

SUPPORTED_CASES = [
    ("photo.jpg", make_jpeg, "jpeg"),
    ("image.png", make_png, "png"),
    ("letter.docx", make_docx, "docx"),
    ("notes.txt", make_text, "text"),
    ("doc.pdf", make_pdf, "pdf"),
]


@pytest.mark.parametrize("name,builder,expected", SUPPORTED_CASES)
def test_detects_and_inspects_supported_files(cli, tmp_path: Path, name, builder, expected):
    f = builder(tmp_path / name)
    before = sha256(f)
    code, report = run_cli(cli, "inspect", f)
    assert code == 0
    assert report["file_type"] == expected
    assert report["warnings"] == []
    assert report["errors"] == []
    assert report["status"] is None
    assert sha256(f) == before


def test_renamed_pdf_detected_by_content(cli, tmp_path: Path):
    f = make_pdf(tmp_path / "x.pdf").rename(tmp_path / "holiday photo.jpg")
    _, report = run_cli(cli, "inspect", f)
    assert report["file_type"] == "pdf"
    assert any("trusts the content" in w for w in report["warnings"])


def test_plain_zip_is_not_docx(cli, tmp_path: Path):
    f = make_plain_zip(tmp_path / "fake.docx")
    code, report = run_cli(cli, "inspect", f)
    assert report["status"] == "ERROR"
    assert report["file_type"] == "unknown"
    assert code == 2


def test_empty_file(cli, tmp_path: Path):
    f = tmp_path / "empty.txt"
    f.write_bytes(b"")
    _, report = run_cli(cli, "inspect", f)
    assert report["status"] == "ERROR"
    assert any("empty" in e for e in report["errors"])


def test_corrupt_binary(cli, tmp_path: Path):
    f = tmp_path / "corrupt.jpg"
    f.write_bytes(bytes(range(256)) * 4)
    _, report = run_cli(cli, "inspect", f)
    assert report["status"] == "ERROR"


def test_oversized_file(cli, tmp_path: Path):
    f = tmp_path / "big.txt"
    with f.open("wb") as fh:
        fh.truncate(50 * 1024 * 1024 + 1)
    _, report = run_cli(cli, "inspect", f)
    assert report["status"] == "ERROR"
    assert any("50 MB" in e for e in report["errors"])


def test_clean_writes_nothing_on_unsupported_binary(cli, tmp_path: Path):
    f = tmp_path / "unknown.bin"
    f.write_bytes(b"\x00\x01\x02\x03\x04\x05")
    before = sha256(f)
    code, report = run_cli(cli, "clean", f)
    assert report["status"] == "ERROR"
    assert code == 2
    assert sorted(p.name for p in tmp_path.iterdir()) == ["unknown.bin"]
    assert sha256(f) == before


def test_no_anonymous_or_safe_claims():
    root = Path(__file__).resolve().parents[2]
    sources = list((root / "crates").rglob("*.rs")) + list((root / "web" / "src").rglob("*.ts*"))
    for src in sources:
        if "generated" in src.parts or "wasm" in src.parts or src.name.endswith(".test.ts"):
            continue
        text = src.read_text(encoding="utf-8").lower()
        assert "is anonymous" not in text, src
        assert "file is safe" not in text, src


def test_no_dangerous_html_or_browser_storage_in_web():
    root = Path(__file__).resolve().parents[2]
    for src in (root / "web" / "src").rglob("*.ts*"):
        if "generated" in src.parts or "wasm" in src.parts or src.name.endswith(".test.ts"):
            continue
        code = src.read_text(encoding="utf-8")
        assert "dangerouslySetInnerHTML=" not in code, src
        assert "localStorage." not in code, src
        assert "document.cookie" not in code, src
