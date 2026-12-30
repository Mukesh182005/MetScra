//! Central risk rules and plain-language explanations.
//!
//! Keeping risk rules in one place ensures GPS, names, serial numbers,
//! thumbnails and timestamps are judged identically across JPEG, PNG, PDF and DOCX.

use crate::limits::MAX_FINDING_VALUE_CHARS;
use crate::model::{Finding, Risk};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Assessment {
    pub category: &'static str,
    pub risk: Risk,
    pub removable: bool,
    pub explanation: &'static str,
}

/// Build a `Finding` with automatic value sanitising and risk classification.
pub fn make_finding(
    index: usize,
    source: &str,
    field: &str,
    raw_value: &str,
    location: &str,
) -> Finding {
    let a = assess_tag(source, field);
    build_with_assessment(index, field, raw_value, location, a)
}

/// Build a `Finding` with an explicit `Assessment` (for structural/custom findings).
pub fn build_with_assessment(
    index: usize,
    field: &str,
    raw_value: &str,
    location: &str,
    assessment: Assessment,
) -> Finding {
    Finding {
        id: format!("f-{index}"),
        category: assessment.category.to_owned(),
        field: field.to_owned(),
        value: sanitize_value(raw_value),
        risk: assessment.risk,
        removable: assessment.removable,
        location: location.to_owned(),
        explanation: assessment.explanation.to_owned(),
    }
}

/// Sort findings so high risk comes first, removable before preserved, then alphabetically.
pub fn sort_findings(findings: &mut [Finding]) {
    findings.sort_by(|a, b| {
        a.risk
            .cmp(&b.risk)
            .then_with(|| b.removable.cmp(&a.removable))
            .then_with(|| a.category.cmp(&b.category))
            .then_with(|| a.field.cmp(&b.field))
            .then_with(|| a.location.cmp(&b.location))
    });
    for (idx, f) in findings.iter_mut().enumerate() {
        f.id = format!("f-{idx}");
    }
}

/// Clean control characters from a value and shorten long strings safely.
pub fn sanitize_value(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let trimmed = cleaned.trim();
    let mut out = String::new();
    for (i, ch) in trimmed.chars().enumerate() {
        if i >= MAX_FINDING_VALUE_CHARS {
            out.push('…');
            break;
        }
        out.push(ch);
    }
    out
}

/// Classify a metadata field by its container (`EXIF`, `EXIF GPS`, `XMP`, `IPTC`, `PNG`, etc.) and tag name.
pub fn assess_tag(source: &str, field: &str) -> Assessment {
    let norm = normalize_key(field);
    let src_lower = source.to_ascii_lowercase();

    // Preserved display tags: Orientation (in EXIF) and ICC colour profile.
    if norm == "orientation" && src_lower.starts_with("exif") {
        return Assessment {
            category: "Display",
            risk: Risk::Low,
            removable: false,
            explanation: "Tells viewers which way up to show the image; preserved so the picture does not rotate.",
        };
    }
    if norm == "iccprofile" {
        return Assessment {
            category: "Colour",
            risk: Risk::Low,
            removable: false,
            explanation: "Embedded colour profile kept so colours display accurately.",
        };
    }

    // 1. HIGH RISK: Location / GPS
    if src_lower.contains("gps")
        || norm.starts_with("gps")
        || norm.contains("latitude")
        || norm.contains("longitude")
        || norm.contains("altitude")
        || norm.contains("geolocation")
        || matches!(
            norm.as_str(),
            "location"
                | "sublocation"
                | "locationcreated"
                | "locationshown"
                | "city"
                | "state"
                | "province"
                | "provincestate"
                | "country"
                | "countrycode"
                | "countryprimarylocationname"
                | "countryprimarylocationcode"
                | "worldregion"
        )
    {
        return Assessment {
            category: "Location",
            risk: Risk::High,
            removable: true,
            explanation: "Reveals geographical coordinates or place names linked to where the file was created.",
        };
    }

    // 2. HIGH RISK: Identity, names, ownership, contact info
    if matches!(
        norm.as_str(),
        "artist"
            | "trackartist"
            | "albumartist"
            | "composer"
            | "lyricist"
            | "conductor"
            | "performer"
            | "originator"
            | "author"
            | "authorsposition"
            | "creator"
            | "owner"
            | "ownername"
            | "cameraownername"
            | "lensowner"
            | "byline"
            | "bylinetitle"
            | "writer"
            | "writereditor"
            | "captionwriter"
            | "credit"
            | "copyright"
            | "copyrightmessage"
            | "copyrightnotice"
            | "rights"
            | "usageterms"
            | "webstatement"
            | "licensor"
            | "xpauthor"
            | "personinimage"
            | "contact"
            | "contributor"
            | "publisher"
            | "lastmodifiedby"
            | "manager"
            | "company"
    ) || norm.starts_with("ciadr")
        || norm.starts_with("ciemail")
        || norm.starts_with("citel")
        || norm.starts_with("ciurl")
    {
        return Assessment {
            category: "Identity",
            risk: Risk::High,
            removable: true,
            explanation: "Can directly identify the author, owner, copyright holder or people associated with the file.",
        };
    }

    // 3. HIGH RISK: Hardware serial numbers, MakerNotes, unique file/document IDs
    if norm.contains("serial")
        || norm == "makernote"
        || norm.contains("uniqueid")
        || norm.ends_with("documentid")
        || norm.ends_with("instanceid")
        || norm.starts_with("derivedfrom")
        || matches!(
            norm.as_str(),
            "burstuuid" | "mediagroupuuid" | "contentidentifier" | "livephotovideoindex"
        )
    {
        return Assessment {
            category: "Device & IDs",
            risk: Risk::High,
            removable: true,
            explanation: "Unique serial number, camera maker note or asset ID that can link separate files to one device.",
        };
    }

    // 4. HIGH RISK: Embedded thumbnails, MPF secondary images, motion-photo / trailing data
    if norm.contains("thumbnail")
        || norm == "previewimage"
        || norm.starts_with("mpf")
        || norm.starts_with("trailingdata")
        || norm.contains("microvideo")
        || norm.contains("motionphoto")
    {
        return Assessment {
            category: "Embedded media",
            risk: Risk::High,
            removable: true,
            explanation: "Embedded preview image or extra media (such as an uncropped thumbnail or motion-photo video) that can expose hidden visual data.",
        };
    }

    // 5. HIGH RISK: C2PA / cryptographic provenance & AI-generation image metadata
    if norm.contains("c2pa") || norm.contains("jumbf") || norm.contains("provenance") {
        return Assessment {
            category: "Provenance",
            risk: Risk::High,
            removable: true,
            explanation: "Cryptographic provenance manifest (Content Credentials) that can include signer identity, device claims and edit history.",
        };
    }
    if matches!(
        norm.as_str(),
        "parameters"
            | "prompt"
            | "workflow"
            | "comfyui"
            | "sdmetadata"
            | "invokeaimetadata"
            | "invokeaigraph"
            | "novelai"
            | "dream"
            | "digitalsourcetype"
            | "trainedalgorithmicmedia"
            | "compositewithtrainedalgorithmicmedia"
            | "aigenerated"
            | "synthetic"
            | "synthid"
            | "generator"
            | "midjourney"
            | "dalle"
    ) {
        return Assessment {
            category: "AI Provenance",
            risk: Risk::High,
            removable: true,
            explanation: "AI image-generator metadata (such as prompt, seed, workflow, or DigitalSourceType) embedded inside the image.",
        };
    }

    // Guard camera shutter speed / self-timer before generic "time" matching below.
    if matches!(norm.as_str(), "exposuretime" | "selftimermode") {
        return Assessment {
            category: "Technical",
            risk: Risk::Low,
            removable: true,
            explanation:
                "Technical camera exposure setting stored inside a removable metadata block.",
        };
    }

    // 6. MEDIUM RISK: Camera / device / lens model
    if matches!(
        norm.as_str(),
        "make"
            | "model"
            | "uniquecameramodel"
            | "localizedcameramodel"
            | "lens"
            | "lensmake"
            | "lensmodel"
            | "lensinfo"
            | "lensspecification"
    ) {
        return Assessment {
            category: "Device",
            risk: Risk::Medium,
            removable: true,
            explanation:
                "Shows the brand or model of camera, phone or lens used to capture the image.",
        };
    }

    // 7. MEDIUM RISK: Dates and timestamps
    if norm.contains("date") || norm.contains("time") {
        return Assessment {
            category: "Time",
            risk: Risk::Medium,
            removable: true,
            explanation: "Records when the file was taken, edited or saved, which can reveal time zone and daily habits.",
        };
    }

    // 8. MEDIUM RISK: Software, host computer, XMP toolkit, templates & edit history
    if matches!(
        norm.as_str(),
        "software"
            | "processingsoftware"
            | "creatortool"
            | "producer"
            | "encoder"
            | "encodersoftware"
            | "encodedby"
            | "encodersettings"
            | "hostcomputer"
            | "operatingsystem"
            | "platform"
            | "xmptk"
            | "application"
            | "appversion"
            | "template"
            | "hyperlinkbase"
    ) || norm.starts_with("history")
        || norm.starts_with("ingredients")
    {
        return Assessment {
            category: "Software",
            risk: Risk::Medium,
            removable: true,
            explanation:
                "Shows which software, operating system or editing steps produced the file.",
        };
    }

    // 9. MEDIUM RISK: Free-text comments, descriptions, captions, titles, keywords
    if matches!(
        norm.as_str(),
        "comment"
            | "usercomment"
            | "xpcomment"
            | "imagedescription"
            | "description"
            | "caption"
            | "captionabstract"
            | "title"
            | "tracktitle"
            | "albumtitle"
            | "album"
            | "genre"
            | "xptitle"
            | "objectname"
            | "subject"
            | "xpsubject"
            | "keywords"
            | "xpkeywords"
            | "hierarchicalsubject"
            | "headline"
            | "source"
            | "label"
            | "instructions"
            | "specialinstructions"
            | "disclaimer"
            | "warning"
    ) {
        return Assessment {
            category: "Text & notes",
            risk: Risk::Medium,
            removable: true,
            explanation: "Free-text comment, caption, title or keyword tag that may describe people, places or context.",
        };
    }

    // 10. LOW RISK: Technical / structural tags inside removable metadata blocks
    Assessment {
        category: "Technical",
        risk: Risk::Low,
        removable: true,
        explanation:
            "Technical camera or format attribute stored inside a removable metadata block.",
    }
}

/// Strip namespace prefixes (`dc:creator` -> `creator`, `xmpMM:DocumentID[1]/stEvt:action` -> leaf or joined)
/// and punctuation for case-insensitive matching.
fn normalize_key(field: &str) -> String {
    // Take the final path component if nested (e.g. `History/stEvt:softwareAgent`),
    // unless it is a generic RDF container item.
    let segment = field.rsplit('/').next().unwrap_or(field);
    let after_colon = segment.rsplit_once(':').map_or(segment, |(_, name)| name);
    after_colon
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn high_risk_for_gps_names_and_serials() {
        assert_eq!(assess_tag("EXIF GPS", "GPSLatitude").risk, Risk::High);
        assert_eq!(assess_tag("EXIF", "Artist").risk, Risk::High);
        assert_eq!(assess_tag("XMP", "dc:creator").risk, Risk::High);
        assert_eq!(assess_tag("IPTC", "By-line").risk, Risk::High);
        assert_eq!(assess_tag("EXIF", "BodySerialNumber").risk, Risk::High);
        assert_eq!(assess_tag("EXIF", "CameraOwnerName").risk, Risk::High);
        assert_eq!(assess_tag("JPEG", "JFIF Thumbnail").risk, Risk::High);
    }

    #[test]
    fn medium_risk_for_device_time_software_and_comments() {
        assert_eq!(assess_tag("EXIF", "Model").risk, Risk::Medium);
        assert_eq!(assess_tag("EXIF", "DateTimeOriginal").risk, Risk::Medium);
        assert_eq!(assess_tag("EXIF", "Software").risk, Risk::Medium);
        assert_eq!(assess_tag("PNG", "Comment").risk, Risk::Medium);
    }

    #[test]
    fn exposure_time_is_not_confused_with_timestamp() {
        let a = assess_tag("EXIF", "ExposureTime");
        assert_eq!(a.risk, Risk::Low);
        assert!(a.removable);
    }

    #[test]
    fn orientation_and_icc_are_low_and_not_removable() {
        let o = assess_tag("EXIF", "Orientation");
        assert_eq!(o.risk, Risk::Low);
        assert!(!o.removable);

        let icc = assess_tag("JPEG", "ICC Profile");
        assert_eq!(icc.risk, Risk::Low);
        assert!(!icc.removable);
    }

    #[test]
    fn ai_provenance_tags_are_high_risk() {
        for (src, tag) in [
            ("PNG", "parameters"),
            ("PNG", "prompt"),
            ("PNG", "workflow"),
            ("XMP", "iptcExt:DigitalSourceType"),
            ("PNG", "ComfyUI"),
        ] {
            let a = assess_tag(src, tag);
            assert_eq!(a.risk, Risk::High, "expected High risk for {tag}");
            assert_eq!(a.category, "AI Provenance");
            assert!(a.removable);
        }
    }
}
