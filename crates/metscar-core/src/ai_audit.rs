//! Offline AI-writing & AI-humanizer pattern auditor and deterministic cleaner.
//!
//! Pure Rust, zero network calls, zero `unsafe`, zero panics on user text.
//! Honest scope: detects statistical, structural, punctuation, hidden-Unicode,
//! phrasing, and "over-humanization" fingerprints — heuristic signals only,
//! never claiming cryptographic proof of authorship.

use std::collections::HashSet;

use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::model::Risk;
use crate::risk::sanitize_value;

/// Overall heuristic signal density level.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum AiSignalLevel {
    Low,
    Moderate,
    High,
}

/// One detected AI-writing, humanizer, formatting, or hidden-Unicode signal.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AiFinding {
    pub id: String,
    pub category: String,
    /// `"direct"` | `"humanizer"` | `"formatting"` | `"unicode"`
    pub detector: String,
    pub pattern: String,
    pub matched: String,
    pub suggestion: Option<String>,
    pub auto_cleanable: bool,
    pub risk: Risk,
    pub location: String,
    pub explanation: String,
}

/// Quantitative style & cadence telemetry computed locally from the prose.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AiStyleMetrics {
    pub word_count: u32,
    pub sentence_count: u32,
    pub paragraph_count: u32,
    pub avg_sentence_words: f64,
    /// Coefficient of variation of sentence lengths (sigma / mean). Lower = more uniform rhythm.
    pub burstiness_cv: f64,
    /// Lag-1 autocorrelation of sentence lengths. Strongly negative (< -0.45) suggests seesaw humanizing.
    pub rhythm_oscillation: f64,
    pub em_dashes_per_100_words: f64,
    pub hidden_unicode_count: u32,
    pub direct_ai_hit_count: u32,
    pub humanizer_hit_count: u32,
    pub formatting_hit_count: u32,
    pub auto_cleanable_count: u32,
}

/// Complete offline AI-pattern audit report.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AiAuditReport {
    pub ai_score: u32,
    pub humanizer_score: u32,
    pub level: AiSignalLevel,
    pub verdict: String,
    pub metrics: AiStyleMetrics,
    pub findings: Vec<AiFinding>,
    pub warnings: Vec<String>,
    pub errors: Vec<String>,
}

/// Options controlling deterministic offline AI-pattern cleaning.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(default)]
#[ts(export)]
pub struct AiCleanOptions {
    pub remove_unicode: bool,
    pub remove_chatbot_artifacts: bool,
    pub replace_ai_phrases: bool,
    pub ease_formatting: bool,
    pub strip_humanizer_crutches: bool,
}

impl Default for AiCleanOptions {
    fn default() -> Self {
        Self {
            remove_unicode: true,
            remove_chatbot_artifacts: true,
            replace_ai_phrases: true,
            ease_formatting: true,
            strip_humanizer_crutches: true,
        }
    }
}

/// Summary of one deterministic replacement group applied during cleaning.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AiCleanChange {
    pub category: String,
    pub before: String,
    pub after: String,
    pub count: u32,
}

/// Result of cleaning text + mandatory second-pass re-audit.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AiCleanOutcome {
    pub cleaned_text: String,
    pub before: AiAuditReport,
    pub after: AiAuditReport,
    pub changes: Vec<AiCleanChange>,
}

const MAX_INPUT_BYTES: usize = 2 * 1024 * 1024; // 2 MB cap for pasted prose

/// 45+ deterministic plain-English replacements for classic AI phrasing & filler.
const PHRASE_REPLACEMENTS: &[(&str, &str, &str, Risk)] = &[
    ("in today's fast-paced world", "today", "Template Opener", Risk::High),
    ("in today's rapidly evolving landscape", "today", "Template Opener", Risk::High),
    ("in today's digital age", "today", "Template Opener", Risk::High),
    ("in today's ever-evolving world", "today", "Template Opener", Risk::High),
    ("in the rapidly evolving", "in the changing", "Template Opener", Risk::High),
    ("embark on a journey", "start", "Significance Inflation", Risk::High),
    ("unlock the full potential", "make full use", "Promotional Fluff", Risk::High),
    ("unlock the potential", "make better use", "Promotional Fluff", Risk::High),
    ("navigate the complexities of", "handle", "AI Vocabulary", Risk::High),
    ("navigate the complexities", "handle the details", "AI Vocabulary", Risk::High),
    ("it is important to note that", "note that", "Filler Phrase", Risk::Medium),
    ("it is worth noting that", "note that", "Filler Phrase", Risk::Medium),
    ("due to the fact that", "because", "Filler Phrase", Risk::Medium),
    ("in the realm of", "in", "AI Vocabulary", Risk::Medium),
    ("a testament to", "a sign of", "Significance Inflation", Risk::High),
    ("serves as a testament", "shows", "Significance Inflation", Risk::High),
    ("tapestry of", "mix of", "AI Vocabulary", Risk::High),
    ("a myriad of", "many", "AI Vocabulary", Risk::Medium),
    ("in order to", "to", "Filler Phrase", Risk::Low),
    ("serves as", "is", "Copula Avoidance", Risk::Medium),
    ("stands as", "is", "Copula Avoidance", Risk::Medium),
    ("delve into", "explore", "AI Vocabulary", Risk::High),
    ("delving into", "exploring", "AI Vocabulary", Risk::High),
    ("delves into", "explores", "AI Vocabulary", Risk::High),
    ("delve", "look closely", "AI Vocabulary", Risk::High),
    ("game-changer", "major shift", "Promotional Fluff", Risk::Medium),
    ("game-changing", "major", "Promotional Fluff", Risk::Medium),
    ("cutting-edge", "modern", "Promotional Fluff", Risk::Medium),
    ("state-of-the-art", "modern", "Promotional Fluff", Risk::Medium),
    ("groundbreaking", "new", "Significance Inflation", Risk::Medium),
    ("transformative", "major", "Significance Inflation", Risk::Medium),
    ("ever-evolving", "changing", "AI Vocabulary", Risk::Medium),
    ("rapidly evolving", "fast-changing", "AI Vocabulary", Risk::Medium),
    ("multifaceted", "complex", "AI Vocabulary", Risk::Medium),
    ("paramount", "important", "Significance Inflation", Risk::Medium),
    ("pivotal", "key", "Significance Inflation", Risk::Medium),
    ("seamlessly", "smoothly", "Hollow Intensifier", Risk::Medium),
    ("seamless", "smooth", "Hollow Intensifier", Risk::Medium),
    ("robust", "reliable", "Hollow Intensifier", Risk::Medium),
    ("comprehensive", "thorough", "Hollow Intensifier", Risk::Low),
    ("holistic", "complete", "AI Vocabulary", Risk::Medium),
    ("synergy", "teamwork", "AI Vocabulary", Risk::Medium),
    ("utilizing", "using", "AI Vocabulary", Risk::Medium),
    ("utilizes", "uses", "AI Vocabulary", Risk::Medium),
    ("utilize", "use", "AI Vocabulary", Risk::Medium),
    ("utilization", "use", "AI Vocabulary", Risk::Medium),
    ("leveraging", "using", "AI Vocabulary", Risk::Medium),
    ("leverages", "uses", "AI Vocabulary", Risk::Medium),
    ("leverage", "use", "AI Vocabulary", Risk::Medium),
    ("fostering", "building", "AI Vocabulary", Risk::Medium),
    ("foster", "encourage", "AI Vocabulary", Risk::Medium),
    ("facilitate", "help", "AI Vocabulary", Risk::Low),
    ("streamline", "simplify", "AI Vocabulary", Risk::Medium),
    ("spearhead", "lead", "AI Vocabulary", Risk::Medium),
    ("underscoring", "showing", "AI Vocabulary", Risk::Medium),
    ("underscores", "shows", "AI Vocabulary", Risk::Medium),
    ("underscore", "show", "AI Vocabulary", Risk::Medium),
    ("bolster", "strengthen", "AI Vocabulary", Risk::Low),
    ("myriad", "many", "AI Vocabulary", Risk::Medium),
    ("furthermore,", "Also,", "Stacked Transitions", Risk::Medium),
    ("moreover,", "Also,", "Stacked Transitions", Risk::Medium),
    ("additionally,", "Also,", "Stacked Transitions", Risk::Low),
    ("consequently,", "So,", "Stacked Transitions", Risk::Low),
    ("nevertheless,", "Still,", "Stacked Transitions", Risk::Low),
];

/// Forced casual / conversational crutches heavily injected when LLMs are prompted to "humanize" text.
const HUMANIZER_CRUTCHES: &[(&str, &str)] = &[
    ("here's the thing:", "Forced conversational opener frequently injected by AI humanizers."),
    ("here's the thing,", "Forced conversational opener frequently injected by AI humanizers."),
    ("here's the deal:", "Forced conversational opener frequently injected by AI humanizers."),
    ("here's the truth:", "Forced conversational opener frequently injected by AI humanizers."),
    ("let's be real,", "Faux-casual phrase commonly added when prompting AI to sound human."),
    ("let's be real:", "Faux-casual phrase commonly added when prompting AI to sound human."),
    ("let's be honest,", "Faux-casual phrase commonly added when prompting AI to sound human."),
    ("let's be honest:", "Faux-casual phrase commonly added when prompting AI to sound human."),
    ("truth be told,", "Conversational filler frequently used by AI humanizer prompts."),
    ("at the end of the day,", "Overused wrap-up cliché common in humanized AI rewrites."),
    ("think about it:", "Rhetorical prompt-style hook common in AI-humanized prose."),
    ("think about it.", "Rhetorical hook frequently inserted by AI humanizers to fake punchiness."),
    ("sound familiar?", "Rhetorical reader-hook template common in AI-humanized copy."),
    ("spoiler alert:", "Playful crutch frequently added when AI tries to sound informal."),
    ("plot twist:", "Playful crutch frequently added when AI tries to sound informal."),
    ("guess what?", "Rhetorical filler often injected by AI humanizer rewrites."),
    ("honestly,", "Sentence-initial conversational crutch often over-injected by AI humanizers."),
    ("look,", "Sentence-initial conversational crutch often over-injected by AI humanizers."),
    ("you see,", "Conversational crutch often over-injected by AI humanizers."),
    ("now, here's where it gets interesting", "Formulaic AI-humanizer transition bridge."),
];

/// Chatbot preambles, outros, and generic conclusions.
const CHATBOT_ARTIFACTS: &[&str] = &[
    r"(?im)^\s*(?:sure|certainly|absolutely|of course)[!,.]?\s+here(?:'s| is)\b[^\n]*\n?",
    r"(?im)^\s*as an ai(?:\s+language\s+model)?\b[^\n]*\n?",
    r"(?im)^\s*let(?:'s| us)\s+(?:dive in|break (?:it|this) down|explore this)[!.:\s]*\n?",
    r"(?im)^\s*(?:i hope this helps|hope this helps|feel free to (?:ask|reach out|let me know))\b[^\n]*\n?",
    r"(?im)^\s*(?:in conclusion|to sum up|in summary|all in all),\s*",
];

/// Audit pasted text locally for direct AI patterns, AI-humanizer fingerprints, formatting tells, and hidden Unicode.
pub fn audit_text(input: &str) -> AiAuditReport {
    if input.trim().is_empty() {
        return AiAuditReport {
            ai_score: 0,
            humanizer_score: 0,
            level: AiSignalLevel::Low,
            verdict: "Paste text to run an offline AI & humanizer pattern audit.".to_owned(),
            metrics: empty_metrics(),
            findings: Vec::new(),
            warnings: Vec::new(),
            errors: vec!["No text was provided to inspect.".to_owned()],
        };
    }

    if input.len() > MAX_INPUT_BYTES {
        return AiAuditReport {
            ai_score: 0,
            humanizer_score: 0,
            level: AiSignalLevel::Low,
            verdict: "Input exceeds the 2 MB text audit limit.".to_owned(),
            metrics: empty_metrics(),
            findings: Vec::new(),
            warnings: Vec::new(),
            errors: vec!["Text is larger than 2 MB. Split it into smaller sections to audit.".to_owned()],
        };
    }

    let mut findings: Vec<AiFinding> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();

    // Pre-compute line starts for fast (line, col) lookups.
    let line_starts = compute_line_starts(input);

    // 1. Layer 1: Hidden LLM Copy-Paste Unicode characters
    let hidden_unicode_count = scan_hidden_unicode(input, &line_starts, &mut findings);

    // 2. Layer 2: Direct AI-isms (chatbot artifacts, 45+ phrases, superficial -ing tails, vague attributions, rule of three)
    let direct_hits = scan_direct_ai_patterns(input, &line_starts, &mut findings);

    // 3. Layer 3: AI-Humanizer / Over-Casualization signals (contrastive cadence, forced casual openers,
    //    sentence burstiness & seesaw oscillation, paragraph symmetry, synonym cycling)
    let sentences = split_sentences(input);
    let sentence_word_counts: Vec<usize> = sentences
        .iter()
        .map(|s| s.split_whitespace().count())
        .filter(|&c| c > 0)
        .collect();
    let paragraphs: Vec<&str> = input
        .split("\n\n")
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .collect();

    let word_count = input.split_whitespace().count();
    let sentence_count = sentence_word_counts.len();
    let paragraph_count = paragraphs.len();

    let (avg_sentence_words, burstiness_cv, rhythm_oscillation) =
        compute_rhythm_stats(&sentence_word_counts);

    let humanizer_hits = scan_humanizer_patterns(
        input,
        &line_starts,
        &sentence_word_counts,
        &paragraphs,
        burstiness_cv,
        rhythm_oscillation,
        &mut findings,
    );

    // 4. Layer 4: Formatting tells (em-dash density, bold-lead bullet lists, emoji headers)
    let (formatting_hits, em_dashes_per_100_words) =
        scan_formatting_patterns(input, word_count, &line_starts, &mut findings);

    if word_count < 40 {
        warnings.push(
            "Short text (< 40 words): sentence-rhythm, burstiness and paragraph-symmetry checks need longer passages for reliable signal scoring."
                .to_owned(),
        );
    }

    // Sort High -> Medium -> Low, auto-cleanable first, then by location.
    findings.sort_by(|a, b| {
        a.risk
            .cmp(&b.risk)
            .then_with(|| b.auto_cleanable.cmp(&a.auto_cleanable))
            .then_with(|| a.detector.cmp(&b.detector))
            .then_with(|| a.category.cmp(&b.category))
    });
    for (i, f) in findings.iter_mut().enumerate() {
        f.id = format!("ai-{i}");
    }

    let auto_cleanable_count = findings.iter().filter(|f| f.auto_cleanable).count() as u32;

    // Score calculation (density-normalized so long clean essays aren't unfairly penalized,
    // while dense AI or AI-humanized passages score clearly).
    let scale = (100.0 / (word_count.max(45) as f64)).clamp(0.28, 1.35);

    let mut direct_pts: f64 = 0.0;
    let mut humanizer_pts: f64 = 0.0;
    let mut extra_pts: f64 = 0.0;

    for f in &findings {
        let weight = match f.risk {
            Risk::High => 18.0,
            Risk::Medium => 10.0,
            Risk::Low => 5.0,
        };
        match f.detector.as_str() {
            "direct" => direct_pts += weight,
            "humanizer" => humanizer_pts += weight,
            "unicode" => extra_pts += weight * 1.15,
            _ => extra_pts += weight * 0.85,
        }
    }

    let humanizer_raw = humanizer_pts * scale.max(0.55);
    let humanizer_score = saturating_score(humanizer_raw, 52.0);
    let combined_raw = (direct_pts + humanizer_pts * 1.1 + extra_pts) * scale.max(0.45);
    let ai_score = saturating_score(combined_raw, 52.0).max(humanizer_score);

    let level = if ai_score >= 55 || humanizer_score >= 55 {
        AiSignalLevel::High
    } else if ai_score >= 24 || humanizer_score >= 28 {
        AiSignalLevel::Moderate
    } else {
        AiSignalLevel::Low
    };

    let verdict = match level {
        AiSignalLevel::High if humanizer_score >= 45 && direct_hits >= 2 => {
            "Strong AI & AI-humanizer pattern signals detected — shows both AI phrasing and over-humanized cadence (heuristic analysis, not cryptographic proof).".to_owned()
        }
        AiSignalLevel::High if humanizer_score >= 45 => {
            "Strong AI-humanized writing signals detected — matches patterns commonly left when text is rewritten by an AI to sound human (heuristic analysis, not proof).".to_owned()
        }
        AiSignalLevel::High => {
            "Strong AI writing pattern signals detected across phrasing, structure, or hidden formatting (heuristic analysis, not cryptographic proof).".to_owned()
        }
        AiSignalLevel::Moderate if humanizer_score > (direct_pts * scale).round() as u32 => {
            "Moderate AI-humanizer pattern signals detected — review the flagged cadence and conversational crutches below.".to_owned()
        }
        AiSignalLevel::Moderate => {
            "Moderate AI pattern signals detected — some phrasing or structural tells appear; review the flagged spans below.".to_owned()
        }
        AiSignalLevel::Low => {
            "Low AI pattern signals found by MetScar heuristics (note: short passages or careful edits may not trigger pattern rules).".to_owned()
        }
    };

    AiAuditReport {
        ai_score,
        humanizer_score,
        level,
        verdict,
        metrics: AiStyleMetrics {
            word_count: word_count as u32,
            sentence_count: sentence_count as u32,
            paragraph_count: paragraph_count as u32,
            avg_sentence_words: round1(avg_sentence_words),
            burstiness_cv: round2(burstiness_cv),
            rhythm_oscillation: round2(rhythm_oscillation),
            em_dashes_per_100_words: round2(em_dashes_per_100_words),
            hidden_unicode_count,
            direct_ai_hit_count: direct_hits,
            humanizer_hit_count: humanizer_hits,
            formatting_hit_count: formatting_hits,
            auto_cleanable_count,
        },
        findings,
        warnings,
        errors: Vec::new(),
    }
}

/// Deterministically remove cleanable AI patterns, hidden LLM Unicode, chatbot artifacts,
/// and forced humanizer crutches, then run a mandatory second-pass re-audit.
pub fn clean_text(input: &str, options: &AiCleanOptions) -> AiCleanOutcome {
    let before = audit_text(input);
    if !before.errors.is_empty() {
        return AiCleanOutcome {
            cleaned_text: input.to_owned(),
            after: before.clone(),
            before,
            changes: Vec::new(),
        };
    }

    let mut text = input.to_owned();
    let mut changes: Vec<AiCleanChange> = Vec::new();

    // 1. Strip hidden LLM copy-paste Unicode (preserving Kannada/Indic U+200C and U+200D!)
    if options.remove_unicode {
        let (next, count) = clean_hidden_unicode(&text);
        if count > 0 {
            text = next;
            changes.push(AiCleanChange {
                category: "Hidden LLM Unicode".to_owned(),
                before: "U+202F / U+00A0 / U+200B / U+FEFF".to_owned(),
                after: "Standard spaces / removed".to_owned(),
                count,
            });
        }
    }

    // 2. Strip chatbot preambles, outros & formulaic conclusions
    if options.remove_chatbot_artifacts {
        let mut removed = 0u32;
        for &pat in CHATBOT_ARTIFACTS {
            if let Ok(re) = Regex::new(pat) {
                let n = re.find_iter(&text).count() as u32;
                if n > 0 {
                    removed += n;
                    text = re.replace_all(&text, "").into_owned();
                }
            }
        }
        if removed > 0 {
            changes.push(AiCleanChange {
                category: "Chatbot Artifact".to_owned(),
                before: "AI preamble / outro / summary opener".to_owned(),
                after: "(removed)".to_owned(),
                count: removed,
            });
        }
    }

    // 3. Strip forced AI-humanizer conversational crutches
    if options.strip_humanizer_crutches {
        let mut crutch_count = 0u32;
        for &(phrase, _) in HUMANIZER_CRUTCHES {
            let escaped = regex::escape(phrase);
            // Match at start of line or after sentence boundary (.!?), preserving leading whitespace.
            let pattern = format!(r"(^|[\n.!?]\s+){escaped}\s*");
            if let Ok(re) = RegexBuilder::new(&pattern).case_insensitive(true).build() {
                let n = re.find_iter(&text).count() as u32;
                if n > 0 {
                    crutch_count += n;
                    text = strip_leading_crutch(&text, &re);
                }
            }
        }
        if crutch_count > 0 {
            changes.push(AiCleanChange {
                category: "Humanizer Crutch".to_owned(),
                before: "Forced casual openers (Honestly, Here's the thing, Look, …)".to_owned(),
                after: "(removed & re-capitalized)".to_owned(),
                count: crutch_count,
            });
        }
    }

    // 4. Deterministic plain-English replacements from the 45+ entry table
    if options.replace_ai_phrases {
        for &(needle, replacement, category, _) in PHRASE_REPLACEMENTS {
            let has_trailing_punct = needle.ends_with(',') || needle.ends_with(':');
            let escaped = regex::escape(needle);
            let pattern = if has_trailing_punct {
                format!(r"\b{escaped}")
            } else {
                format!(r"\b{escaped}\b")
            };
            if let Ok(re) = RegexBuilder::new(&pattern).case_insensitive(true).build() {
                let n = re.find_iter(&text).count() as u32;
                if n > 0 {
                    text = replace_preserving_case(&text, &re, replacement);
                    changes.push(AiCleanChange {
                        category: category.to_owned(),
                        before: needle.to_owned(),
                        after: replacement.to_owned(),
                        count: n,
                    });
                }
            }
        }
    }

    // 5. Ease formatting tells (em-dash overuse, bold-lead bullet lists, emoji headers)
    if options.ease_formatting {
        // Bold-lead bullets: "- **Title:** body" -> "- Title: body"
        if let Ok(re_bold) = Regex::new(r"(?m)^(\s*[-*•]\s+)\*\*([^*\n]{1,60})\*\*([:—-])") {
            let n = re_bold.find_iter(&text).count() as u32;
            if n > 0 {
                text = re_bold.replace_all(&text, "$1$2$3").into_owned();
                changes.push(AiCleanChange {
                    category: "Formatting Pattern".to_owned(),
                    before: "- **Bold lead:**".to_owned(),
                    after: "- Plain lead:".to_owned(),
                    count: n,
                });
            }
        }

        // Decorative emoji prefixes on headings/bullets
        let (next_emoji, emoji_n) = strip_leading_decor_emojis(&text);
        if emoji_n > 0 {
            text = next_emoji;
            changes.push(AiCleanChange {
                category: "Formatting Pattern".to_owned(),
                before: "Leading decorative emojis".to_owned(),
                after: "(removed)".to_owned(),
                count: emoji_n,
            });
        }

        // Ease excessive em-dashes: " — " or "—" -> ", " when density is high
        let em_count = text.matches('—').count();
        if em_count >= 2 {
            if let Ok(re_em) = Regex::new(r"\s*—\s*") {
                text = re_em.replace_all(&text, ", ").into_owned();
                changes.push(AiCleanChange {
                    category: "Em-Dash Overuse".to_owned(),
                    before: "—".to_owned(),
                    after: ", ".to_owned(),
                    count: em_count as u32,
                });
            }
        }
    }

    // Tidy double spaces created by removals without altering intentional newlines
    if let Ok(re_spaces) = Regex::new(r"[ \t]{2,}") {
        text = re_spaces.replace_all(&text, " ").into_owned();
    }
    let cleaned_text = text.trim().to_owned();

    // Mandatory second-pass re-audit of the cleaned text!
    let after = if cleaned_text.is_empty() {
        audit_text(" ")
    } else {
        audit_text(&cleaned_text)
    };

    AiCleanOutcome {
        cleaned_text,
        before,
        after,
        changes,
    }
}

/* ==================== Internal Scanning Helpers ==================== */

fn empty_metrics() -> AiStyleMetrics {
    AiStyleMetrics {
        word_count: 0,
        sentence_count: 0,
        paragraph_count: 0,
        avg_sentence_words: 0.0,
        burstiness_cv: 0.0,
        rhythm_oscillation: 0.0,
        em_dashes_per_100_words: 0.0,
        hidden_unicode_count: 0,
        direct_ai_hit_count: 0,
        humanizer_hit_count: 0,
        formatting_hit_count: 0,
        auto_cleanable_count: 0,
    }
}

fn compute_line_starts(s: &str) -> Vec<usize> {
    let mut starts = vec![0usize];
    for (idx, b) in s.bytes().enumerate() {
        if b == b'\n' {
            starts.push(idx + 1);
        }
    }
    starts
}

fn byte_offset_to_location(s: &str, line_starts: &[usize], offset: usize) -> String {
    let line_idx = match line_starts.binary_search(&offset) {
        Ok(i) => i,
        Err(i) => i.saturating_sub(1),
    };
    let line_start = line_starts.get(line_idx).copied().unwrap_or(0);
    let col = s
        .get(line_start..offset)
        .map_or(1, |prefix| prefix.chars().count() + 1);
    format!("Line {}, column {}", line_idx + 1, col)
}

fn scan_hidden_unicode(input: &str, line_starts: &[usize], findings: &mut Vec<AiFinding>) -> u32 {
    let mut total = 0u32;
    let mut samples = 0usize;
    for (byte_idx, ch) in input.char_indices() {
        let info = match ch {
            '\u{202F}' => Some((
                "U+202F Narrow No-Break Space",
                Risk::High,
                "Frequently emitted by LLM chat interfaces (such as ChatGPT) before punctuation or hyphens.",
            )),
            '\u{00A0}' => Some((
                "U+00A0 Non-Breaking Space",
                Risk::Medium,
                "Non-standard space commonly introduced when copying prose from AI web UIs.",
            )),
            '\u{200B}' => Some((
                "U+200B Zero-Width Space",
                Risk::High,
                "Invisible zero-width character sometimes used as a text watermark or copy-paste artifact.",
            )),
            '\u{FEFF}' if byte_idx > 0 => Some((
                "U+FEFF Mid-Text BOM / Zero-Width No-Break",
                Risk::High,
                "Invisible character inside the text body that does not occur in normal typing.",
            )),
            '\u{00AD}' => Some((
                "U+00AD Soft Hyphen",
                Risk::Medium,
                "Invisible hyphenation marker that can act as a copy-paste or watermark artifact.",
            )),
            '\u{200E}' | '\u{200F}' => Some((
                "Bidi Directional Mark (U+200E/U+200F)",
                Risk::Medium,
                "Invisible directional control character.",
            )),
            _ => None,
        };

        if let Some((label, risk, explanation)) = info {
            total += 1;
            if samples < 10 {
                samples += 1;
                findings.push(AiFinding {
                    id: String::new(),
                    category: "Hidden LLM Unicode".to_owned(),
                    detector: "unicode".to_owned(),
                    pattern: label.to_owned(),
                    matched: format!("U+{:04X}", ch as u32),
                    suggestion: Some(if ch == '\u{202F}' || ch == '\u{00A0}' {
                        "Normal ASCII space".to_owned()
                    } else {
                        "Remove invisible character".to_owned()
                    }),
                    auto_cleanable: true,
                    risk,
                    location: byte_offset_to_location(input, line_starts, byte_idx),
                    explanation: explanation.to_owned(),
                });
            }
        }
    }
    total
}

fn scan_direct_ai_patterns(
    input: &str,
    line_starts: &[usize],
    findings: &mut Vec<AiFinding>,
) -> u32 {
    let mut hits = 0u32;

    // Chatbot preambles / outros
    for &pat in CHATBOT_ARTIFACTS {
        if let Ok(re) = Regex::new(pat) {
            for m in re.find_iter(input).take(4) {
                hits += 1;
                findings.push(AiFinding {
                    id: String::new(),
                    category: "Chatbot Artifact".to_owned(),
                    detector: "direct".to_owned(),
                    pattern: "AI assistant preamble / closing".to_owned(),
                    matched: sanitize_value(m.as_str()),
                    suggestion: Some("Remove chatbot boilerplate".to_owned()),
                    auto_cleanable: true,
                    risk: Risk::High,
                    location: byte_offset_to_location(input, line_starts, m.start()),
                    explanation: "Direct conversational wrapper typical of LLM chat responses."
                        .to_owned(),
                });
            }
        }
    }

    // 45+ deterministic AI vocabulary & filler phrases (track spanned byte ranges so longer
    // phrases like "delve into" don't double-report shorter "delve")
    let mut covered_ranges: Vec<(usize, usize)> = Vec::new();
    for &(needle, replacement, category, risk) in PHRASE_REPLACEMENTS {
        let has_trailing_punct = needle.ends_with(',') || needle.ends_with(':');
        let escaped = regex::escape(needle);
        let pattern = if has_trailing_punct {
            format!(r"\b{escaped}")
        } else {
            format!(r"\b{escaped}\b")
        };
        if let Ok(re) = RegexBuilder::new(&pattern).case_insensitive(true).build() {
            for m in re.find_iter(input).take(4) {
                let overlaps = covered_ranges
                    .iter()
                    .any(|&(s, e)| m.start() < e && m.end() > s);
                if overlaps {
                    continue;
                }
                covered_ranges.push((m.start(), m.end()));
                hits += 1;
                findings.push(AiFinding {
                    id: String::new(),
                    category: category.to_owned(),
                    detector: "direct".to_owned(),
                    pattern: format!("AI-ism: \"{needle}\""),
                    matched: sanitize_value(m.as_str()),
                    suggestion: Some(replacement.to_owned()),
                    auto_cleanable: true,
                    risk,
                    location: byte_offset_to_location(input, line_starts, m.start()),
                    explanation: format!(
                        "Over-represented in LLM-generated prose; plainer alternative: \"{replacement}\"."
                    ),
                });
            }
        }
    }

    // Superficial -ing participle tail clauses
    if let Ok(re_ing) = RegexBuilder::new(
        r",\s+(?:underscoring|highlighting|demonstrating|showcasing|emphasizing|reflecting|fostering|ensuring|paving the way|illustrating|reinforcing)\b[^.!?\n]{0,60}",
    )
    .case_insensitive(true)
    .build()
    {
        for m in re_ing.find_iter(input).take(4) {
            hits += 1;
            findings.push(AiFinding {
                id: String::new(),
                category: "Superficial -ing Clause".to_owned(),
                detector: "direct".to_owned(),
                pattern: "Trailing participle commentary".to_owned(),
                matched: sanitize_value(m.as_str()),
                suggestion: None,
                auto_cleanable: false,
                risk: Risk::Medium,
                location: byte_offset_to_location(input, line_starts, m.start()),
                explanation: "LLMs frequently tack a trailing ', highlighting/underscoring ...' clause onto sentences to sound analytical. Split into a concrete claim or cut it."
                    .to_owned(),
            });
        }
    }

    // Vague authority attributions
    if let Ok(re_vague) = RegexBuilder::new(
        r"\b(?:experts (?:say|agree|suggest|warn)|studies show|research suggests|many observers note|industry leaders agree|critics argue)\b",
    )
    .case_insensitive(true)
    .build()
    {
        for m in re_vague.find_iter(input).take(3) {
            hits += 1;
            findings.push(AiFinding {
                id: String::new(),
                category: "Vague Attribution".to_owned(),
                detector: "direct".to_owned(),
                pattern: "Uncited generic authority".to_owned(),
                matched: sanitize_value(m.as_str()),
                suggestion: None,
                auto_cleanable: false,
                risk: Risk::Medium,
                location: byte_offset_to_location(input, line_starts, m.start()),
                explanation: "Generic attribution without naming a real person, source, or study is a frequent LLM pattern."
                    .to_owned(),
            });
        }
    }

    // Rule-of-three rhetorical lists ("X, Y, and Z" with repeated polished cadence)
    if let Ok(re_triad) = RegexBuilder::new(
        r"\b([a-z]{4,16}),\s+([a-z]{4,16}),\s+and\s+(?:more\s+)?([a-z]{4,16})\b",
    )
    .case_insensitive(true)
    .build()
    {
        let triads: Vec<_> = re_triad.find_iter(input).collect();
        if triads.len() >= 2 {
            hits += 1;
            let sample = triads
                .first()
                .map_or_else(String::new, |m| sanitize_value(m.as_str()));
            let loc = triads.first().map_or_else(
                || "Document-wide".to_owned(),
                |m| byte_offset_to_location(input, line_starts, m.start()),
            );
            findings.push(AiFinding {
                id: String::new(),
                category: "Rule of Three".to_owned(),
                detector: "direct".to_owned(),
                pattern: format!("Repeated triple cadence ({} instances)", triads.len()),
                matched: sample,
                suggestion: None,
                auto_cleanable: false,
                risk: Risk::Medium,
                location: loc,
                explanation: "AI models habitually group adjectives and nouns into neat sets of three. Vary list lengths naturally."
                    .to_owned(),
            });
        }
    }

    hits
}

fn scan_humanizer_patterns(
    input: &str,
    line_starts: &[usize],
    sentence_word_counts: &[usize],
    paragraphs: &[&str],
    burstiness_cv: f64,
    rhythm_oscillation: f64,
    findings: &mut Vec<AiFinding>,
) -> u32 {
    let mut hits = 0u32;

    // 1. Contrastive cadence ("It's not just about X — it's about Y", "Not X, but Y") — #1 AI-humanizer tell!
    let contrastive_patterns = [
        r"\b(?:it(?:'s| is)|this(?:'s| is)|that(?:'s| is))\s+not\s+(?:just|merely|only)\s+(?:about\s+)?[^.!?\n]{3,55}[—–,;:\-]\s*(?:it(?:'s| is)|but)\s+(?:about\s+)?[^.!?\n]{3,55}",
        r"\b(?:isn't|aren't|wasn't)\s+(?:just\s+)?about\s+[^.!?\n]{3,45}[—–,;:\-]\s*(?:it(?:'s| is)|they(?:'re| are))\s+about\s+[^.!?\n]{3,45}",
        r"\bless\s+about\s+[^.!?\n]{3,40}\s+and\s+more\s+about\s+[^.!?\n]{3,40}",
    ];
    for pat in contrastive_patterns {
        if let Ok(re) = RegexBuilder::new(pat).case_insensitive(true).build() {
            for m in re.find_iter(input).take(4) {
                hits += 1;
                findings.push(AiFinding {
                    id: String::new(),
                    category: "Contrastive Cadence".to_owned(),
                    detector: "humanizer".to_owned(),
                    pattern: "\"Not just X, it's Y\" structure".to_owned(),
                    matched: sanitize_value(m.as_str()),
                    suggestion: None,
                    auto_cleanable: false,
                    risk: Risk::High,
                    location: byte_offset_to_location(input, line_starts, m.start()),
                    explanation: "One of the strongest tells of AI text (especially after asking an AI to 'humanize' prose). State what something IS directly instead of framing it as a dramatic contrast."
                        .to_owned(),
                });
            }
        }
    }

    // 2. Forced conversational crutches / faux-casual openers
    for &(phrase, reason) in HUMANIZER_CRUTCHES {
        let escaped = regex::escape(phrase);
        let pat = format!(r"(?:^|[\n.!?]\s+){escaped}");
        if let Ok(re) = RegexBuilder::new(&pat).case_insensitive(true).build() {
            for m in re.find_iter(input).take(3) {
                hits += 1;
                findings.push(AiFinding {
                    id: String::new(),
                    category: "Humanizer Crutch".to_owned(),
                    detector: "humanizer".to_owned(),
                    pattern: format!("Forced casual hook: \"{phrase}\""),
                    matched: sanitize_value(m.as_str()),
                    suggestion: Some("Remove conversational crutch".to_owned()),
                    auto_cleanable: true,
                    risk: Risk::High,
                    location: byte_offset_to_location(input, line_starts, m.start()),
                    explanation: reason.to_owned(),
                });
            }
        }
    }

    // 3. Sentence-length burstiness (uniform cadence) & seesaw oscillation (fake AI burstiness!)
    if sentence_word_counts.len() >= 5 {
        if burstiness_cv < 0.34 {
            hits += 2;
            findings.push(AiFinding {
                id: String::new(),
                category: "Uniform Rhythm (Burstiness)".to_owned(),
                detector: "humanizer".to_owned(),
                pattern: format!("Low sentence-length variance (CV = {:.2})", burstiness_cv),
                matched: format!(
                    "{} sentences with unusually steady length rhythm",
                    sentence_word_counts.len()
                ),
                suggestion: None,
                auto_cleanable: false,
                risk: if burstiness_cv < 0.25 {
                    Risk::High
                } else {
                    Risk::Medium
                },
                location: "Document-wide".to_owned(),
                explanation: "Human writing mixes short bursts with longer sentences (typically CV >= 0.42). Both raw and lightly humanized AI prose tend to stay overly uniform."
                    .to_owned(),
            });
        } else if sentence_word_counts.len() >= 6 && rhythm_oscillation < -0.45 {
            hits += 2;
            findings.push(AiFinding {
                id: String::new(),
                category: "Seesaw Rhythm (Humanizer Tell)".to_owned(),
                detector: "humanizer".to_owned(),
                pattern: format!("Artificial short/long alternation (r = {:.2})", rhythm_oscillation),
                matched: format!(
                    "Alternating long sentences & punchy fragments across {} sentences",
                    sentence_word_counts.len()
                ),
                suggestion: None,
                auto_cleanable: false,
                risk: Risk::High,
                location: "Document-wide".to_owned(),
                explanation: "When asked to 'make prose highly humanized and bursty', LLMs often alternate mechanically between long sentences and tiny 2–5 word punchlines ('That matters.' / 'Simple.')."
                    .to_owned(),
            });
        }
    }

    // 4. Paragraph symmetry
    if paragraphs.len() >= 3 {
        let p_words: Vec<usize> = paragraphs
            .iter()
            .map(|p| p.split_whitespace().count())
            .filter(|&w| w >= 12)
            .collect();
        if p_words.len() >= 3 {
            let (_, p_cv, _) = compute_rhythm_stats(&p_words);
            if p_cv < 0.16 {
                hits += 1;
                findings.push(AiFinding {
                    id: String::new(),
                    category: "Paragraph Symmetry".to_owned(),
                    detector: "humanizer".to_owned(),
                    pattern: format!("Near-identical paragraph lengths (CV = {:.2})", p_cv),
                    matched: format!("{} paragraphs with mechanically balanced word counts", p_words.len()),
                    suggestion: None,
                    auto_cleanable: false,
                    risk: Risk::Medium,
                    location: "Document-wide".to_owned(),
                    explanation: "LLMs frequently output evenly sized 3–4 sentence paragraphs even when instructed to write casually."
                        .to_owned(),
                });
            }
        }
    }

    // 5. Synonym cycling clusters (swapping corporate/abstract nouns instead of repeating one plain term)
    let lower = input.to_ascii_lowercase();
    let tokens: HashSet<&str> = lower
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|t| t.len() >= 4)
        .collect();
    let synonym_clusters: &[(&str, &[&str])] = &[
        ("Tech/tool cycling", &["platform", "solution", "framework", "ecosystem", "toolkit", "infrastructure"]),
        ("Progress/journey cycling", &["journey", "landscape", "pathway", "trajectory", "horizon", "evolution"]),
        ("Problem/hurdle cycling", &["challenge", "hurdle", "obstacle", "bottleneck", "pitfall", "roadblock"]),
        ("Impact/value cycling", &["impact", "value", "potential", "advantage", "outcome", "benefit"]),
    ];
    for &(label, group) in synonym_clusters {
        let found: Vec<&str> = group.iter().copied().filter(|w| tokens.contains(w)).collect();
        if found.len() >= 3 {
            hits += 1;
            findings.push(AiFinding {
                id: String::new(),
                category: "Synonym Cycling".to_owned(),
                detector: "humanizer".to_owned(),
                pattern: label.to_owned(),
                matched: found.join(", "),
                suggestion: None,
                auto_cleanable: false,
                risk: Risk::Medium,
                location: "Document-wide".to_owned(),
                explanation: "Humanizers and LLMs frequently rotate through abstract synonyms instead of repeating one concrete noun."
                    .to_owned(),
            });
        }
    }

    hits
}

fn scan_formatting_patterns(
    input: &str,
    word_count: usize,
    line_starts: &[usize],
    findings: &mut Vec<AiFinding>,
) -> (u32, f64) {
    let mut hits = 0u32;

    // 1. Em-dash density
    let em_positions: Vec<usize> = input.match_indices('—').map(|(i, _)| i).collect();
    let em_per_100 = if word_count > 0 {
        (em_positions.len() as f64) * 100.0 / (word_count as f64)
    } else {
        0.0
    };
    if em_positions.len() >= 2 && em_per_100 >= 0.85 {
        hits += 1;
        let loc = em_positions.first().map_or_else(
            || "Document-wide".to_owned(),
            |&pos| byte_offset_to_location(input, line_starts, pos),
        );
        findings.push(AiFinding {
            id: String::new(),
            category: "Em-Dash Overuse".to_owned(),
            detector: "formatting".to_owned(),
            pattern: format!("{} em-dashes ({:.1} per 100 words)", em_positions.len(), em_per_100),
            matched: "— (repeated mid-sentence pivots)".to_owned(),
            suggestion: Some("Replace excess em-dashes with commas or periods".to_owned()),
            auto_cleanable: true,
            risk: if em_per_100 >= 2.0 {
                Risk::High
            } else {
                Risk::Medium
            },
            location: loc,
            explanation: "Heavy em-dash usage is one of the most persistent punctuation tells across both standard and humanized LLM outputs."
                .to_owned(),
        });
    }

    // 2. Bold-lead bullet lists ("- **Point:** explanation")
    if let Ok(re_bold) = Regex::new(r"(?m)^\s*[-*•]\s+\*\*[^*\n]{1,60}\*\*[:—-]") {
        let matches: Vec<_> = re_bold.find_iter(input).collect();
        if matches.len() >= 2 {
            hits += 1;
            let first = matches.first();
            findings.push(AiFinding {
                id: String::new(),
                category: "Formatting Pattern".to_owned(),
                detector: "formatting".to_owned(),
                pattern: format!("Bold-lead bullet list ({} items)", matches.len()),
                matched: first.map_or_else(String::new, |m| sanitize_value(m.as_str())),
                suggestion: Some("Remove bold markdown wrapper from bullet leads".to_owned()),
                auto_cleanable: true,
                risk: Risk::Medium,
                location: first.map_or_else(
                    || "Document-wide".to_owned(),
                    |m| byte_offset_to_location(input, line_starts, m.start()),
                ),
                explanation: "Bullet lists where every item starts with '**Bold Label:**' are a signature LLM formatting habit."
                    .to_owned(),
            });
        }
    }

    // 3. Decorative emoji headers / bullets
    let mut emoji_lines = 0u32;
    let mut first_emoji_off: Option<usize> = None;
    for (idx, line) in input.lines().enumerate() {
        let trimmed = line.trim_start();
        if trimmed.chars().next().is_some_and(is_decor_emoji) {
            emoji_lines += 1;
            if first_emoji_off.is_none() {
                first_emoji_off = line_starts.get(idx).copied();
            }
        }
    }
    if emoji_lines >= 1 {
        hits += 1;
        findings.push(AiFinding {
            id: String::new(),
            category: "Formatting Pattern".to_owned(),
            detector: "formatting".to_owned(),
            pattern: format!("Decorative emoji heading/bullet ({emoji_lines} line(s))"),
            matched: "Leading emoji prefix".to_owned(),
            suggestion: Some("Strip leading decorative emojis".to_owned()),
            auto_cleanable: true,
            risk: Risk::Medium,
            location: first_emoji_off.map_or_else(
                || "Document-wide".to_owned(),
                |off| byte_offset_to_location(input, line_starts, off),
            ),
            explanation: "Prefixing headings or bullet points with rocket/sparkle/bulb emojis is a common LLM formatting tell."
                .to_owned(),
        });
    }

    (hits, em_per_100)
}

fn split_sentences(input: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = 0usize;
    let bytes = input.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        let b = bytes.get(i).copied().unwrap_or(0);
        if b == b'.' || b == b'!' || b == b'?' || b == b'\n' {
            if let Some(seg) = input.get(start..i) {
                let t = seg.trim();
                if !t.is_empty() {
                    out.push(t);
                }
            }
            start = i + 1;
        }
        i += 1;
    }
    if let Some(seg) = input.get(start..) {
        let t = seg.trim();
        if !t.is_empty() {
            out.push(t);
        }
    }
    out
}

fn compute_rhythm_stats(counts: &[usize]) -> (f64, f64, f64) {
    if counts.is_empty() {
        return (0.0, 0.0, 0.0);
    }
    let n = counts.len() as f64;
    let mean = counts.iter().map(|&c| c as f64).sum::<f64>() / n;
    if mean <= f64::EPSILON || counts.len() < 2 {
        return (mean, 0.0, 0.0);
    }
    let var = counts
        .iter()
        .map(|&c| {
            let d = (c as f64) - mean;
            d * d
        })
        .sum::<f64>()
        / n;
    let std = var.sqrt();
    let cv = std / mean;

    // Lag-1 autocorrelation for detecting artificial seesaw burstiness
    let mut num = 0.0;
    let mut den_a = 0.0;
    let mut den_b = 0.0;
    for pair in counts.windows(2) {
        if let (Some(&a), Some(&b)) = (pair.first(), pair.get(1)) {
            let da = (a as f64) - mean;
            let db = (b as f64) - mean;
            num += da * db;
            den_a += da * da;
            den_b += db * db;
        }
    }
    let lag1 = if den_a > f64::EPSILON && den_b > f64::EPSILON {
        num / (den_a * den_b).sqrt()
    } else {
        0.0
    };

    (mean, cv, lag1)
}

fn clean_hidden_unicode(input: &str) -> (String, u32) {
    let mut out = String::with_capacity(input.len());
    let mut count = 0u32;
    for (idx, ch) in input.char_indices() {
        match ch {
            '\u{202F}' | '\u{00A0}' => {
                out.push(' ');
                count += 1;
            }
            '\u{200B}' | '\u{00AD}' | '\u{200E}' | '\u{200F}' => {
                count += 1;
            }
            '\u{FEFF}' if idx > 0 => {
                count += 1;
            }
            // Explicitly preserve U+200C and U+200D (Indic/Kannada joiners & emoji ZWJ)
            other => out.push(other),
        }
    }
    (out, count)
}

fn strip_leading_crutch(input: &str, re: &Regex) -> String {
    let mut out = String::with_capacity(input.len());
    let mut last = 0usize;
    for caps in re.captures_iter(input) {
        let Some(full) = caps.get(0) else { continue };
        let prefix = caps.get(1).map_or("", |m| m.as_str());
        if let Some(before) = input.get(last..full.start()) {
            out.push_str(before);
        }
        out.push_str(prefix);
        // Re-capitalize the first letter of the surviving sentence when removing a sentence-leading crutch
        let rest_start = full.end();
        if let Some(rest) = input.get(rest_start..) {
            if let Some(first_ch) = rest.chars().next() {
                if first_ch.is_ascii_lowercase() {
                    out.push(first_ch.to_ascii_uppercase());
                    last = rest_start + first_ch.len_utf8();
                    continue;
                }
            }
        }
        last = rest_start;
    }
    if let Some(tail) = input.get(last..) {
        out.push_str(tail);
    }
    out
}

fn replace_preserving_case(input: &str, re: &Regex, replacement: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut last = 0usize;
    for m in re.find_iter(input) {
        if let Some(before) = input.get(last..m.start()) {
            out.push_str(before);
        }
        let orig = m.as_str();
        let starts_upper = orig.chars().next().is_some_and(char::is_uppercase);
        if starts_upper {
            let mut chars = replacement.chars();
            if let Some(first) = chars.next() {
                for up in first.to_uppercase() {
                    out.push(up);
                }
                out.push_str(chars.as_str());
            }
        } else {
            out.push_str(replacement);
        }
        last = m.end();
    }
    if let Some(tail) = input.get(last..) {
        out.push_str(tail);
    }
    out
}

fn is_decor_emoji(c: char) -> bool {
    matches!(
        c,
        '🚀' | '✨' | '💡' | '🔥' | '📌' | '✅' | '⚡' | '🎯' | '🌟' | '👉' | '🧠' | '📈' | '🛠'
    )
}

fn strip_leading_decor_emojis(input: &str) -> (String, u32) {
    let mut out = String::with_capacity(input.len());
    let mut count = 0u32;
    let mut first_line = true;
    for line in input.split('\n') {
        if !first_line {
            out.push('\n');
        }
        first_line = false;
        let trimmed = line.trim_start();
        let lead_ws = line.len().saturating_sub(trimmed.len());
        if let Some(first) = trimmed.chars().next() {
            if is_decor_emoji(first) {
                count += 1;
                if let Some(ws) = line.get(..lead_ws) {
                    out.push_str(ws);
                }
                let after_emoji = trimmed
                    .get(first.len_utf8()..)
                    .unwrap_or("")
                    .trim_start_matches('\u{FE0F}')
                    .trim_start();
                out.push_str(after_emoji);
                continue;
            }
        }
        out.push_str(line);
    }
    (out, count)
}

fn saturating_score(raw: f64, midpoint: f64) -> u32 {
    if raw <= 0.0 {
        return 0;
    }
    ((100.0 * raw) / (raw + midpoint)).round().min(99.0) as u32
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_raw_ai_text_and_cleans_deterministically() {
        let sample = "Sure! Here's an overview:\n\n\
            In today's rapidly evolving landscape, teams are embarking on a journey to leverage cutting-edge tools that streamline workflows\u{202F}— underscoring the importance of robust solutions. \
            Moreover, this pivotal platform serves as a testament to seamless collaboration.\n\n\
            I hope this helps!";

        let before = audit_text(sample);
        assert_eq!(before.level, AiSignalLevel::High);
        assert!(before.ai_score >= 55, "score was {}", before.ai_score);
        assert!(before.metrics.hidden_unicode_count >= 1);
        assert!(before.metrics.direct_ai_hit_count >= 4);

        let cleaned = clean_text(sample, &AiCleanOptions::default());
        assert!(!cleaned.cleaned_text.contains('\u{202F}'));
        assert!(!cleaned.cleaned_text.contains("Sure! Here's"));
        assert!(!cleaned.cleaned_text.contains("I hope this helps"));
        assert!(!cleaned.cleaned_text.to_ascii_lowercase().contains("leverage"));
        assert!(!cleaned.cleaned_text.to_ascii_lowercase().contains("robust"));
        assert!(cleaned.after.ai_score < cleaned.before.ai_score);
        assert!(!cleaned.changes.is_empty());
    }

    #[test]
    fn detects_highly_humanized_ai_text_signals() {
        let humanized = "Honestly, most people get productivity completely wrong — it's not just about working harder, it's about protecting your focus. \
            Think about it. \
            Here's the thing: modern teams drown in notifications while chasing another shiny platform, framework, and ecosystem — it isn't about more hours, it's about sharper habits. \
            Sound familiar? \
            Look, when you step back from the noise, the real challenge, hurdle, and bottleneck becomes obvious right away. \
            That matters. \
            At the end of the day, great work is less about speed and more about clarity — and that shift changes everything.";

        let report = audit_text(humanized);
        assert_eq!(report.level, AiSignalLevel::High, "report: {report:?}");
        assert!(
            report.humanizer_score >= 50,
            "humanizer_score was {}",
            report.humanizer_score
        );
        assert!(
            report
                .findings
                .iter()
                .any(|f| f.category == "Contrastive Cadence")
        );
        assert!(
            report
                .findings
                .iter()
                .any(|f| f.category == "Humanizer Crutch")
        );
        assert!(
            report
                .findings
                .iter()
                .any(|f| f.category == "Synonym Cycling")
        );

        let cleaned = clean_text(humanized, &AiCleanOptions::default());
        assert!(!cleaned.cleaned_text.starts_with("Honestly,"));
        assert!(cleaned.after.humanizer_score < cleaned.before.humanizer_score);
    }

    #[test]
    fn preserves_kannada_joiners_while_stripping_llm_unicode() {
        let text = "ಕನ್ನಡ\u{200d}ಪಠ್ಯ\u{200c} uses\u{202F}text\u{200B}here.";
        let out = clean_text(text, &AiCleanOptions::default());
        assert!(out.cleaned_text.contains("ಕನ್ನಡ\u{200d}ಪಠ್ಯ\u{200c}"));
        assert!(!out.cleaned_text.contains('\u{202F}'));
        assert!(!out.cleaned_text.contains('\u{200B}'));
    }

    #[test]
    fn plain_human_writing_stays_low_signal() {
        let human = "We fixed the pump on Tuesday morning before the rain started. \
            Two bolts near the intake valve had rusted shut, so Ravi cut them off with a hacksaw and fitted brass replacements from the shed. \
            By noon the tank was half full again. \
            Next week I still need to patch the split hose by the lemon tree, because it leaks onto the steps whenever we run the motor for more than twenty minutes.";

        let report = audit_text(human);
        assert_eq!(report.level, AiSignalLevel::Low, "report: {report:?}");
        assert!(report.ai_score < 24, "score was {}", report.ai_score);
    }
}
