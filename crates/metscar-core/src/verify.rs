//! Decide the final status after a clean and enforce the "never add metadata" rule.
//! Anything that went wrong is ERROR, and ERROR can never become PASS.

use crate::model::{Finding, MetadataEditPatch, Risk, Status};
use crate::risk::sanitize_value;

/// `rescan_ok` is false if the cleaned output could not be parsed again.
pub fn decide_status(
    rescan_ok: bool,
    errors: &[String],
    after: &[Finding],
    warnings_left: bool,
) -> Status {
    if !rescan_ok || !errors.is_empty() {
        return Status::Error;
    }
    let risky_left = after
        .iter()
        .any(|f| f.removable && matches!(f.risk, Risk::High | Risk::Medium));
    if risky_left {
        return Status::Fail;
    }
    let unremovable_risk = after.iter().any(|f| !f.removable && f.risk != Risk::Low);
    if warnings_left || unremovable_risk {
        Status::PassWithWarnings
    } else {
        Status::Pass
    }
}

/// Ensure cleaning did not introduce any metadata field that was absent from the input.
/// Preserving an existing orientation value (`Orientation` or `*:Orientation`) and
/// keeping an existing `ICC Profile` are allowed.
pub fn check_no_added_metadata(
    before: &[Finding],
    before_orientation: Option<u16>,
    after: &[Finding],
    after_orientation: Option<u16>,
) -> Result<(), String> {
    if after_orientation.is_some() && after_orientation != before_orientation {
        return Err(format!(
            "Verification failed: output orientation ({after_orientation:?}) did not match input ({before_orientation:?})."
        ));
    }
    let had_icc = before.iter().any(|f| f.field == "ICC Profile");
    for f in after {
        if f.field == "Orientation" && before_orientation.is_some() {
            continue;
        }
        if f.field == "ICC Profile" && had_icc {
            continue;
        }
        let existed = before
            .iter()
            .any(|b| b.field == f.field && b.value == f.value);
        if !existed {
            return Err(format!(
                "Verification failed: unexpected metadata field '{}' appeared in cleaned output.",
                f.field
            ));
        }
    }
    Ok(())
}

/// Ensure cleaning a document (such as DOCX) did not introduce any new metadata fields.
/// Existing non-removable findings and preserved display tags (`Orientation`, `ICC Profile`)
/// on embedded images are allowed.
pub fn check_no_added_document_metadata(
    before: &[Finding],
    after: &[Finding],
) -> Result<(), String> {
    for f in after {
        let same_exact = before
            .iter()
            .any(|b| b.field == f.field && b.value == f.value && b.location == f.location);
        if same_exact {
            continue;
        }
        // Allow Orientation / ICC Profile preserved inside an embedded image in word/media/.
        let media_prefix = f.location.split(" -> ").next().unwrap_or("");
        if !media_prefix.is_empty() && matches!(f.field.as_str(), "Orientation" | "ICC Profile") {
            let had_in_media = before.iter().any(|b| {
                b.location.starts_with(media_prefix)
                    && (b.field == f.field || b.field.to_ascii_lowercase().ends_with("orientation"))
            });
            if had_in_media {
                continue;
            }
        }
        return Err(format!(
            "Verification failed: unexpected metadata field '{}' ({}) appeared in cleaned output.",
            f.field, f.location
        ));
    }
    Ok(())
}

/// Decide final status for an explicit opt-in metadata edit (`edit()`).
/// Unlike `clean()`, user-chosen metadata is intentionally present in `after`,
/// so PASS means re-parsing succeeded and every requested edit verified cleanly.
pub fn decide_edit_status(rescan_ok: bool, errors: &[String], warnings_left: bool) -> Status {
    if !rescan_ok || !errors.is_empty() {
        return Status::Error;
    }
    if warnings_left {
        Status::PassWithWarnings
    } else {
        Status::Pass
    }
}

/// Verify an explicit metadata edit after re-parsing the output from scratch:
/// 1. Orientation must not drift from the original.
/// 2. Every non-empty requested field & custom field must appear in `after`.
/// 3. When `strip_other_tags` is true, no unrequested High/Medium metadata may remain.
pub fn verify_edit(
    patch: &MetadataEditPatch,
    before_orientation: Option<u16>,
    after: &[Finding],
    after_orientation: Option<u16>,
) -> Result<(), String> {
    if after_orientation.is_some() && after_orientation != before_orientation {
        return Err(format!(
            "Verification failed: output orientation ({after_orientation:?}) did not match input ({before_orientation:?})."
        ));
    }

    let mut expected_values: Vec<String> = Vec::new();

    for (key, raw_val) in &patch.fields {
        let trimmed = raw_val.trim();
        if trimmed.is_empty() {
            continue;
        }
        if key.eq_ignore_ascii_case("keywords") {
            let tokens: Vec<String> = trimmed
                .split(',')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(sanitize_value)
                .collect();
            let whole = sanitize_value(trimmed);
            expected_values.push(whole.clone());
            for tok in &tokens {
                expected_values.push(tok.clone());
                let found = after
                    .iter()
                    .any(|f| f.value == *tok || f.value == whole || f.value.contains(tok.as_str()));
                if !found {
                    return Err(format!(
                        "Verification failed: requested keyword '{tok}' was not found in edited output."
                    ));
                }
            }
        } else {
            let expected = sanitize_value(trimmed);
            expected_values.push(expected.clone());
            if !after.iter().any(|f| f.value == expected) {
                return Err(format!(
                    "Verification failed: requested metadata field '{key}' was not found in edited output."
                ));
            }
        }
    }

    for (key, raw_val) in &patch.custom_fields {
        let trimmed = raw_val.trim();
        if trimmed.is_empty() {
            continue;
        }
        let expected = sanitize_value(trimmed);
        expected_values.push(expected.clone());
        if !after.iter().any(|f| f.value == expected) {
            return Err(format!(
                "Verification failed: requested custom field '{key}' was not found in edited output."
            ));
        }
    }

    if patch.strip_other_tags {
        for f in after {
            if f.removable && matches!(f.risk, Risk::High | Risk::Medium) {
                let requested = expected_values
                    .iter()
                    .any(|ev| f.value == *ev || ev.contains(f.value.as_str()));
                if !requested {
                    return Err(format!(
                        "Verification failed: unedited risky field '{}' remained even though strip_other_tags was enabled.",
                        f.field
                    ));
                }
            }
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn finding(field: &str, risk: Risk, removable: bool) -> Finding {
        Finding {
            id: "x".into(),
            category: "test".into(),
            field: field.into(),
            value: "TEST_AUTHOR".into(),
            risk,
            removable,
            location: "EXIF".into(),
            explanation: "test".into(),
        }
    }

    #[test]
    fn errors_always_win() {
        assert_eq!(
            decide_status(true, &["boom".into()], &[], false),
            Status::Error
        );
        assert_eq!(decide_status(false, &[], &[], false), Status::Error);
    }

    #[test]
    fn removable_risky_left_is_fail() {
        assert_eq!(
            decide_status(true, &[], &[finding("Artist", Risk::High, true)], false),
            Status::Fail
        );
        assert_eq!(
            decide_status(true, &[], &[finding("Model", Risk::Medium, true)], false),
            Status::Fail
        );
    }

    #[test]
    fn low_removable_left_is_still_pass() {
        assert_eq!(
            decide_status(true, &[], &[finding("ColorSpace", Risk::Low, true)], false),
            Status::Pass
        );
    }

    #[test]
    fn unremovable_risk_or_warnings_give_pass_with_warnings() {
        assert_eq!(
            decide_status(
                true,
                &[],
                &[finding("Attachment", Risk::High, false)],
                false
            ),
            Status::PassWithWarnings
        );
        assert_eq!(
            decide_status(true, &[], &[], true),
            Status::PassWithWarnings
        );
    }

    #[test]
    fn download_only_for_pass_statuses() {
        assert!(Status::Pass.allows_download());
        assert!(Status::PassWithWarnings.allows_download());
        assert!(!Status::Fail.allows_download());
        assert!(!Status::Error.allows_download());
    }

    #[test]
    fn rejects_added_orientation_or_new_fields() {
        let orient = finding("Orientation", Risk::Low, false);
        assert!(
            check_no_added_metadata(&[], None, std::slice::from_ref(&orient), Some(6)).is_err()
        );
        assert!(
            check_no_added_metadata(&[], Some(6), std::slice::from_ref(&orient), Some(6)).is_ok()
        );
        let extra = finding("Software", Risk::Medium, true);
        assert!(check_no_added_metadata(&[], None, &[extra], None).is_err());
    }
}
