"""Phase 5 independent verification: plain text scanning, selective removal,
Kannada ZWJ/ZWNJ preservation, and encoding/line-ending fidelity."""

from __future__ import annotations

from pathlib import Path

from conftest import run_cli, sha256


def test_text_inspect_and_selective_removal(cli: Path, tmp_path: Path):
    src = tmp_path / "notes.txt"
    content = (
        "Contact: alice@example.com\r\n"
        "Mobile: +91 98765 43210 or 9876543210\r\n"
        "Hidden\u200bspace and \u202ebidi\r\n"
    )
    src.write_bytes(content.encode("utf-8"))
    orig_hash = sha256(src)

    code, ins = run_cli(cli, "inspect", src)
    assert code == 0
    assert ins["file_type"] == "text"
    by_val = {f["value"]: f for f in ins["before"]}
    assert by_val["alice@example.com"]["location"] == "Line 1, column 10"
    assert by_val["+91 98765 43210"]["location"] == "Line 2, column 9"
    assert by_val["9876543210"]["location"] == "Line 2, column 28"
    assert by_val["U+200B"]["location"] == "Line 3, column 7"
    assert by_val["U+202E"]["risk"] == "high"
    assert sha256(src) == orig_hash

    # Approve ONLY the email and U+200B; leave phone numbers and bidi untouched.
    approve = f"{by_val['alice@example.com']['id']},{by_val['U+200B']['id']}"
    code, rep = run_cli(cli, "clean", src, "--approve", approve)
    assert code == 0, rep
    assert rep["status"] == "PASS_WITH_WARNINGS", rep
    assert sha256(src) == orig_hash

    clean_path = tmp_path / "notes.clean.txt"
    cleaned_text = clean_path.read_bytes().decode("utf-8")
    assert "alice@example.com" not in cleaned_text
    assert "\u200b" not in cleaned_text
    assert "+91 98765 43210" in cleaned_text
    assert "\u202e" in cleaned_text
    # CRLF line endings preserved.
    assert cleaned_text.count("\r\n") == 3


def test_text_approve_all_gives_pass_and_preserves_kannada_joiners(cli: Path, tmp_path: Path):
    src = tmp_path / "kannada.txt"
    # UTF-8 with BOM + Kannada ZWJ/ZWNJ + emoji ZWJ + one email + CRLF
    body = "ಕನ್ನಡ\u200dಪಠ್ಯ\u200c 👩\u200d💻\r\nEmail: test@example.org\r\n"
    src.write_bytes(b"\xef\xbb\xbf" + body.encode("utf-8"))
    orig_hash = sha256(src)

    code, rep = run_cli(cli, "clean", src, "--approve-all")
    assert code == 0, rep
    assert rep["status"] == "PASS", rep
    assert rep["after"] == []
    assert sha256(src) == orig_hash

    clean_bytes = (tmp_path / "kannada.clean.txt").read_bytes()
    assert clean_bytes.startswith(b"\xef\xbb\xbf")
    expected = b"\xef\xbb\xbf" + "ಕನ್ನಡ\u200dಪಠ್ಯ\u200c 👩\u200d💻\r\nEmail: \r\n".encode("utf-8")
    assert clean_bytes == expected


def test_text_utf16le_bom_and_joiners_byte_identical_when_clean(cli: Path, tmp_path: Path):
    src = tmp_path / "utf16.txt"
    raw = "ಕನ್ನಡ\u200dಪಠ್ಯ\u200c\r\nPlain line\n".encode("utf-16")  # includes UTF-16 LE BOM
    src.write_bytes(raw)

    code, rep = run_cli(cli, "clean", src, "--approve-all")
    assert code == 0, rep
    assert rep["status"] == "PASS", rep
    assert (tmp_path / "utf16.clean.txt").read_bytes() == raw
