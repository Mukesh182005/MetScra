//! Offline AI-writing & AI-humanizer pattern auditor and deterministic cleaner.
//!
//! Pure Rust, zero network calls, zero `unsafe`, zero panics on user text.
//! Honest scope: detects statistical, structural, punctuation, hidden-Unicode,
//! phrasing, and "over-humanization" fingerprints — heuristic signals only,
//! never claiming cryptographic proof of authorship.

use std::collections::{BTreeMap, HashSet};
use std::sync::OnceLock;

use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};
#[cfg(feature = "ts-export")]
use ts_rs::TS;

use crate::limits::MAX_AI_TEXT_BYTES;
use crate::model::Risk;
use crate::risk::sanitize_value;

/// Overall heuristic signal density level.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "ts-export", derive(TS), ts(export))]
pub enum AiSignalLevel {
    Low,
    Moderate,
    High,
}

/// One detected AI-writing, humanizer, formatting, or hidden-Unicode signal.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS), ts(export))]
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

/// Sentence-level audit entry powering interactive highlighted sentence maps & per-sentence rewrites.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS), ts(export))]
pub struct AiSentenceAudit {
    pub index: u32,
    pub text: String,
    pub word_count: u32,
    pub ai_signals: u32,
    pub categories: Vec<String>,
    pub flagged: bool,
    pub suggested_rewrite: Option<String>,
}

/// Word-level before/after diff segment (rendered strictly as text nodes in UI).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS), ts(export))]
pub struct AiDiffSegment {
    /// `"keep"` | `"removed"` | `"added"`
    pub kind: String,
    pub text: String,
}

/// Quantitative style & cadence telemetry computed locally from the prose.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS), ts(export))]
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
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS), ts(export))]
pub struct AiAuditReport {
    pub ai_score: u32,
    pub humanizer_score: u32,
    pub flagged_word_pct: u8,
    pub flagged_sentence_pct: u8,
    pub level: AiSignalLevel,
    pub verdict: String,
    pub metrics: AiStyleMetrics,
    pub category_counts: BTreeMap<String, u32>,
    pub sentences: Vec<AiSentenceAudit>,
    pub findings: Vec<AiFinding>,
    pub warnings: Vec<String>,
    pub errors: Vec<String>,
}

fn default_true() -> bool {
    true
}

/// Options controlling deterministic offline AI-pattern cleaning.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
#[cfg_attr(feature = "ts-export", derive(TS), ts(export))]
pub struct AiCleanOptions {
    #[serde(default = "default_true")]
    pub remove_unicode: bool,
    #[serde(default = "default_true")]
    pub remove_chatbot_artifacts: bool,
    #[serde(default = "default_true")]
    pub replace_ai_phrases: bool,
    #[serde(default = "default_true")]
    pub ease_formatting: bool,
    #[serde(default = "default_true")]
    pub strip_humanizer_crutches: bool,
    #[serde(default = "default_true")]
    pub rewrite_contrastive: bool,
}

impl Default for AiCleanOptions {
    fn default() -> Self {
        Self {
            remove_unicode: true,
            remove_chatbot_artifacts: true,
            replace_ai_phrases: true,
            ease_formatting: true,
            strip_humanizer_crutches: true,
            rewrite_contrastive: true,
        }
    }
}

/// Summary of one deterministic replacement group applied during cleaning.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS), ts(export))]
pub struct AiCleanChange {
    pub category: String,
    pub before: String,
    pub after: String,
    pub count: u32,
}

/// Result of cleaning text + mandatory second-pass re-audit + word-level diff.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS), ts(export))]
pub struct AiCleanOutcome {
    pub cleaned_text: String,
    pub before: AiAuditReport,
    pub after: AiAuditReport,
    pub changes: Vec<AiCleanChange>,
    pub diff: Vec<AiDiffSegment>,
}

const MAX_INPUT_BYTES: usize = 2 * 1024 * 1024; // 2 MB cap for pasted prose
const MAX_DIFF_TOKENS: usize = 650; // Caps LCS DP table safely (~420k cells max)

/// 95+ deterministic plain-English replacements for classic AI phrasing, filler, and promotional tells.
/// Ordered longer-phrases-first so compound AI clichés match before single words.
const PHRASE_REPLACEMENTS: &[(&str, &str, &str, Risk)] = &[
    // Template openers
    (
        "in today's fast-paced world",
        "today",
        "Template Opener",
        Risk::High,
    ),
    (
        "in today's rapidly evolving landscape",
        "today",
        "Template Opener",
        Risk::High,
    ),
    (
        "in today's ever-evolving world",
        "today",
        "Template Opener",
        Risk::High,
    ),
    (
        "in today's digital age",
        "today",
        "Template Opener",
        Risk::High,
    ),
    (
        "in the rapidly evolving",
        "in the changing",
        "Template Opener",
        Risk::High,
    ),
    (
        "in an era of",
        "now that we have",
        "Template Opener",
        Risk::Medium,
    ),
    (
        "at the forefront of",
        "leading",
        "Template Opener",
        Risk::Medium,
    ),
    (
        "in light of the fact that",
        "because",
        "Filler Phrase",
        Risk::Medium,
    ),
    (
        "it is important to note that",
        "note that",
        "Filler Phrase",
        Risk::Medium,
    ),
    (
        "it is worth noting that",
        "note that",
        "Filler Phrase",
        Risk::Medium,
    ),
    (
        "it is worth mentioning that",
        "note that",
        "Filler Phrase",
        Risk::Medium,
    ),
    (
        "due to the fact that",
        "because",
        "Filler Phrase",
        Risk::Medium,
    ),
    ("for the purpose of", "to", "Filler Phrase", Risk::Low),
    ("with the aim of", "to", "Filler Phrase", Risk::Low),
    (
        "at this point in time",
        "now",
        "Filler Phrase",
        Risk::Medium,
    ),
    ("on a daily basis", "daily", "Filler Phrase", Risk::Low),
    ("in order to", "to", "Filler Phrase", Risk::Low),
    // Significance inflation & promotional clichés
    (
        "unlock the full potential",
        "make full use",
        "Promotional Fluff",
        Risk::High,
    ),
    (
        "unlock the potential",
        "make better use",
        "Promotional Fluff",
        Risk::High,
    ),
    (
        "embark on a journey",
        "start",
        "Significance Inflation",
        Risk::High,
    ),
    (
        "navigate the complexities of",
        "handle",
        "AI Vocabulary",
        Risk::High,
    ),
    (
        "navigate the complexities",
        "handle the details",
        "AI Vocabulary",
        Risk::High,
    ),
    (
        "play a crucial role in",
        "matter a lot for",
        "Significance Inflation",
        Risk::Medium,
    ),
    (
        "plays a crucial role in",
        "matters a lot for",
        "Significance Inflation",
        Risk::Medium,
    ),
    (
        "play a pivotal role in",
        "matter for",
        "Significance Inflation",
        Risk::Medium,
    ),
    (
        "plays a pivotal role in",
        "matters for",
        "Significance Inflation",
        Risk::Medium,
    ),
    (
        "pave the way for",
        "open the door to",
        "Significance Inflation",
        Risk::Medium,
    ),
    (
        "serves as a testament",
        "shows",
        "Significance Inflation",
        Risk::High,
    ),
    (
        "a testament to",
        "a sign of",
        "Significance Inflation",
        Risk::High,
    ),
    (
        "a stark reminder",
        "a clear reminder",
        "Significance Inflation",
        Risk::Medium,
    ),
    (
        "double-edged sword",
        "mixed blessing",
        "AI Vocabulary",
        Risk::Medium,
    ),
    (
        "paradigm shift",
        "major change",
        "Significance Inflation",
        Risk::High,
    ),
    (
        "actionable insights",
        "practical lessons",
        "Promotional Fluff",
        Risk::Medium,
    ),
    (
        "deep dive into",
        "close look at",
        "AI Vocabulary",
        Risk::Medium,
    ),
    ("deep dive", "close look", "AI Vocabulary", Risk::Medium),
    ("a wide range of", "many", "Filler Phrase", Risk::Low),
    ("a vast array of", "many", "Filler Phrase", Risk::Medium),
    ("a plethora of", "many", "AI Vocabulary", Risk::High),
    ("a myriad of", "many", "AI Vocabulary", Risk::Medium),
    ("tapestry of", "mix of", "AI Vocabulary", Risk::High),
    (
        "beacon of",
        "model of",
        "Significance Inflation",
        Risk::Medium,
    ),
    ("in the realm of", "in", "AI Vocabulary", Risk::Medium),
    ("has the potential to", "can", "Hedging", Risk::Low),
    // Copula avoidance
    ("serves as", "is", "Copula Avoidance", Risk::Medium),
    ("stands as", "is", "Copula Avoidance", Risk::Medium),
    ("boasts a", "has a", "Copula Avoidance", Risk::Medium),
    ("nestled in", "set in", "Copula Avoidance", Risk::Medium),
    // Classic LLM verbs & adjectives
    ("delving into", "exploring", "AI Vocabulary", Risk::High),
    ("delves into", "explores", "AI Vocabulary", Risk::High),
    ("delve into", "explore", "AI Vocabulary", Risk::High),
    ("delve", "look closely", "AI Vocabulary", Risk::High),
    (
        "revolutionizing",
        "changing",
        "Promotional Fluff",
        Risk::Medium,
    ),
    ("revolutionize", "change", "Promotional Fluff", Risk::Medium),
    ("supercharge", "speed up", "Promotional Fluff", Risk::Medium),
    ("skyrocket", "jump", "Promotional Fluff", Risk::Medium),
    ("game-changing", "major", "Promotional Fluff", Risk::Medium),
    (
        "game-changer",
        "major shift",
        "Promotional Fluff",
        Risk::Medium,
    ),
    ("cutting-edge", "modern", "Promotional Fluff", Risk::Medium),
    (
        "state-of-the-art",
        "modern",
        "Promotional Fluff",
        Risk::Medium,
    ),
    (
        "groundbreaking",
        "new",
        "Significance Inflation",
        Risk::Medium,
    ),
    (
        "transformative",
        "major",
        "Significance Inflation",
        Risk::Medium,
    ),
    (
        "thought-provoking",
        "interesting",
        "Promotional Fluff",
        Risk::Medium,
    ),
    ("ever-evolving", "changing", "AI Vocabulary", Risk::Medium),
    ("ever-changing", "shifting", "AI Vocabulary", Risk::Medium),
    (
        "rapidly evolving",
        "fast-changing",
        "AI Vocabulary",
        Risk::Medium,
    ),
    ("multifaceted", "complex", "AI Vocabulary", Risk::Medium),
    (
        "indispensable",
        "essential",
        "Significance Inflation",
        Risk::Medium,
    ),
    (
        "unprecedented",
        "new",
        "Significance Inflation",
        Risk::Medium,
    ),
    ("unparalleled", "rare", "Promotional Fluff", Risk::Medium),
    ("meticulously", "carefully", "AI Vocabulary", Risk::Medium),
    ("meticulous", "careful", "AI Vocabulary", Risk::Medium),
    ("intricate", "detailed", "AI Vocabulary", Risk::Medium),
    ("nuanced", "subtle", "AI Vocabulary", Risk::Medium),
    ("bespoke", "custom", "Promotional Fluff", Risk::Medium),
    (
        "paramount",
        "important",
        "Significance Inflation",
        Risk::Medium,
    ),
    ("pivotal", "key", "Significance Inflation", Risk::Medium),
    ("seamlessly", "smoothly", "Hollow Intensifier", Risk::Medium),
    ("seamless", "smooth", "Hollow Intensifier", Risk::Medium),
    ("robust", "reliable", "Hollow Intensifier", Risk::Medium),
    ("comprehensive", "thorough", "Hollow Intensifier", Risk::Low),
    ("holistic", "complete", "AI Vocabulary", Risk::Medium),
    ("synergy", "teamwork", "AI Vocabulary", Risk::Medium),
    (
        "cornerstone",
        "foundation",
        "Significance Inflation",
        Risk::Medium,
    ),
    ("catalyst", "spark", "AI Vocabulary", Risk::Medium),
    ("linchpin", "core piece", "AI Vocabulary", Risk::Medium),
    ("utilizing", "using", "AI Vocabulary", Risk::Medium),
    ("utilizes", "uses", "AI Vocabulary", Risk::Medium),
    ("utilize", "use", "AI Vocabulary", Risk::Medium),
    ("utilization", "use", "AI Vocabulary", Risk::Medium),
    ("leveraging", "using", "AI Vocabulary", Risk::Medium),
    ("leverages", "uses", "AI Vocabulary", Risk::Medium),
    ("leverage", "use", "AI Vocabulary", Risk::Medium),
    ("harnessing", "using", "AI Vocabulary", Risk::Medium),
    ("harness", "use", "AI Vocabulary", Risk::Medium),
    ("empowering", "helping", "Promotional Fluff", Risk::Medium),
    ("empower", "help", "Promotional Fluff", Risk::Medium),
    ("elevating", "improving", "Promotional Fluff", Risk::Medium),
    ("elevate", "improve", "Promotional Fluff", Risk::Medium),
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
    // Stacked transitions
    ("furthermore,", "Also,", "Stacked Transitions", Risk::Medium),
    ("moreover,", "Also,", "Stacked Transitions", Risk::Medium),
    ("additionally,", "Also,", "Stacked Transitions", Risk::Low),
    ("consequently,", "So,", "Stacked Transitions", Risk::Low),
    ("nevertheless,", "Still,", "Stacked Transitions", Risk::Low),
];

/// Forced casual / conversational crutches heavily injected when LLMs are prompted to "humanize" text.
const HUMANIZER_CRUTCHES: &[(&str, &str)] = &[
    (
        "here's the thing:",
        "Forced conversational opener frequently injected by AI humanizers.",
    ),
    (
        "here's the thing,",
        "Forced conversational opener frequently injected by AI humanizers.",
    ),
    (
        "here's the deal:",
        "Forced conversational opener frequently injected by AI humanizers.",
    ),
    (
        "here's the truth:",
        "Forced conversational opener frequently injected by AI humanizers.",
    ),
    (
        "let's be real,",
        "Faux-casual phrase commonly added when prompting AI to sound human.",
    ),
    (
        "let's be real:",
        "Faux-casual phrase commonly added when prompting AI to sound human.",
    ),
    (
        "let's be honest,",
        "Faux-casual phrase commonly added when prompting AI to sound human.",
    ),
    (
        "let's be honest:",
        "Faux-casual phrase commonly added when prompting AI to sound human.",
    ),
    (
        "truth be told,",
        "Conversational filler frequently used by AI humanizer prompts.",
    ),
    (
        "at the end of the day,",
        "Overused wrap-up cliché common in humanized AI rewrites.",
    ),
    (
        "think about it:",
        "Rhetorical prompt-style hook common in AI-humanized prose.",
    ),
    (
        "think about it.",
        "Rhetorical hook frequently inserted by AI humanizers to fake punchiness.",
    ),
    (
        "sound familiar?",
        "Rhetorical reader-hook template common in AI-humanized copy.",
    ),
    (
        "spoiler alert:",
        "Playful crutch frequently added when AI tries to sound informal.",
    ),
    (
        "plot twist:",
        "Playful crutch frequently added when AI tries to sound informal.",
    ),
    (
        "guess what?",
        "Rhetorical filler often injected by AI humanizer rewrites.",
    ),
    (
        "honestly,",
        "Sentence-initial conversational crutch often over-injected by AI humanizers.",
    ),
    (
        "look,",
        "Sentence-initial conversational crutch often over-injected by AI humanizers.",
    ),
    (
        "you see,",
        "Conversational crutch often over-injected by AI humanizers.",
    ),
    (
        "now, here's where it gets interesting",
        "Formulaic AI-humanizer transition bridge.",
    ),
];

/// Chatbot preambles, outros, and generic conclusions.
const CHATBOT_ARTIFACTS: &[&str] = &[
    r"(?im)^\s*(?:sure|certainly|absolutely|of course)[!,.]?\s+here(?:'s| is)\b[^\n]*\n?",
    r"(?im)^\s*as an ai(?:\s+language\s+model)?\b[^\n]*\n?",
    r"(?im)^\s*let(?:'s| us)\s+(?:dive in|break (?:it|this) down|explore this)[!.:\s]*\n?",
    r"(?im)^\s*(?:i hope this helps|hope this helps|feel free to (?:ask|reach out|let me know))\b[^\n]*\n?",
    r"(?im)^\s*(?:in conclusion|to sum up|in summary|all in all),\s*",
];

/// Static compiled regex set cached once via `OnceLock` (zero user-derived patterns).
struct CompiledAiRegexes {
    chatbot: Vec<Regex>,
    crutches_clean: Vec<Regex>,
    crutches_scan: Vec<(&'static str, &'static str, Regex)>,
    phrases: Vec<(&'static str, &'static str, &'static str, Risk, Regex)>,
    bold_lead_clean: Option<Regex>,
    bold_lead_scan: Option<Regex>,
    em_dash: Option<Regex>,
    multi_space: Option<Regex>,
    contrastive_rewrite_1: Option<Regex>,
    contrastive_rewrite_2: Option<Regex>,
    contrastive_rewrite_3: Option<Regex>,
    contrastive_scan: Vec<Regex>,
    superficial_ing: Option<Regex>,
    vague_attrib: Option<Regex>,
    rule_of_three: Option<Regex>,
}

fn ai_regexes() -> &'static CompiledAiRegexes {
    static CACHE: OnceLock<CompiledAiRegexes> = OnceLock::new();
    CACHE.get_or_init(|| {
        let chatbot = CHATBOT_ARTIFACTS
            .iter()
            .filter_map(|&pat| Regex::new(pat).ok())
            .collect();

        let crutches_clean = HUMANIZER_CRUTCHES
            .iter()
            .filter_map(|&(phrase, _)| {
                let escaped = regex::escape(phrase);
                let pattern = format!(r"(^|[\n.!?]\s+){escaped}\s*");
                RegexBuilder::new(&pattern)
                    .case_insensitive(true)
                    .build()
                    .ok()
            })
            .collect();

        let crutches_scan = HUMANIZER_CRUTCHES
            .iter()
            .filter_map(|&(phrase, reason)| {
                let escaped = regex::escape(phrase);
                let pat = format!(r"(?:^|[\n.!?]\s+){escaped}");
                RegexBuilder::new(&pat)
                    .case_insensitive(true)
                    .build()
                    .ok()
                    .map(|re| (phrase, reason, re))
            })
            .collect();

        let phrases = PHRASE_REPLACEMENTS
            .iter()
            .filter_map(|&(needle, replacement, category, risk)| {
                let has_trailing_punct = needle.ends_with(',') || needle.ends_with(':');
                let escaped = regex::escape(needle);
                let pattern = if has_trailing_punct {
                    format!(r"\b{escaped}")
                } else {
                    format!(r"\b{escaped}\b")
                };
                RegexBuilder::new(&pattern)
                    .case_insensitive(true)
                    .build()
                    .ok()
                    .map(|re| (needle, replacement, category, risk, re))
            })
            .collect();

        let contrastive_scan = [
            r"\b(?:it(?:'s| is)|this(?:'s| is)|that(?:'s| is))\s+not\s+(?:just|merely|only)\s+(?:about\s+)?[^.!?\n]{3,55}[—–,;:\-]\s*(?:it(?:'s| is)|but)\s+(?:about\s+)?[^.!?\n]{3,55}",
            r"\b(?:isn't|aren't|wasn't)\s+(?:just\s+)?about\s+[^.!?\n]{3,45}[—–,;:\-]\s*(?:it(?:'s| is)|they(?:'re| are))\s+about\s+[^.!?\n]{3,45}",
            r"\bless\s+about\s+[^.!?\n]{3,40}\s+and\s+more\s+about\s+[^.!?\n]{3,40}",
        ]
        .iter()
        .filter_map(|&pat| RegexBuilder::new(pat).case_insensitive(true).build().ok())
        .collect();

        CompiledAiRegexes {
            chatbot,
            crutches_clean,
            crutches_scan,
            phrases,
            bold_lead_clean: Regex::new(r"(?m)^(\s*[-*•]\s+)\*\*([^*\n]{1,60})\*\*([:—-])").ok(),
            bold_lead_scan: Regex::new(r"(?m)^\s*[-*•]\s+\*\*[^*\n]{1,60}\*\*[:—-]").ok(),
            em_dash: Regex::new(r"\s*—\s*").ok(),
            multi_space: Regex::new(r"[ \t]{2,}").ok(),
            contrastive_rewrite_1: RegexBuilder::new(
                r"\b(?P<subj>it(?:'s| is)|this(?:'s| is)|that(?:'s| is))\s+not\s+(?:just|merely|only)\s+(?:about\s+)?[^.!?\n]{3,55}[—–,;:\-]\s*(?:it(?:'s| is)|but(?:\s+it(?:'s| is))?)\s+(?P<rhs>(?:about\s+)?[^.!?\n]{3,65})",
            )
            .case_insensitive(true)
            .build()
            .ok(),
            contrastive_rewrite_2: RegexBuilder::new(
                r"\b(?P<lead>(?:it|they)\s+)?(?P<verb>isn't|aren't|wasn't)\s+(?:just\s+)?about\s+[^.!?\n]{3,45}[—–,;:\-]\s*(?:it(?:'s| is)|they(?:'re| are))\s+about\s+(?P<rhs>[^.!?\n]{3,65})",
            )
            .case_insensitive(true)
            .build()
            .ok(),
            contrastive_rewrite_3: RegexBuilder::new(
                r"\bless\s+about\s+[^.!?\n]{3,40}\s+and\s+more\s+about\s+(?P<rhs>[^.!?\n]{3,65})",
            )
            .case_insensitive(true)
            .build()
            .ok(),
            contrastive_scan,
            superficial_ing: RegexBuilder::new(
                r",\s+(?:underscoring|highlighting|demonstrating|showcasing|emphasizing|reflecting|fostering|ensuring|paving the way|illustrating|reinforcing)\b[^.!?\n]{0,60}",
            )
            .case_insensitive(true)
            .build()
            .ok(),
            vague_attrib: RegexBuilder::new(
                r"\b(?:experts (?:say|agree|suggest|warn)|studies show|research suggests|many observers note|industry leaders agree|critics argue)\b",
            )
            .case_insensitive(true)
            .build()
            .ok(),
            rule_of_three: RegexBuilder::new(
                r"\b([a-z]{4,16}),\s+([a-z]{4,16}),\s+and\s+(?:more\s+)?([a-z]{4,16})\b",
            )
            .case_insensitive(true)
            .build()
            .ok(),
        }
    })
}

#[derive(Debug, Clone)]
struct SentenceSpan<'a> {
    start: usize,
    end: usize,
    text: &'a str,
    words: usize,
}

/// Audit pasted text locally for direct AI patterns, AI-humanizer fingerprints,
/// formatting tells, hidden Unicode, percentage coverage, and sentence-level rewrites.
pub fn audit_text(input: &str) -> AiAuditReport {
    audit_text_inner(input, true)
}

fn audit_text_inner(input: &str, include_sentences: bool) -> AiAuditReport {
    if input.len() > MAX_AI_TEXT_BYTES {
        return AiAuditReport {
            ai_score: 0,
            humanizer_score: 0,
            flagged_word_pct: 0,
            flagged_sentence_pct: 0,
            level: AiSignalLevel::Low,
            verdict: "Input text exceeds safety size limit.".to_owned(),
            metrics: empty_metrics(),
            category_counts: BTreeMap::new(),
            sentences: Vec::new(),
            findings: Vec::new(),
            warnings: Vec::new(),
            errors: vec![format!(
                "Pasted text exceeds the {} MB AI audit safety limit.",
                MAX_AI_TEXT_BYTES / 1_048_576
            )],
        };
    }
    if input.trim().is_empty() {
        return AiAuditReport {
            ai_score: 0,
            humanizer_score: 0,
            flagged_word_pct: 0,
            flagged_sentence_pct: 0,
            level: AiSignalLevel::Low,
            verdict: "Paste text to run an offline AI & humanizer pattern audit.".to_owned(),
            metrics: empty_metrics(),
            category_counts: BTreeMap::new(),
            sentences: Vec::new(),
            findings: Vec::new(),
            warnings: Vec::new(),
            errors: vec!["No text was provided to inspect.".to_owned()],
        };
    }

    if input.len() > MAX_INPUT_BYTES {
        return AiAuditReport {
            ai_score: 0,
            humanizer_score: 0,
            flagged_word_pct: 0,
            flagged_sentence_pct: 0,
            level: AiSignalLevel::Low,
            verdict: "Input exceeds the 2 MB text audit limit.".to_owned(),
            metrics: empty_metrics(),
            category_counts: BTreeMap::new(),
            sentences: Vec::new(),
            findings: Vec::new(),
            warnings: Vec::new(),
            errors: vec![
                "Text is larger than 2 MB. Split it into smaller sections to audit.".to_owned(),
            ],
        };
    }

    let mut findings: Vec<AiFinding> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();
    let mut hit_spans: Vec<(usize, String)> = Vec::new();

    let line_starts = compute_line_starts(input);

    // 1. Layer 1: Hidden LLM Copy-Paste Unicode characters
    let hidden_unicode_count =
        scan_hidden_unicode(input, &line_starts, &mut findings, &mut hit_spans);

    // 2. Layer 2: Direct AI-isms (chatbot artifacts, 95+ phrases, superficial -ing tails, vague attributions, rule of three)
    let direct_hits = scan_direct_ai_patterns(input, &line_starts, &mut findings, &mut hit_spans);

    // 3. Layer 3: AI-Humanizer / Over-Casualization signals
    let sentence_spans = split_sentences_with_spans(input);
    let sentence_word_counts: Vec<usize> = sentence_spans.iter().map(|s| s.words).collect();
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
        &mut hit_spans,
    );

    // 4. Layer 4: Formatting tells
    let (formatting_hits, em_dashes_per_100_words) = scan_formatting_patterns(
        input,
        word_count,
        &line_starts,
        &mut findings,
        &mut hit_spans,
    );

    if word_count < 40 {
        warnings.push(
            "Short text (< 40 words): sentence-rhythm, burstiness and paragraph-symmetry checks need longer passages for reliable signal scoring."
                .to_owned(),
        );
    }

    // Category breakdown map
    let mut category_counts: BTreeMap<String, u32> = BTreeMap::new();
    for f in &findings {
        *category_counts.entry(f.category.clone()).or_insert(0) += 1;
    }

    // Sentence-level highlight map & coverage %
    let mut sentences_out: Vec<AiSentenceAudit> = Vec::new();
    let mut flagged_sentences: usize = 0;
    let mut flagged_words: usize = 0;
    let total_sent_words: usize = sentence_spans.iter().map(|s| s.words).sum();

    if include_sentences {
        let single_opts = AiCleanOptions::default();
        for (idx, span) in sentence_spans.iter().enumerate() {
            let mut cats: Vec<String> = Vec::new();
            let mut sigs = 0_u32;
            for (pos, cat) in &hit_spans {
                if *pos >= span.start && *pos < span.end {
                    sigs += 1;
                    if !cats.contains(cat) {
                        cats.push(cat.clone());
                    }
                }
            }
            let flagged = sigs > 0;
            if flagged {
                flagged_sentences += 1;
                flagged_words += span.words;
            }
            let suggested_rewrite = if flagged {
                let (candidate, _) = apply_deterministic_clean(span.text, &single_opts);
                if !candidate.is_empty() && candidate != span.text {
                    Some(candidate)
                } else {
                    None
                }
            } else {
                None
            };
            sentences_out.push(AiSentenceAudit {
                index: idx as u32,
                text: span.text.to_owned(),
                word_count: span.words as u32,
                ai_signals: sigs,
                categories: cats,
                flagged,
                suggested_rewrite,
            });
        }
    }

    let flagged_sentence_pct = if sentence_spans.is_empty() {
        0
    } else {
        (((flagged_sentences as f64) * 100.0) / (sentence_spans.len() as f64))
            .round()
            .min(100.0) as u8
    };
    let flagged_word_pct = if total_sent_words == 0 {
        0
    } else {
        (((flagged_words as f64) * 100.0) / (total_sent_words as f64))
            .round()
            .min(100.0) as u8
    };

    // Sort High -> Medium -> Low, auto-cleanable first, then by detector/category.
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
        flagged_word_pct,
        flagged_sentence_pct,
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
        category_counts,
        sentences: sentences_out,
        findings,
        warnings,
        errors: Vec::new(),
    }
}

/// Deterministically remove cleanable AI patterns, hidden LLM Unicode, chatbot artifacts,
/// contrastive cadence pivots, and forced humanizer crutches, then run a mandatory
/// second-pass re-audit and compute a word-level before/after diff.
pub fn clean_text(input: &str, options: &AiCleanOptions) -> AiCleanOutcome {
    let before = audit_text(input);
    if !before.errors.is_empty() {
        return AiCleanOutcome {
            cleaned_text: input.to_owned(),
            after: before.clone(),
            before,
            changes: Vec::new(),
            diff: Vec::new(),
        };
    }

    let (cleaned_text, changes) = apply_deterministic_clean(input, options);
    let diff = compute_word_diff(input, &cleaned_text);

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
        diff,
    }
}

fn apply_deterministic_clean(
    input: &str,
    options: &AiCleanOptions,
) -> (String, Vec<AiCleanChange>) {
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

    let rx = ai_regexes();

    // 2. Strip chatbot preambles, outros & formulaic conclusions
    if options.remove_chatbot_artifacts {
        let mut removed = 0u32;
        for re in &rx.chatbot {
            let n = re.find_iter(&text).count() as u32;
            if n > 0 {
                removed += n;
                text = re.replace_all(&text, "").into_owned();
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
        for re in &rx.crutches_clean {
            let n = re.find_iter(&text).count() as u32;
            if n > 0 {
                crutch_count += n;
                text = strip_leading_crutch(&text, re);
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

    // 4. Deterministic Contrastive Cadence Rewriter ("not just X — it's Y" -> direct statement)
    if options.rewrite_contrastive {
        let (next, count) = rewrite_contrastive_cadence(&text);
        if count > 0 {
            text = next;
            changes.push(AiCleanChange {
                category: "Contrastive Cadence".to_owned(),
                before: "\"not just X — it's Y\" pivot".to_owned(),
                after: "Direct statement".to_owned(),
                count,
            });
        }
    }

    // 5. Deterministic plain-English replacements from the 95+ entry table
    if options.replace_ai_phrases {
        for &(needle, replacement, category, _, ref re) in &rx.phrases {
            let n = re.find_iter(&text).count() as u32;
            if n > 0 {
                text = replace_preserving_case(&text, re, replacement);
                changes.push(AiCleanChange {
                    category: category.to_owned(),
                    before: needle.to_owned(),
                    after: replacement.to_owned(),
                    count: n,
                });
            }
        }
    }

    // 6. Ease formatting tells (em-dash overuse, bold-lead bullet lists, emoji headers)
    if options.ease_formatting {
        if let Some(re_bold) = &rx.bold_lead_clean {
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

        let em_count = text.matches('—').count();
        if em_count >= 2 {
            if let Some(re_em) = &rx.em_dash {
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

    if let Some(re_spaces) = &rx.multi_space {
        text = re_spaces.replace_all(&text, " ").into_owned();
    }
    (text.trim().to_owned(), changes)
}

fn rewrite_contrastive_cadence(input: &str) -> (String, u32) {
    let rx = ai_regexes();
    let mut text = input.to_owned();
    let mut total = 0_u32;

    // 1) "it's not just about X — it's about Y" -> "it is mainly about Y"
    if let Some(re1) = &rx.contrastive_rewrite_1 {
        let mut out = String::with_capacity(text.len());
        let mut last = 0_usize;
        for caps in re1.captures_iter(&text) {
            let Some(full) = caps.get(0) else { continue };
            let subj = caps.name("subj").map_or("it is", |m| m.as_str());
            let rhs = caps.name("rhs").map_or("", |m| m.as_str().trim());
            if let Some(before) = text.get(last..full.start()) {
                out.push_str(before);
            }
            let cap_first = subj.chars().next().is_some_and(char::is_uppercase);
            let stem = if subj.to_ascii_lowercase().starts_with("this") {
                if cap_first {
                    "This is mainly "
                } else {
                    "this is mainly "
                }
            } else if subj.to_ascii_lowercase().starts_with("that") {
                if cap_first {
                    "That is mainly "
                } else {
                    "that is mainly "
                }
            } else if cap_first {
                "It is mainly "
            } else {
                "it is mainly "
            };
            out.push_str(stem);
            out.push_str(rhs);
            last = full.end();
            total += 1;
        }
        if total > 0 {
            if let Some(tail) = text.get(last..) {
                out.push_str(tail);
            }
            text = out;
        }
    }

    // 2) "it isn't about X, it's about Y" -> "it is mainly about Y"
    if let Some(re2) = &rx.contrastive_rewrite_2 {
        let mut count2 = 0_u32;
        let mut out = String::with_capacity(text.len());
        let mut last = 0_usize;
        for caps in re2.captures_iter(&text) {
            let Some(full) = caps.get(0) else { continue };
            let lead = caps.name("lead").map_or("", |m| m.as_str());
            let verb = caps.name("verb").map_or("isn't", |m| m.as_str());
            let rhs = caps.name("rhs").map_or("", |m| m.as_str().trim());
            if let Some(before) = text.get(last..full.start()) {
                out.push_str(before);
            }
            let pos_verb = match verb.to_ascii_lowercase().as_str() {
                "aren't" => "are mainly about ",
                "wasn't" => "was mainly about ",
                _ => "is mainly about ",
            };
            out.push_str(lead);
            out.push_str(pos_verb);
            out.push_str(rhs);
            last = full.end();
            count2 += 1;
        }
        if count2 > 0 {
            if let Some(tail) = text.get(last..) {
                out.push_str(tail);
            }
            text = out;
            total += count2;
        }
    }

    // 3) "less about X and more about Y" -> "mainly about Y"
    if let Some(re3) = &rx.contrastive_rewrite_3 {
        let mut count3 = 0_u32;
        let mut out = String::with_capacity(text.len());
        let mut last = 0_usize;
        for caps in re3.captures_iter(&text) {
            let Some(full) = caps.get(0) else { continue };
            let rhs = caps.name("rhs").map_or("", |m| m.as_str().trim());
            if let Some(before) = text.get(last..full.start()) {
                out.push_str(before);
            }
            let cap_first = full.as_str().chars().next().is_some_and(char::is_uppercase);
            out.push_str(if cap_first {
                "Mainly about "
            } else {
                "mainly about "
            });
            out.push_str(rhs);
            last = full.end();
            count3 += 1;
        }
        if count3 > 0 {
            if let Some(tail) = text.get(last..) {
                out.push_str(tail);
            }
            text = out;
            total += count3;
        }
    }

    (text, total)
}

/// Computes a safe, bounded word-level diff between original and cleaned text.
fn compute_word_diff(before: &str, after: &str) -> Vec<AiDiffSegment> {
    if before == after {
        return if before.is_empty() {
            Vec::new()
        } else {
            vec![AiDiffSegment {
                kind: "keep".to_owned(),
                text: before.to_owned(),
            }]
        };
    }

    let a_tokens = tokenize_preserving_ws(before);
    let b_tokens = tokenize_preserving_ws(after);
    let n = a_tokens.len();
    let m = b_tokens.len();

    if n > MAX_DIFF_TOKENS || m > MAX_DIFF_TOKENS {
        return vec![
            AiDiffSegment {
                kind: "removed".to_owned(),
                text: before.to_owned(),
            },
            AiDiffSegment {
                kind: "added".to_owned(),
                text: after.to_owned(),
            },
        ];
    }

    let cols = m + 1;
    let mut dp = vec![0_u32; (n + 1) * cols];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            let val = if a_tokens.get(i) == b_tokens.get(j) {
                dp.get((i + 1) * cols + (j + 1)).copied().unwrap_or(0) + 1
            } else {
                let down = dp.get((i + 1) * cols + j).copied().unwrap_or(0);
                let right = dp.get(i * cols + (j + 1)).copied().unwrap_or(0);
                down.max(right)
            };
            if let Some(slot) = dp.get_mut(i * cols + j) {
                *slot = val;
            }
        }
    }

    let mut raw: Vec<(&'static str, &str)> = Vec::new();
    let mut i = 0_usize;
    let mut j = 0_usize;
    while i < n && j < m {
        if let (Some(&ta), Some(&tb)) = (a_tokens.get(i), b_tokens.get(j)) {
            if ta == tb {
                raw.push(("keep", ta));
                i += 1;
                j += 1;
            } else {
                let down = dp.get((i + 1) * cols + j).copied().unwrap_or(0);
                let right = dp.get(i * cols + (j + 1)).copied().unwrap_or(0);
                if down >= right {
                    raw.push(("removed", ta));
                    i += 1;
                } else {
                    raw.push(("added", tb));
                    j += 1;
                }
            }
        } else {
            break;
        }
    }
    while i < n {
        if let Some(&ta) = a_tokens.get(i) {
            raw.push(("removed", ta));
        }
        i += 1;
    }
    while j < m {
        if let Some(&tb) = b_tokens.get(j) {
            raw.push(("added", tb));
        }
        j += 1;
    }

    // Coalesce adjacent segments of the same kind so the UI renders clean readable spans
    let mut out: Vec<AiDiffSegment> = Vec::new();
    for (kind, tok) in raw {
        if let Some(last) = out.last_mut() {
            if last.kind == kind {
                last.text.push_str(tok);
                continue;
            }
        }
        out.push(AiDiffSegment {
            kind: kind.to_owned(),
            text: tok.to_owned(),
        });
    }
    out
}

fn tokenize_preserving_ws(s: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = 0_usize;
    let mut in_ws: Option<bool> = None;
    for (idx, ch) in s.char_indices() {
        let ws = ch.is_whitespace();
        match in_ws {
            None => {
                in_ws = Some(ws);
                start = idx;
            }
            Some(prev) if prev != ws => {
                if let Some(slice) = s.get(start..idx) {
                    out.push(slice);
                }
                start = idx;
                in_ws = Some(ws);
            }
            _ => {}
        }
    }
    if in_ws.is_some() {
        if let Some(slice) = s.get(start..) {
            out.push(slice);
        }
    }
    out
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

fn scan_hidden_unicode(
    input: &str,
    line_starts: &[usize],
    findings: &mut Vec<AiFinding>,
    hit_spans: &mut Vec<(usize, String)>,
) -> u32 {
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
            hit_spans.push((byte_idx, "Hidden LLM Unicode".to_owned()));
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
    hit_spans: &mut Vec<(usize, String)>,
) -> u32 {
    let rx = ai_regexes();
    let mut hits = 0u32;

    for re in &rx.chatbot {
        for m in re.find_iter(input).take(4) {
            hits += 1;
            hit_spans.push((m.start(), "Chatbot Artifact".to_owned()));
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

    let mut covered_ranges: Vec<(usize, usize)> = Vec::new();
    for &(needle, replacement, category, risk, ref re) in &rx.phrases {
        for m in re.find_iter(input).take(4) {
            let overlaps = covered_ranges
                .iter()
                .any(|&(s, e)| m.start() < e && m.end() > s);
            if overlaps {
                continue;
            }
            covered_ranges.push((m.start(), m.end()));
            hits += 1;
            hit_spans.push((m.start(), category.to_owned()));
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

    if let Some(re_ing) = &rx.superficial_ing {
        for m in re_ing.find_iter(input).take(4) {
            hits += 1;
            hit_spans.push((m.start(), "Superficial -ing Clause".to_owned()));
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

    if let Some(re_vague) = &rx.vague_attrib {
        for m in re_vague.find_iter(input).take(3) {
            hits += 1;
            hit_spans.push((m.start(), "Vague Attribution".to_owned()));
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

    if let Some(re_triad) = &rx.rule_of_three {
        let triads: Vec<_> = re_triad.find_iter(input).collect();
        if triads.len() >= 2 {
            hits += 1;
            for t in &triads {
                hit_spans.push((t.start(), "Rule of Three".to_owned()));
            }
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

#[allow(clippy::too_many_arguments)]
fn scan_humanizer_patterns(
    input: &str,
    line_starts: &[usize],
    sentence_word_counts: &[usize],
    paragraphs: &[&str],
    burstiness_cv: f64,
    rhythm_oscillation: f64,
    findings: &mut Vec<AiFinding>,
    hit_spans: &mut Vec<(usize, String)>,
) -> u32 {
    let rx = ai_regexes();
    let mut hits = 0u32;

    for re in &rx.contrastive_scan {
        for m in re.find_iter(input).take(4) {
            hits += 1;
            hit_spans.push((m.start(), "Contrastive Cadence".to_owned()));
            findings.push(AiFinding {
                id: String::new(),
                category: "Contrastive Cadence".to_owned(),
                detector: "humanizer".to_owned(),
                pattern: "\"Not just X, it's Y\" structure".to_owned(),
                matched: sanitize_value(m.as_str()),
                suggestion: Some("Rewrite into a direct plain statement".to_owned()),
                auto_cleanable: true,
                risk: Risk::High,
                location: byte_offset_to_location(input, line_starts, m.start()),
                explanation: "One of the strongest tells of AI text (especially after asking an AI to 'humanize' prose). State what something IS directly instead of framing it as a dramatic contrast."
                    .to_owned(),
            });
        }
    }

    for &(phrase, reason, ref re) in &rx.crutches_scan {
        for m in re.find_iter(input).take(3) {
            hits += 1;
            // Point inside the matched phrase (skip leading delimiter whitespace)
            let offset = m
                .as_str()
                .find(|c: char| c.is_ascii_alphabetic())
                .map_or(m.start(), |rel| m.start() + rel);
            hit_spans.push((offset, "Humanizer Crutch".to_owned()));
            findings.push(AiFinding {
                id: String::new(),
                category: "Humanizer Crutch".to_owned(),
                detector: "humanizer".to_owned(),
                pattern: format!("Forced casual hook: \"{phrase}\""),
                matched: sanitize_value(m.as_str()),
                suggestion: Some("Remove conversational crutch".to_owned()),
                auto_cleanable: true,
                risk: Risk::High,
                location: byte_offset_to_location(input, line_starts, offset),
                explanation: reason.to_owned(),
            });
        }
    }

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

    let lower = input.to_ascii_lowercase();
    let tokens: HashSet<&str> = lower
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|t| t.len() >= 4)
        .collect();
    let synonym_clusters: &[(&str, &[&str])] = &[
        (
            "Tech/tool cycling",
            &[
                "platform",
                "solution",
                "framework",
                "ecosystem",
                "toolkit",
                "infrastructure",
            ],
        ),
        (
            "Progress/journey cycling",
            &[
                "journey",
                "landscape",
                "pathway",
                "trajectory",
                "horizon",
                "evolution",
            ],
        ),
        (
            "Problem/hurdle cycling",
            &[
                "challenge",
                "hurdle",
                "obstacle",
                "bottleneck",
                "pitfall",
                "roadblock",
            ],
        ),
        (
            "Impact/value cycling",
            &[
                "impact",
                "value",
                "potential",
                "advantage",
                "outcome",
                "benefit",
            ],
        ),
    ];
    for &(label, group) in synonym_clusters {
        let found: Vec<&str> = group
            .iter()
            .copied()
            .filter(|w| tokens.contains(w))
            .collect();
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
    hit_spans: &mut Vec<(usize, String)>,
) -> (u32, f64) {
    let mut hits = 0u32;

    let em_positions: Vec<usize> = input.match_indices('—').map(|(i, _)| i).collect();
    let em_per_100 = if word_count > 0 {
        (em_positions.len() as f64) * 100.0 / (word_count as f64)
    } else {
        0.0
    };
    if em_positions.len() >= 2 && em_per_100 >= 0.85 {
        hits += 1;
        for &pos in &em_positions {
            hit_spans.push((pos, "Em-Dash Overuse".to_owned()));
        }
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

    if let Some(re_bold) = &ai_regexes().bold_lead_scan {
        let matches: Vec<_> = re_bold.find_iter(input).collect();
        if matches.len() >= 2 {
            hits += 1;
            for m in &matches {
                hit_spans.push((m.start(), "Formatting Pattern".to_owned()));
            }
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

    let mut emoji_lines = 0u32;
    let mut first_emoji_off: Option<usize> = None;
    for (idx, line) in input.lines().enumerate() {
        let trimmed = line.trim_start();
        if trimmed.chars().next().is_some_and(is_decor_emoji) {
            emoji_lines += 1;
            if let Some(&off) = line_starts.get(idx) {
                hit_spans.push((off, "Formatting Pattern".to_owned()));
                if first_emoji_off.is_none() {
                    first_emoji_off = Some(off);
                }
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

fn split_sentences_with_spans<'a>(input: &'a str) -> Vec<SentenceSpan<'a>> {
    let mut out = Vec::new();
    let mut start = 0_usize;
    let bytes = input.as_bytes();
    let mut i = 0_usize;

    let push_span = |raw_start: usize, raw_end: usize, list: &mut Vec<SentenceSpan<'a>>| {
        let Some(slice) = input.get(raw_start..raw_end) else {
            return;
        };
        let trimmed_start = slice.len().saturating_sub(slice.trim_start().len());
        let trimmed = slice.trim();
        if trimmed.is_empty() {
            return;
        }
        let words = trimmed.split_whitespace().count();
        if words == 0 {
            return;
        }
        let s_start = raw_start + trimmed_start;
        let s_end = s_start + trimmed.len();
        list.push(SentenceSpan {
            start: s_start,
            end: s_end,
            text: trimmed,
            words,
        });
    };

    while i < bytes.len() {
        let b = bytes.get(i).copied().unwrap_or(0);
        if b == b'.' || b == b'!' || b == b'?' {
            push_span(start, i + 1, &mut out);
            start = i + 1;
        } else if b == b'\n' {
            push_span(start, i, &mut out);
            start = i + 1;
        }
        i += 1;
    }
    push_span(start, bytes.len(), &mut out);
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
        '🚀' | '✨'
            | '💡'
            | '🔥'
            | '📌'
            | '✅'
            | '⚡'
            | '🎯'
            | '🌟'
            | '👉'
            | '🧠'
            | '📈'
            | '🛠'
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
        assert!(
            before.flagged_word_pct >= 50,
            "flagged_word_pct was {}",
            before.flagged_word_pct
        );
        assert!(before.flagged_sentence_pct >= 50);
        assert!(!before.category_counts.is_empty());
        assert!(before
            .sentences
            .iter()
            .any(|s| s.flagged && s.suggested_rewrite.is_some()));
        assert!(before.metrics.hidden_unicode_count >= 1);
        assert!(before.metrics.direct_ai_hit_count >= 4);

        let cleaned = clean_text(sample, &AiCleanOptions::default());
        assert!(!cleaned.cleaned_text.contains('\u{202F}'));
        assert!(!cleaned.cleaned_text.contains("Sure! Here's"));
        assert!(!cleaned.cleaned_text.contains("I hope this helps"));
        assert!(!cleaned
            .cleaned_text
            .to_ascii_lowercase()
            .contains("leverage"));
        assert!(!cleaned.cleaned_text.to_ascii_lowercase().contains("robust"));
        assert!(cleaned.after.ai_score < cleaned.before.ai_score);
        assert!(!cleaned.changes.is_empty());
        assert!(cleaned.diff.iter().any(|d| d.kind == "removed"));
        assert!(cleaned.diff.iter().any(|d| d.kind == "added"));
    }

    #[test]
    fn detects_highly_humanized_ai_text_and_rewrites_contrastive_cadence() {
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
        assert!(report.flagged_sentence_pct >= 50);
        assert!(report
            .findings
            .iter()
            .any(|f| f.category == "Contrastive Cadence"));
        assert!(report
            .findings
            .iter()
            .any(|f| f.category == "Humanizer Crutch"));
        assert!(report
            .findings
            .iter()
            .any(|f| f.category == "Synonym Cycling"));

        let cleaned = clean_text(humanized, &AiCleanOptions::default());
        assert!(!cleaned.cleaned_text.starts_with("Honestly,"));
        assert!(!cleaned
            .cleaned_text
            .to_ascii_lowercase()
            .contains("not just about working harder"));
        assert!(!cleaned
            .cleaned_text
            .to_ascii_lowercase()
            .contains("less about speed and more about"));
        assert!(cleaned.after.humanizer_score < cleaned.before.humanizer_score);
        assert!(
            cleaned
                .changes
                .iter()
                .any(|c| c.category == "Contrastive Cadence"),
            "expected Contrastive Cadence rewrite in {:?}",
            cleaned.changes
        );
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
        assert_eq!(report.flagged_sentence_pct, 0);
        assert_eq!(report.flagged_word_pct, 0);
    }
}
