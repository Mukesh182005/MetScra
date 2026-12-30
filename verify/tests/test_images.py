"""Phase 2 independent verification: JPEG and PNG inspection, cleaning and edge cases.

Generates synthetic images with Pillow, plants fake values with ExifTool
(TEST_AUTHOR, GPS 10 N 20 E, SN-TEST-0001, XMP, IPTC, comments, thumbnails,
C2PA, MPF, trailing bytes), runs `metscar-cli`, and independently verifies
every output with ExifTool and Pillow.
"""

from __future__ import annotations

import io
import json
import struct
import subprocess
from pathlib import Path

from PIL import Image, ImageCms, PngImagePlugin

from conftest import run_cli, sha256


def _srgb_icc_bytes() -> bytes:
    profile = ImageCms.createProfile("sRGB")
    return ImageCms.ImageCmsProfile(profile).tobytes()


def _run_exiftool(exiftool: str, *args: str | Path) -> None:
    subprocess.run(
        [exiftool, "-overwrite_original", *map(str, args)],
        check=True,
        capture_output=True,
        text=True,
        timeout=60,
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


def test_jpeg_full_planted_metadata_cleaned_and_verified(cli: Path, exiftool: str, tmp_path: Path):
    img_path = tmp_path / "planted photo.jpg"
    icc = _srgb_icc_bytes()
    Image.new("RGB", (48, 32), (180, 70, 40)).save(img_path, "JPEG", icc_profile=icc, quality=92)

    thumb_path = tmp_path / "thumb.jpg"
    Image.new("RGB", (16, 16), (0, 255, 0)).save(thumb_path, "JPEG")

    _run_exiftool(
        exiftool,
        "-EXIF:Artist=TEST_AUTHOR",
        "-EXIF:CameraOwnerName=TEST_OWNER",
        "-EXIF:SerialNumber=SN-TEST-0001",
        "-EXIF:Make=TestCamCorp",
        "-EXIF:Model=MetaCam X1",
        "-EXIF:DateTimeOriginal=2025:06:15 14:22:10",
        "-EXIF:GPSLatitude=10.0",
        "-EXIF:GPSLatitudeRef=N",
        "-EXIF:GPSLongitude=20.0",
        "-EXIF:GPSLongitudeRef=E",
        "-EXIF:Orientation#=6",
        "-XMP-dc:Creator=TEST_XMP_AUTHOR",
        "-IPTC:By-line=TEST_IPTC_AUTHOR",
        "-IPTC:City=Testopolis",
        "-Comment=TEST_SECRET_COMMENT",
        f"-ThumbnailImage<={thumb_path}",
        img_path,
    )
    thumb_path.unlink()

    # Append fake motion-photo MP4 bytes after EOI.
    img_path.write_bytes(img_path.read_bytes() + b"\x00\x00\x00\x18ftypmp42FAKE_MOTION_VIDEO")
    original_hash = sha256(img_path)

    # 1. Inspect check
    code, ins = run_cli(cli, "inspect", img_path)
    assert code == 0
    assert ins["file_type"] == "jpeg"
    fields = {f["field"]: f for f in ins["before"]}
    assert fields["Artist"]["risk"] == "high"
    assert "TEST_AUTHOR" in fields["Artist"]["value"]
    assert fields["GPSLatitude"]["risk"] == "high"
    assert fields["BodySerialNumber"]["risk"] == "high"
    assert "SN-TEST-0001" in fields["BodySerialNumber"]["value"]
    assert fields["By-line"]["risk"] == "high"
    assert fields["dc:creator"]["risk"] == "high"
    assert fields["EXIF Thumbnail"]["risk"] == "high"
    assert fields["Trailing data after EOI"]["risk"] == "high"
    assert fields["Comment"]["risk"] == "medium"
    assert fields["ICC Profile"]["removable"] is False
    assert fields["Orientation"]["removable"] is False

    # Verify risk ordering: high -> medium -> low
    rank = {"high": 0, "medium": 1, "low": 2}
    ranks = [rank[f["risk"]] for f in ins["before"]]
    assert ranks == sorted(ranks)
    assert sha256(img_path) == original_hash

    # 2. Clean check
    code, clean_rep = run_cli(cli, "clean", img_path)
    assert code == 0, clean_rep
    assert clean_rep["status"] == "PASS"
    assert sha256(img_path) == original_hash

    clean_path = tmp_path / "planted photo.clean.jpg"
    assert clean_path.is_file()
    clean_bytes = clean_path.read_bytes()
    assert clean_bytes.endswith(b"\xff\xd9")

    # Raw byte sweep: none of the planted strings remain anywhere in the file.
    for planted in (
        b"TEST_AUTHOR",
        b"TEST_OWNER",
        b"SN-TEST-0001",
        b"TestCamCorp",
        b"MetaCam",
        b"TEST_XMP_AUTHOR",
        b"TEST_IPTC_AUTHOR",
        b"Testopolis",
        b"TEST_SECRET_COMMENT",
        b"FAKE_MOTION_VIDEO",
    ):
        assert planted not in clean_bytes, planted

    # Independent ExifTool check on cleaned output.
    tags = _read_exiftool_json(exiftool, clean_path)
    exif_keys = [k for k in tags if k.startswith(("IFD", "ExifIFD", "GPS", "XMP", "IPTC"))]
    assert exif_keys == ["IFD0:Orientation"], exif_keys
    assert tags["IFD0:Orientation"] == 6
    assert any(k.startswith("ICC_Profile:") for k in tags)

    # Independent Pillow decode check.
    with Image.open(clean_path) as im:
        im.load()
        assert im.size == (48, 32)
        assert im.info.get("icc_profile")

    # 3. Running clean again must NEVER overwrite the existing clean file.
    clean_hash = sha256(clean_path)
    code2, rep2 = run_cli(cli, "clean", img_path)
    assert code2 == 2
    assert rep2["status"] == "ERROR"
    assert sha256(clean_path) == clean_hash


def test_jpeg_without_orientation_adds_zero_exif(cli: Path, exiftool: str, tmp_path: Path):
    img_path = tmp_path / "plain.jpg"
    Image.new("RGB", (20, 20), (10, 20, 30)).save(img_path, "JPEG")
    _run_exiftool(exiftool, "-EXIF:Artist=TEST_AUTHOR", img_path)
    original_hash = sha256(img_path)

    code, rep = run_cli(cli, "clean", img_path)
    assert code == 0
    assert rep["status"] == "PASS"
    assert rep["after"] == []
    assert sha256(img_path) == original_hash

    clean_path = tmp_path / "plain.clean.jpg"
    tags = _read_exiftool_json(exiftool, clean_path)
    exif_keys = [k for k in tags if k.startswith(("IFD", "ExifIFD", "GPS", "XMP", "IPTC"))]
    assert exif_keys == []


def test_jpeg_jfif_thumb_mpf_and_c2pa_warns_provenance_lost(cli: Path, tmp_path: Path):
    buf = io.BytesIO()
    Image.new("RGB", (16, 16), (90, 90, 220)).save(buf, "JPEG")
    raw = buf.getvalue()

    def seg(marker: int, payload: bytes) -> bytes:
        return bytes([0xFF, marker]) + struct.pack(">H", len(payload) + 2) + payload

    # Replace standard 14-byte JFIF APP0 with one carrying a 2x2 RGB thumbnail,
    # and inject APP2 MPF + APP11 JUMBF C2PA segments + secondary JPEG after EOI.
    jfif_with_thumb = b"JFIF\x00\x01\x01\x01\x00\x48\x00\x48\x02\x02" + (b"\xff\x00\x00" * 4)
    mpf = seg(0xE2, b"MPF\x00\x4d\x4d\x00\x2a\x00\x00\x00\x08")
    c2pa = seg(0xEB, b"JP\x00\x00jumdc2pa.manifest.test")

    # Skip original SOI (2 bytes) + original JFIF APP0 segment
    orig_app0_len = struct.unpack(">H", raw[4:6])[0]
    rebuilt = b"\xff\xd8" + seg(0xE0, jfif_with_thumb) + mpf + c2pa + raw[4 + orig_app0_len :] + raw

    src = tmp_path / "signed_photo.jpg"
    src.write_bytes(rebuilt)
    orig_hash = sha256(src)

    code, rep = run_cli(cli, "clean", src)
    assert code == 0, rep
    assert rep["status"] == "PASS_WITH_WARNINGS"
    assert any("provenance is lost" in w for w in rep["warnings"])
    assert sha256(src) == orig_hash

    clean_path = tmp_path / "signed_photo.clean.jpg"
    cleaned = clean_path.read_bytes()
    assert b"c2pa" not in cleaned
    assert b"MPF\x00" not in cleaned
    with Image.open(clean_path) as im:
        im.load()
        assert im.size == (16, 16)


def test_png_full_planted_metadata_cleaned_and_verified(cli: Path, exiftool: str, tmp_path: Path):
    png_path = tmp_path / "planted.png"
    icc = _srgb_icc_bytes()
    pnginfo = PngImagePlugin.PngInfo()
    pnginfo.add_text("Author", "TEST_AUTHOR", zip=False)
    pnginfo.add_text("Comment", "TEST_ZTXT_SECRET", zip=True)
    pnginfo.add_itxt("Description", "TEST_ITXT_NOTE")

    Image.new("RGBA", (32, 24), (40, 120, 200, 255)).save(
        png_path, "PNG", icc_profile=icc, pnginfo=pnginfo
    )

    _run_exiftool(
        exiftool,
        "-PNG:ModifyDate=2025:05:01 09:15:00",
        "-EXIF:Artist=TEST_EXIF_AUTHOR",
        "-EXIF:GPSLatitude=10.0",
        "-EXIF:GPSLatitudeRef=N",
        "-EXIF:GPSLongitude=20.0",
        "-EXIF:GPSLongitudeRef=E",
        "-EXIF:Orientation#=8",
        "-XMP-dc:Creator=TEST_XMP_CREATOR",
        png_path,
    )
    png_path.write_bytes(png_path.read_bytes() + b"TRAILING_PNG_SECRET")
    original_hash = sha256(png_path)

    code, rep = run_cli(cli, "clean", png_path)
    assert code == 0, rep
    assert rep["status"] == "PASS"
    assert sha256(png_path) == original_hash

    clean_path = tmp_path / "planted.clean.png"
    clean_bytes = clean_path.read_bytes()
    for planted in (
        b"TEST_AUTHOR",
        b"TEST_ZTXT_SECRET",
        b"TEST_ITXT_NOTE",
        b"TEST_EXIF_AUTHOR",
        b"TEST_XMP_CREATOR",
        b"TRAILING_PNG_SECRET",
    ):
        assert planted not in clean_bytes, planted

    tags = _read_exiftool_json(exiftool, clean_path)
    meta_keys = [k for k in tags if k.startswith(("IFD", "ExifIFD", "GPS", "XMP", "IPTC", "PNG:Author", "PNG:Comment", "PNG:Description", "PNG:ModifyDate"))]
    assert meta_keys == ["IFD0:Orientation"], meta_keys
    assert tags["IFD0:Orientation"] == 8
    assert any(k.startswith("ICC_Profile:") for k in tags)

    with Image.open(clean_path) as im:
        im.load()
        assert im.size == (32, 24)
        assert im.mode == "RGBA"
        assert im.info.get("icc_profile")


def test_corrupt_and_renamed_images(cli: Path, exiftool: str, tmp_path: Path):
    # 1. Truncated JPEG -> ERROR, nothing written
    trunc_jpg = tmp_path / "trunc.jpg"
    Image.new("RGB", (16, 16), (1, 2, 3)).save(trunc_jpg, "JPEG")
    trunc_jpg.write_bytes(trunc_jpg.read_bytes()[:-12])
    code, rep = run_cli(cli, "clean", trunc_jpg)
    assert code == 2
    assert rep["status"] == "ERROR"
    assert not (tmp_path / "trunc.clean.jpg").exists()

    # 2. PNG with bad chunk CRC -> ERROR, nothing written
    bad_png = tmp_path / "bad_crc.png"
    Image.new("RGB", (16, 16), (4, 5, 6)).save(bad_png, "PNG")
    data = bytearray(bad_png.read_bytes())
    data[15] ^= 0xFF  # corrupt IHDR byte without updating CRC
    bad_png.write_bytes(bytes(data))
    code, rep = run_cli(cli, "clean", bad_png)
    assert code == 2
    assert rep["status"] == "ERROR"
    assert not (tmp_path / "bad_crc.clean.png").exists()

    # 3. JPEG renamed to .png -> detected as JPEG, cleaned to .clean.jpg with mismatch warning
    tmp_jpg = tmp_path / "actually_jpeg.jpg"
    Image.new("RGB", (16, 16), (7, 8, 9)).save(tmp_jpg, "JPEG")
    _run_exiftool(exiftool, "-EXIF:Artist=TEST_AUTHOR", tmp_jpg)
    disguised = tmp_jpg.rename(tmp_path / "actually_jpeg.png")
    code, rep = run_cli(cli, "clean", disguised)
    assert code == 0
    assert rep["file_type"] == "jpeg"
    assert rep["status"] == "PASS_WITH_WARNINGS"
    assert any("trusts the content" in w for w in rep["warnings"])
    out = tmp_path / "actually_jpeg.clean.jpg"
    assert out.is_file()
    assert b"TEST_AUTHOR" not in out.read_bytes()


def test_phase_b_exif_only_ai_only_and_metadata_editor(cli: Path, exiftool: str, tmp_path: Path):
    # 0. T24: CLI --help works with exit code 0 and lists inspect, clean, edit
    help_proc = subprocess.run([str(cli), "--help"], capture_output=True, text=True, timeout=30)
    assert help_proc.returncode == 0
    for kw in ("inspect", "clean", "edit"):
        assert kw in help_proc.stdout

    # 1. JPEG --mode exif strips EXIF/GPS while preserving Orientation + XMP Rights
    jpg_exif = tmp_path / "exif_case.jpg"
    Image.new("RGB", (24, 24), (120, 80, 40)).save(jpg_exif, "JPEG", icc_profile=_srgb_icc_bytes())
    _run_exiftool(
        exiftool,
        "-EXIF:Artist=EXIF_OWNER",
        "-EXIF:GPSLatitude=10.0",
        "-EXIF:GPSLatitudeRef=N",
        "-EXIF:Orientation#=6",
        "-XMP-dc:Rights=KEEP_THIS_RIGHTS",
        jpg_exif,
    )
    code, rep = run_cli(cli, "clean", jpg_exif, "--mode", "exif")
    assert code == 0, rep
    assert rep["status"] in ("PASS", "PASS_WITH_WARNINGS")
    exif_out = tmp_path / "exif_case.clean.jpg"
    tags = _read_exiftool_json(exiftool, exif_out)
    assert tags.get("IFD0:Orientation") == 6
    assert "IFD0:Artist" not in tags
    assert not any(k.startswith("GPS:") for k in tags)
    assert tags.get("XMP-dc:Rights") == "KEEP_THIS_RIGHTS"

    # 2. PNG --mode ai strips Stable Diffusion parameters & ComfyUI workflow while keeping Author
    png_ai = tmp_path / "ai_case.png"
    info = PngImagePlugin.PngInfo()
    info.add_text("Author", "KEEP_HUMAN_AUTHOR")
    info.add_text("parameters", "a mountain\nNegative prompt: blur\nSteps: 20, CFG scale: 7")
    info.add_text("workflow", '{"nodes": [{"id": 1}]}')
    Image.new("RGB", (20, 20), (30, 90, 140)).save(png_ai, "PNG", pnginfo=info)
    code, rep = run_cli(cli, "clean", png_ai, "--mode", "ai")
    assert code == 0, rep
    ai_out = tmp_path / "ai_case.clean.png"
    ai_tags = _read_exiftool_json(exiftool, ai_out)
    assert ai_tags.get("PNG:Author") == "KEEP_HUMAN_AUTHOR"
    assert "PNG:Parameters" not in ai_tags
    assert "PNG:Workflow" not in ai_tags
    assert b"Negative prompt" not in ai_out.read_bytes()

    # 3. T21: Remove ONLY one chosen field (Author cleared, Software kept intact)
    png_two = tmp_path / "two_fields.png"
    info2 = PngImagePlugin.PngInfo()
    info2.add_text("Author", "REMOVE_ME_ONLY")
    info2.add_text("Software", "KEEP_THIS_SOFTWARE")
    Image.new("RGB", (16, 16), (60, 60, 60)).save(png_two, "PNG", pnginfo=info2)
    patch_rm = json.dumps({"strip_other_tags": False, "fields": {"author": ""}})
    code, rep = run_cli(cli, "edit", png_two, "--patch", patch_rm)
    assert code == 0, rep
    assert rep["status"] == "PASS"
    rm_out = tmp_path / "two_fields.edited.png"
    rm_tags = _read_exiftool_json(exiftool, rm_out)
    assert "PNG:Author" not in rm_tags
    assert rm_tags.get("PNG:Software") == "KEEP_THIS_SOFTWARE"

    # 4. T22 + T23: Add ONLY an Author tag to a clean JPEG (incl. XSS string), original unchanged, no overwrite
    clean_jpg = tmp_path / "clean_orig.jpg"
    Image.new("RGB", (24, 18), (200, 150, 90)).save(clean_jpg, "JPEG")
    orig_hash = sha256(clean_jpg)
    xss_author = "<script>alert(1)</script>"
    patch_add = json.dumps({"strip_other_tags": False, "fields": {"author": xss_author}})
    code, rep = run_cli(cli, "edit", clean_jpg, "--patch", patch_add)
    assert code == 0, rep
    assert rep["status"] == "PASS"
    assert sha256(clean_jpg) == orig_hash
    edited_jpg = tmp_path / "clean_orig.edited.jpg"
    assert edited_jpg.is_file()
    ed_tags = _read_exiftool_json(exiftool, edited_jpg)
    exif_keys = [k for k in ed_tags if k.startswith(("IFD", "ExifIFD", "GPS", "XMP", "IPTC"))]
    assert exif_keys == ["IFD0:Artist"], exif_keys
    assert ed_tags["IFD0:Artist"] == xss_author
    with Image.open(edited_jpg) as im:
        im.load()
        assert im.size == (24, 18)

    # Re-running edit must NOT overwrite existing .edited.jpg
    ed_hash = sha256(edited_jpg)
    code2, rep2 = run_cli(cli, "edit", clean_jpg, "--patch", patch_add)
    assert code2 == 2
    assert rep2["status"] == "ERROR"
    assert sha256(edited_jpg) == ed_hash
