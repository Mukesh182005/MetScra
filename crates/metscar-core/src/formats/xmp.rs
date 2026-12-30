//! XMP RDF/XML inspector built on `quick-xml` (no external entities or DTD expansion).

use quick_xml::events::{BytesStart, Event};
use quick_xml::Reader;

use crate::limits::MAX_METADATA_TEXT_BYTES;
use crate::model::{Finding, Risk};
use crate::risk::{build_with_assessment, make_finding, Assessment};

#[derive(Debug, Default)]
pub struct XmpScan {
    pub findings: Vec<Finding>,
    pub orientation: Option<u16>,
    pub has_c2pa: bool,
}

/// Parse an XMP UTF-8 XML packet and return every discovered property.
pub fn parse_xmp(xml_bytes: &[u8], location: &str, start_id: usize) -> Result<XmpScan, String> {
    if xml_bytes.len() > MAX_METADATA_TEXT_BYTES {
        return Err(format!(
            "XMP packet in {location} exceeds {} MB safety limit.",
            MAX_METADATA_TEXT_BYTES / 1_048_576
        ));
    }
    // Trim optional trailing NUL padding sometimes found in XMP packets.
    let trimmed = trim_nul_padding(xml_bytes);
    if trimmed.is_empty() {
        return Err(format!("Empty XMP packet in {location}."));
    }

    let mut reader = Reader::from_reader(trimmed);
    reader.config_mut().trim_text(false);
    reader.config_mut().check_end_names = true;

    let mut buf = Vec::new();
    let mut stack: Vec<String> = Vec::new();
    let mut text_acc = String::new();
    let mut scan = XmpScan::default();
    let mut saw_element = false;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                saw_element = true;
                text_acc.clear();
                let qname = e.name();
                let tag_owned = qname.as_ref().to_owned();
                inspect_element_attrs(&e, &stack, &tag_owned, location, start_id, &mut scan)?;
                stack.push(tag_owned);
            }
            Ok(Event::Empty(e)) => {
                saw_element = true;
                let qname = e.name();
                let tag: &str = qname.as_ref();
                inspect_element_attrs(&e, &stack, tag, location, start_id, &mut scan)?;
            }
            Ok(Event::Text(t)) => {
                let piece: &str = t.as_ref();
                text_acc.push_str(piece);
            }
            Ok(Event::CData(c)) => {
                let piece: &str = c.as_ref();
                text_acc.push_str(piece);
            }
            Ok(Event::GeneralRef(r)) => {
                let entity: &str = r.as_ref();
                match entity {
                    "amp" => text_acc.push('&'),
                    "lt" => text_acc.push('<'),
                    "gt" => text_acc.push('>'),
                    "quot" => text_acc.push('"'),
                    "apos" => text_acc.push('\''),
                    _ => {
                        if let Some(ch) = decode_char_ref(entity) {
                            text_acc.push(ch);
                        }
                    }
                }
            }
            Ok(Event::End(e)) => {
                let text = text_acc.trim();
                if !text.is_empty() {
                    if let Some(prop) = active_property(&stack) {
                        record_xmp_prop(&prop, text, location, start_id, &mut scan);
                    }
                }
                text_acc.clear();
                let qname = e.name();
                let end_tag: &str = qname.as_ref();
                match stack.pop() {
                    Some(open) if open == end_tag => {}
                    _ => {
                        return Err(format!(
                            "Mismatched closing tag </{end_tag}> in {location}."
                        ))
                    }
                }
            }
            Ok(Event::Eof) => {
                if !stack.is_empty() {
                    return Err(format!("Truncated XMP XML (unclosed tags) in {location}."));
                }
                break;
            }
            Ok(_) => {}
            Err(e) => return Err(format!("Malformed XMP XML in {location}: {e}")),
        }
        buf.clear();
    }

    if !saw_element {
        return Err(format!(
            "XMP block in {location} contained no XML elements."
        ));
    }

    if scan.has_c2pa
        && !scan
            .findings
            .iter()
            .any(|f| f.field.to_ascii_lowercase().contains("c2pa"))
    {
        scan.findings.push(build_with_assessment(
            start_id + scan.findings.len(),
            "C2PA Provenance Reference",
            "XMP references C2PA Content Credentials",
            location,
            Assessment {
                category: "Provenance",
                risk: Risk::High,
                removable: true,
                explanation: "References cryptographic provenance (Content Credentials) that can identify signer or tool claims.",
            },
        ));
    }

    if scan.findings.is_empty() {
        scan.findings.push(build_with_assessment(
            start_id,
            "XMP Packet",
            "Empty XMP metadata packet",
            location,
            Assessment {
                category: "Technical",
                risk: Risk::Low,
                removable: true,
                explanation:
                    "Empty XMP XML container block that is not needed to display the file.",
            },
        ));
    }

    Ok(scan)
}

fn decode_char_ref(entity: &str) -> Option<char> {
    if let Some(hex) = entity
        .strip_prefix("#x")
        .or_else(|| entity.strip_prefix("#X"))
    {
        u32::from_str_radix(hex, 16).ok().and_then(char::from_u32)
    } else if let Some(dec) = entity.strip_prefix('#') {
        dec.parse::<u32>().ok().and_then(char::from_u32)
    } else {
        None
    }
}

fn inspect_element_attrs(
    e: &BytesStart<'_>,
    stack: &[String],
    tag: &str,
    location: &str,
    start_id: usize,
    scan: &mut XmpScan,
) -> Result<(), String> {
    if is_c2pa_token(tag) {
        scan.has_c2pa = true;
    }
    for attr_res in e.attributes() {
        let attr =
            attr_res.map_err(|err| format!("Malformed XMP attribute in {location}: {err}"))?;
        let key: &str = attr.key.as_ref();
        let val_raw: &str = attr.value.as_ref();
        let val = val_raw.trim();

        if is_c2pa_token(key) || is_c2pa_token(val) {
            scan.has_c2pa = true;
        }
        if is_structural_attr(key) || val.is_empty() {
            continue;
        }

        let prop_name = match active_property(stack) {
            Some(parent) if is_rdf_container_or_desc(tag) => format!("{parent}/{key}"),
            _ => key.to_owned(),
        };
        record_xmp_prop(&prop_name, val, location, start_id, scan);
    }
    Ok(())
}

fn record_xmp_prop(prop: &str, val: &str, location: &str, start_id: usize, scan: &mut XmpScan) {
    let local = prop.rsplit_once(':').map_or(prop, |(_, n)| n);
    if local.eq_ignore_ascii_case("Orientation") {
        if let Ok(v) = val.parse::<u16>() {
            if (1..=8).contains(&v) {
                scan.orientation = Some(v);
            }
        }
    }
    let mut finding = make_finding(start_id + scan.findings.len(), "XMP", prop, val, location);
    // The entire XMP packet is removed during cleaning.
    finding.removable = true;
    scan.findings.push(finding);
}

fn active_property(stack: &[String]) -> Option<String> {
    for name in stack.iter().rev() {
        if !is_structural_element(name) {
            return Some(name.clone());
        }
    }
    None
}

fn is_structural_element(tag: &str) -> bool {
    matches!(
        tag,
        "x:xmpmeta" | "xmpmeta" | "rdf:RDF" | "RDF" | "rdf:Description" | "Description"
    ) || is_rdf_container_or_desc(tag)
}

fn is_rdf_container_or_desc(tag: &str) -> bool {
    matches!(
        tag,
        "rdf:Description"
            | "Description"
            | "rdf:Seq"
            | "Seq"
            | "rdf:Bag"
            | "Bag"
            | "rdf:Alt"
            | "Alt"
            | "rdf:li"
            | "li"
    )
}

fn is_structural_attr(key: &str) -> bool {
    key == "xmlns"
        || key.starts_with("xmlns:")
        || matches!(
            key,
            "rdf:about"
                | "about"
                | "rdf:parseType"
                | "rdf:resource"
                | "rdf:nodeID"
                | "rdf:ID"
                | "xml:lang"
        )
}

fn is_c2pa_token(s: &str) -> bool {
    let low = s.to_ascii_lowercase();
    low.contains("c2pa") || low.contains("dcterms:provenance")
}

fn trim_nul_padding(bytes: &[u8]) -> &[u8] {
    let mut end = bytes.len();
    while let Some(&b) = end.checked_sub(1).and_then(|i| bytes.get(i)) {
        if b == 0 || b.is_ascii_whitespace() {
            end -= 1;
        } else {
            break;
        }
    }
    bytes.get(..end).unwrap_or(bytes)
}

/// Detect whether raw XMP XML bytes contain AI-generation provenance tags or C2PA references.
pub fn contains_ai_provenance(xml_bytes: &[u8]) -> bool {
    let text = String::from_utf8_lossy(xml_bytes).to_ascii_lowercase();
    text.contains("digitalsourcetype")
        || text.contains("trainedalgorithmicmedia")
        || text.contains("compositewithtrainedalgorithmicmedia")
        || text.contains("c2pa")
        || text.contains("dcterms:provenance")
        || text.contains("stable diffusion")
        || text.contains("comfyui")
        || text.contains("midjourney")
        || text.contains("dall-e")
        || text.contains("adobe firefly")
        || text.contains("novelai")
        || text.contains("ai_generated")
        || text.contains("aigenerated")
        || text.contains("negative prompt:")
}

/// Structured fields for building an escaped UTF-8 XMP RDF/XML packet during explicit editing.
#[derive(Debug, Default, Clone)]
pub struct XmpEditFields {
    pub title: Option<String>,
    pub author: Option<String>,
    pub copyright: Option<String>,
    pub description: Option<String>,
    pub keywords: Vec<String>,
    pub software: Option<String>,
    pub create_date: Option<String>,
    pub custom: Vec<(String, String)>,
}

/// Build a valid UTF-8 XMP packet from explicit user-edited fields, strictly XML-escaping
/// every text value. Returns `None` when no non-empty fields were supplied.
pub fn build_xmp_packet(fields: &XmpEditFields) -> Option<Vec<u8>> {
    let mut body = String::new();

    if let Some(title) = non_empty(&fields.title) {
        body.push_str("      <dc:title><rdf:Alt><rdf:li xml:lang=\"x-default\">");
        body.push_str(&escape_xml(title));
        body.push_str("</rdf:li></rdf:Alt></dc:title>\n");
    }
    if let Some(author) = non_empty(&fields.author) {
        body.push_str("      <dc:creator><rdf:Seq><rdf:li>");
        body.push_str(&escape_xml(author));
        body.push_str("</rdf:li></rdf:Seq></dc:creator>\n");
    }
    if let Some(rights) = non_empty(&fields.copyright) {
        body.push_str("      <dc:rights><rdf:Alt><rdf:li xml:lang=\"x-default\">");
        body.push_str(&escape_xml(rights));
        body.push_str("</rdf:li></rdf:Alt></dc:rights>\n");
    }
    if let Some(desc) = non_empty(&fields.description) {
        body.push_str("      <dc:description><rdf:Alt><rdf:li xml:lang=\"x-default\">");
        body.push_str(&escape_xml(desc));
        body.push_str("</rdf:li></rdf:Alt></dc:description>\n");
    }
    let clean_keywords: Vec<&str> = fields
        .keywords
        .iter()
        .map(String::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    if !clean_keywords.is_empty() {
        body.push_str("      <dc:subject><rdf:Bag>");
        for kw in clean_keywords {
            body.push_str("<rdf:li>");
            body.push_str(&escape_xml(kw));
            body.push_str("</rdf:li>");
        }
        body.push_str("</rdf:Bag></dc:subject>\n");
    }
    if let Some(sw) = non_empty(&fields.software) {
        body.push_str("      <xmp:CreatorTool>");
        body.push_str(&escape_xml(sw));
        body.push_str("</xmp:CreatorTool>\n");
    }
    if let Some(dt) = non_empty(&fields.create_date) {
        body.push_str("      <xmp:CreateDate>");
        body.push_str(&escape_xml(dt));
        body.push_str("</xmp:CreateDate>\n");
    }

    let mut has_custom = false;
    for (k, v) in &fields.custom {
        let safe_name = sanitize_xml_local_name(k);
        let trimmed_v = v.trim();
        if !safe_name.is_empty() && !trimmed_v.is_empty() {
            has_custom = true;
            body.push_str("      <custom:");
            body.push_str(&safe_name);
            body.push('>');
            body.push_str(&escape_xml(trimmed_v));
            body.push_str("</custom:");
            body.push_str(&safe_name);
            body.push_str(">\n");
        }
    }

    if body.is_empty() {
        return None;
    }

    let custom_ns = if has_custom {
        "\n        xmlns:custom=\"http://ns.adobe.com/xap/1.0/sType/Text#\""
    } else {
        ""
    };

    let packet = format!(
        "<?xpacket begin=\"\u{FEFF}\" id=\"W5M0MpCehiHzreSzNTczkc9d\"?>\n\
<x:xmpmeta xmlns:x=\"adobe:ns:meta/\">\n\
  <rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\">\n\
    <rdf:Description rdf:about=\"\"\n\
        xmlns:dc=\"http://purl.org/dc/elements/1.1/\"\n\
        xmlns:xmp=\"http://ns.adobe.com/xap/1.0/\"{custom_ns}>\n\
{body}    </rdf:Description>\n\
  </rdf:RDF>\n\
</x:xmpmeta>\n\
<?xpacket end=\"w\"?>"
    );
    Some(packet.into_bytes())
}

fn non_empty(opt: &Option<String>) -> Option<&str> {
    opt.as_deref().map(str::trim).filter(|s| !s.is_empty())
}

fn escape_xml(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c if c.is_control() && c != '\n' && c != '\r' && c != '\t' => out.push(' '),
            c => out.push(c),
        }
    }
    out
}

fn sanitize_xml_local_name(raw: &str) -> String {
    let mut out = String::new();
    for ch in raw.trim().chars() {
        if out.is_empty() {
            if ch.is_ascii_alphabetic() || ch == '_' {
                out.push(ch);
            } else if ch.is_ascii_digit() {
                out.push('_');
                out.push(ch);
            }
        } else if ch.is_ascii_alphanumeric() || matches!(ch, '_' | '-' | '.') {
            out.push(ch);
        } else if ch.is_ascii_whitespace() {
            out.push('_');
        }
        if out.len() >= 64 {
            break;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_xmp_attributes_and_nested_rdf_lists() {
        let xml = br#"<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
        <x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="ExifTool">
          <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
            <rdf:Description rdf:about=""
                xmlns:dc="http://purl.org/dc/elements/1.1/"
                xmlns:tiff="http://ns.adobe.com/tiff/1.0/"
                tiff:Orientation="6"
                tiff:Model="TestCam">
              <dc:creator>
                <rdf:Seq><rdf:li>TEST_AUTHOR &amp; Co</rdf:li></rdf:Seq>
              </dc:creator>
            </rdf:Description>
          </rdf:RDF>
        </x:xmpmeta><?xpacket end="w"?>"#;

        let res = parse_xmp(xml, "JPEG APP1 (XMP)", 0);
        assert!(res.is_ok());
        if let Ok(scan) = res {
            assert_eq!(scan.orientation, Some(6));
            assert!(scan.findings.iter().any(|f| f.field == "dc:creator"
                && f.value == "TEST_AUTHOR & Co"
                && f.risk == Risk::High));
            assert!(scan.findings.iter().any(|f| f.field == "tiff:Model"
                && f.value == "TestCam"
                && f.risk == Risk::Medium));
        }
    }

    #[test]
    fn detects_c2pa_in_xmp() {
        let xml = br#"<x:xmpmeta xmlns:x="adobe:ns:meta/">
          <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
                   xmlns:dcterms="http://purl.org/dc/terms/">
            <rdf:Description dcterms:provenance="self#jumbf=c2pa/urn:uuid:1234"/>
          </rdf:RDF>
        </x:xmpmeta>"#;
        let scan = parse_xmp(xml, "XMP", 0);
        assert!(scan.is_ok_and(|s| s.has_c2pa));
        assert!(contains_ai_provenance(xml));
    }

    #[test]
    fn builds_and_round_trips_escaped_xmp_packet() {
        let built = build_xmp_packet(&XmpEditFields {
            title: Some("Ridge <1> & Co".into()),
            author: Some("Field \"Desk\"".into()),
            copyright: Some("2026 Studio".into()),
            description: Some("Morning fog".into()),
            keywords: vec!["landscape".into(), "ridge".into()],
            software: Some("MetScar".into()),
            create_date: Some("2026-12-30".into()),
            custom: vec![("Project Code".into(), "M-42".into())],
        });
        assert!(built.is_some());
        if let Some(pkt) = built {
            let scan = parse_xmp(&pkt, "JPEG APP1 (XMP)", 0);
            assert!(scan.is_ok());
            if let Ok(s) = scan {
                assert!(s
                    .findings
                    .iter()
                    .any(|f| f.field == "dc:title" && f.value == "Ridge <1> & Co"));
                assert!(s
                    .findings
                    .iter()
                    .any(|f| f.field == "dc:creator" && f.value == "Field \"Desk\""));
                assert!(s
                    .findings
                    .iter()
                    .any(|f| f.field == "custom:Project_Code" && f.value == "M-42"));
            }
        }
    }

    #[test]
    fn broken_xmp_returns_err() {
        assert!(parse_xmp(b"<x:xmpmeta><unclosed>", "XMP", 0).is_err());
    }
}
