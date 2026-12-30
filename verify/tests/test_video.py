"""Phase E independent verification: MP4/MOV (ISO-BMFF with stco/co64 repair)
and WebM/MKV (EBML with in-place Void padding) inspection, lossless cleaning,
and lossless editing verified independently with ExifTool and binary checks."""

from __future__ import annotations

import json
import struct
import subprocess
from pathlib import Path

from conftest import run_cli, sha256

XMP_UUID = bytes(
    [0xBE, 0x7A, 0xCF, 0xCB, 0x97, 0xA9, 0x42, 0xE8, 0x9C, 0x71, 0x99, 0x94, 0x91, 0xE3, 0xAF, 0xAC]
)


def _read_exiftool_json(exiftool: str, path: Path) -> dict:
    proc = subprocess.run(
        [exiftool, "-j", "-G1", "-a", "-s", "-n", "--", str(path)],
        check=True,
        capture_output=True,
        text=True,
        timeout=60,
    )
    return json.loads(proc.stdout)[0]


def _box(fourcc: bytes, payload: bytes) -> bytes:
    return struct.pack(">I", 8 + len(payload)) + fourcc + payload


def _make_planted_mp4(mdat_payload: bytes) -> bytes:
    ftyp = _box(b"ftyp", b"isom\x00\x00\x02\x00isomiso2mp41")

    # mvhd v0 (100 bytes) with non-zero creation/modification timestamps
    mvhd_p = bytearray(100)
    struct.pack_into(">II", mvhd_p, 4, 3_812_345_678, 3_812_345_699)
    mvhd = _box(b"mvhd", bytes(mvhd_p))

    # QuickTime GPS ©xyz atom inside udta
    gps_str = b"+12.9716+077.5946/"
    xyz = _box(b"\xa9xyz", struct.pack(">HH", len(gps_str), 0) + gps_str)

    # Apple ilst artist/title inside udta/meta
    def ilst_item(fourcc: bytes, text: str) -> bytes:
        data_p = struct.pack(">II", 1, 0) + text.encode("utf-8")
        return _box(fourcc, _box(b"data", data_p))

    hdlr_p = b"\x00\x00\x00\x00\x00\x00\x00\x00mdirappl" + (b"\x00" * 9)
    ilst = _box(b"ilst", ilst_item(b"\xa9ART", "TEST_AUTHOR") + ilst_item(b"\xa9nam", "Planted Clip"))
    meta = _box(b"meta", b"\x00\x00\x00\x00" + _box(b"hdlr", hdlr_p) + ilst)
    udta = _box(b"udta", xyz + meta)

    # Top-level XMP uuid box
    xmp_xml = (
        b'<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>'
        b'<x:xmpmeta xmlns:x="adobe:ns:meta/">'
        b'<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"'
        b' xmlns:dc="http://purl.org/dc/elements/1.1/">'
        b'<rdf:Description><dc:creator><rdf:Seq><rdf:li>XMP_TEST_AUTHOR</rdf:li></rdf:Seq></dc:creator>'
        b'</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>'
    )
    uuid_box = _box(b"uuid", XMP_UUID + xmp_xml)

    def make_trak(stco_offset: int) -> bytes:
        stco_p = struct.pack(">III", 0, 1, stco_offset)
        stbl = _box(b"stbl", _box(b"stco", stco_p))
        return _box(b"trak", _box(b"mdia", _box(b"minf", stbl)))

    mdat = _box(b"mdat", mdat_payload)
    dummy_moov = _box(b"moov", mvhd + udta + make_trak(0))
    real_offset = len(ftyp) + len(dummy_moov) + len(uuid_box) + 8
    moov = _box(b"moov", mvhd + udta + make_trak(real_offset))
    return ftyp + moov + uuid_box + mdat


def _extract_first_stco(mp4_bytes: bytes) -> int:
    idx = mp4_bytes.find(b"stco")
    assert idx >= 4, "Missing stco box"
    # 4 bytes type + 4 bytes version/flags + 4 bytes count -> first entry at idx + 12
    return struct.unpack(">I", mp4_bytes[idx + 12 : idx + 16])[0]


def _ebml_vint_size(val: int) -> bytes:
    if val < 127:
        return bytes([0x80 | val])
    if val < 16383:
        return struct.pack(">H", 0x4000 | val)
    return struct.pack(">I", 0x2000_0000 | val)


def _ebml_el(el_id: bytes, payload: bytes) -> bytes:
    return el_id + _ebml_vint_size(len(payload)) + payload


def _make_planted_webm(cluster_marker: bytes) -> tuple[bytes, int]:
    ebml_hdr = _ebml_el(b"\x1a\x45\xdf\xa3", _ebml_el(b"\x42\x82", b"webm"))

    # Info: TimestampScale (1_000_000) + sensitive Title, MuxingApp, WritingApp
    info_body = (
        _ebml_el(b"\x2a\xd7\xb1", struct.pack(">I", 1_000_000))
        + _ebml_el(b"\x7b\xa9", b"Planted WebM Title")
        + _ebml_el(b"\x4d\x80", b"SecretMuxer 1.0")
        + _ebml_el(b"\x57\x41", b"TEST_AUTHOR_WRITER")
    )
    info = _ebml_el(b"\x15\x49\xa9\x66", info_body)

    # Tags -> Tag -> SimpleTag (ARTIST = TEST_AUTHOR)
    simple_tag = _ebml_el(
        b"\x67\xc8",
        _ebml_el(b"\x45\xa3", b"ARTIST") + _ebml_el(b"\x44\x87", b"TEST_AUTHOR"),
    )
    tags = _ebml_el(b"\x12\x54\xc3\x67", _ebml_el(b"\x73\x73", simple_tag))

    # Minimal Cluster carrying recognizable raw stream bytes
    cluster = _ebml_el(b"\x1f\x43\xb6\x75", cluster_marker)

    seg_body = info + tags + cluster
    # Use fixed 4-byte VINT size for Segment so adding Tags later never shifts offsets
    seg_hdr = b"\x18\x53\x80\x67" + struct.pack(">I", 0x1000_0000 | len(seg_body))
    data = ebml_hdr + seg_hdr + seg_body
    cluster_offset = data.index(b"\x1f\x43\xb6\x75")
    return data, cluster_offset


def test_mp4_inspect_clean_edit_and_stco_integrity(cli: Path, exiftool: str, tmp_path: Path):
    mdat_payload = b"LOSSLESS_H264_NAL_STREAM_PAYLOAD_9876543210"
    mp4_path = tmp_path / "footage.mp4"
    mp4_path.write_bytes(_make_planted_mp4(mdat_payload))
    orig_hash = sha256(mp4_path)

    # Verify original stco points directly at mdat_payload
    orig_bytes = mp4_path.read_bytes()
    orig_off = _extract_first_stco(orig_bytes)
    assert orig_bytes[orig_off : orig_off + len(mdat_payload)] == mdat_payload

    # 1. Inspect
    code, ins = run_cli(cli, "inspect", mp4_path)
    assert code == 0, ins
    assert ins["file_type"] == "mp4"
    vals = " ".join(f["value"] for f in ins["before"])
    assert "TEST_AUTHOR" in vals
    assert "+12.9716+077.5946" in vals
    assert "XMP_TEST_AUTHOR" in vals
    assert sha256(mp4_path) == orig_hash

    # 2. Clean -> strips GPS, XMP, ilst, timestamps AND recalculates stco accurately
    code, rep = run_cli(cli, "clean", mp4_path)
    assert code == 0, rep
    assert rep["status"] == "PASS", rep
    assert rep["after"] == []
    assert sha256(mp4_path) == orig_hash

    clean_mp4 = tmp_path / "footage.clean.mp4"
    clean_bytes = clean_mp4.read_bytes()
    assert b"TEST_AUTHOR" not in clean_bytes
    assert b"XMP_TEST_AUTHOR" not in clean_bytes
    assert b"+12.9716" not in clean_bytes
    clean_off = _extract_first_stco(clean_bytes)
    assert clean_bytes[clean_off : clean_off + len(mdat_payload)] == mdat_payload

    et = _read_exiftool_json(exiftool, clean_mp4)
    assert "ItemList:Artist" not in et
    assert "UserData:GPSCoordinates" not in et
    assert "XMP-dc:Creator" not in et

    # 3. Edit -> writes explicit Title, Artist, Year, Comment and recalculates stco again
    patch = json.dumps({
        "strip_other_tags": True,
        "fields": {
            "title": "North Ridge Reel",
            "artist": "Field Desk",
            "year": "2026",
            "comment": "Clean master cut",
        },
    })
    code, ed_rep = run_cli(cli, "edit", mp4_path, "--patch", patch)
    assert code == 0, ed_rep
    assert ed_rep["status"] == "PASS", ed_rep

    edited_mp4 = tmp_path / "footage.edited.mp4"
    edited_bytes = edited_mp4.read_bytes()
    assert b"TEST_AUTHOR" not in edited_bytes
    assert b"+12.9716" not in edited_bytes
    ed_off = _extract_first_stco(edited_bytes)
    assert edited_bytes[ed_off : ed_off + len(mdat_payload)] == mdat_payload

    et_ed = _read_exiftool_json(exiftool, edited_mp4)
    assert et_ed.get("ItemList:Title") == "North Ridge Reel"
    assert et_ed.get("ItemList:Artist") == "Field Desk"
    assert str(et_ed.get("ItemList:ContentCreateDate", "")) == "2026"
    assert et_ed.get("ItemList:Comment") == "Clean master cut"


def test_webm_inspect_clean_void_offset_and_edit_verified_by_exiftool(cli: Path, exiftool: str, tmp_path: Path):
    cluster_marker = b"\xe7\x81\x00LOSSLESS_VP9_CLUSTER_BYTES"
    raw_webm, orig_cluster_offset = _make_planted_webm(cluster_marker)
    webm_path = tmp_path / "capture.webm"
    webm_path.write_bytes(raw_webm)
    orig_hash = sha256(webm_path)

    # 1. Inspect
    code, ins = run_cli(cli, "inspect", webm_path)
    assert code == 0, ins
    assert ins["file_type"] == "webm"
    vals = {f["value"] for f in ins["before"]}
    assert "Planted WebM Title" in vals
    assert "TEST_AUTHOR" in vals
    assert "TEST_AUTHOR_WRITER" in vals
    assert sha256(webm_path) == orig_hash

    # 2. Clean -> in-place Void padding preserves EXACT Cluster byte offset!
    code, rep = run_cli(cli, "clean", webm_path)
    assert code == 0, rep
    assert rep["status"] == "PASS", rep
    assert rep["after"] == []
    assert sha256(webm_path) == orig_hash

    clean_webm = tmp_path / "capture.clean.webm"
    clean_bytes = clean_webm.read_bytes()
    assert len(clean_bytes) == len(raw_webm)
    assert clean_bytes.index(b"\x1f\x43\xb6\x75") == orig_cluster_offset
    assert b"TEST_AUTHOR" not in clean_bytes
    assert b"Planted WebM Title" not in clean_bytes
    assert b"SecretMuxer" not in clean_bytes
    assert cluster_marker in clean_bytes

    et = _read_exiftool_json(exiftool, clean_webm)
    assert "Matroska:Title" not in et
    assert "Matroska:MuxingApp" not in et
    assert "Matroska:WritingApp" not in et

    # 3. Edit -> writes explicit Tags while still preserving exact Cluster offset!
    patch = json.dumps({
        "strip_other_tags": True,
        "fields": {"title": "Coastal Study", "artist": "Desk Studio", "comment": "Final render"},
    })
    code, ed_rep = run_cli(cli, "edit", webm_path, "--patch", patch)
    assert code == 0, ed_rep
    assert ed_rep["status"] == "PASS", ed_rep

    edited_webm = tmp_path / "capture.edited.webm"
    edited_bytes = edited_webm.read_bytes()
    assert edited_bytes.index(b"\x1f\x43\xb6\x75") == orig_cluster_offset
    assert b"TEST_AUTHOR" not in edited_bytes
    assert b"Coastal Study" in edited_bytes
    assert b"Desk Studio" in edited_bytes
    assert cluster_marker in edited_bytes
