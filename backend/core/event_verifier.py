"""
Stage-2 event verification for the clustering gray zone.

Single-stage bi-encoder cosine similarity (`bge-small-en-v1.5`) hits an
irreducible overlap between roughly 0.71 and 0.85:

  - Heavy paraphrases ("CBN Retains Benchmark Interest Rate at 27.25%" vs
    "Apex Bank Keeps Monetary Policy Rate Unchanged at 27.25 Percent") land
    around 0.72–0.77.
  - Same-topic different-event traps ("Naval operations can help Nigeria
    achieve 2mn barrels daily" vs "Why US warships operate in Nigerian waters",
    or two separate drone attacks) reach 0.73–0.81.

No single scalar threshold on cosine similarity can separate those two sets.
This module implements a fast, deterministic Stage-2 verifier consulted ONLY
in the gray zone `[GRAY_ZONE_FLOOR, AUTO_MERGE_THRESHOLD)`:

  1. Canonical entity & institutional alias matching (resolves acronyms and
     journalistic epithets such as CBN ↔ Apex Bank, OpenAI ↔ Sam Altman,
     Fed ↔ Federal Reserve, US ↔ White House).
  2. Quantitative fact alignment (normalized percentages, currencies, and
     significant counts — shared specific figures strongly confirm same-event;
     conflicting figures without shared anchor penalise).
  3. Event-frame alignment (rate_hold vs appointment vs lawsuit vs strike vs
     product launch — prevents merging distinct events involving the same actor).
  4. Opinion / explainer guard (penalises merging commentary/explainer pieces
     like "Why ..." or "When ..." unless backed by strong specific overlap).
  5. Optional local ONNX cross-encoder reranker hook when
     `CLUSTERING_CROSS_ENCODER_ENABLED=1` (off by default to respect 512 MB
     hosts).

Designed to be precision-first: a false merge invents corroboration and is far
worse than leaving two singletons separate.
"""
from __future__ import annotations

import logging
import re
from dataclasses import dataclass

from django.conf import settings

logger = logging.getLogger(__name__)

# Stage-1 bi-encoder bounds defining the gray zone.
# Below GRAY_ZONE_FLOOR: reject immediately (Stage 1).
# At or above AUTO_MERGE_THRESHOLD: high-confidence same-event wire match.
# Inside [GRAY_ZONE_FLOOR, AUTO_MERGE_THRESHOLD): Stage 2 decides.
GRAY_ZONE_FLOOR = 0.71
AUTO_MERGE_THRESHOLD = 0.85
VERIFIED_SCORE_THRESHOLD = 0.80

# Canonical entity alias groups. Every alias maps to one canonical identifier.
_ENTITY_ALIAS_GROUPS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("ent:cbn", ("cbn", "central bank of nigeria", "apex bank", "cardoso")),
    ("ent:fed", ("federal reserve", "the fed", "fed", "fomc", "jerome powell", "powell")),
    ("ent:ecb", ("european central bank", "ecb", "christine lagarde", "lagarde")),
    ("ent:boe", ("bank of england", "boe", "andrew bailey")),
    ("ent:imf", ("imf", "international monetary fund")),
    ("ent:who", ("world health organization", "who")),
    ("ent:un", ("united nations", "u.n.", "un security council")),
    ("ent:sec", ("securities and exchange commission", "u.s. sec", "sec")),
    ("ent:ftc", ("federal trade commission", "ftc")),
    ("ent:opec", ("opec+", "opec")),
    ("ent:nnpc", ("nnpcl", "nnpc", "nigerian national petroleum")),
    ("ent:openai", ("openai", "sam altman", "chatgpt")),
    ("ent:anthropic", ("anthropic", "dario amodei", "claude")),
    ("ent:google", ("google", "alphabet", "deepmind", "gemini", "sundar pichai")),
    ("ent:meta", ("meta", "facebook", "mark zuckerberg", "zuckerberg")),
    ("ent:apple", ("apple", "tim cook", "iphone")),
    ("ent:microsoft", ("microsoft", "satya nadella")),
    ("ent:nvidia", ("nvidia", "jensen huang")),
    ("ent:tesla", ("tesla", "elon musk", "spacex")),
    ("ent:us", ("united states", "u.s.", "white house", "pentagon", "state department", "washington")),
    ("ent:uk", ("united kingdom", "u.k.", "britain", "british", "downing street", "westminster")),
    ("ent:eu", ("european union", "brussels")),
    ("ent:nigeria", ("nigeria", "nigerian", "abuja", "lagos")),
    ("ent:ukraine", ("ukraine", "ukrainian", "kyiv", "zelensky", "zelenskyy")),
    ("ent:russia", ("russia", "russian", "moscow", "kremlin", "putin")),
    ("ent:china", ("china", "chinese", "beijing", "xi jinping")),
    ("ent:brazil", ("brazil", "brazilian", "brasilia", "lula")),
    ("ent:israel", ("israel", "israeli", "tel aviv", "netanyahu", "idf")),
    ("ent:iran", ("iran", "iranian", "tehran")),
    ("ent:gaza", ("gaza", "hamas", "rafah")),
    ("ent:canada", ("canada", "canadian", "ottawa", "winnipeg")),
    ("ent:serbia", ("serbia", "serbian", "belgrade")),
    ("ent:sudan", ("sudan", "sudanese", "khartoum", "darfur")),
    ("ent:india", ("india", "indian", "new delhi", "modi")),
    ("ent:japan", ("japan", "japanese", "tokyo")),
)

# Pre-compiled whole-phrase matchers for canonical entities.
_ENTITY_MATCHERS: tuple[tuple[str, re.Pattern[str]], ...] = tuple(
    (
        canonical,
        re.compile(
            r"(?<!\w)(?:" + "|".join(re.escape(a) for a in aliases) + r")(?!\w)",
            re.IGNORECASE,
        ),
    )
    for canonical, aliases in _ENTITY_ALIAS_GROUPS
)

# Event frames: verb/noun clusters capturing WHAT actually happened.
_EVENT_FRAMES: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("rate_hold", re.compile(
        r"\b(holds?|retains?|keeps?|unchanged|steady|pauses?|leaves?)\b.*\b(rates?|policy|benchmark|borrowing)\b"
        r"|\b(rates?|monetary policy|benchmark)\b.*\b(unchanged|steady|held|on hold|retained)\b",
        re.IGNORECASE,
    )),
    ("rate_hike", re.compile(
        r"\b(hikes?|raises?|lifts?|increases?)\b.*\b(interest\s+)?(rates?|bps|basis points|benchmark)\b",
        re.IGNORECASE,
    )),
    ("rate_cut", re.compile(
        r"\b(cuts?|lowers?|slashes?|trims?|reduces?)\b.*\b(interest\s+)?(rates?|bps|basis points|benchmark)\b",
        re.IGNORECASE,
    )),
    ("product_launch", re.compile(
        r"\b(unveils?|launches?|announces?|releases?|debuts?|introduces?|rolls?\s+out)\b.*\b(model|system|ai|chip|device|flagship|version|update|platform|product)\b",
        re.IGNORECASE,
    )),
    ("legal_enforcement", re.compile(
        r"\b(sues?|lawsuit|sued|charges?|charged|indict(?:ed|ment)|convict(?:ed|ion)|fined?|penalty|antitrust|copyright|settlement|verdict|ruling)\b",
        re.IGNORECASE,
    )),
    ("personnel", re.compile(
        r"\b(appoints?|appointed|names?|named|nominates?|taps?|resigns?|resignation|ousts?|fired?|steps?\s+down|governor|ceo|deputy)\b",
        re.IGNORECASE,
    )),
    ("kinetic_attack", re.compile(
        r"\b(strikes?|struck|shelling|bombed?|airstrikes?|missile|drone\s+strikes?|drone\s+attacks?|explodes?|explosion|blasts?|kills?|killed)\b",
        re.IGNORECASE,
    )),
    ("rescue_accident", re.compile(
        r"\b(rescued?|rescue|sinks?|sinking|capsiz\w+|burning\s+boat|catches?\s+fire|wildfire|earthquake|floods?|derails?|crash(?:es|ed)?)\b",
        re.IGNORECASE,
    )),
    ("diplomacy_sanction", re.compile(
        r"\b(revokes?|visa|sanctions?|tariffs?|ceasefire|truce|peace\s+talks|summit|treaty|embassy|consulate|expels?|deports?)\b",
        re.IGNORECASE,
    )),
    ("m_and_a", re.compile(
        r"\b(acquires?|acquisition|buyout|buys?|merger|merges?|takeover|ipo|valuation|raises?\s+\$|funding\s+round)\b",
        re.IGNORECASE,
    )),
    ("energy_output", re.compile(
        r"\b(barrels?|bpd|crude\s+oil|oil\s+output|production\s+target|refinery|pipeline|oil\s+theft)\b",
        re.IGNORECASE,
    )),
    ("naval_military_ops", re.compile(
        r"\b(warships?|frigate|destroyer|fleet|deployed|deployment|military\s+exercise|peacekeeping|troops)\b",
        re.IGNORECASE,
    )),
)

# Mutually exclusive event frames: if A is clearly one and B is clearly the
# other, they describe different developments even for the same entity.
_CONFLICTING_FRAME_PAIRS: frozenset[frozenset[str]] = frozenset({
    frozenset({"rate_hold", "rate_hike"}),
    frozenset({"rate_hold", "rate_cut"}),
    frozenset({"rate_hike", "rate_cut"}),
    frozenset({"rate_hold", "personnel"}),
    frozenset({"rate_hike", "personnel"}),
    frozenset({"rate_cut", "personnel"}),
    frozenset({"product_launch", "legal_enforcement"}),
    frozenset({"product_launch", "personnel"}),
    frozenset({"energy_output", "naval_military_ops"}),
    frozenset({"diplomacy_sanction", "kinetic_attack"}),
})

# Explainer / commentary / opinion lead patterns.
_COMMENTARY_LEAD = re.compile(
    r"^\s*(?:opinion|analysis|editorial|commentary|explainer|review|why|when|how)\b[:\s]",
    re.IGNORECASE,
)

# Quantitative tokens: percentages, currency figures, and notable counts.
# Note: `%` is non-word, so `\b` only applies to the spelled-out forms.
_PCT_RE = re.compile(r"\b(\d+(?:\.\d+)?)\s*(?:%|(?:percent|per\s+cent)\b)", re.IGNORECASE)
_MAG_RE = re.compile(
    r"(?:\$|€|£|₦)?\b(\d+(?:\.\d+)?)\s*(trillion|billion|million|bn|mn|b|m|k|bps|basis\s+points)\b",
    re.IGNORECASE,
)
_BARE_NUM_RE = re.compile(r"(?<![\d.])(\d{2,4})(?![\d.%])")

# Distinctive location / proper-noun extractor (Title-cased non-sentence-initial
# or mid-sentence capitalized tokens, excluding common news boilerplate).
_PROPER_NOUN_RE = re.compile(r"\b([A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,})?)\b")
_COMMON_CAPS = {
    "The", "This", "That", "These", "Those", "What", "When", "Where", "Why", "How",
    "Who", "More", "Than", "Over", "After", "Before", "Amid", "Under", "Into",
    "From", "With", "Says", "Say", "Said", "New", "Next", "First", "Last",
    "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
    "January", "February", "March", "April", "May", "June", "July", "August",
    "September", "October", "November", "December", "Officials", "Sources",
    "Report", "Reports", "Breaking", "Live", "Update", "Analysis", "Opinion",
    "News", "Global", "World", "National", "International", "Central", "Bank",
    "Monetary", "Policy", "Rate", "Rates", "Interest", "Benchmark", "Inflation",
    "System", "Model", "Release", "Generation", "Concerns", "Unchanged", "Steady",
    "Earthquake", "Earthquakes", "Flood", "Floods", "Wildfire", "Wildfires",
    "Storm", "Hurricane", "Cyclone", "Typhoon", "Explosion", "Blast", "Fire",
    "Crash", "Shooting", "Attack", "Attacks", "Strike", "Strikes", "Protest",
    "Protests", "Police", "Court", "Parliament", "Government", "President",
    "Minister", "Authorities", "Military", "Troops", "Lawmakers", "Investors",
    "Markets", "Shares", "Stocks", "Prices", "Economy", "Election", "Elections",
    "Voters", "Summit", "Talks", "Dead", "Killed", "Dozens", "Hundreds",
}


def extract_canonical_entities(text: str) -> set[str]:
    """Return canonical entity IDs plus normalized distinctive proper nouns."""
    entities: set[str] = set()
    if not text:
        return entities

    for canonical, pattern in _ENTITY_MATCHERS:
        if pattern.search(text):
            entities.add(canonical)

    for match in _PROPER_NOUN_RE.finditer(text):
        token = match.group(1)
        if token in _COMMON_CAPS:
            continue
        # Only keep single words if not already covered by a canonical alias
        low = token.lower()
        if len(low) >= 4 and low not in {"more", "than", "with", "amid", "says", "after", "near"}:
            entities.add(f"pn:{low}")

    return entities


def extract_quantities(text: str) -> set[str]:
    """Extract normalized percentages, magnitudes, and significant counts."""
    quants: set[str] = set()
    if not text:
        return quants

    consumed: list[tuple[int, int]] = []

    for m in _PCT_RE.finditer(text):
        val = m.group(1).rstrip("0").rstrip(".") if "." in m.group(1) else m.group(1)
        quants.add(f"pct:{val}")
        consumed.append(m.span())

    unit_norm = {
        "trillion": "t", "billion": "b", "bn": "b", "b": "b",
        "million": "m", "mn": "m", "m": "m", "k": "k",
        "bps": "bps", "basis points": "bps",
    }
    for m in _MAG_RE.finditer(text):
        val = m.group(1).rstrip("0").rstrip(".") if "." in m.group(1) else m.group(1)
        unit = unit_norm.get(" ".join(m.group(2).lower().split()), m.group(2).lower())
        quants.add(f"mag:{val}{unit}")
        consumed.append(m.span())

    for m in _BARE_NUM_RE.finditer(text):
        start, end = m.span()
        if any(cs <= start and end <= ce for cs, ce in consumed):
            continue
        n = int(m.group(1))
        # Exclude calendar years (1900-2099) so two stories in "2026" don't
        # look like they share a specific quantitative fact.
        if 1900 <= n <= 2099:
            continue
        quants.add(f"num:{n}")

    return quants


def extract_event_frames(text: str) -> set[str]:
    """Return all matched event-frame labels for a headline/text."""
    if not text:
        return set()
    return {name for name, pat in _EVENT_FRAMES if pat.search(text)}


_cross_encoder = None
_cross_encoder_loaded = False


def _get_cross_encoder():
    """Optionally load a local ONNX cross-encoder when explicitly enabled."""
    global _cross_encoder, _cross_encoder_loaded
    if _cross_encoder_loaded:
        return _cross_encoder
    _cross_encoder_loaded = True
    if not getattr(settings, "CLUSTERING_CROSS_ENCODER_ENABLED", False):
        return None
    try:
        from fastembed.rerank.cross_encoder import TextCrossEncoder

        model_name = getattr(
            settings, "CLUSTERING_CROSS_ENCODER_MODEL", "Xenova/ms-marco-MiniLM-L-6-v2"
        )
        _cross_encoder = TextCrossEncoder(model_name=model_name)
        logger.info("Loaded clustering cross-encoder: %s", model_name)
    except Exception as e:
        logger.warning("Cross-encoder unavailable; using deterministic verifier: %s", e)
        _cross_encoder = None
    return _cross_encoder


@dataclass(frozen=True)
class VerificationResult:
    matched: bool
    raw_cosine: float
    adjusted_score: float
    stage: str  # "auto_reject" | "auto_merge" | "gray_zone_verified" | "gray_zone_rejected"
    reasons: tuple[str, ...]


def verify_event_match(
    title_a: str,
    title_b: str,
    cosine_sim: float,
    *,
    excerpt_a: str = "",
    excerpt_b: str = "",
) -> VerificationResult:
    """
    Two-stage same-event decision given Stage-1 cosine similarity.

    - Below `GRAY_ZONE_FLOOR` (0.71): fast reject.
    - At or above `AUTO_MERGE_THRESHOLD` (0.85): fast merge (strong wire overlap).
    - Inside `[0.71, 0.85)`: combine canonical entity overlap, quantitative fact
      alignment, event-frame compatibility, commentary guard, and (when enabled)
      cross-encoder reranking to decide whether both headlines describe ONE
      real-world event.
    """
    from core.services.scraper import is_non_latin_script

    if is_non_latin_script(title_a) or is_non_latin_script(title_b):
        return VerificationResult(
            matched=False,
            raw_cosine=cosine_sim,
            adjusted_score=0.0,
            stage="non_latin_guard",
            reasons=("non_latin_unk_collapse_guard",),
        )

    if cosine_sim < GRAY_ZONE_FLOOR:
        return VerificationResult(
            matched=False,
            raw_cosine=cosine_sim,
            adjusted_score=cosine_sim,
            stage="auto_reject",
            reasons=("below_gray_zone",),
        )

    if cosine_sim >= AUTO_MERGE_THRESHOLD:
        return VerificationResult(
            matched=True,
            raw_cosine=cosine_sim,
            adjusted_score=cosine_sim,
            stage="auto_merge",
            reasons=("high_cosine_auto_merge",),
        )

    # Gray zone [0.71, 0.85): perform structured event verification.
    text_a = f"{title_a} {excerpt_a[:200]}".strip()
    text_b = f"{title_b} {excerpt_b[:200]}".strip()

    ents_a = extract_canonical_entities(title_a)
    ents_b = extract_canonical_entities(title_b)
    shared_ents = ents_a & ents_b
    shared_canonical = {e for e in shared_ents if e.startswith("ent:")}

    # Include excerpt entities ONLY for resolving an alias when titles share no
    # direct token (e.g., title says "Apex Bank", excerpt mentions "CBN").
    if not shared_canonical and (excerpt_a or excerpt_b):
        ext_a = extract_canonical_entities(text_a)
        ext_b = extract_canonical_entities(text_b)
        shared_canonical = {e for e in (ext_a & ext_b) if e.startswith("ent:")}
        shared_ents = ents_a & ents_b | shared_canonical

    quants_a = extract_quantities(title_a)
    quants_b = extract_quantities(title_b)
    shared_quants = quants_a & quants_b

    frames_a = extract_event_frames(title_a)
    frames_b = extract_event_frames(title_b)
    shared_frames = frames_a & frames_b

    delta = 0.0
    reasons: list[str] = []

    # 1. Conflicting event frames are a strong veto (same actor, different news).
    has_frame_conflict = any(
        frozenset({fa, fb}) in _CONFLICTING_FRAME_PAIRS
        for fa in frames_a
        for fb in frames_b
        if fa != fb
    )
    if has_frame_conflict:
        delta -= 0.14
        reasons.append("conflicting_event_frames")
    elif shared_frames:
        delta += 0.05
        reasons.append(f"shared_frame:{','.join(sorted(shared_frames))}")

    # 2. Quantitative alignment (numbers/percentages/counts).
    if shared_quants:
        delta += 0.10
        reasons.append(f"shared_quantity:{','.join(sorted(shared_quants))}")
    elif quants_a and quants_b and not shared_quants:
        # Both headlines assert specific figures and none match.
        delta -= 0.08
        reasons.append("disjoint_quantities")
    elif (quants_a or quants_b) and not shared_frames:
        # One headline states a specific quantitative target/figure while the
        # other doesn't and shares no event frame (e.g. "2mn barrels" vs "Why US warships").
        delta -= 0.05
        reasons.append("asymmetric_quantity")

    # 3. Canonical entity / proper-noun alignment.
    if shared_canonical:
        delta += 0.04
        reasons.append(f"shared_entity:{','.join(sorted(shared_canonical))}")
    elif shared_ents:
        delta += 0.02
        reasons.append("shared_proper_noun")
    else:
        # No shared entity at all in the gray zone is a strong topic-bleed signal.
        delta -= 0.06
        reasons.append("no_shared_entity")

    # 4. Commentary / explainer guard: prevent "Why X..." or "When Y..." pieces
    # from fusing into breaking-news clusters or into each other.
    commentary_a = bool(_COMMENTARY_LEAD.search(title_a))
    commentary_b = bool(_COMMENTARY_LEAD.search(title_b))
    if (commentary_a or commentary_b) and not (
        shared_quants or (shared_canonical and shared_frames)
    ):
        delta -= 0.07
        reasons.append("commentary_or_explainer_guard")

    # 5. Distinct geographic anchors inside the same country/region (e.g.
    # "Moscow" vs "Russian beach", or "Winnipeg" vs "Indo-Pacific"): if both
    # headlines name non-overlapping proper nouns and share no specific number
    # or exact non-generic action, apply a mild precision brake.
    pn_a = {e for e in ents_a if e.startswith("pn:")}
    pn_b = {e for e in ents_b if e.startswith("pn:")}
    if pn_a and pn_b and not (pn_a & pn_b) and not shared_quants and not shared_frames:
        delta -= 0.04
        reasons.append("disjoint_proper_nouns")

    # 6. Optional ONNX cross-encoder score blend (when enabled on VPS hosts).
    ce = _get_cross_encoder()
    if ce is not None:
        try:
            ce_score = float(next(iter(ce.rerank(title_a, [title_b]))))
            # Sigmoid-like adjustment centered around 0.0 logit
            if ce_score >= 2.0:
                delta += 0.05
                reasons.append(f"cross_encoder_boost:{ce_score:.2f}")
            elif ce_score <= -2.0:
                delta -= 0.08
                reasons.append(f"cross_encoder_veto:{ce_score:.2f}")
        except Exception as e:
            logger.debug("Cross-encoder scoring skipped: %s", e)

    adjusted = max(0.0, min(1.0, cosine_sim + delta))
    matched = adjusted >= VERIFIED_SCORE_THRESHOLD

    return VerificationResult(
        matched=matched,
        raw_cosine=cosine_sim,
        adjusted_score=round(adjusted, 4),
        stage="gray_zone_verified" if matched else "gray_zone_rejected",
        reasons=tuple(reasons) or ("gray_zone_unchanged",),
    )
