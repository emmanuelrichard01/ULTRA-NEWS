//! Independent Hierarchical Subjective Logic & Exact Dempster Conflict Calculus (`(b, d, u, K)`).
//!
//! Independently mirrors `backend/core/services/epistemics.py` over the binary frame of
//! discernment `Θ = {Supported, Contradicted}` (prior weight `W = 2.0`, base rate `a0 = 0.5`)
//! so external auditors, newsrooms, and AI agents can recompute `(b, d, u, K)` directly from
//! committed receipt evidence leaves without trusting the Ultra News Python server:
//!
//! 1. **Shafer Discounting**: `α = clamp(α_class * α_cascade * α_org * α_rel, 0.0, 0.95)`.
//! 2. **Intra-group Dependent Fusion (ABF)**: Wire reprints, same-domain feeds, explicit
//!    `independence_group_id` members, and secondary citations pointing to the same origin fuse
//!    via idempotent weighted Averaging Belief Fusion — 50 AP reprints never shrink `u`.
//! 3. **Inter-group Independent Fusion (CBF)**: Independent reporting origins fuse via
//!    order-independent Cumulative Belief Fusion `(b, d, u)`.
//! 4. **Conservative Source-Tier Ceiling**: A single non-primary independent organization cannot
//!    exceed `belief <= 0.55` (`uncertainty >= 0.45`).
//! 5. **Exact Binary-Frame Dempster Conflict Mass `K`**:
//!    `K = clamp(1 - [prod(b_g + u_g) + prod(d_g + u_g) - prod(u_g)], 0.0, 1.0)`
//!    computed without dividing by `1 - K` (immune to Zadeh's paradox).

use crate::verify::VerificationReceipt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

pub const METHODOLOGY_ID: &str = "subjective-logic-abf-cbf-v1";
pub const PRIOR_WEIGHT: f64 = 2.0;
pub const BASE_RATE: f64 = 0.5;
pub const SINGLE_NON_PRIMARY_BELIEF_CEILING: f64 = 0.55;
pub const SINGLE_NON_PRIMARY_UNCERTAINTY_FLOOR: f64 = 0.45;
pub const DEFAULT_RELIABILITY: f64 = 0.85;
pub const MIN_RELIABILITY: f64 = 0.55;
pub const MAX_RELIABILITY: f64 = 1.0;
pub const MAX_EFFECTIVE_ALPHA: f64 = 0.95;
pub const RELIABILITY_SHRINKAGE_TAU: f64 = 20.0;

/// Plain domain record for one evidence item entering Subjective Logic fusion.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EvidenceInput {
    #[serde(default)]
    pub article_id: Option<String>,
    #[serde(default, alias = "publisher_domain")]
    pub domain: String,
    #[serde(default, alias = "outlet")]
    pub outlet_name: String,
    #[serde(default)]
    pub parent_organization: String,
    #[serde(default = "default_source_role")]
    pub source_role: String,
    #[serde(default = "default_source_type")]
    pub source_type: String,
    #[serde(default = "default_evidence_class")]
    pub evidence_class: String,
    #[serde(default = "default_stance")]
    pub stance: String,
    #[serde(default)]
    pub cascade_role: String,
    #[serde(default)]
    pub independence_group_id: String,
    #[serde(default)]
    pub wire_credit: String,
    #[serde(default)]
    pub is_syndicated: bool,
    #[serde(default)]
    pub is_retracted: bool,
    #[serde(default, alias = "cascade_parent_id")]
    pub parent_article_id: Option<String>,
    #[serde(default)]
    pub external_parent_id: String,
    #[serde(default)]
    pub reliability: Option<f64>,
    #[serde(default)]
    pub corroborated_count: Option<u64>,
    #[serde(default)]
    pub total_count: Option<u64>,
}

fn default_source_role() -> String {
    "major_newsroom".to_string()
}

fn default_source_type() -> String {
    "news".to_string()
}

fn default_evidence_class() -> String {
    "secondary_reporting".to_string()
}

fn default_stance() -> String {
    "supports".to_string()
}

impl Default for EvidenceInput {
    fn default() -> Self {
        Self {
            article_id: None,
            domain: String::new(),
            outlet_name: String::new(),
            parent_organization: String::new(),
            source_role: default_source_role(),
            source_type: default_source_type(),
            evidence_class: default_evidence_class(),
            stance: default_stance(),
            cascade_role: String::new(),
            independence_group_id: String::new(),
            wire_credit: String::new(),
            is_syndicated: false,
            is_retracted: false,
            parent_article_id: None,
            external_parent_id: String::new(),
            reliability: None,
            corroborated_count: None,
            total_count: None,
        }
    }
}

/// Per-origin-group contribution summary emitted alongside the fused opinion.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OriginContribution {
    pub group_id: String,
    pub domain: String,
    pub outlet_name: String,
    pub source_role: String,
    pub cascade_role: String,
    pub alpha: f64,
    pub belief: f64,
    pub disbelief: f64,
    pub uncertainty: f64,
}

/// Fused Hierarchical Subjective Logic epistemic state `(b, d, u, K)`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EpistemicOpinion {
    pub belief: f64,
    pub disbelief: f64,
    pub uncertainty: f64,
    pub conflict_k: f64,
    pub effective_origins: f64,
    pub projected_probability: f64,
    pub label: String,
    pub methodology: String,
    pub origin_contributions: Vec<OriginContribution>,
}

/// Declared epistemic fields extracted from `receipt.payload.epistemic`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DeclaredEpistemic {
    pub belief: f64,
    pub disbelief: f64,
    pub uncertainty: f64,
    pub conflict_k: f64,
    pub effective_origins: Option<f64>,
    pub projected_probability: Option<f64>,
    pub label: Option<String>,
}

/// Result of independently auditing a receipt's `payload.epistemic` against its committed leaves.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EpistemicAuditReport {
    pub declared_present: bool,
    pub declared_invariants_valid: bool,
    pub evidence_leaves_found: usize,
    pub recomputed: Option<EpistemicOpinion>,
    pub declared: Option<DeclaredEpistemic>,
    pub matches_declared: Option<bool>,
    pub max_delta: Option<f64>,
    pub tolerance: f64,
    pub errors: Vec<String>,
    pub notes: Vec<String>,
}

/// Canonical ASCII-folded key for comparing parent media organizations.
///
/// Folds precomposed Latin diacritics and drops combining marks so `"Condé Nast"`
/// and `"Conde Nast"` normalize identically to `"conde nast"`, matching Python's
/// `unicodedata.normalize("NFKD", ...).encode("ascii", "ignore")`.
pub fn normalize_parent_org(name: &str) -> String {
    let mut folded = String::with_capacity(name.len());
    for ch in name.chars() {
        if let Some(ascii) = fold_latin_to_ascii(ch) {
            folded.push(ascii);
        } else if ('\u{0300}'..='\u{036F}').contains(&ch) {
            // Skip combining diacritical marks (NFD/NFKD decomposed form).
        } else if ch.is_ascii() {
            folded.push(ch);
        }
    }
    normalize_alnum_sep(&folded, ' ')
}

fn fold_latin_to_ascii(ch: char) -> Option<char> {
    match ch {
        'À' | 'Á' | 'Â' | 'Ã' | 'Ä' | 'Å' | 'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' | 'Ā' | 'ā'
        | 'Ă' | 'ă' | 'Ą' | 'ą' => Some('a'),
        'Ç' | 'ç' | 'Ć' | 'ć' | 'Ĉ' | 'ĉ' | 'Ċ' | 'ċ' | 'Č' | 'č' => Some('c'),
        'Ď' | 'ď' => Some('d'),
        'È' | 'É' | 'Ê' | 'Ë' | 'è' | 'é' | 'ê' | 'ë' | 'Ē' | 'ē' | 'Ĕ' | 'ĕ' | 'Ė' | 'ė'
        | 'Ę' | 'ę' | 'Ě' | 'ě' => Some('e'),
        'Ĝ' | 'ĝ' | 'Ğ' | 'ğ' | 'Ġ' | 'ġ' | 'Ģ' | 'ģ' => Some('g'),
        'Ĥ' | 'ĥ' => Some('h'),
        'Ì' | 'Í' | 'Î' | 'Ï' | 'ì' | 'í' | 'î' | 'ï' | 'Ĩ' | 'ĩ' | 'Ī' | 'ī' | 'Ĭ' | 'ĭ'
        | 'Į' | 'į' | 'İ' => Some('i'),
        'Ĵ' | 'ĵ' => Some('j'),
        'Ķ' | 'ķ' => Some('k'),
        'Ĺ' | 'ĺ' | 'Ļ' | 'ļ' | 'Ľ' | 'ľ' => Some('l'),
        'Ñ' | 'ñ' | 'Ń' | 'ń' | 'Ņ' | 'ņ' | 'Ň' | 'ň' => Some('n'),
        'Ò' | 'Ó' | 'Ô' | 'Õ' | 'Ö' | 'ò' | 'ó' | 'ô' | 'õ' | 'ö' | 'Ō' | 'ō' | 'Ŏ' | 'ŏ'
        | 'Ő' | 'ő' => Some('o'),
        'Ŕ' | 'ŕ' | 'Ŗ' | 'ŗ' | 'Ř' | 'ř' => Some('r'),
        'Ś' | 'ś' | 'Ŝ' | 'ŝ' | 'Ş' | 'ş' | 'Š' | 'š' => Some('s'),
        'Ţ' | 'ţ' | 'Ť' | 'ť' => Some('t'),
        'Ù' | 'Ú' | 'Û' | 'Ü' | 'ù' | 'ú' | 'û' | 'ü' | 'Ũ' | 'ũ' | 'Ū' | 'ū' | 'Ŭ' | 'ŭ'
        | 'Ů' | 'ů' | 'Ű' | 'ű' | 'Ų' | 'ų' => Some('u'),
        'Ŵ' | 'ŵ' => Some('w'),
        'Ý' | 'ý' | 'ÿ' | 'Ÿ' | 'Ŷ' | 'ŷ' => Some('y'),
        'Ź' | 'ź' | 'Ż' | 'ż' | 'Ž' | 'ž' => Some('z'),
        _ => None,
    }
}

fn slugify(value: &str) -> String {
    normalize_alnum_sep(value, '-')
}

fn normalize_alnum_sep(value: &str, sep: char) -> String {
    let mut out = String::with_capacity(value.len());
    let mut prev_sep = true;
    for ch in value.chars() {
        let lower = ch.to_ascii_lowercase();
        if lower.is_ascii_alphanumeric() {
            out.push(lower);
            prev_sep = false;
        } else if !prev_sep {
            out.push(sep);
            prev_sep = true;
        }
    }
    while out.ends_with(sep) {
        out.pop();
    }
    out
}

/// Empirical-Bayes shrunken reliability clamped to `[0.55, 1.0]` (default `0.85`).
pub fn compute_empirical_bayes_reliability(
    reliability: Option<f64>,
    corroborated_count: Option<u64>,
    total_count: Option<u64>,
) -> f64 {
    if let Some(val) = reliability {
        if !val.is_finite() {
            return DEFAULT_RELIABILITY;
        }
        return val.clamp(MIN_RELIABILITY, MAX_RELIABILITY);
    }
    if let (Some(corr), Some(total)) = (corroborated_count, total_count) {
        if total > 0 {
            let c = corr as f64;
            let n = (total as f64).max(c);
            let shrunk = (c + RELIABILITY_SHRINKAGE_TAU * DEFAULT_RELIABILITY)
                / (n + RELIABILITY_SHRINKAGE_TAU);
            return shrunk.clamp(MIN_RELIABILITY, MAX_RELIABILITY);
        }
    }
    DEFAULT_RELIABILITY
}

fn alpha_class_lookup(evidence_class: &str) -> Option<f64> {
    match evidence_class {
        "primary" | "primary_document" | "primary_institution" => Some(0.90),
        "firsthand" | "firsthand_reporting" => Some(0.85),
        "secondary" | "secondary_reporting" | "wire_reprint" => Some(0.65),
        "official_statement" | "attributes" | "expert_analysis" => Some(0.32),
        "cited_pickup" => Some(0.25),
        _ => None,
    }
}

fn alpha_cascade_lookup(cascade_role: &str) -> Option<f64> {
    match cascade_role {
        "primary_origin" | "true_origin" | "independent_corroborator" => Some(1.0),
        "secondary_citation" => Some(0.20),
        "syndicated_wire_copy" | "retracted" => Some(0.0),
        _ => None,
    }
}

fn is_root_cascade_role(cascade_role: &str) -> bool {
    matches!(
        cascade_role,
        "primary_origin" | "true_origin" | "independent_corroborator"
    )
}

fn resolve_cascade_role(item: &NormalizedInput) -> String {
    if item.is_retracted || item.cascade_role == "retracted" {
        return "retracted".to_string();
    }
    if alpha_cascade_lookup(&item.cascade_role).is_some() {
        return item.cascade_role.clone();
    }
    if item.is_syndicated || item.evidence_class == "wire_reprint" {
        return "syndicated_wire_copy".to_string();
    }
    if item.source_role == "primary_institution" || item.source_type == "primary" {
        return "primary_origin".to_string();
    }
    "independent_corroborator".to_string()
}

fn resolve_alpha_class(item: &NormalizedInput) -> f64 {
    if item.stance == "attributes" {
        return 0.32;
    }
    if let Some(val) = alpha_class_lookup(&item.evidence_class) {
        return val;
    }
    if item.source_role == "primary_institution" || item.source_type == "primary" {
        return 0.90;
    }
    0.65
}

struct NormalizedInput {
    article_id: Option<String>,
    domain: String,
    outlet_name: String,
    parent_organization: String,
    source_role: String,
    source_type: String,
    evidence_class: String,
    stance: String,
    cascade_role: String,
    independence_group_id: String,
    wire_credit: String,
    is_syndicated: bool,
    is_retracted: bool,
    parent_article_id: Option<String>,
    external_parent_id: String,
    reliability: Option<f64>,
    corroborated_count: Option<u64>,
    total_count: Option<u64>,
}

impl NormalizedInput {
    fn from_input(raw: &EvidenceInput) -> Self {
        let domain = raw.domain.trim().to_ascii_lowercase();
        let outlet_name = {
            let trimmed = raw.outlet_name.trim();
            if !trimmed.is_empty() {
                trimmed.to_string()
            } else if !domain.is_empty() {
                domain.clone()
            } else {
                "Unknown".to_string()
            }
        };
        let source_role = {
            let s = raw.source_role.trim().to_ascii_lowercase();
            if s.is_empty() {
                "major_newsroom".to_string()
            } else {
                s
            }
        };
        let source_type = {
            let s = raw.source_type.trim().to_ascii_lowercase();
            if s.is_empty() {
                "news".to_string()
            } else {
                s
            }
        };
        let evidence_class = {
            let s = raw.evidence_class.trim().to_ascii_lowercase();
            if s.is_empty() {
                "secondary_reporting".to_string()
            } else {
                s
            }
        };
        let stance = {
            let s = raw.stance.trim().to_ascii_lowercase();
            if s.is_empty() {
                "supports".to_string()
            } else {
                s
            }
        };
        Self {
            article_id: raw
                .article_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string),
            domain,
            outlet_name,
            parent_organization: raw.parent_organization.trim().to_string(),
            source_role,
            source_type,
            evidence_class,
            stance,
            cascade_role: raw.cascade_role.trim().to_ascii_lowercase(),
            independence_group_id: raw.independence_group_id.trim().to_string(),
            wire_credit: raw.wire_credit.trim().to_string(),
            is_syndicated: raw.is_syndicated,
            is_retracted: raw.is_retracted,
            parent_article_id: raw
                .parent_article_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string),
            external_parent_id: raw.external_parent_id.trim().to_string(),
            reliability: raw.reliability,
            corroborated_count: raw.corroborated_count,
            total_count: raw.total_count,
        }
    }
}

fn build_parent_chain_roots(items: &[NormalizedInput]) -> HashMap<String, String> {
    let mut by_id: HashMap<&str, &NormalizedInput> = HashMap::new();
    for item in items {
        if let Some(id) = item.article_id.as_deref() {
            by_id.insert(id, item);
        }
    }

    let mut roots = HashMap::with_capacity(by_id.len());
    for &art_key in by_id.keys() {
        let mut seen = HashSet::new();
        let mut curr = art_key;
        while let Some(item) = by_id.get(curr) {
            if !seen.insert(curr) {
                break;
            }
            match item.parent_article_id.as_deref() {
                Some(parent) if by_id.contains_key(parent) => curr = parent,
                _ => break,
            }
        }
        let root_item = by_id[curr];
        let group_key = if !root_item.independence_group_id.is_empty() {
            root_item.independence_group_id.clone()
        } else if !root_item.wire_credit.is_empty() {
            let slug = slugify(&root_item.wire_credit);
            if !slug.is_empty() {
                format!("wire:{slug}")
            } else if !root_item.domain.is_empty() {
                format!("pub:{}", root_item.domain)
            } else {
                format!("art:{curr}")
            }
        } else if !root_item.domain.is_empty() {
            format!("pub:{}", root_item.domain)
        } else {
            format!("art:{curr}")
        };
        roots.insert(art_key.to_string(), group_key);
    }
    roots
}

fn resolve_exact_group_id(
    item: &NormalizedInput,
    parent_chain_roots: &HashMap<String, String>,
    idx: usize,
) -> String {
    if !item.independence_group_id.is_empty() {
        return item.independence_group_id.clone();
    }
    if let Some(parent_id) = item.parent_article_id.as_deref() {
        if let Some(root_key) = parent_chain_roots.get(parent_id) {
            return root_key.clone();
        }
    }
    if !item.external_parent_id.is_empty() {
        return format!("ext-group:{}", item.external_parent_id);
    }
    if !item.wire_credit.is_empty() {
        let slug = slugify(&item.wire_credit);
        if !slug.is_empty() {
            return format!("wire:{slug}");
        }
    }
    if !item.domain.is_empty() {
        return format!("pub:{}", item.domain);
    }
    if !item.outlet_name.is_empty() {
        let slug = slugify(&item.outlet_name);
        if !slug.is_empty() {
            return format!("outlet:{slug}");
        }
        return format!("outlet:{idx}");
    }
    format!("anon:{idx}")
}

/// Round to 4 decimal places using exact IEEE 754 binary-to-decimal rounding
/// (matching CPython's `round(x, 4)` without `* 10_000.0` ULP rounding drift).
fn round4(val: f64) -> f64 {
    if !val.is_finite() || val == 0.0 {
        return 0.0;
    }
    let res = format!("{val:.4}").parse::<f64>().unwrap_or(0.0);
    if res == 0.0 {
        0.0
    } else {
        res
    }
}

/// Round `(b, d, u)` to 4 decimals while preserving exact `b + d + u == 1.0`.
fn round_opinion_triplet(b: f64, d: f64, u: f64) -> (f64, f64, f64) {
    let _ = u;
    let b_clamped = b.clamp(0.0, 1.0);
    let d_clamped = d.clamp(0.0, 1.0);
    let mut b_r = round4(b_clamped);
    let mut d_r = round4(d_clamped);
    if b_r + d_r > 1.0 {
        let scale = 1.0 / (b_r + d_r);
        b_r = round4(b_r * scale);
        d_r = round4(1.0 - b_r);
    }
    let u_r = round4((1.0 - b_r - d_r).max(0.0));
    (b_r, d_r, u_r)
}

fn select_epistemic_label(
    belief: f64,
    disbelief: f64,
    conflict_k: f64,
    effective_origins: f64,
    has_primary_origin: bool,
    has_active_evidence: bool,
) -> &'static str {
    if !has_active_evidence {
        return "Unobserved on wire";
    }
    if conflict_k >= 0.12 {
        if belief >= 0.55 && effective_origins >= 2.5 && belief >= 2.0 * disbelief {
            return "Corroborated with active dispute";
        }
        return "Contested across independent desks";
    }
    if disbelief > belief && disbelief >= 0.25 {
        return "Contested across independent desks";
    }
    if belief >= 0.68 && effective_origins >= 2.6 {
        return "Strong independent corroboration";
    }
    if has_primary_origin && effective_origins >= 2.0 && belief >= 0.68 {
        return "Strong independent corroboration";
    }
    if effective_origins >= 1.5 || (has_primary_origin && belief >= 0.55) {
        return "Developing — partial corroboration";
    }
    "Single-source — high remaining uncertainty"
}

/// Fuse evidence items using Hierarchical Subjective Logic (ABF + CBF) and exact
/// binary-frame Dempster Conflict Mass `K` with default parameters (`W = 2.0`, `a0 = 0.5`).
pub fn compute_epistemic_opinion(evidence_items: &[EvidenceInput]) -> EpistemicOpinion {
    compute_epistemic_opinion_with_params(evidence_items, PRIOR_WEIGHT, BASE_RATE)
}

/// Fuse evidence items with explicit prior weight `W` and base rate `a0`.
pub fn compute_epistemic_opinion_with_params(
    evidence_items: &[EvidenceInput],
    prior_weight: f64,
    base_rate: f64,
) -> EpistemicOpinion {
    let w_prior = if prior_weight.is_finite() {
        prior_weight.max(0.1)
    } else {
        PRIOR_WEIGHT
    };
    let a0 = if base_rate.is_finite() {
        base_rate.clamp(0.0, 1.0)
    } else {
        BASE_RATE
    };

    if evidence_items.is_empty() {
        return EpistemicOpinion {
            belief: 0.0,
            disbelief: 0.0,
            uncertainty: 1.0,
            conflict_k: 0.0,
            effective_origins: 0.0,
            projected_probability: round4(a0),
            label: "Unobserved on wire".to_string(),
            methodology: METHODOLOGY_ID.to_string(),
            origin_contributions: Vec::new(),
        };
    }

    let normalized: Vec<NormalizedInput> =
        evidence_items.iter().map(NormalizedInput::from_input).collect();
    let parent_roots = build_parent_chain_roots(&normalized);

    // 1. Partition items into exact reporting-origin groups preserving insertion order.
    let mut grouped: HashMap<String, Vec<(usize, String)>> = HashMap::new();
    let mut group_order: Vec<String> = Vec::new();
    for (idx, item) in normalized.iter().enumerate() {
        let c_role = resolve_cascade_role(item);
        let gid = resolve_exact_group_id(item, &parent_roots, idx);
        if !grouped.contains_key(&gid) {
            group_order.push(gid.clone());
        }
        grouped.entry(gid).or_default().push((idx, c_role));
    }

    // 2. Assign parent_organization sibling discount alpha_org across active groups.
    let mut org_rank_counter: HashMap<String, u32> = HashMap::new();
    let mut group_alpha_org: HashMap<String, f64> = HashMap::with_capacity(group_order.len());
    let mut group_parent_org_key: HashMap<String, String> = HashMap::with_capacity(group_order.len());

    for gid in &group_order {
        let entries = &grouped[gid];
        let mut norm_org = String::new();
        for (idx, _) in entries {
            let cand = normalize_parent_org(&normalized[*idx].parent_organization);
            if !cand.is_empty() {
                norm_org = cand;
                break;
            }
        }
        group_parent_org_key.insert(gid.clone(), norm_org.clone());

        if norm_org.is_empty() {
            group_alpha_org.insert(gid.clone(), 1.0);
        } else {
            let has_active = entries.iter().any(|(idx, role)| {
                alpha_cascade_lookup(role).unwrap_or(1.0) > 0.0
                    && matches!(
                        normalized[*idx].stance.as_str(),
                        "supports" | "contradicts" | "attributes"
                    )
            });
            if has_active {
                let rank = org_rank_counter.entry(norm_org).or_insert(0);
                *rank += 1;
                let k = *rank;
                let alpha_org = if k == 1 {
                    1.0
                } else {
                    0.25 / 2.0_f64.powi((k - 2) as i32)
                };
                group_alpha_org.insert(gid.clone(), alpha_org);
            } else {
                group_alpha_org.insert(gid.clone(), 1.0);
            }
        }
    }

    // 3. Intra-group Averaging Belief Fusion (ABF) per exact-origin group.
    struct ItemRec<'a> {
        item: &'a NormalizedInput,
        cascade_role: &'a str,
        alpha: f64,
        alpha_class: f64,
        alpha_cascade: f64,
        r: f64,
        s: f64,
        is_primary: bool,
        active: bool,
    }

    struct ActiveGroup {
        bar_r: f64,
        bar_s: f64,
        b: f64,
        d: f64,
        u: f64,
        effective_origin: f64,
    }

    let mut active_groups: Vec<ActiveGroup> = Vec::new();
    let mut origin_contributions: Vec<OriginContribution> = Vec::with_capacity(group_order.len());
    let mut distinct_independent_orgs: HashSet<String> = HashSet::new();
    let mut has_primary_origin = false;

    for gid in &group_order {
        let entries = &grouped[gid];
        let a_org = group_alpha_org[gid];
        let norm_org = &group_parent_org_key[gid];

        let mut item_records: Vec<ItemRec<'_>> = Vec::with_capacity(entries.len());
        for (idx, c_role) in entries {
            let it = &normalized[*idx];
            let a_class = resolve_alpha_class(it);
            let a_cascade = alpha_cascade_lookup(c_role).unwrap_or(1.0);
            let a_rel = compute_empirical_bayes_reliability(
                it.reliability,
                it.corroborated_count,
                it.total_count,
            );
            let alpha = (a_class * a_cascade * a_org * a_rel).clamp(0.0, MAX_EFFECTIVE_ALPHA);

            let (r_i, s_i) = if matches!(it.stance.as_str(), "supports" | "attributes") && alpha > 0.0 {
                let u_i = 1.0 - alpha;
                ((w_prior * alpha) / u_i, 0.0)
            } else if it.stance == "contradicts" && alpha > 0.0 {
                let u_i = 1.0 - alpha;
                (0.0, (w_prior * alpha) / u_i)
            } else {
                (0.0, 0.0)
            };

            let is_primary = (matches!(it.evidence_class.as_str(), "primary" | "primary_document")
                || it.source_role == "primary_institution"
                || c_role == "primary_origin")
                && it.stance != "attributes";

            item_records.push(ItemRec {
                item: it,
                cascade_role: c_role.as_str(),
                alpha,
                alpha_class: a_class,
                alpha_cascade: a_cascade,
                r: r_i,
                s: s_i,
                is_primary,
                active: (r_i + s_i) > 0.0,
            });
        }

        // Representative item: first maximum by (active, alpha_cascade, alpha) — matches Python `max`.
        let mut rep = &item_records[0];
        for rec in &item_records[1..] {
            let better = (rec.active, rec.alpha_cascade, rec.alpha)
                .partial_cmp(&(rep.active, rep.alpha_cascade, rep.alpha))
                == Some(std::cmp::Ordering::Greater);
            if better {
                rep = rec;
            }
        }

        let active_recs: Vec<&ItemRec<'_>> = item_records.iter().filter(|r| r.active).collect();
        if active_recs.is_empty() {
            let (b_r, d_r, u_r) = round_opinion_triplet(0.0, 0.0, 1.0);
            origin_contributions.push(OriginContribution {
                group_id: gid.clone(),
                domain: rep.item.domain.clone(),
                outlet_name: rep.item.outlet_name.clone(),
                source_role: rep.item.source_role.clone(),
                cascade_role: rep.cascade_role.to_string(),
                alpha: round4(rep.alpha),
                belief: b_r,
                disbelief: d_r,
                uncertainty: u_r,
            });
            continue;
        }

        // Keep root observations over same-stance secondary_citation echoes.
        let root_recs: Vec<&ItemRec<'_>> = active_recs
            .iter()
            .copied()
            .filter(|rec| is_root_cascade_role(rec.cascade_role))
            .collect();

        let abf_recs: Vec<&ItemRec<'_>> = if !root_recs.is_empty() {
            let root_supports = root_recs.iter().any(|rec| rec.r > 0.0);
            let root_contradicts = root_recs.iter().any(|rec| rec.s > 0.0);
            let mut chosen = root_recs;
            for &rec in &active_recs {
                if is_root_cascade_role(rec.cascade_role) {
                    continue;
                }
                if (rec.s > 0.0 && !root_contradicts) || (rec.r > 0.0 && !root_supports) {
                    chosen.push(rec);
                }
            }
            chosen
        } else {
            active_recs
        };

        // Weighted Averaging Belief Fusion (idempotent across N identical copies).
        let total_w: f64 = abf_recs.iter().map(|rec| rec.alpha).sum();
        let bar_r: f64 = abf_recs.iter().map(|rec| rec.alpha * rec.r).sum::<f64>() / total_w;
        let bar_s: f64 = abf_recs.iter().map(|rec| rec.alpha * rec.s).sum::<f64>() / total_w;

        let denom_g = bar_r + bar_s + w_prior;
        let b_g = bar_r / denom_g;
        let d_g = bar_s / denom_g;
        let u_g = w_prior / denom_g;

        let group_is_primary = abf_recs.iter().any(|rec| rec.is_primary);
        if group_is_primary {
            has_primary_origin = true;
        }

        let best_tier_factor = abf_recs
            .iter()
            .map(|rec| {
                let tier = if rec.alpha_class <= 0.35 { 0.32 } else { 1.0 };
                tier * rec.alpha_cascade
            })
            .fold(0.0_f64, f64::max);
        let eff_origin_g = best_tier_factor * a_org;

        let org_identity = if !norm_org.is_empty() {
            format!("org:{norm_org}")
        } else {
            format!("grp:{gid}")
        };
        distinct_independent_orgs.insert(org_identity);

        active_groups.push(ActiveGroup {
            bar_r,
            bar_s,
            b: b_g,
            d: d_g,
            u: u_g,
            effective_origin: eff_origin_g,
        });

        let (b_r, d_r, u_r) = round_opinion_triplet(b_g, d_g, u_g);
        origin_contributions.push(OriginContribution {
            group_id: gid.clone(),
            domain: rep.item.domain.clone(),
            outlet_name: rep.item.outlet_name.clone(),
            source_role: rep.item.source_role.clone(),
            cascade_role: rep.cascade_role.to_string(),
            alpha: round4(rep.alpha),
            belief: b_r,
            disbelief: d_r,
            uncertainty: u_r,
        });
    }

    if active_groups.is_empty() {
        return EpistemicOpinion {
            belief: 0.0,
            disbelief: 0.0,
            uncertainty: 1.0,
            conflict_k: 0.0,
            effective_origins: 0.0,
            projected_probability: round4(a0),
            label: "Unobserved on wire".to_string(),
            methodology: METHODOLOGY_ID.to_string(),
            origin_contributions,
        };
    }

    // 4. Inter-group Cumulative Belief Fusion (CBF).
    let total_r: f64 = active_groups.iter().map(|g| g.bar_r).sum();
    let total_s: f64 = active_groups.iter().map(|g| g.bar_s).sum();
    let denom = total_r + total_s + w_prior;
    let mut belief = total_r / denom;
    let mut disbelief = total_s / denom;
    let mut uncertainty = w_prior / denom;
    let effective_origins: f64 = active_groups.iter().map(|g| g.effective_origin).sum();

    // 5. Conservative source-tier ceiling: single non-primary org cannot exceed b <= 0.55.
    if distinct_independent_orgs.len() == 1 && !has_primary_origin {
        let non_uncertain = belief + disbelief;
        if non_uncertain > SINGLE_NON_PRIMARY_BELIEF_CEILING {
            let scale = SINGLE_NON_PRIMARY_BELIEF_CEILING / non_uncertain;
            belief *= scale;
            disbelief *= scale;
            uncertainty = (1.0 - belief - disbelief).max(SINGLE_NON_PRIMARY_UNCERTAINTY_FLOOR);
        }
    }

    // 6. Exact O(|G|) binary-frame Dempster Conflict Mass K via inclusion-exclusion.
    let conflict_k = if active_groups.len() <= 1 {
        0.0
    } else {
        let mut prod_bu = 1.0_f64;
        let mut prod_du = 1.0_f64;
        let mut prod_u = 1.0_f64;
        for g in &active_groups {
            prod_bu *= g.b + g.u;
            prod_du *= g.d + g.u;
            prod_u *= g.u;
        }
        (1.0 - (prod_bu + prod_du - prod_u)).clamp(0.0, 1.0)
    };

    let (b_out, d_out, u_out) = round_opinion_triplet(belief, disbelief, uncertainty);
    let k_out = round4(conflict_k);
    let eff_out = round4(effective_origins);
    let proj_out = round4((b_out + a0 * u_out).clamp(0.0, 1.0));

    let label = select_epistemic_label(
        b_out,
        d_out,
        k_out,
        eff_out,
        has_primary_origin,
        true,
    );

    EpistemicOpinion {
        belief: b_out,
        disbelief: d_out,
        uncertainty: u_out,
        conflict_k: k_out,
        effective_origins: eff_out,
        projected_probability: proj_out,
        label: label.to_string(),
        methodology: METHODOLOGY_ID.to_string(),
        origin_contributions,
    }
}

/// Independently audit a receipt's `payload.epistemic` block by:
/// 1. Checking core Subjective Logic invariants (`0 <= b,d,u,K <= 1`, `b + d + u == 1`,
///    `projected_probability == b + 0.5 * u`).
/// 2. Extracting committed article/evidence leaves and recomputing `(b, d, u, K)` via ABF+CBF.
/// 3. Reporting exact deltas against the receipt's declared `payload.epistemic`.
pub fn audit_receipt_epistemics(
    receipt: &VerificationReceipt,
    tolerance: f64,
) -> EpistemicAuditReport {
    let tol = tolerance.max(0.0);
    let mut errors = Vec::new();
    let mut notes = Vec::new();

    let declared = receipt
        .payload
        .get("epistemic")
        .and_then(parse_declared_epistemic);

    let declared_present = declared.is_some();
    let mut declared_invariants_valid = true;

    if let Some(decl) = &declared {
        for (name, val) in [
            ("belief", decl.belief),
            ("disbelief", decl.disbelief),
            ("uncertainty", decl.uncertainty),
            ("conflict_k", decl.conflict_k),
        ] {
            if !val.is_finite() || !(0.0..=1.0).contains(&val) {
                declared_invariants_valid = false;
                errors.push(format!("declared payload.epistemic.{name} ({val}) out of [0, 1]"));
            }
        }
        let sum = decl.belief + decl.disbelief + decl.uncertainty;
        if (sum - 1.0).abs() > 1e-3 {
            declared_invariants_valid = false;
            errors.push(format!(
                "declared epistemic simplex violation: b + d + u = {sum:.6} (expected 1.0)"
            ));
        }
        if let Some(p) = decl.projected_probability {
            let expected_p = decl.belief + BASE_RATE * decl.uncertainty;
            if !p.is_finite() || (p - expected_p).abs() > 1e-3 {
                declared_invariants_valid = false;
                errors.push(format!(
                    "declared projected_probability ({p:.4}) != b + 0.5*u ({expected_p:.4})"
                ));
            }
        }
        if let Some(ep_leaf) = receipt.leaves.iter().find(|l| l.kind == "epistemic") {
            if let Some(leaf_ep) = parse_declared_epistemic(&ep_leaf.data) {
                let leaf_delta = (decl.belief - leaf_ep.belief)
                    .abs()
                    .max((decl.disbelief - leaf_ep.disbelief).abs())
                    .max((decl.uncertainty - leaf_ep.uncertainty).abs())
                    .max((decl.conflict_k - leaf_ep.conflict_k).abs());
                if leaf_delta > 1e-4 {
                    declared_invariants_valid = false;
                    errors.push(format!(
                        "committed epistemic leaf disagrees with payload.epistemic by {leaf_delta:.4}"
                    ));
                }
            }
        }
    } else {
        notes.push("receipt.payload.epistemic not present or missing numeric (b, d, u, conflict_k)".to_string());
    }

    let extracted = extract_evidence_from_receipt_leaves(receipt);
    let evidence_leaves_found = extracted.len();

    let recomputed = if evidence_leaves_found > 0 {
        Some(compute_epistemic_opinion(&extracted))
    } else {
        notes.push("no article/evidence leaves found in receipt for independent ABF+CBF recomputation".to_string());
        None
    };

    let (matches_declared, max_delta) = match (&declared, &recomputed) {
        (Some(decl), Some(recomp)) => {
            let deltas = [
                ("belief", (decl.belief - recomp.belief).abs()),
                ("disbelief", (decl.disbelief - recomp.disbelief).abs()),
                ("uncertainty", (decl.uncertainty - recomp.uncertainty).abs()),
                ("conflict_k", (decl.conflict_k - recomp.conflict_k).abs()),
            ];
            let mut max_d = deltas.iter().map(|(_, d)| *d).fold(0.0_f64, f64::max);
            if let Some(decl_eff) = decl.effective_origins {
                max_d = max_d.max((decl_eff - recomp.effective_origins).abs());
            }
            let matched = max_d <= tol;
            if !matched {
                for (name, d) in deltas {
                    if d > tol {
                        notes.push(format!(
                            "recomputed {name} differs from declared by {d:.4} (tolerance {tol:.4})"
                        ));
                    }
                }
            }
            (Some(matched), Some(round4(max_d)))
        }
        _ => (None, None),
    };

    EpistemicAuditReport {
        declared_present,
        declared_invariants_valid,
        evidence_leaves_found,
        recomputed,
        declared,
        matches_declared,
        max_delta,
        tolerance: tol,
        errors,
        notes,
    }
}

fn parse_declared_epistemic(val: &Value) -> Option<DeclaredEpistemic> {
    let obj = val.as_object()?;
    let belief = obj.get("belief")?.as_f64()?;
    let disbelief = obj.get("disbelief")?.as_f64()?;
    let uncertainty = obj.get("uncertainty")?.as_f64()?;
    let conflict_k = obj.get("conflict_k")?.as_f64()?;
    Some(DeclaredEpistemic {
        belief,
        disbelief,
        uncertainty,
        conflict_k,
        effective_origins: obj.get("effective_origins").and_then(Value::as_f64),
        projected_probability: obj.get("projected_probability").and_then(Value::as_f64),
        label: obj
            .get("label")
            .and_then(Value::as_str)
            .map(ToString::to_string),
    })
}

/// Extract [`EvidenceInput`] entries from committed receipt leaves (`kind == "article"` or `"evidence"`).
pub fn extract_evidence_from_receipt_leaves(receipt: &VerificationReceipt) -> Vec<EvidenceInput> {
    let mut items = Vec::new();
    for leaf in &receipt.leaves {
        if !matches!(leaf.kind.as_str(), "article" | "evidence") {
            continue;
        }
        let Some(obj) = leaf.data.as_object() else {
            continue;
        };

        let str_field = |keys: &[&str]| -> String {
            for k in keys {
                if let Some(s) = obj.get(*k).and_then(Value::as_str) {
                    let trimmed = s.trim();
                    if !trimmed.is_empty() {
                        return trimmed.to_string();
                    }
                }
            }
            String::new()
        };

        let id_field = |keys: &[&str]| -> Option<String> {
            for k in keys {
                if let Some(v) = obj.get(*k) {
                    match v {
                        Value::String(s) if !s.trim().is_empty() => return Some(s.trim().to_string()),
                        Value::Number(n) => return Some(n.to_string()),
                        _ => {}
                    }
                }
            }
            None
        };

        let article_id = id_field(&["article_id", "id"]).or_else(|| {
            leaf.id.as_ref().and_then(|v| match v {
                Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
                Value::Number(n) => Some(n.to_string()),
                _ => None,
            })
        });

        let domain = str_field(&["publisher_domain", "domain"]);
        let outlet_name = str_field(&["outlet_name", "outlet", "source_name"]);
        let parent_organization = str_field(&["parent_organization"]);
        let source_role = {
            let s = str_field(&["source_role"]);
            if s.is_empty() {
                "major_newsroom".to_string()
            } else {
                s
            }
        };
        let source_type = {
            let s = str_field(&["source_type"]);
            if s.is_empty() {
                "news".to_string()
            } else {
                s
            }
        };
        let evidence_class = {
            let s = str_field(&["evidence_class"]);
            if s.is_empty() {
                "secondary_reporting".to_string()
            } else {
                s
            }
        };
        let stance = {
            let s = str_field(&["stance"]);
            if s.is_empty() {
                "supports".to_string()
            } else {
                s
            }
        };
        let cascade_role = str_field(&["cascade_role"]);
        let independence_group_id = str_field(&["independence_group_id"]);
        let wire_credit = str_field(&["wire_credit"]);
        let is_syndicated = obj
            .get("is_syndicated")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let is_retracted = obj
            .get("is_retracted")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let parent_article_id = id_field(&["parent_article_id", "cascade_parent_id"]);
        let external_parent_id = str_field(&["external_parent_id"]);
        let reliability = obj.get("reliability").and_then(Value::as_f64);
        let corroborated_count = obj.get("corroborated_count").and_then(Value::as_u64);
        let total_count = obj.get("total_count").and_then(Value::as_u64);

        items.push(EvidenceInput {
            article_id,
            domain,
            outlet_name,
            parent_organization,
            source_role,
            source_type,
            evidence_class,
            stance,
            cascade_role,
            independence_group_id,
            wire_credit,
            is_syndicated,
            is_retracted,
            parent_article_id,
            external_parent_id,
            reliability,
            corroborated_count,
            total_count,
        });
    }
    items
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn abf_is_strictly_idempotent_across_50_wire_reprints() {
        let single_ap = vec![EvidenceInput {
            domain: "apnews.com".to_string(),
            outlet_name: "AP News".to_string(),
            source_role: "wire_service".to_string(),
            evidence_class: "firsthand_reporting".to_string(),
            stance: "supports".to_string(),
            cascade_role: "true_origin".to_string(),
            wire_credit: "Associated Press".to_string(),
            ..Default::default()
        }];
        let mut fifty_reprints = single_ap.clone();
        for i in 0..50 {
            fifty_reprints.push(EvidenceInput {
                domain: format!("localpaper{i}.com"),
                outlet_name: format!("Local Paper {i}"),
                evidence_class: "wire_reprint".to_string(),
                stance: "supports".to_string(),
                cascade_role: "syndicated_wire_copy".to_string(),
                wire_credit: "Associated Press".to_string(),
                is_syndicated: true,
                ..Default::default()
            });
        }

        let op1 = compute_epistemic_opinion(&single_ap);
        let op51 = compute_epistemic_opinion(&fifty_reprints);
        assert_eq!(op1.belief, op51.belief);
        assert_eq!(op1.disbelief, op51.disbelief);
        assert_eq!(op1.uncertainty, op51.uncertainty);
        assert_eq!(op1.conflict_k, op51.conflict_k);
        assert_eq!(op1.effective_origins, op51.effective_origins);
    }

    #[test]
    fn single_non_primary_source_respects_055_ceiling() {
        let single = vec![EvidenceInput {
            domain: "nytimes.com".to_string(),
            outlet_name: "NYT".to_string(),
            source_role: "major_newsroom".to_string(),
            evidence_class: "firsthand_reporting".to_string(),
            stance: "supports".to_string(),
            cascade_role: "true_origin".to_string(),
            reliability: Some(1.0),
            ..Default::default()
        }];
        let op = compute_epistemic_opinion(&single);
        assert!(op.belief <= 0.55 + 1e-9, "got belief={}", op.belief);
        assert!(op.uncertainty >= 0.45 - 1e-9, "got uncertainty={}", op.uncertainty);
        assert!((op.belief + op.disbelief + op.uncertainty - 1.0).abs() <= 1e-4);
    }

    #[test]
    fn zadeh_conflict_k_preserved_under_active_contradiction() {
        let inputs = vec![
            EvidenceInput {
                domain: "reuters.com".to_string(),
                outlet_name: "Reuters".to_string(),
                evidence_class: "firsthand_reporting".to_string(),
                stance: "supports".to_string(),
                ..Default::default()
            },
            EvidenceInput {
                domain: "bbc.co.uk".to_string(),
                outlet_name: "BBC".to_string(),
                evidence_class: "firsthand_reporting".to_string(),
                stance: "contradicts".to_string(),
                ..Default::default()
            },
        ];
        let op = compute_epistemic_opinion(&inputs);
        assert!(op.conflict_k > 0.45, "expected high conflict_k, got {}", op.conflict_k);
        assert_eq!(op.label, "Contested across independent desks");
        assert!((op.belief + op.disbelief + op.uncertainty - 1.0).abs() <= 1e-4);
    }
}
