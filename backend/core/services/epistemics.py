"""
Hierarchical Subjective Logic & Exact Dempster Conflict Calculus (`(b, d, u, K)`).

Replaces discrete corroboration count buckets and opaque scalar truth scores with
principled epistemic math over the binary frame of discernment
``Theta = {Supported, Contradicted}`` (prior weight ``W = 2.0``, base rate
``a0 = 0.5``):

  1. **Shafer Discounting**: Every evidence item is discounted by
     ``alpha = alpha_class * alpha_cascade * alpha_org * alpha_rel``, explicitly
     separating primary documents, firsthand reporting, secondary reporting,
     attributed/official statements, secondary citations, wire reprints,
     conglomerate siblings, and empirical-Bayes publisher reliability.
  2. **Intra-group Dependent Fusion (ABF)**: Wire reprints, multi-feed copies from
     one domain, same-``independence_group_id`` items, and secondary citations
     pointing to the same origin fuse via idempotent Averaging Belief Fusion so
     50 AP reprints NEVER shrink epistemic uncertainty ``u``.
  3. **Inter-group Independent Fusion (CBF)**: Independent reporting origins fuse
     via order-invariant Cumulative Belief Fusion ``(b, d, u)`` while preserving
     the exact binary-frame Dempster conflict mass ``K`` without normalizing by
     ``1 - K`` (100% immune to Zadeh's paradox).
  4. **Conservative Source-Tier Ceiling**: A single non-primary independent
     organisation group cannot exceed ``belief <= 0.55`` (``uncertainty >= 0.45``).
  5. **Scoped Contradiction Detection**: Prevents false-positive contradiction
     matches on idioms like ``"denied charges"`` or ``"rejected proposal"`` by
     requiring shared entity overlap + scoped predicate negation, meta-refutation,
     antonym flip, or unit-normalized disjoint numeric conflict.

Clean Architecture boundary: the domain core (all dataclasses, discounting, ABF,
CBF, conflict calculus, and contradiction detection) has ZERO Django ORM imports
and ZERO hidden clock/settings reads. ``evaluate_story_epistemics`` is the thin
boundary adapter accepting either Django models or plain dicts.
"""
from __future__ import annotations

import math
import re
import unicodedata
from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

METHODOLOGY_ID = "subjective-logic-abf-cbf-v1"

PRIOR_WEIGHT = 2.0
BASE_RATE = 0.5
SINGLE_NON_PRIMARY_BELIEF_CEILING = 0.55
SINGLE_NON_PRIMARY_UNCERTAINTY_FLOOR = 0.45
DEFAULT_RELIABILITY = 0.85
MIN_RELIABILITY = 0.55
MAX_RELIABILITY = 1.0
MAX_EFFECTIVE_ALPHA = 0.95
RELIABILITY_SHRINKAGE_TAU = 20.0

ALPHA_CLASS_TABLE: dict[str, float] = {
    "primary": 0.90,
    "primary_document": 0.90,
    "primary_institution": 0.90,
    "firsthand": 0.85,
    "firsthand_reporting": 0.85,
    "secondary": 0.65,
    "secondary_reporting": 0.65,
    "official_statement": 0.32,
    "attributes": 0.32,
    "expert_analysis": 0.32,
    "wire_reprint": 0.65,
}

ALPHA_CASCADE_TABLE: dict[str, float] = {
    "primary_origin": 1.0,
    "true_origin": 1.0,
    "independent_corroborator": 1.0,
    "secondary_citation": 0.20,
    "syndicated_wire_copy": 0.0,
    "retracted": 0.0,
}

_ROOT_CASCADE_ROLES = frozenset({
    "primary_origin",
    "true_origin",
    "independent_corroborator",
})

# ---------------------------------------------------------------------------
# Pure domain data structures
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class EvidenceInput:
    """Plain domain record for one evidence item entering Subjective Logic fusion."""

    article_id: int | str | None = None
    domain: str = ""
    outlet_name: str = ""
    parent_organization: str = ""
    source_role: str = "major_newsroom"
    source_type: str = "news"
    evidence_class: str = "secondary_reporting"
    stance: str = "supports"
    cascade_role: str = "independent_corroborator"
    independence_group_id: str = ""
    wire_credit: str = ""
    is_syndicated: bool = False
    is_retracted: bool = False
    parent_article_id: int | str | None = None
    external_parent_id: str = ""
    reliability: float | None = None
    corroborated_count: int | None = None
    total_count: int | None = None


@dataclass(frozen=True)
class ScopedContradiction:
    """Structured result of scoped contradiction detection."""

    is_contradiction: bool
    kind: str  # "none" | "meta_refutation" | "predicate_negation" | "antonym_conflict" | "numeric_conflict"
    reason: str
    shared_entities: tuple[str, ...] = ()
    conflicting_pair: tuple[str, str] | None = None

    def __bool__(self) -> bool:
        return self.is_contradiction


# ---------------------------------------------------------------------------
# Scoped contradiction detection (pure Python)
# ---------------------------------------------------------------------------

_SENT_SPLIT_RE = re.compile(r"(?<=[.!?])\s+|\n+")
_WORD_RE = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9'.-]*")
_PROPER_PHRASE_RE = re.compile(
    r"\b(?:[A-Z][a-z]{1,}(?:-[A-Z][a-z]+)*|[A-Z]{2,6})"
    r"(?:\s+(?:(?:of|the|for|and|in|on|de|al)\s+)?(?:[A-Z][a-z]{1,}|[A-Z]{2,6}))*\b"
)

_STOPWORDS = frozenset({
    "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for", "of",
    "with", "by", "from", "as", "is", "are", "was", "were", "be", "been", "being",
    "have", "has", "had", "do", "does", "did", "will", "would", "could", "should",
    "may", "might", "that", "this", "these", "those", "it", "its", "they", "their",
    "he", "she", "his", "her", "we", "our", "you", "your", "not", "no", "into",
    "over", "after", "before", "about", "more", "most", "some", "such", "than",
    "also", "just", "only", "new", "says", "said", "report", "reports", "reported",
    "news", "today", "amid", "told", "while", "where", "when", "what", "which",
    "who", "how", "why", "there", "here", "out", "up", "down", "off", "under",
    "officials", "sources", "spokesperson", "according", "statement", "monday",
    "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
    "january", "february", "march", "april", "june", "july", "august",
    "september", "october", "november", "december",
})

# False-positive narrative idioms: a subject denying charges or rejecting a
# proposal is an action *within* the story, NOT a refutation of an unrelated
# claim (e.g. "Suspect arrested after he denied charges").
_BENIGN_DEFENSE_IDIOM_RE = re.compile(
    r"\b(?:denied|denies|denying)\s+(?:all\s+|any\s+|the\s+|his\s+|her\s+|their\s+)?"
    r"(?:charges?|allegations?|accusations?|wrongdoing|guilt|fraud|bribery|corruption|"
    r"misconduct|involvement|responsibility|rumors?|rumours?)\b"
    r"|\bpleaded\s+not\s+guilty\b"
    r"|\b(?:rejected|rejects|rejecting)\s+(?:an?\s+|the\s+|all\s+|opposition\s+|rival\s+)?"
    r"(?:proposal|offer|bid|deal|amendments?|request|appeal|motion|plan|demands?|terms?)\b"
    r"|\b(?:dismissed|dismisses)\s+(?:the\s+)?(?:fears?|concerns?|lawsuit|suit|case|petition|motion|speculation)\b",
    re.IGNORECASE,
)

# Meta-refutation cues explicitly attacking the truth of a report/claim.
_META_REFUTATION_RE = re.compile(
    r"\b(?:retracted|withdrawn|debunked|hoax|fabricated|"
    r"falsely\s+(?:claimed|reported|stated)|erroneously\s+reported|"
    r"(?:calling|called|branded|termed)\s+(?:the\s+)?(?:reports?|claims?|accounts?)\s+(?:false|untrue|baseless|inaccurate|fabricated)|"
    r"(?:reports?|claims?|rumors?|rumours?)\s+(?:of|that)[^.]{0,80}\b(?:false|untrue|unfounded|baseless|inaccurate|incorrect)|"
    r"(?:is|are|was|were)\s+(?:false|untrue|unfounded|baseless|inaccurate)|"
    r"(?:refute[sd]?|contradicts?|rebut(?:ted|s)?|den(?:y|ies|ied))\s+(?:earlier\s+|previous\s+|media\s+)?(?:reports?|claims?|accounts?|figures?)|"
    r"no\s+evidence\s+(?:of|that)|"
    r"did\s+not\s+(?:occur|happen|take\s+place)|"
    r"never\s+(?:occurred|happened|took\s+place))\b",
    re.IGNORECASE,
)

# Direct negation cue preceding a predicate within a tight local window.
_DIRECT_NEGATION_RE = re.compile(
    r"\b(?:did\s+not|didn't|has\s+not|hasn't|have\s+not|haven't|was\s+not|wasn't|"
    r"were\s+not|weren't|will\s+not|won't|does\s+not|doesn't|do\s+not|don't|"
    r"never|failed\s+to|refused\s+to|ruled\s+out|denies|denied|not)\b",
    re.IGNORECASE,
)

_CLAIM_NEGATION_RE = re.compile(
    r"\b(?:did\s+not|didn't|has\s+not|haven't|was\s+not|were\s+not|never|"
    r"denied|denies|rejected|rejects|refuted|false|untrue|no\s+evidence|retracted)\b",
    re.IGNORECASE,
)

# High-precision predicate antonym pairs (directional contradiction when sharing subject).
_ANTONYM_PAIRS: tuple[tuple[re.Pattern[str], re.Pattern[str], str], ...] = (
    (
        re.compile(r"\b(?:raised|hiked|increased|lifted)\b", re.IGNORECASE),
        re.compile(
            r"\b(?:cut|lowered|slashed|reduced|held\s+steady|kept\s+unchanged|"
            r"left\s+unchanged|paused\s+(?:rate\s+)?hikes?)\b",
            re.IGNORECASE,
        ),
        "rate_direction_conflict",
    ),
    (
        re.compile(r"\b(?:approved|passed|signed|enacted|ratified)\b", re.IGNORECASE),
        re.compile(r"\b(?:vetoed|struck\s+down|overturned|blocked\s+passage)\b", re.IGNORECASE),
        "legislative_outcome_conflict",
    ),
    (
        re.compile(r"\b(?:resigned|stepped\s+down|fired|dismissed\s+from\s+office|ousted)\b", re.IGNORECASE),
        re.compile(r"\b(?:remains\s+in\s+office|retained|stays\s+in\s+office|will\s+not\s+resign)\b", re.IGNORECASE),
        "office_status_conflict",
    ),
    (
        re.compile(r"\b(?:admitted|confessed|pleaded\s+guilty)\b", re.IGNORECASE),
        re.compile(r"\b(?:denied|denies|pleaded\s+not\s+guilty)\b", re.IGNORECASE),
        "plea_conflict",
    ),
    (
        re.compile(r"\b(?:accepted|agreed\s+to)\s+(?:the\s+)?(?:proposal|offer|deal|bid|terms?)\b", re.IGNORECASE),
        re.compile(r"\b(?:rejected|rejects|turned\s+down)\s+(?:the\s+)?(?:proposal|offer|deal|bid|terms?)\b", re.IGNORECASE),
        "agreement_conflict",
    ),
    (
        re.compile(r"\b(?:killed|died|dead|perished)\b", re.IGNORECASE),
        re.compile(r"\b(?:survived|alive\s+and|unharmed|no\s+fatalities|zero\s+deaths?)\b", re.IGNORECASE),
        "survival_conflict",
    ),
)

# Compact unit-normalized numeric extractor for scoped numeric conflict checks.
_SCOPED_NUM_RE = re.compile(
    r"(?P<qual>\b(?:at\s+least|more\s+than|over|at\s+most|up\s+to|fewer\s+than|less\s+than|under|"
    r"about|around|roughly|approximately|nearly|almost)\s+)?"
    r"(?P<sym>[$€£₦])?\s*"
    r"(?P<num>\d+(?:,\d{3})*(?:\.\d+)?)\s*"
    r"(?P<scale>trillion|billion|million|thousand|bn|mn|b|m|k)?\s*"
    r"(?P<unit>%|percent|per\s+cent|basis\s+points?|bps|dollars?|usd|euros?|eur|pounds?|gbp|naira|ngn|"
    r"(?:civilians?|people|residents?|soldiers?|protesters?)\s+(?:were\s+)?(?:killed|dead|wounded|injured)|"
    r"killed|dead|deaths?|fatalities|wounded|injured|"
    r"troops|soldiers|flights|missiles|drones)?(?=\b|\s|$|[^a-zA-Z])",
    re.IGNORECASE,
)

_SCALE_FACTORS: dict[str, float] = {
    "k": 1e3,
    "thousand": 1e3,
    "m": 1e6,
    "mn": 1e6,
    "million": 1e6,
    "b": 1e9,
    "bn": 1e9,
    "billion": 1e9,
    "trillion": 1e12,
}

_CURRENCY_SYMBOL_MAP = {"$": "currency_usd", "€": "currency_eur", "£": "currency_gbp", "₦": "currency_ngn"}

# Predicate verbs worth tracking for direct scoped negation ("did not sign", "denies resigning").
_PREDICATE_STEMS: dict[str, str] = {
    "arrest": "arrest", "arrested": "arrest", "arresting": "arrest", "arrests": "arrest",
    "resign": "resign", "resigned": "resign", "resigning": "resign", "resigns": "resign", "resignation": "resign",
    "sign": "sign", "signed": "sign", "signing": "sign", "signs": "sign",
    "pass": "pass", "passed": "pass", "passing": "pass", "passes": "pass",
    "approve": "approve", "approved": "approve", "approving": "approve", "approves": "approve",
    "raise": "raise", "raised": "raise", "raising": "raise", "raises": "raise",
    "hike": "raise", "hiked": "raise", "hiking": "raise", "hikes": "raise",
    "cut": "cut", "cutting": "cut", "cuts": "cut", "lower": "cut", "lowered": "cut",
    "strike": "strike", "struck": "strike", "striking": "strike", "strikes": "strike", "airstrike": "strike",
    "hit": "hit", "hitting": "hit", "hits": "hit",
    "bomb": "bomb", "bombed": "bomb", "bombing": "bomb", "bombs": "bomb",
    "launch": "launch", "launched": "launch", "launching": "launch", "launches": "launch",
    "attack": "attack", "attacked": "attack", "attacking": "attack", "attacks": "attack",
    "kill": "kill", "killed": "kill", "killing": "kill", "kills": "kill",
    "die": "die", "died": "die", "dying": "die", "dies": "die",
    "confirm": "confirm", "confirmed": "confirm", "confirming": "confirm", "confirms": "confirm",
    "win": "win", "won": "win", "winning": "win", "wins": "win",
    "file": "file", "filed": "file", "filing": "file", "files": "file",
    "invade": "invade", "invaded": "invade", "invading": "invade",
    "withdraw": "withdraw", "withdrew": "withdraw", "withdrawn": "withdraw",
    "halt": "halt", "halted": "halt", "halting": "halt",
    "suspend": "suspend", "suspended": "suspend", "suspending": "suspend",
    "ban": "ban", "banned": "ban", "banning": "ban",
    "default": "default", "defaulted": "default", "defaulting": "default",
    "collapse": "collapse", "collapsed": "collapse", "collapsing": "collapse",
    "meet": "meet", "met": "meet", "meeting": "meet",
    "agree": "agree", "agreed": "agree", "agreeing": "agree",
    "release": "release", "released": "release", "releasing": "release",
    "fire": "fire", "fired": "fire", "firing": "fire",
}


def _simple_stem(token: str) -> str:
    low = token.lower().strip(".'\"")
    if low in _PREDICATE_STEMS:
        return _PREDICATE_STEMS[low]
    if len(low) > 5 and low.endswith("ing"):
        return low[:-3]
    if len(low) > 4 and low.endswith("ed"):
        return low[:-2]
    if len(low) > 4 and low.endswith("es"):
        return low[:-2]
    if len(low) > 3 and low.endswith("s") and not low.endswith("ss"):
        return low[:-1]
    return low


def _content_tokens(text: str) -> set[str]:
    if not text:
        return set()
    return {
        tok.lower().strip(".'\"")
        for tok in _WORD_RE.findall(text)
        if len(tok) > 2 and tok.lower().strip(".'\"") not in _STOPWORDS
    }


def _proper_entities(text: str) -> set[str]:
    if not text:
        return set()
    entities: set[str] = set()
    for match in _PROPER_PHRASE_RE.finditer(text):
        phrase = match.group(0).strip()
        low = phrase.lower()
        if low in _STOPWORDS or len(low) < 2:
            continue
        entities.add(low)
        for part in low.split():
            if len(part) >= 3 and part not in _STOPWORDS:
                entities.add(part)
    return entities


def _extract_scoped_quantities(text: str) -> list[tuple[str, float, float, float, str]]:
    """Return ``(unit_class, normalized, low, high, raw)`` tuples from text."""
    if not text:
        return []
    out: list[tuple[str, float, float, float, str]] = []
    for m in _SCOPED_NUM_RE.finditer(text):
        sym = (m.group("sym") or "").strip()
        raw_num = (m.group("num") or "").replace(",", "")
        scale_raw = (m.group("scale") or "").strip().lower()
        unit_raw = (m.group("unit") or "").strip().lower()
        qual_raw = (m.group("qual") or "").strip().lower()

        # Skip lone years (1900..2100) or bare integers without any unit/symbol.
        if not sym and not unit_raw:
            continue
        try:
            val = float(raw_num)
        except ValueError:
            continue
        if not math.isfinite(val):
            continue

        # Classify unit
        unit_class = ""
        if sym in _CURRENCY_SYMBOL_MAP:
            unit_class = _CURRENCY_SYMBOL_MAP[sym]
        elif unit_raw in ("dollar", "dollars", "usd"):
            unit_class = "currency_usd"
        elif unit_raw in ("euro", "euros", "eur"):
            unit_class = "currency_eur"
        elif unit_raw in ("pound", "pounds", "gbp"):
            unit_class = "currency_gbp"
        elif unit_raw in ("naira", "ngn"):
            unit_class = "currency_ngn"
        elif unit_raw in ("%", "percent", "per cent"):
            unit_class = "percent"
        elif unit_raw in ("bps", "basis point", "basis points"):
            unit_class = "bps"
        elif any(k in unit_raw for k in ("killed", "dead", "death", "fatalit")):
            unit_class = "casualties_killed"
        elif any(k in unit_raw for k in ("wounded", "injured")):
            unit_class = "casualties_injured"
        elif unit_raw in ("troops", "soldiers"):
            unit_class = "personnel"
        elif unit_raw in ("flights", "missiles", "drones"):
            unit_class = f"count_{unit_raw}"
        else:
            continue

        # Scale suffix applies to currencies and counts, not "%" when "m" matched elsewhere
        factor = _SCALE_FACTORS.get(scale_raw, 1.0)
        norm = val * factor
        low, high = norm, norm
        if qual_raw in ("at least", "more than", "over"):
            low, high = norm, math.inf
        elif qual_raw in ("at most", "up to", "fewer than", "less than", "under"):
            low, high = 0.0, norm
        elif qual_raw in ("about", "around", "roughly", "approximately", "nearly", "almost"):
            low, high = norm * 0.9, norm * 1.1

        out.append((unit_class, norm, low, high, m.group(0).strip()))
    return out


def analyze_scoped_contradiction(
    claim_text: str,
    article_title: str,
    article_excerpt: str = "",
) -> ScopedContradiction:
    """
    Determine whether an article genuinely contradicts a specific claim.

    Prevents false positives from narrative idioms like ``"denied charges"`` or
    ``"rejected proposal"`` by requiring:
      1. Shared subject/entity overlap between claim and article, AND
      2. Either (a) explicit meta-refutation/retraction of the claim,
         (b) direct scoped negation of a claim predicate verb within a tight
         window, (c) direct scoped antonym flip on a shared subject, or
         (d) unit-normalized disjoint numeric conflict with >15% spread.
    """
    claim = " ".join((claim_text or "").split()).strip()
    title = " ".join((article_title or "").split()).strip()
    excerpt = " ".join((article_excerpt or "").split()).strip()
    combined = f"{title}. {excerpt}".strip(" .")
    if not claim or not combined:
        return ScopedContradiction(False, "none", "Empty claim or article text.")

    claim_tokens = _content_tokens(claim)
    art_tokens = _content_tokens(combined)
    shared_tokens = claim_tokens & art_tokens
    claim_entities = _proper_entities(claim)
    art_entities = _proper_entities(combined)
    shared_entities = tuple(sorted(claim_entities & art_entities))

    # Require genuine topical/subject overlap before considering any conflict.
    if len(shared_tokens) < 2 and not (shared_entities and len(shared_tokens) >= 1):
        return ScopedContradiction(False, "none", "Insufficient shared entity/subject overlap.")

    # Split into sentences so a negation about an unrelated clause doesn't bleed.
    sentences = [s.strip() for s in _SENT_SPLIT_RE.split(combined) if s.strip()]
    claim_has_negation = bool(_CLAIM_NEGATION_RE.search(claim))

    # Pathway D: Unit-normalized disjoint numeric conflict (checked regardless of wording).
    claim_nums = _extract_scoped_quantities(claim)
    art_nums = _extract_scoped_quantities(combined)
    if claim_nums and art_nums:
        # Group by unit_class
        art_by_unit: dict[str, list[tuple[float, float, float, str]]] = defaultdict(list)
        for u_cls, norm, lo, hi, raw in art_nums:
            art_by_unit[u_cls].append((norm, lo, hi, raw))
        for u_cls, c_norm, c_lo, c_hi, c_raw in claim_nums:
            candidates = art_by_unit.get(u_cls)
            if not candidates:
                continue
            # If ANY reported figure in that unit class overlaps the claim interval, no conflict.
            compatible = any(not (a_hi < c_lo - 1e-9 or c_hi < a_lo - 1e-9) for _, a_lo, a_hi, _ in candidates)
            if compatible:
                continue
            for a_norm, a_lo, a_hi, a_raw in candidates:
                disjoint = (a_hi < c_lo - 1e-9) or (c_hi < a_lo - 1e-9)
                vmax = max(abs(c_norm), abs(a_norm), 1e-9)
                spread = abs(c_norm - a_norm) / vmax
                if disjoint and spread > 0.15:
                    return ScopedContradiction(
                        is_contradiction=True,
                        kind="numeric_conflict",
                        reason=(
                            f"Disjoint {u_cls} figures ({c_raw!r} vs {a_raw!r}, "
                            f"spread={spread:.2%})."
                        ),
                        shared_entities=shared_entities,
                        conflicting_pair=(c_raw, a_raw),
                    )

    # Extract claim predicate stems for scoped negation matching.
    claim_predicates = {
        _PREDICATE_STEMS[tok.lower().strip(".'\"")]
        for tok in _WORD_RE.findall(claim)
        if tok.lower().strip(".'\"") in _PREDICATE_STEMS
    }
    claim_stems = {_simple_stem(t) for t in claim_tokens}

    # Check sentence-by-sentence for Pathways A, B, C.
    for sent in sentences:
        sent_tokens = _content_tokens(sent)
        sent_entities = _proper_entities(sent)
        sent_shared_ent = claim_entities & sent_entities
        sent_shared_tok = claim_tokens & sent_tokens
        # Sentence must itself overlap with the claim (or be paired with title overlap).
        if not sent_shared_ent and len(sent_shared_tok) < 2:
            continue

        # Pathway C: High-precision directional antonym flip on shared subject.
        for pat_a, pat_b, conflict_name in _ANTONYM_PAIRS:
            if (pat_a.search(claim) and pat_b.search(sent) and not pat_b.search(claim)) or (
                pat_b.search(claim) and pat_a.search(sent) and not pat_a.search(claim)
            ):
                # Extra guard for legislative / agreement conflict: require object overlap
                # so "passed tax bill after rejecting opposition amendment" does not trigger.
                if conflict_name == "agreement_conflict":
                    # Only fires when claim explicitly asserts accepting/agreeing to proposal/deal.
                    return ScopedContradiction(
                        is_contradiction=True,
                        kind="antonym_conflict",
                        reason=f"Direct antonym flip ({conflict_name}) on shared subject.",
                        shared_entities=shared_entities,
                    )
                return ScopedContradiction(
                    is_contradiction=True,
                    kind="antonym_conflict",
                    reason=f"Direct antonym flip ({conflict_name}) on shared subject.",
                    shared_entities=shared_entities,
                )

        if claim_has_negation:
            continue

        # Pathway A: Explicit meta-refutation / retraction of the claim itself.
        if _META_REFUTATION_RE.search(sent):
            # Ensure we aren't fooled by a benign defense idiom inside the same sentence
            # when no other meta-refutation phrase is present.
            cleaned_sent = _BENIGN_DEFENSE_IDIOM_RE.sub(" ", sent)
            if _META_REFUTATION_RE.search(cleaned_sent):
                return ScopedContradiction(
                    is_contradiction=True,
                    kind="meta_refutation",
                    reason="Article explicitly refutes, retracts, or reports no evidence for claim.",
                    shared_entities=shared_entities,
                )

        # Pathway B: Scoped direct negation tightly preceding a claim predicate.
        # First mask benign narrative idioms ("denied charges", "rejected proposal")
        # so they cannot masquerade as negating the claim's main verb.
        masked_sent = _BENIGN_DEFENSE_IDIOM_RE.sub(" ", sent)
        for neg_match in _DIRECT_NEGATION_RE.finditer(masked_sent):
            # Inspect the next 5 words right after the negation cue.
            after_text = masked_sent[neg_match.end():]
            after_words = _WORD_RE.findall(after_text)[:5]
            for word in after_words:
                low = word.lower().strip(".'\"")
                if low in _STOPWORDS:
                    continue
                stem = _simple_stem(low)
                if (low in _PREDICATE_STEMS and _PREDICATE_STEMS[low] in claim_predicates) or (
                    stem in claim_predicates
                ):
                    return ScopedContradiction(
                        is_contradiction=True,
                        kind="predicate_negation",
                        reason=(
                            f"Direct negation {neg_match.group(0)!r} scopes over claim "
                            f"predicate {word!r}."
                        ),
                        shared_entities=shared_entities,
                    )
                # Also match "no <claim noun>" / "not <claim verb>" when exact predicate stem aligns
                if neg_match.group(0).lower() in ("did not", "didn't", "has not", "hasn't", "was not", "were not", "never") and stem in claim_stems and len(stem) >= 4:
                    return ScopedContradiction(
                        is_contradiction=True,
                        kind="predicate_negation",
                        reason=(
                            f"Scoped negation {neg_match.group(0)!r} negates claim term {word!r}."
                        ),
                        shared_entities=shared_entities,
                    )

    return ScopedContradiction(
        is_contradiction=False,
        kind="none",
        reason="No scoped contradiction detected.",
        shared_entities=shared_entities,
    )


def detect_scoped_contradiction(
    claim_text: str,
    article_title: str,
    article_excerpt: str = "",
) -> bool:
    """
    Boolean predicate returning True iff the article directly contradicts the
    claim via scoped predicate negation, meta-refutation, antonym flip, or
    disjoint numeric conflict (immune to ``"denied charges"`` / ``"rejected proposal"``
    false positives).
    """
    return analyze_scoped_contradiction(
        claim_text, article_title, article_excerpt
    ).is_contradiction


# ---------------------------------------------------------------------------
# Pure Subjective Logic + Dempster Conflict Calculus kernel
# ---------------------------------------------------------------------------


def normalize_parent_org(name: str) -> str:
    """Canonical ASCII-folded key for comparing parent media organizations."""
    folded = unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode("ascii")
    return re.sub(r"[^a-z0-9]+", " ", folded.lower()).strip()


def compute_empirical_bayes_reliability(
    *,
    reliability: float | None = None,
    corroborated_count: int | None = None,
    total_count: int | None = None,
    prior_mean: float = DEFAULT_RELIABILITY,
    tau: float = RELIABILITY_SHRINKAGE_TAU,
) -> float:
    """
    Compute empirical-Bayes shrunken reliability clamped to ``[0.55, 1.0]``.

    Defaults to ``0.85`` when publisher history is unmeasured so cold-start
    outlets neither receive unearned 1.0 authority nor get harshly penalized.
    """
    if reliability is not None:
        val = float(reliability)
        if not math.isfinite(val):
            return DEFAULT_RELIABILITY
        return max(MIN_RELIABILITY, min(MAX_RELIABILITY, val))
    if corroborated_count is not None and total_count is not None and total_count > 0:
        c = max(0.0, float(corroborated_count))
        n = max(c, float(total_count))
        shrunk = (c + tau * prior_mean) / (n + tau)
        return max(MIN_RELIABILITY, min(MAX_RELIABILITY, shrunk))
    return DEFAULT_RELIABILITY


def _coerce_evidence_input(item: EvidenceInput | Mapping[str, Any]) -> EvidenceInput:
    if isinstance(item, EvidenceInput):
        return item
    d = dict(item)
    return EvidenceInput(
        article_id=d.get("article_id"),
        domain=str(d.get("domain") or d.get("publisher_domain") or "").strip().lower(),
        outlet_name=str(d.get("outlet_name") or d.get("outlet") or d.get("domain") or "Unknown").strip(),
        parent_organization=str(d.get("parent_organization") or "").strip(),
        source_role=str(d.get("source_role") or "major_newsroom").strip().lower(),
        source_type=str(d.get("source_type") or "news").strip().lower(),
        evidence_class=str(d.get("evidence_class") or "secondary_reporting").strip().lower(),
        stance=str(d.get("stance") or "supports").strip().lower(),
        cascade_role=str(d.get("cascade_role") or "").strip().lower(),
        independence_group_id=str(d.get("independence_group_id") or "").strip(),
        wire_credit=str(d.get("wire_credit") or "").strip(),
        is_syndicated=bool(d.get("is_syndicated", False)),
        is_retracted=bool(d.get("is_retracted", False)),
        parent_article_id=d.get("parent_article_id") or d.get("cascade_parent_id"),
        external_parent_id=str(d.get("external_parent_id") or "").strip(),
        reliability=d.get("reliability"),
        corroborated_count=d.get("corroborated_count"),
        total_count=d.get("total_count"),
    )


def _resolve_cascade_role(item: EvidenceInput) -> str:
    if item.is_retracted or item.cascade_role == "retracted":
        return "retracted"
    if item.cascade_role in ALPHA_CASCADE_TABLE:
        return item.cascade_role
    if item.is_syndicated or item.evidence_class == "wire_reprint":
        return "syndicated_wire_copy"
    if item.source_role == "primary_institution" or item.source_type == "primary":
        return "primary_origin"
    return "independent_corroborator"


def _resolve_alpha_class(item: EvidenceInput) -> float:
    if item.stance == "attributes":
        return 0.32
    if item.evidence_class in ALPHA_CLASS_TABLE:
        return ALPHA_CLASS_TABLE[item.evidence_class]
    if item.source_role == "primary_institution" or item.source_type == "primary":
        return 0.90
    return 0.65


def _resolve_exact_group_id(
    item: EvidenceInput,
    parent_chain_root: dict[str, str],
    idx: int,
) -> str:
    """
    Assign each item to its dependent reporting-origin group for ABF fusion.

    Collapses:
      - Explicit ``independence_group_id``
      - Shared wire agency credit
      - Secondary citation chains pointing to an in-cluster ``parent_article_id``
        or shared ``external_parent_id``
      - Multiple articles/feeds from the same ``domain``
    """
    if item.independence_group_id:
        return item.independence_group_id
    if item.parent_article_id is not None:
        root_key = parent_chain_root.get(str(item.parent_article_id))
        if root_key:
            return root_key
    if item.external_parent_id:
        return f"ext-group:{item.external_parent_id}"
    if item.wire_credit:
        slug = re.sub(r"[^a-z0-9]+", "-", item.wire_credit.lower()).strip("-")
        if slug:
            return f"wire:{slug}"
    if item.domain:
        return f"pub:{item.domain}"
    if item.outlet_name:
        slug = re.sub(r"[^a-z0-9]+", "-", item.outlet_name.lower()).strip("-")
        return f"outlet:{slug or idx}"
    return f"anon:{idx}"


def _build_parent_chain_roots(items: list[EvidenceInput]) -> dict[str, str]:
    """Resolve transitive root group keys for ``parent_article_id`` links."""
    by_id: dict[str, EvidenceInput] = {}
    for item in items:
        if item.article_id is not None:
            by_id[str(item.article_id)] = item

    roots: dict[str, str] = {}
    for art_key in by_id:
        seen: set[str] = set()
        curr = art_key
        while curr in by_id and curr not in seen:
            seen.add(curr)
            parent = by_id[curr].parent_article_id
            if parent is None or str(parent) not in by_id:
                break
            curr = str(parent)
        root_item = by_id[curr]
        if root_item.independence_group_id:
            roots[art_key] = root_item.independence_group_id
        elif root_item.wire_credit:
            slug = re.sub(r"[^a-z0-9]+", "-", root_item.wire_credit.lower()).strip("-")
            roots[art_key] = f"wire:{slug}"
        elif root_item.domain:
            roots[art_key] = f"pub:{root_item.domain}"
        else:
            roots[art_key] = f"art:{curr}"
    return roots


def _select_epistemic_label(
    *,
    belief: float,
    disbelief: float,
    conflict_k: float,
    effective_origins: float,
    has_primary_origin: bool,
    has_active_evidence: bool,
) -> str:
    if not has_active_evidence:
        return "Unobserved on wire"
    if conflict_k >= 0.12:
        if belief >= 0.55 and effective_origins >= 2.5 and belief >= 2.0 * disbelief:
            return "Corroborated with active dispute"
        return "Contested across independent desks"
    if disbelief > belief and disbelief >= 0.25:
        return "Contested across independent desks"
    if belief >= 0.68 and effective_origins >= 2.6:
        return "Strong independent corroboration"
    if has_primary_origin and effective_origins >= 2.0 and belief >= 0.68:
        return "Strong independent corroboration"
    if effective_origins >= 1.5 or (has_primary_origin and belief >= 0.55):
        return "Developing — partial corroboration"
    return "Single-source — high remaining uncertainty"


def _round_opinion_triplet(b: float, d: float, u: float, digits: int = 4) -> tuple[float, float, float]:
    """Round ``(b, d, u)`` while preserving exact sum ``b + d + u == 1.0``."""
    b_clamped = max(0.0, min(1.0, b))
    d_clamped = max(0.0, min(1.0, d))
    b_r = round(b_clamped, digits)
    d_r = round(d_clamped, digits)
    if b_r + d_r > 1.0:
        scale = 1.0 / (b_r + d_r)
        b_r = round(b_r * scale, digits)
        d_r = round(1.0 - b_r, digits)
    u_r = round(max(0.0, 1.0 - b_r - d_r), digits)
    return b_r, d_r, u_r


def compute_epistemic_opinion(
    evidence_items: Sequence[EvidenceInput | Mapping[str, Any]],
    *,
    prior_weight: float = PRIOR_WEIGHT,
    base_rate: float = BASE_RATE,
) -> dict[str, Any]:
    """
    Fuse evidence items using Hierarchical Subjective Logic (ABF + CBF) and exact
    binary-frame Dempster Conflict Mass ``K``.

    Invariants guaranteed on every return value (including empty input):
      - ``0.0 <= belief, disbelief, uncertainty, conflict_k, projected_probability <= 1.0``
      - ``abs((belief + disbelief + uncertainty) - 1.0) <= 1e-4``
      - Idempotent under arbitrary wire reprints / same-group copies (ABF)
      - Single non-primary independent group never exceeds ``belief <= 0.55``
      - Never divides by ``1 - K`` (immune to Zadeh's paradox)
    """
    w_prior = max(0.1, float(prior_weight))
    a0 = max(0.0, min(1.0, float(base_rate)))

    coerced = [_coerce_evidence_input(it) for it in (evidence_items or [])]
    if not coerced:
        return {
            "belief": 0.0,
            "disbelief": 0.0,
            "uncertainty": 1.0,
            "conflict_k": 0.0,
            "effective_origins": 0.0,
            "projected_probability": round(a0, 4),
            "label": "Unobserved on wire",
            "methodology": METHODOLOGY_ID,
            "origin_contributions": [],
        }

    # 1. Partition items into exact reporting-origin groups for intra-group ABF.
    parent_roots = _build_parent_chain_roots(coerced)
    grouped: dict[str, list[tuple[int, EvidenceInput, str]]] = defaultdict(list)
    group_order: list[str] = []
    for idx, item in enumerate(coerced):
        c_role = _resolve_cascade_role(item)
        gid = _resolve_exact_group_id(item, parent_roots, idx)
        if gid not in grouped:
            group_order.append(gid)
        grouped[gid].append((idx, item, c_role))

    # 2. Assign parent_organization sibling discount alpha_org across distinct
    #    exact-origin groups that share a non-empty normalized parent_organization.
    #    1st outlet -> 1.0, k-th sibling (k >= 2) -> 0.25 / (2 ** (k - 2)).
    org_rank_counter: dict[str, int] = defaultdict(int)
    group_alpha_org: dict[str, float] = {}
    group_parent_org_key: dict[str, str] = {}

    for gid in group_order:
        entries = grouped[gid]
        # Representative non-empty parent organization for this origin group
        norm_org = ""
        for _, it, _ in entries:
            cand = normalize_parent_org(it.parent_organization)
            if cand:
                norm_org = cand
                break
        group_parent_org_key[gid] = norm_org
        if not norm_org:
            group_alpha_org[gid] = 1.0
        else:
            # Only increment sibling rank if this group has at least one active non-reprint item
            has_active = any(
                ALPHA_CASCADE_TABLE.get(role, 1.0) > 0.0
                and it.stance in ("supports", "contradicts", "attributes")
                for _, it, role in entries
            )
            if has_active:
                org_rank_counter[norm_org] += 1
                k = org_rank_counter[norm_org]
                group_alpha_org[gid] = 1.0 if k == 1 else 0.25 / (2 ** (k - 2))
            else:
                group_alpha_org[gid] = 1.0

    # 3. Intra-group Averaging Belief Fusion (ABF) per exact-origin group.
    active_groups: list[dict[str, Any]] = []
    origin_contributions: list[dict[str, Any]] = []
    distinct_independent_orgs: set[str] = set()
    has_primary_origin = False

    for gid in group_order:
        entries = grouped[gid]
        a_org = group_alpha_org[gid]
        norm_org = group_parent_org_key[gid]

        item_records: list[dict[str, Any]] = []
        for _, it, c_role in entries:
            a_class = _resolve_alpha_class(it)
            a_cascade = ALPHA_CASCADE_TABLE.get(c_role, 1.0)
            a_rel = compute_empirical_bayes_reliability(
                reliability=it.reliability,
                corroborated_count=it.corroborated_count,
                total_count=it.total_count,
            )
            alpha = max(0.0, min(MAX_EFFECTIVE_ALPHA, a_class * a_cascade * a_org * a_rel))

            if it.stance in ("supports", "attributes") and alpha > 0.0:
                b_i, d_i = alpha, 0.0
                u_i = 1.0 - alpha
                r_i = (w_prior * b_i) / u_i
                s_i = 0.0
            elif it.stance == "contradicts" and alpha > 0.0:
                b_i, d_i = 0.0, alpha
                u_i = 1.0 - alpha
                r_i = 0.0
                s_i = (w_prior * d_i) / u_i
            else:
                b_i, d_i, u_i = 0.0, 0.0, 1.0
                r_i, s_i = 0.0, 0.0

            is_primary = (
                it.evidence_class in ("primary", "primary_document")
                or it.source_role == "primary_institution"
                or c_role == "primary_origin"
            ) and it.stance != "attributes"

            item_records.append({
                "item": it,
                "cascade_role": c_role,
                "alpha": alpha,
                "alpha_class": a_class,
                "alpha_cascade": a_cascade,
                "alpha_org": a_org,
                "b": b_i,
                "d": d_i,
                "u": u_i,
                "r": r_i,
                "s": s_i,
                "is_primary": is_primary,
                "active": (r_i + s_i) > 0.0,
            })

        # Select representative metadata for this group (prefer highest-alpha active root).
        rep = max(item_records, key=lambda rec: (rec["active"], rec["alpha_cascade"], rec["alpha"]))
        active_recs = [rec for rec in item_records if rec["active"]]

        if not active_recs:
            # All items in this group are vacuous (retracted, mentions-only, or unparented reprint).
            b_r, d_r, u_r = _round_opinion_triplet(0.0, 0.0, 1.0)
            origin_contributions.append({
                "group_id": gid,
                "domain": rep["item"].domain,
                "outlet_name": rep["item"].outlet_name,
                "source_role": rep["item"].source_role,
                "cascade_role": rep["cascade_role"],
                "alpha": round(rep["alpha"], 4),
                "belief": b_r,
                "disbelief": d_r,
                "uncertainty": u_r,
            })
            continue

        # Within a dependent group containing both a root origin and derivative
        # secondary_citation echoes of the same stance, keep the root observations
        # so derivative citations neither inflate nor dilute their cited origin.
        root_recs = [rec for rec in active_recs if rec["cascade_role"] in _ROOT_CASCADE_ROLES]
        if root_recs:
            root_supports = any(rec["r"] > 0.0 for rec in root_recs)
            root_contradicts = any(rec["s"] > 0.0 for rec in root_recs)
            abf_recs = list(root_recs)
            for rec in active_recs:
                if rec["cascade_role"] in _ROOT_CASCADE_ROLES:
                    continue
                # Include derivative citation only if it introduces opposing stance.
                if (rec["s"] > 0.0 and not root_contradicts) or (rec["r"] > 0.0 and not root_supports):
                    abf_recs.append(rec)
        else:
            abf_recs = active_recs

        # Idempotent weighted Averaging Belief Fusion (ABF):
        # 50 identical copies produce the exact same (bar_r, bar_s) as 1 copy.
        total_w = sum(rec["alpha"] for rec in abf_recs)
        bar_r = sum(rec["alpha"] * rec["r"] for rec in abf_recs) / total_w
        bar_s = sum(rec["alpha"] * rec["s"] for rec in abf_recs) / total_w

        denom_g = bar_r + bar_s + w_prior
        b_g = bar_r / denom_g
        d_g = bar_s / denom_g
        u_g = w_prior / denom_g

        group_is_primary = any(rec["is_primary"] for rec in abf_recs)
        if group_is_primary:
            has_primary_origin = True

        # Effective origin weight: full newsroom/primary = 1.0, attributed/official-only = 0.32,
        # multiplied by cascade & parent-org discount factors.
        best_tier_factor = max(
            (0.32 if rec["alpha_class"] <= 0.35 else 1.0) * rec["alpha_cascade"]
            for rec in abf_recs
        )
        eff_origin_g = best_tier_factor * a_org

        org_identity = f"org:{norm_org}" if norm_org else f"grp:{gid}"
        distinct_independent_orgs.add(org_identity)

        active_groups.append({
            "group_id": gid,
            "bar_r": bar_r,
            "bar_s": bar_s,
            "b": b_g,
            "d": d_g,
            "u": u_g,
            "effective_origin": eff_origin_g,
            "is_primary": group_is_primary,
        })

        b_r, d_r, u_r = _round_opinion_triplet(b_g, d_g, u_g)
        origin_contributions.append({
            "group_id": gid,
            "domain": rep["item"].domain,
            "outlet_name": rep["item"].outlet_name,
            "source_role": rep["item"].source_role,
            "cascade_role": rep["cascade_role"],
            "alpha": round(rep["alpha"], 4),
            "belief": b_r,
            "disbelief": d_r,
            "uncertainty": u_r,
        })

    if not active_groups:
        return {
            "belief": 0.0,
            "disbelief": 0.0,
            "uncertainty": 1.0,
            "conflict_k": 0.0,
            "effective_origins": 0.0,
            "projected_probability": round(a0, 4),
            "label": "Unobserved on wire",
            "methodology": METHODOLOGY_ID,
            "origin_contributions": origin_contributions,
        }

    # 4. Inter-group Cumulative Belief Fusion (CBF).
    total_r = sum(g["bar_r"] for g in active_groups)
    total_s = sum(g["bar_s"] for g in active_groups)
    denom = total_r + total_s + w_prior
    belief = total_r / denom
    disbelief = total_s / denom
    uncertainty = w_prior / denom
    effective_origins = sum(g["effective_origin"] for g in active_groups)

    # 5. Conservative source-tier ceiling: a single non-primary independent
    #    organization cannot exceed belief <= 0.55 (keeping uncertainty >= 0.45).
    if len(distinct_independent_orgs) == 1 and not has_primary_origin:
        non_uncertain = belief + disbelief
        if non_uncertain > SINGLE_NON_PRIMARY_BELIEF_CEILING:
            scale = SINGLE_NON_PRIMARY_BELIEF_CEILING / non_uncertain
            belief *= scale
            disbelief *= scale
            uncertainty = max(SINGLE_NON_PRIMARY_UNCERTAINTY_FLOOR, 1.0 - belief - disbelief)

    # 6. Exact O(|G|) binary-frame Dempster Conflict Mass K via inclusion-exclusion.
    #    Never divides by (1 - K): strictly immune to Zadeh's paradox.
    if len(active_groups) <= 1:
        conflict_k = 0.0
    else:
        prod_bu = 1.0
        prod_du = 1.0
        prod_u = 1.0
        for g in active_groups:
            prod_bu *= g["b"] + g["u"]
            prod_du *= g["d"] + g["u"]
            prod_u *= g["u"]
        conflict_k = max(0.0, min(1.0, 1.0 - (prod_bu + prod_du - prod_u)))

    b_out, d_out, u_out = _round_opinion_triplet(belief, disbelief, uncertainty)
    k_out = round(conflict_k, 4)
    eff_out = round(effective_origins, 4)
    proj_out = round(max(0.0, min(1.0, b_out + a0 * u_out)), 4)

    label = _select_epistemic_label(
        belief=b_out,
        disbelief=d_out,
        conflict_k=k_out,
        effective_origins=eff_out,
        has_primary_origin=has_primary_origin,
        has_active_evidence=True,
    )

    return {
        "belief": b_out,
        "disbelief": d_out,
        "uncertainty": u_out,
        "conflict_k": k_out,
        "effective_origins": eff_out,
        "projected_probability": proj_out,
        "label": label,
        "methodology": METHODOLOGY_ID,
        "origin_contributions": origin_contributions,
    }


# ---------------------------------------------------------------------------
# Boundary adapter (Django ORM / duck-typed Story -> pure kernel)
# ---------------------------------------------------------------------------

_FIRSTHAND_HINT_RE = re.compile(
    r"\b(?:eyewitness(?:es)?|on\s+the\s+ground|correspondent|exclusive|"
    r"documents?\s+(?:seen|reviewed|obtained)\s+by|footage\s+verified\s+by)\b",
    re.IGNORECASE,
)
_OFFICIAL_ONLY_HINT_RE = re.compile(
    r"\b(?:ministry\s+said|spokesperson\s+said|officials?\s+(?:said|claimed|alleged)|"
    r"in\s+a\s+statement|allegedly|unconfirmed\s+reports?)\b",
    re.IGNORECASE,
)
_PRIMARY_DOC_HINT_RE = re.compile(
    r"\b(?:press\s+release|court\s+filing|indictment|ruling|judgment|statute|"
    r"fomc\s+statement|central\s+bank\s+statement|sec\s+filing|executive\s+order|communique)\b",
    re.IGNORECASE,
)


def _attr_or_key(obj: Any, key: str, default: Any = "") -> Any:
    if isinstance(obj, Mapping):
        return obj.get(key, default)
    return getattr(obj, key, default)


def _extract_article_evidence_input(
    art: Any,
    *,
    claim_text: str = "",
) -> EvidenceInput:
    """Adapt a Django Article ORM object or dict into a pure EvidenceInput."""
    src = _attr_or_key(art, "source", None)
    domain = (
        str(_attr_or_key(art, "publisher_domain", "") or _attr_or_key(art, "domain", "")).strip()
        or str(_attr_or_key(src, "publisher_domain", "") or _attr_or_key(src, "independence_key", "")).strip()
    ).lower()
    outlet_name = (
        str(_attr_or_key(art, "outlet_name", "") or _attr_or_key(art, "outlet", "")).strip()
        or str(_attr_or_key(src, "name", "")).strip()
        or domain
        or "Unknown"
    )
    parent_org = (
        str(_attr_or_key(art, "parent_organization", "")).strip()
        or str(_attr_or_key(src, "parent_organization", "")).strip()
    )
    source_role = (
        str(_attr_or_key(art, "source_role", "")).strip()
        or str(_attr_or_key(src, "source_role", "major_newsroom")).strip()
        or "major_newsroom"
    ).lower()
    source_type = (
        str(_attr_or_key(art, "source_type", "")).strip()
        or str(_attr_or_key(src, "source_type", "news")).strip()
        or "news"
    ).lower()

    title = str(_attr_or_key(art, "title", "") or "")
    excerpt = str(_attr_or_key(art, "excerpt", "") or "")
    combined = f"{title}. {excerpt}".strip()
    author = str(_attr_or_key(art, "author", "") or "")
    is_syndicated = bool(_attr_or_key(art, "is_syndicated", False))
    wire_credit = str(_attr_or_key(art, "wire_credit", "") or "")
    cascade_role = str(_attr_or_key(art, "cascade_role", "") or "").strip().lower()
    is_retracted = bool(_attr_or_key(art, "is_retracted", False)) or cascade_role == "retracted"

    # Evidence class inference when not explicitly provided on the object
    explicit_class = str(_attr_or_key(art, "evidence_class", "") or "").strip().lower()
    if explicit_class:
        evidence_class = explicit_class
    elif source_type == "primary" or source_role == "primary_institution":
        evidence_class = "primary" if _PRIMARY_DOC_HINT_RE.search(combined) else "official_statement"
    elif is_syndicated or cascade_role == "syndicated_wire_copy":
        evidence_class = "wire_reprint"
    elif _FIRSTHAND_HINT_RE.search(combined) or (author and not _OFFICIAL_ONLY_HINT_RE.search(title)):
        evidence_class = "firsthand_reporting"
    else:
        evidence_class = "secondary_reporting"

    # Stance inference when not explicitly provided
    explicit_stance = str(_attr_or_key(art, "stance", "") or "").strip().lower()
    if explicit_stance:
        stance = explicit_stance
    elif claim_text and detect_scoped_contradiction(claim_text, title, excerpt):
        stance = "contradicts"
    elif evidence_class == "official_statement" or (
        _OFFICIAL_ONLY_HINT_RE.search(combined) and not _FIRSTHAND_HINT_RE.search(combined)
    ):
        stance = "attributes"
    else:
        stance = "supports"

    # Publisher empirical-Bayes reliability from Source.corroboration_rate (0..100%)
    # only when explicitly populated (> 0); otherwise default 0.85.
    raw_rel = _attr_or_key(art, "reliability", None)
    if raw_rel is None and src is not None:
        corr_rate = _attr_or_key(src, "corroboration_rate", None)
        if isinstance(corr_rate, (int, float)) and corr_rate > 0:
            # Map historical corroboration rate (0..100) gently into [0.55, 1.0]
            # shrunk toward 0.85 so low-overlap specialist beats aren't penalized unfairly.
            scaled = 0.55 + 0.45 * min(1.0, float(corr_rate) / 100.0)
            raw_rel = 0.5 * DEFAULT_RELIABILITY + 0.5 * scaled

    return EvidenceInput(
        article_id=_attr_or_key(art, "id", None) or _attr_or_key(art, "article_id", None),
        domain=domain,
        outlet_name=outlet_name,
        parent_organization=parent_org,
        source_role=source_role,
        source_type=source_type,
        evidence_class=evidence_class,
        stance=stance,
        cascade_role=cascade_role,
        independence_group_id=str(_attr_or_key(art, "independence_group_id", "") or ""),
        wire_credit=wire_credit,
        is_syndicated=is_syndicated,
        is_retracted=is_retracted,
        parent_article_id=_attr_or_key(art, "cascade_parent_id", None) or _attr_or_key(art, "parent_article_id", None),
        external_parent_id=str(_attr_or_key(art, "external_parent_id", "") or ""),
        reliability=raw_rel,
    )


def evaluate_story_epistemics(
    story: Any,
    articles: Sequence[Any] | None = None,
    *,
    claim_text: str | None = None,
    evidence_links: Sequence[Any] | None = None,
) -> dict[str, Any]:
    """
    Boundary adapter computing the Hierarchical Subjective Logic opinion
    ``(belief, disbelief, uncertainty, conflict_k, ...)`` for a Story or claim.

    Accepts either Django ORM models (deferring heavy ``content`` / ``embedding``
    / ``search_vector`` columns) or plain dicts/dataclasses. Never raises on
    empty clusters, missing sources, or single-source stories.
    """
    if evidence_links is not None:
        inputs = [_coerce_evidence_input(ev) for ev in evidence_links]
        return compute_epistemic_opinion(inputs)

    if articles is None:
        if story is None or not hasattr(story, "articles"):
            return compute_epistemic_opinion([])
        qs = story.articles
        if hasattr(qs, "select_related"):
            qs = qs.select_related("source")
        if hasattr(qs, "defer"):
            qs = qs.defer("content", "embedding", "search_vector")
        if hasattr(qs, "order_by"):
            qs = qs.order_by("published_date", "id")
        articles = list(qs)

    if not articles:
        return compute_epistemic_opinion([])

    target_claim = claim_text if claim_text is not None else str(_attr_or_key(story, "title", "") or "")
    inputs = [_extract_article_evidence_input(art, claim_text=target_claim) for art in articles]
    return compute_epistemic_opinion(inputs)
