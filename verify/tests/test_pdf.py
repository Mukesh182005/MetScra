"""Phase 6 independent verification: PDF inspection, full rewrite cleaning,
encrypted/signed refusals, linearised two-%%EOF handling, and remaining risk warnings."""

from __future__ import annotations

import subprocess
from pathlib import Path

import pikepdf
from PIL import Image

from conftest import run_cli, sha256


def test_pdf_info_and_xmp_cleaned_and_verified_by_pikepdf(cli: Path, tmp_path: Path):
    src = tmp_path / "planted doc.pdf"
    with pikepdf.new() as pdf:
        pdf.add_blank_page(page_size=(300, 400))
        pdf.docinfo["/Author"] = "TEST_AUTHOR"
        pdf.docinfo["/Creator"] = "SecretWriter 1.0"
        pdf.docinfo["/Title"] = "Confidential Draft"
        with pdf.open_metadata() as meta:
            meta["dc:creator"] = ["TEST_XMP_AUTHOR"]
            meta["dc:title"] = "XMP Secret Title"
        pdf.save(src)

    orig_hash = sha256(src)

    code, ins = run_cli(cli, "inspect", src)
    assert code == 0, ins
    assert ins["file_type"] == "pdf"
    fields = {f["field"]: f for f in ins["before"]}
    assert fields["Author"]["risk"] == "high"
    assert fields["dc:creator"]["risk"] == "high"
    assert sha256(src) == orig_hash

    code, rep = run_cli(cli, "clean", src)
    assert code == 0, rep
    assert rep["status"] == "PASS", rep
    assert rep["after"] == []
    assert sha256(src) == orig_hash

    clean_path = tmp_path / "planted doc.clean.pdf"
    assert clean_path.is_file()
    raw = clean_path.read_bytes()
    for planted in (b"TEST_AUTHOR", b"SecretWriter", b"Confidential Draft", b"TEST_XMP_AUTHOR", b"XMP Secret Title"):
        assert planted not in raw, planted

    # Independent pikepdf verification: opens cleanly, 1 page, no /Info, no /Metadata.
    with pikepdf.open(clean_path) as out_pdf:
        assert len(out_pdf.pages) == 1
        assert "/Info" not in out_pdf.trailer
        assert "/Metadata" not in out_pdf.Root

    # Never overwrite existing output.
    clean_hash = sha256(clean_path)
    code2, rep2 = run_cli(cli, "clean", src)
    assert code2 == 2
    assert rep2["status"] == "ERROR"
    assert sha256(clean_path) == clean_hash


def test_pdf_refuses_encrypted_and_signed_files(cli: Path, tmp_path: Path):
    # 1. Encrypted PDF -> ERROR, no output written
    enc_path = tmp_path / "secret.pdf"
    with pikepdf.new() as pdf:
        pdf.add_blank_page()
        pdf.save(
            enc_path,
            encryption=pikepdf.Encryption(user="pass123", owner="owner456", R=4),
        )
    code, rep = run_cli(cli, "clean", enc_path)
    assert code == 2
    assert rep["status"] == "ERROR"
    assert any("encrypted" in e.lower() for e in rep["errors"])
    assert not (tmp_path / "secret.clean.pdf").exists()

    # 2. Signed-style PDF -> ERROR, no output written
    sig_path = tmp_path / "signed.pdf"
    with pikepdf.new() as pdf:
        pdf.add_blank_page()
        sig_dict = pdf.make_indirect(
            pikepdf.Dictionary(
                Type=pikepdf.Name("/Sig"),
                Filter=pikepdf.Name("/Adobe.PPKLite"),
                ByteRange=pikepdf.Array([0, 10, 20, 30]),
            )
        )
        pdf.Root["/AcroForm"] = pikepdf.Dictionary(Fields=pikepdf.Array([sig_dict]))
        pdf.save(sig_path)
    code, rep = run_cli(cli, "clean", sig_path)
    assert code == 2
    assert rep["status"] == "ERROR"
    assert any("signed" in e.lower() for e in rep["errors"])
    assert not (tmp_path / "signed.clean.pdf").exists()


def test_pdf_reports_attachments_annotations_forms_js_and_embedded_image_metadata(
    cli: Path, exiftool: str, tmp_path: Path
):
    # Create a planted JPEG to embed as a DCTDecode image XObject on page 1.
    jpg_path = tmp_path / "page_img.jpg"
    Image.new("RGB", (24, 24), (200, 100, 50)).save(jpg_path, "JPEG")
    subprocess.run(
        [exiftool, "-overwrite_original", "-EXIF:Artist=TEST_IMG_AUTHOR", str(jpg_path)],
        check=True,
        capture_output=True,
        timeout=60,
    )
    jpg_bytes = jpg_path.read_bytes()

    src = tmp_path / "risky.pdf"
    with pikepdf.new() as pdf:
        pdf.add_blank_page(page_size=(300, 300))
        pdf.docinfo["/Author"] = "TEST_AUTHOR"

        # Attachment
        pdf.attachments["secret.txt"] = b"hidden attachment data"

        # Annotation with author /T
        annot = pdf.make_indirect(
            pikepdf.Dictionary(
                Type=pikepdf.Name("/Annot"),
                Subtype=pikepdf.Name("/Text"),
                Rect=pikepdf.Array([10, 10, 30, 30]),
                T="REVIEWER_NAME",
                Contents="Check paragraph 2",
            )
        )
        pdf.pages[0]["/Annots"] = pikepdf.Array([annot])

        # Form field with value /V
        field = pdf.make_indirect(
            pikepdf.Dictionary(
                FT=pikepdf.Name("/Tx"),
                T="FullName",
                V="Alice Example",
            )
        )
        pdf.Root["/AcroForm"] = pikepdf.Dictionary(Fields=pikepdf.Array([field]))

        # JavaScript OpenAction
        pdf.Root["/OpenAction"] = pikepdf.Dictionary(
            S=pikepdf.Name("/JavaScript"),
            JS="app.alert('hi');",
        )

        # Embedded DCTDecode JPEG image XObject
        img_stream = pikepdf.Stream(
            pdf,
            jpg_bytes,
            Type=pikepdf.Name("/XObject"),
            Subtype=pikepdf.Name("/Image"),
            Width=24,
            Height=24,
            ColorSpace=pikepdf.Name("/DeviceRGB"),
            BitsPerComponent=8,
            Filter=pikepdf.Name("/DCTDecode"),
        )
        pdf.pages[0]["/Resources"] = pikepdf.Dictionary(
            XObject=pikepdf.Dictionary(Im0=pdf.make_indirect(img_stream))
        )
        pdf.save(src)

    code, rep = run_cli(cli, "clean", src)
    assert code == 0, rep
    assert rep["status"] == "PASS_WITH_WARNINGS", rep

    after_fields = {f["field"] for f in rep["after"]}
    assert "PDF File Attachments" in after_fields
    assert "PDF Annotations / Comments" in after_fields
    assert "PDF Form Values" in after_fields
    assert "PDF JavaScript / Automatic Actions" in after_fields
    assert any("Embedded Image Artist" in f for f in after_fields), after_fields

    # Removable /Info Author is gone from the output.
    clean_path = tmp_path / "risky.clean.pdf"
    with pikepdf.open(clean_path) as out_pdf:
        assert "/Info" not in out_pdf.trailer


def test_linearised_pdf_with_two_eof_markers_is_not_falsely_flagged(cli: Path, tmp_path: Path):
    src = tmp_path / "linear.pdf"
    with pikepdf.new() as pdf:
        pdf.add_blank_page()
        pdf.save(src, linearize=True)

    assert src.read_bytes().count(b"%%EOF") >= 2
    code, ins = run_cli(cli, "inspect", src)
    assert code == 0, ins
    assert not any(f["field"] == "Incremental Update History" for f in ins["before"])


def test_pdf_xray_shows_structure_hidden_layers_invisible_text_and_trailing_bytes(cli: Path, tmp_path: Path):
    src = tmp_path / "xray_hidden.pdf"
    with pikepdf.new() as pdf:
        pdf.add_blank_page(page_size=(595, 842))
        # Page stream containing invisible text (`3 Tr`) and a font
        font = pdf.make_indirect(
            pikepdf.Dictionary(
                Type=pikepdf.Name("/Font"),
                Subtype=pikepdf.Name("/Type1"),
                BaseFont=pikepdf.Name("/Helvetica"),
            )
        )
        pdf.pages[0]["/Resources"] = pikepdf.Dictionary(Font=pikepdf.Dictionary(F1=font))
        pdf.pages[0]["/Contents"] = pdf.make_stream(b"BT /F1 12 Tf 3 Tr (Hidden OCR Text) Tj ET")

        # Hidden OCG layer
        ocg = pdf.make_indirect(pikepdf.Dictionary(Type=pikepdf.Name("/OCG"), Name="SecretLayer"))
        pdf.Root["/OCProperties"] = pikepdf.Dictionary(
            OCGs=pikepdf.Array([ocg]),
            D=pikepdf.Dictionary(OFF=pikepdf.Array([ocg])),
        )
        # Tagged table element with /ActualText
        td = pdf.make_indirect(pikepdf.Dictionary(S=pikepdf.Name("/TD"), ActualText="HIDDEN_TABLE_CODE"))
        pdf.Root["/StructTreeRoot"] = pikepdf.Dictionary(K=pikepdf.Array([td]))
        pdf.save(src)

    # Append hidden data after %%EOF
    src.write_bytes(src.read_bytes() + b"\nAPPENDED_BACK_DATA")

    code, ins = run_cli(cli, "inspect", src)
    assert code == 0, ins
    fields = {f["field"]: f for f in ins["before"]}
    assert "Trailing data after %%EOF" in fields
    assert "Invisible Text Layer (3 Tr)" in fields
    assert "PDF Optional Content Layers (/OCGs)" in fields
    assert "Hidden Structure / Table Text (/ActualText, /Alt)" in fields
    assert "HIDDEN_TABLE_CODE" in fields["Hidden Structure / Table Text (/ActualText, /Alt)"]["value"]

    details = ins["details_before"]
    assert details is not None
    assert len(details["sha256"]) == 64
    summary = {item["label"]: item["value"] for item in details["summary"]}
    assert summary["Pages"] == "1"
    assert summary["Embedded fonts"] == "1"
    assert summary["Tagged table elements"] == "1"
    assert any(s["title"].startswith("Fonts") for s in details["contents"])
    assert len(details["structure"]) >= 3

    # Clean strips the trailing bytes after %%EOF while preserving remaining-risk warnings
    code, rep = run_cli(cli, "clean", src)
    assert code == 0, rep
    assert rep["status"] == "PASS_WITH_WARNINGS"
    assert b"APPENDED_BACK_DATA" not in (tmp_path / "xray_hidden.clean.pdf").read_bytes()


def test_phase_c_pdf_deep_sanitize_and_metadata_editor(cli: Path, exiftool: str, tmp_path: Path):
    import json

    jpg_path = tmp_path / "embed_san.jpg"
    Image.new("RGB", (20, 20), (150, 90, 40)).save(jpg_path, "JPEG")
    subprocess.run(
        [exiftool, "-overwrite_original", "-EXIF:Artist=IMG_EXIF_SECRET", "-EXIF:GPSLatitude=10.0", "-EXIF:GPSLatitudeRef=N", str(jpg_path)],
        check=True,
        capture_output=True,
        timeout=60,
    )
    jpg_bytes = jpg_path.read_bytes()

    src = tmp_path / "hazards.pdf"
    with pikepdf.new() as pdf:
        pdf.add_blank_page(page_size=(300, 300))
        pdf.docinfo["/Author"] = "OLD_PDF_AUTHOR"
        pdf.attachments["secret.txt"] = b"hidden attachment"
        annot = pdf.make_indirect(
            pikepdf.Dictionary(
                Type=pikepdf.Name("/Annot"),
                Subtype=pikepdf.Name("/Text"),
                Rect=pikepdf.Array([10, 10, 30, 30]),
                T="REVIEWER_NAME",
                Contents="Secret comment",
            )
        )
        pdf.pages[0]["/Annots"] = pikepdf.Array([annot])
        field = pdf.make_indirect(pikepdf.Dictionary(FT=pikepdf.Name("/Tx"), T="User", V="SecretValue"))
        pdf.Root["/AcroForm"] = pikepdf.Dictionary(Fields=pikepdf.Array([field]))
        pdf.Root["/OpenAction"] = pikepdf.Dictionary(S=pikepdf.Name("/JavaScript"), JS="app.alert('x');")
        img_stream = pikepdf.Stream(
            pdf,
            jpg_bytes,
            Type=pikepdf.Name("/XObject"),
            Subtype=pikepdf.Name("/Image"),
            Width=20,
            Height=20,
            ColorSpace=pikepdf.Name("/DeviceRGB"),
            BitsPerComponent=8,
            Filter=pikepdf.Name("/DCTDecode"),
        )
        pdf.pages[0]["/Resources"] = pikepdf.Dictionary(XObject=pikepdf.Dictionary(Im0=pdf.make_indirect(img_stream)))
        pdf.save(src)

    orig_hash = sha256(src)

    # 1. Deep Sanitize PDF (`--mode pdf-sanitize` -> hazards.sanitized.pdf)
    code, rep = run_cli(cli, "clean", src, "--mode", "pdf-sanitize")
    assert code == 0, rep
    assert rep["status"] == "PASS", rep
    assert rep["after"] == []
    assert sha256(src) == orig_hash

    san_path = tmp_path / "hazards.sanitized.pdf"
    assert san_path.is_file()
    san_raw = san_path.read_bytes()
    for secret in (b"OLD_PDF_AUTHOR", b"IMG_EXIF_SECRET", b"REVIEWER_NAME", b"SecretValue", b"app.alert"):
        assert secret not in san_raw, secret
    with pikepdf.open(san_path) as out_pdf:
        assert len(out_pdf.pages) == 1
        assert "/Info" not in out_pdf.trailer
        assert "/OpenAction" not in out_pdf.Root

    # 2. Explicit PDF Metadata Editor (`edit` -> hazards.edited.pdf)
    patch = json.dumps({
        "strip_other_tags": True,
        "fields": {"title": "North Atlas", "author": "Editorial Desk", "subject": "Field Guide"},
        "custom_fields": {"Edition": "2026-Q4"},
    })
    code, ed_rep = run_cli(cli, "edit", src, "--patch", patch)
    assert code == 0, ed_rep
    assert ed_rep["status"] in ("PASS", "PASS_WITH_WARNINGS")
    ed_path = tmp_path / "hazards.edited.pdf"
    assert ed_path.is_file()
    with pikepdf.open(ed_path) as ed_pdf:
        assert str(ed_pdf.docinfo["/Title"]) == "North Atlas"
        assert str(ed_pdf.docinfo["/Author"]) == "Editorial Desk"
        assert str(ed_pdf.docinfo["/Subject"]) == "Field Guide"
        assert str(ed_pdf.docinfo["/Edition"]) == "2026-Q4"
        assert "OLD_PDF_AUTHOR" not in str(ed_pdf.docinfo.get("/Author", ""))
