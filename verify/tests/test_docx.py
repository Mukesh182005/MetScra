"""Phase 4 independent verification: DOCX inspection, cleaning, embedded images and zip guards."""

from __future__ import annotations

import json
import subprocess
import zipfile
from pathlib import Path

import docx
from PIL import Image, PngImagePlugin

from conftest import run_cli, sha256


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


def _rewrite_zip(src: Path, dst: Path, extra: dict[str, bytes] | None = None, transform=None) -> Path:
    extra = extra or {}
    with zipfile.ZipFile(src, "r") as zin, zipfile.ZipFile(dst, "w", compression=zipfile.ZIP_DEFLATED) as zout:
        written: set[str] = set()
        for info in zin.infolist():
            if info.filename in extra:
                data = extra[info.filename]
            else:
                data = zin.read(info.filename)
                if transform:
                    data = transform(info.filename, data)
            zout.writestr(info.filename, data)
            written.add(info.filename)
        for name, data in extra.items():
            if name not in written:
                zout.writestr(name, data)
    return dst


def test_docx_docprops_embedded_images_and_thumbnail_cleaned(cli: Path, exiftool: str, tmp_path: Path):
    # Create planted JPEG and PNG to embed inside word/media/.
    jpg_path = tmp_path / "embed.jpg"
    Image.new("RGB", (32, 24), (200, 80, 50)).save(jpg_path, "JPEG")
    _run_exiftool(
        exiftool,
        "-EXIF:Artist=TEST_IMG_AUTHOR",
        "-EXIF:GPSLatitude=10.0",
        "-EXIF:GPSLatitudeRef=N",
        "-EXIF:GPSLongitude=20.0",
        "-EXIF:GPSLongitudeRef=E",
        "-EXIF:Orientation#=6",
        jpg_path,
    )

    png_path = tmp_path / "embed.png"
    pnginfo = PngImagePlugin.PngInfo()
    pnginfo.add_text("Author", "TEST_PNG_AUTHOR")
    Image.new("RGB", (20, 20), (40, 160, 80)).save(png_path, "PNG", pnginfo=pnginfo)

    base_docx = tmp_path / "base.docx"
    d = docx.Document()
    d.add_paragraph("Confidential draft paragraph.")
    d.add_picture(str(jpg_path))
    d.add_picture(str(png_path))
    d.core_properties.author = "TEST_AUTHOR"
    d.core_properties.last_modified_by = "TEST_EDITOR"
    d.core_properties.title = "Secret Plan"
    d.core_properties.subject = "Private"
    d.save(base_docx)

    # Inject Company in app.xml, custom.xml, and docProps/thumbnail.jpeg + rels/content-type.
    thumb_bytes = jpg_path.read_bytes()
    custom_xml = (
        b'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        b'<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" '
        b'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">'
        b'<property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="ProjectCode">'
        b"<vt:lpwstr>ALPHA-42</vt:lpwstr></property></Properties>"
    )
    app_xml = (
        b'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        b'<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">'
        b"<Company>Secret Corp</Company><Manager>Boss Name</Manager>"
        b"<Application>Microsoft Office Word</Application></Properties>"
    )

    def patch_xml(name: str, data: bytes) -> bytes:
        if name == "docProps/app.xml":
            return app_xml
        if name == "_rels/.rels":
            rel = (
                b'<Relationship Id="rIdThumb" '
                b'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/metadata/thumbnail" '
                b'Target="docProps/thumbnail.jpeg"/>'
            )
            return data.replace(b"</Relationships>", rel + b"</Relationships>")
        if name == "[Content_Types].xml":
            ov = b'<Override PartName="/docProps/thumbnail.jpeg" ContentType="image/jpeg"/>'
            return data.replace(b"</Types>", ov + b"</Types>")
        return data

    planted_docx = _rewrite_zip(
        base_docx,
        tmp_path / "planted report.docx",
        extra={"docProps/custom.xml": custom_xml, "docProps/thumbnail.jpeg": thumb_bytes},
        transform=patch_xml,
    )
    orig_hash = sha256(planted_docx)

    # 1. Inspect
    code, ins = run_cli(cli, "inspect", planted_docx)
    assert code == 0
    assert ins["file_type"] == "docx"
    field_names = {f["field"] for f in ins["before"]}
    assert "dc:creator" in field_names
    assert "Company" in field_names
    assert "ProjectCode" in field_names
    assert "Document Thumbnail" in field_names
    assert "Artist" in field_names
    assert "GPSLatitude" in field_names
    assert "Author" in field_names
    assert sha256(planted_docx) == orig_hash

    # 2. Clean (python-docx's default template includes customXml/ and rsid, so PASS_WITH_WARNINGS is expected)
    code, rep = run_cli(cli, "clean", planted_docx)
    assert code == 0, rep
    assert rep["status"] in ("PASS", "PASS_WITH_WARNINGS"), rep
    assert all(f["removable"] is False for f in rep["after"]), rep["after"]
    assert sha256(planted_docx) == orig_hash

    clean_path = tmp_path / "planted report.clean.docx"
    assert clean_path.is_file()

    # 3. Independent python-docx open & property check
    opened = docx.Document(clean_path)
    assert opened.paragraphs[0].text == "Confidential draft paragraph."
    assert opened.core_properties.author == ""
    assert opened.core_properties.last_modified_by == ""
    assert opened.core_properties.title == ""

    # 4. Independent zipfile check: 1980-01-01 timestamps, no thumbnail, no planted strings, embedded images clean
    with zipfile.ZipFile(clean_path, "r") as z:
        names = z.namelist()
        assert not any("thumbnail" in n.lower() for n in names)
        for info in z.infolist():
            assert info.date_time == (1980, 1, 1, 0, 0, 0), (info.filename, info.date_time)
            raw = z.read(info.filename)
            for planted in (
                b"TEST_AUTHOR",
                b"TEST_EDITOR",
                b"Secret Plan",
                b"Secret Corp",
                b"Boss Name",
                b"ALPHA-42",
                b"TEST_IMG_AUTHOR",
                b"TEST_PNG_AUTHOR",
            ):
                assert planted not in raw, (info.filename, planted)
            if info.filename in ("_rels/.rels", "[Content_Types].xml"):
                assert b"thumbnail" not in raw

        media_entries = [n for n in names if n.startswith("word/media/")]
        assert len(media_entries) == 2
        for m in media_entries:
            extracted = tmp_path / Path(m).name
            extracted.write_bytes(z.read(m))
            with Image.open(extracted) as im:
                im.load()
            tags = _read_exiftool_json(exiftool, extracted)
            if m.lower().endswith((".jpg", ".jpeg")):
                exif_keys = [k for k in tags if k.startswith(("IFD", "ExifIFD", "GPS", "XMP", "IPTC"))]
                assert exif_keys == ["IFD0:Orientation"], exif_keys
                assert tags["IFD0:Orientation"] == 6

    # 5. Never overwrite existing output
    clean_hash = sha256(clean_path)
    code2, rep2 = run_cli(cli, "clean", planted_docx)
    assert code2 == 2
    assert rep2["status"] == "ERROR"
    assert sha256(clean_path) == clean_hash


def test_docx_remaining_risks_produce_pass_with_warnings(cli: Path, tmp_path: Path):
    base = tmp_path / "base2.docx"
    d = docx.Document()
    d.add_paragraph("Body text")
    d.core_properties.author = "TEST_AUTHOR"
    d.save(base)

    comments_xml = (
        b'<?xml version="1.0" encoding="UTF-8"?>'
        b'<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        b'<w:comment w:id="0" w:author="REVIEWER_A"><w:p><w:r><w:t>Check this</w:t></w:r></w:p></w:comment>'
        b"</w:comments>"
    )
    people_xml = (
        b'<?xml version="1.0" encoding="UTF-8"?>'
        b'<w15:people xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml">'
        b'<w15:person w15:author="REVIEWER_A"/></w15:people>'
    )

    def inject_risks(name: str, data: bytes) -> bytes:
        if name == "word/document.xml":
            tracked = (
                b'<w:p w:rsidR="00AA11BB"><w:ins w:id="1" w:author="REVIEWER_B">'
                b"<w:r><w:t>Tracked addition</w:t></w:r></w:ins></w:p>"
            )
            return data.replace(b"</w:body>", tracked + b"</w:body>")
        if name == "word/_rels/document.xml.rels":
            ext = (
                b'<Relationship Id="rIdExt1" '
                b'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" '
                b'Target="https://example.invalid/doc" TargetMode="External"/>'
            )
            return data.replace(b"</Relationships>", ext + b"</Relationships>")
        return data

    risky_docx = _rewrite_zip(
        base,
        tmp_path / "risky.docx",
        extra={
            "word/comments.xml": comments_xml,
            "word/people.xml": people_xml,
            "customXml/item1.xml": b"<custom/>",
        },
        transform=inject_risks,
    )

    code, rep = run_cli(cli, "clean", risky_docx)
    assert code == 0, rep
    assert rep["status"] == "PASS_WITH_WARNINGS", rep

    after_fields = {f["field"]: f for f in rep["after"]}
    assert after_fields["Document Comments"]["removable"] is False
    assert after_fields["Tracked Changes"]["removable"] is False
    assert after_fields["Revision Session IDs (rsid)"]["removable"] is False
    assert after_fields["Document People List"]["removable"] is False
    assert after_fields["External Link / Resource"]["removable"] is False
    assert after_fields["Custom XML Data"]["removable"] is False

    # Removable author is gone, and python-docx still opens the cleaned document cleanly.
    clean_path = tmp_path / "risky.clean.docx"
    opened = docx.Document(clean_path)
    assert opened.core_properties.author == ""


def test_docx_hostile_archives_rejected(cli: Path, tmp_path: Path):
    # 1. Path traversal `../evil.txt`
    trav = tmp_path / "traversal.docx"
    with zipfile.ZipFile(trav, "w") as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr("word/document.xml", "<w:document/>")
        z.writestr("../evil.txt", "boom")
    code, rep = run_cli(cli, "clean", trav)
    assert code == 2
    assert rep["status"] == "ERROR"
    assert not (tmp_path / "traversal.clean.docx").exists()

    # 2. Exact-name duplicate entry
    dup = tmp_path / "dup.docx"
    with zipfile.ZipFile(dup, "w") as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr("word/document.xml", "<w:document/>")
        z.writestr("word/document.xml", "<w:document/>")
    code, rep = run_cli(cli, "clean", dup)
    assert code == 2
    assert rep["status"] == "ERROR"
    assert not (tmp_path / "dup.clean.docx").exists()

    # 3. Zip bomb (high compression ratio)
    bomb = tmp_path / "bomb.docx"
    with zipfile.ZipFile(bomb, "w", compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr("word/document.xml", "<w:document/>")
        z.writestr("word/bomb.xml", b"\x00" * (2 * 1024 * 1024))
    code, rep = run_cli(cli, "clean", bomb)
    assert code == 2
    assert rep["status"] == "ERROR"
    assert not (tmp_path / "bomb.clean.docx").exists()


def test_phase_c_docx_metadata_editor(cli: Path, tmp_path: Path):
    src = tmp_path / "brief.docx"
    d = docx.Document()
    d.add_paragraph("Body paragraph stays intact.")
    d.core_properties.author = "OLD_AUTHOR"
    d.core_properties.title = "OLD_TITLE"
    d.save(src)
    orig_hash = sha256(src)

    patch = json.dumps({
        "strip_other_tags": True,
        "fields": {
            "title": "Field Brief & Notes",
            "author": "Desk Lead",
            "subject": "Specs",
            "company": "MetScar Lab",
        },
        "custom_fields": {"DocCode": "MS-2026"},
    })
    code, rep = run_cli(cli, "edit", src, "--patch", patch)
    assert code == 0, rep
    assert rep["status"] in ("PASS", "PASS_WITH_WARNINGS"), rep
    assert sha256(src) == orig_hash

    edited = tmp_path / "brief.edited.docx"
    assert edited.is_file()
    opened = docx.Document(edited)
    assert opened.paragraphs[0].text == "Body paragraph stays intact."
    assert opened.core_properties.title == "Field Brief & Notes"
    assert opened.core_properties.author == "Desk Lead"
    assert opened.core_properties.subject == "Specs"
    with zipfile.ZipFile(edited, "r") as z:
        for info in z.infolist():
            assert info.date_time == (1980, 1, 1, 0, 0, 0)
        assert b"OLD_AUTHOR" not in z.read("docProps/core.xml")
        assert b"MetScar Lab" in z.read("docProps/app.xml")
        assert b"MS-2026" in z.read("docProps/custom.xml")
