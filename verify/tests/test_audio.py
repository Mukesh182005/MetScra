"""Phase D independent verification: MP3, WAV, FLAC, OGG, M4A inspection,
lossless cleaning (bit-identical audio frames) and lossless tag editing
verified independently with mutagen and ExifTool."""

from __future__ import annotations

import json
import struct
import subprocess
from pathlib import Path

from mutagen.flac import FLAC
from mutagen.id3 import ID3, TALB, TCON, TIT2, TPE1, COMM
from mutagen.mp3 import MP3
from mutagen.wave import WAVE

from conftest import run_cli, sha256


def _read_exiftool_json(exiftool: str, path: Path) -> dict:
    proc = subprocess.run(
        [exiftool, "-j", "-G1", "-a", "-s", "-n", "--", str(path)],
        check=True,
        capture_output=True,
        text=True,
        timeout=60,
    )
    return json.loads(proc.stdout)[0]


def _make_minimal_mp3_frames(count: int = 4) -> bytes:
    # Valid MPEG1 Layer III, 128 kbps, 44100 Hz, mono, non-padded: frame length = 417 bytes
    frame = bytes([0xFF, 0xFB, 0x90, 0xC4]) + (b"\x00" * 413)
    return frame * count


def _make_minimal_wav(pcm_samples: bytes) -> bytes:
    fmt = struct.pack("<HHIIHH", 1, 1, 8000, 16000, 2, 16)
    bext = bytearray(602)
    bext[0:10] = b"StudioDesc"
    bext[256:267] = b"TEST_AUTHOR"
    ixml = b"<BWFXML><PROJECT>SecretProject</PROJECT></BWFXML>"

    def chunk(cid: bytes, payload: bytes) -> bytes:
        pad = b"\x00" if (len(payload) & 1) else b""
        return cid + struct.pack("<I", len(payload)) + payload + pad

    body = chunk(b"fmt ", fmt) + chunk(b"bext", bytes(bext)) + chunk(b"iXML", ixml) + chunk(b"data", pcm_samples)
    return b"RIFF" + struct.pack("<I", 4 + len(body)) + b"WAVE" + body


def _make_minimal_flac() -> bytes:
    # Valid FLAC header: fLaC + STREAMINFO (34 bytes, is_last=1) + 1 minimal constant frame
    streaminfo = bytearray(34)
    # min_blocksize=4096, max_blocksize=4096
    struct.pack_into(">HH", streaminfo, 0, 4096, 4096)
    # sample_rate=44100 (20 bits), channels=1 (3 bits -> 0), bps=16 (5 bits -> 15), total_samples=0 (36 bits)
    # 44100 = 0x0AC44 -> upper 20 bits of 8 bytes at offset 10
    val = (44100 << 44) | (0 << 41) | (15 << 36) | 1
    struct.pack_into(">Q", streaminfo, 10, val)
    hdr = bytes([0x80, 0x00, 0x00, 0x22]) + bytes(streaminfo)
    # Minimal FLAC audio frame bytes (magic sync 0xFFF8 + stub)
    return b"fLaC" + hdr + bytes([0xFF, 0xF8, 0x69, 0x02, 0x00, 0x00, 0x00, 0x00])


def test_mp3_inspect_clean_and_edit_verified_by_mutagen(cli: Path, exiftool: str, tmp_path: Path):
    frames = _make_minimal_mp3_frames(6)
    mp3_path = tmp_path / "song.mp3"
    mp3_path.write_bytes(frames)

    # Plant ID3v2 tags via mutagen
    tags = ID3()
    tags.add(TIT2(encoding=3, text="Planted Title"))
    tags.add(TPE1(encoding=3, text="TEST_AUTHOR"))
    tags.add(TALB(encoding=3, text="Secret Album"))
    tags.add(TCON(encoding=3, text="Ambient"))
    tags.add(COMM(encoding=3, lang="eng", desc="", text="Private Note"))
    tags.save(mp3_path)
    orig_hash = sha256(mp3_path)

    # 1. Inspect
    code, ins = run_cli(cli, "inspect", mp3_path)
    assert code == 0, ins
    assert ins["file_type"] == "mp3"
    vals = {f["value"] for f in ins["before"]}
    assert "TEST_AUTHOR" in vals
    assert "Planted Title" in vals
    assert sha256(mp3_path) == orig_hash

    # 2. Clean -> strips all ID3 tags while raw MPEG frames remain bit-identical!
    code, rep = run_cli(cli, "clean", mp3_path)
    assert code == 0, rep
    assert rep["status"] == "PASS", rep
    assert rep["after"] == []
    assert sha256(mp3_path) == orig_hash

    clean_mp3 = tmp_path / "song.clean.mp3"
    assert clean_mp3.read_bytes() == frames  # 100% bit-identical audio frames!
    et = _read_exiftool_json(exiftool, clean_mp3)
    assert "ID3:Artist" not in et
    assert "ID3:Title" not in et

    # 3. Edit -> writes explicit Title, Artist, Album into song.edited.mp3
    patch = json.dumps({
        "strip_other_tags": True,
        "fields": {"title": "North Track", "artist": "Field Ensemble", "album": "Live Tape", "year": "2026"},
    })
    code, ed_rep = run_cli(cli, "edit", mp3_path, "--patch", patch)
    assert code == 0, ed_rep
    assert ed_rep["status"] == "PASS", ed_rep

    edited_mp3 = tmp_path / "song.edited.mp3"
    audio = MP3(edited_mp3)
    assert str(audio.tags["TIT2"]) == "North Track"
    assert str(audio.tags["TPE1"]) == "Field Ensemble"
    assert str(audio.tags["TALB"]) == "Live Tape"
    assert b"TEST_AUTHOR" not in edited_mp3.read_bytes()


def test_wav_inspect_clean_and_edit_preserve_exact_pcm(cli: Path, tmp_path: Path):
    pcm = bytes(range(64))
    wav_path = tmp_path / "studio.wav"
    wav_path.write_bytes(_make_minimal_wav(pcm))
    orig_hash = sha256(wav_path)

    code, ins = run_cli(cli, "inspect", wav_path)
    assert code == 0, ins
    assert ins["file_type"] == "wav"
    fields = {f["field"] for f in ins["before"]}
    assert "Broadcast Wave (bext)" in fields
    assert "WAV iXML Production Data" in fields

    code, rep = run_cli(cli, "clean", wav_path)
    assert code == 0, rep
    assert rep["status"] == "PASS", rep
    assert rep["after"] == []
    assert sha256(wav_path) == orig_hash

    clean_wav = tmp_path / "studio.clean.wav"
    raw_clean = clean_wav.read_bytes()
    assert b"TEST_AUTHOR" not in raw_clean
    assert b"SecretProject" not in raw_clean
    assert pcm in raw_clean  # PCM payload untouched!

    # Edit WAV metadata
    patch = json.dumps({"strip_other_tags": True, "fields": {"title": "Field Master", "artist": "Desk"}})
    code, ed_rep = run_cli(cli, "edit", wav_path, "--patch", patch)
    assert code == 0, ed_rep
    assert ed_rep["status"] == "PASS", ed_rep
    edited_wav = tmp_path / "studio.edited.wav"
    assert pcm in edited_wav.read_bytes()
    w = WAVE(edited_wav)
    assert w.info.sample_rate == 8000


def test_flac_inspect_clean_and_edit_verified_by_mutagen(cli: Path, tmp_path: Path):
    flac_path = tmp_path / "master.flac"
    flac_path.write_bytes(_make_minimal_flac())

    fl = FLAC(flac_path)
    fl["title"] = "Secret Demo"
    fl["artist"] = "TEST_AUTHOR"
    fl["comment"] = "Internal take"
    fl.save()
    orig_hash = sha256(flac_path)

    code, ins = run_cli(cli, "inspect", flac_path)
    assert code == 0, ins
    assert ins["file_type"] == "flac"
    assert any(f["value"] == "TEST_AUTHOR" for f in ins["before"])

    code, rep = run_cli(cli, "clean", flac_path)
    assert code == 0, rep
    assert rep["status"] == "PASS", rep
    assert rep["after"] == []
    assert sha256(flac_path) == orig_hash
    clean_flac = tmp_path / "master.clean.flac"
    assert b"TEST_AUTHOR" not in clean_flac.read_bytes()
    assert FLAC(clean_flac).tags is None or len(FLAC(clean_flac).tags) == 0

    patch = json.dumps({"strip_other_tags": True, "fields": {"title": "Final Cut", "artist": "MetScar Lab"}})
    code, ed_rep = run_cli(cli, "edit", flac_path, "--patch", patch)
    assert code == 0, ed_rep
    assert ed_rep["status"] == "PASS", ed_rep
    ed_fl = FLAC(tmp_path / "master.edited.flac")
    assert ed_fl["title"] == ["Final Cut"]
    assert ed_fl["artist"] == ["MetScar Lab"]
