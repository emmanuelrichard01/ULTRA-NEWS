"""
Deterministic Cross-Newsroom Framing, Omission & Quantitative Discrepancy Engine.

Replaces opaque partisan left/right labels with auditable, corpus-comparative
measurements computed deterministically in pure Python (zero LLM calls):

  1. **CRITICAL Length-Matched Window Guard**: Universal cross-desk comparison
     runs strictly on ``headline + first 80 words`` (``scope="headline_and_lead"``)
     so paywalled or RSS-excerpt-only publishers NEVER get falsely accused of
     omitting deep-body details. Full-body omission runs ONLY among desks whose
     available body text has ``>= 200 words`` (``scope="full_body"``); shorter
     desks are explicitly marked ``status="not_comparable"`` on deep-body-only
     entities.
  2. **Entity-Salience Base-2 Jensen-Shannon Divergence (JSD)**: Extracts
     canonicalized named entities (multi-word proper nouns, acronyms, and
     normalized aliases like ``Fed -> Federal Reserve``, ``U.S./US -> United States``,
     ``UK/U.K. -> United Kingdom``, ``UN/U.N. -> United Nations``,
     ``EU -> European Union``, ``Kyiv/Kiev -> Kyiv``,
     ``CBN -> Central Bank of Nigeria``) weighted by inverted-pyramid salience
     ``3.0 * I[headline] + 1 / log2(2 + sent_idx)``. Computes per-desk
     ``JSD_2(P_a || M) in [0, 1]`` and regional-block
     ``JSD_2(P_regionA || P_regionB)`` with ``only_in_a`` / ``only_in_b`` lists.
  3. **Unit-Normalized Quantitative Discrepancy**: Parses numbers, word-numbers,
     currency/scale suffixes, and interval qualifiers (``at least 40`` ->
     ``[40, inf)``, ``about 350`` -> ``[315, 385]``), bucketing strictly by
     ``(unit_class, local_anchor_entity)`` to flag disjoint intervals with
     relative spread ``(vmax - vmin) / max(vmax, 1e-9) > 0.15``.
  4. **Epistemic Hedging Spread**: Lexicon contrast yielding
     ``hedging_index = (H - A) / (H + A + 1) in [-1, 1]``.

Clean Architecture boundary: all math, NER, JSD, numeric interval parsing, and
hedging analysis live in pure Python with ZERO Django ORM imports.
``build_story_framing_matrix`` is the thin boundary adapter accepting Django
models or plain dicts.
"""
from __future__ import annotations

import html
import math
import re
from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

SCHEMA_VERSION = "framing-v1"
LEAD_WINDOW_WORDS = 80
FULL_BODY_MIN_WORDS = 200
LAPLACE_EPSILON = 1e-3
OMISSION_MIN_DESKS = 2
OMISSION_MIN_MEAN_SALIENCE = 0.08
NUMERIC_SPREAD_THRESHOLD = 0.15
MAX_DESKS = 8
MAX_ENTITIES = 12

# ---------------------------------------------------------------------------
# Entity canonicalization & alias dictionary
# ---------------------------------------------------------------------------

ENTITY_ALIASES: dict[str, str] = {
    "fed": "Federal Reserve",
    "the fed": "Federal Reserve",
    "federal reserve": "Federal Reserve",
    "u.s. federal reserve": "Federal Reserve",
    "us federal reserve": "Federal Reserve",
    "u.s.": "United States",
    "u.s": "United States",
    "us": "United States",
    "usa": "United States",
    "u.s.a.": "United States",
    "united states": "United States",
    "united states of america": "United States",
    "uk": "United Kingdom",
    "u.k.": "United Kingdom",
    "u.k": "United Kingdom",
    "britain": "United Kingdom",
    "great britain": "United Kingdom",
    "united kingdom": "United Kingdom",
    "un": "United Nations",
    "u.n.": "United Nations",
    "u.n": "United Nations",
    "united nations": "United Nations",
    "eu": "European Union",
    "e.u.": "European Union",
    "e.u": "European Union",
    "european union": "European Union",
    "kyiv": "Kyiv",
    "kiev": "Kyiv",
    "cbn": "Central Bank of Nigeria",
    "central bank of nigeria": "Central Bank of Nigeria",
    "ecb": "European Central Bank",
    "european central bank": "European Central Bank",
    "boj": "Bank of Japan",
    "bank of japan": "Bank of Japan",
    "boe": "Bank of England",
    "bank of england": "Bank of England",
    "imf": "IMF",
    "international monetary fund": "IMF",
    "wto": "World Trade Organization",
    "world trade organization": "World Trade Organization",
    "who": "World Health Organization",
    "world health organization": "World Health Organization",
    "iaea": "IAEA",
    "international atomic energy agency": "IAEA",
    "nato": "NATO",
    "opec": "OPEC",
    "opec+": "OPEC",
    "ecowas": "ECOWAS",
    "uae": "United Arab Emirates",
    "united arab emirates": "United Arab Emirates",
    "white house": "White House",
    "the white house": "White House",
    "kremlin": "Kremlin",
    "the kremlin": "Kremlin",
    "pentagon": "Pentagon",
    "the pentagon": "Pentagon",
    "fomc": "Federal Reserve",
    "sec": "SEC",
    "fda": "FDA",
    "nasa": "NASA",
    "esa": "ESA",
    "icc": "ICC",
    "icj": "ICJ",
    "brics": "BRICS",
}

_KNOWN_ACRONYMS = frozenset({
    "US", "USA", "UK", "UN", "EU", "UAE", "NATO", "OPEC", "IMF", "WTO", "WHO",
    "IAEA", "ECB", "CBN", "BOJ", "BOE", "FOMC", "SEC", "FDA", "NASA", "ESA",
    "ECOWAS", "ICC", "ICJ", "BRICS", "AI", "GDP", "CPI", "UNHCR", "UNICEF", "AU",
})

_NON_ENTITY_CAPITALS = frozenset({
    "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for", "of",
    "with", "by", "from", "as", "is", "are", "was", "were", "be", "been", "being",
    "have", "has", "had", "do", "does", "did", "will", "would", "could", "should",
    "may", "might", "that", "this", "these", "those", "it", "its", "they", "their",
    "he", "she", "his", "her", "we", "our", "you", "your", "there", "here",
    "after", "before", "while", "when", "where", "what", "which", "who", "how",
    "why", "however", "meanwhile", "moreover", "furthermore", "according", "amid",
    "despite", "following", "during", "under", "over", "between", "through",
    "new", "more", "most", "some", "many", "several", "both", "each", "other",
    "first", "second", "third", "last", "next", "early", "earlier", "late", "later",
    "shortly", "previously", "recently", "additionally", "separately", "instead",
    "finally", "overall", "currently", "initially", "high", "low",
    "major", "breaking", "update", "updated", "live", "watch", "read", "exclusive",
    "analysis", "opinion", "editorial", "report", "reports", "reporting", "news",
    "officials", "sources", "analysts", "experts", "witnesses", "residents",
    "police", "prosecutors", "lawmakers", "senators", "ministers", "leaders",
    "spokesperson", "spokesman", "spokeswoman", "government", "military", "army",
    "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
    "january", "february", "march", "april", "june", "july", "august",
    "september", "october", "november", "december",
    "today", "yesterday", "tomorrow", "week", "month", "year", "now", "still",
    "also", "just", "only", "even", "since", "until", "says", "said", "told",
    "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
    "at least", "more than", "less than", "up to", "about", "around", "nearly",
    "reuters", "associated press", "ap", "afp",
})

# Regexes for text cleanup, sentence splitting, and entity extraction
_HTML_TAG_RE = re.compile(r"<[^>]+>")
_SENT_SPLIT_RE = re.compile(r"(?<=[.!?])\s+|\n+")
_WORD_TOKEN_RE = re.compile(r"[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*")
_POSSESSIVE_RE = re.compile(r"(?:'s|’s)$", re.IGNORECASE)
_ENTITY_PHRASE_RE = re.compile(
    r"(?:\b(?:U\.S\.A\.|U\.S\.|U\.K\.|U\.N\.|E\.U\.)(?=\s|$|[^A-Za-z])"
    r"|\b(?:[A-Z][a-z]{1,}(?:-[A-Z][a-z]+)*|[A-Z]{2,6})"
    r"(?:\s+(?:(?:of|for|the|de|al|bin)\s+)?(?:[A-Z][a-z]{1,}(?:-[A-Z][a-z]+)*|[A-Z]{2,6}))*\b)"
)

# Epistemic hedging vs assertive lexicons
_HEDGE_RE = re.compile(
    r"\b(?:allegedly|reportedly|claims?|claimed|unconfirmed|purportedly|"
    r"could|may|might|appears?|appeared|seemingly|suggests?|suggested|"
    r"believed\s+to|thought\s+to|supposedly|rumored|rumoured|unverified|"
    r"potentially|possibly|likely)\b",
    re.IGNORECASE,
)
_ASSERTIVE_RE = re.compile(
    r"\b(?:confirmed|confirms|proved|proves|proven|established|establishes|"
    r"showed|shows|shown|verified|verifies|demonstrated|demonstrates|"
    r"concluded|documented|officially|determined)\b",
    re.IGNORECASE,
)

# ---------------------------------------------------------------------------
# Unit-normalized quantitative extractor
# ---------------------------------------------------------------------------

_WORD_NUMBERS: dict[str, float] = {
    "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
    "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
    "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15,
    "sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19,
    "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50,
    "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90,
    "dozen": 12, "dozens": 24, "hundred": 100,
}

_SCALE_FACTORS: dict[str, float] = {
    "k": 1e3,
    "thousand": 1e3,
    "m": 1e6,
    "mn": 1e6,
    "million": 1e6,
    "b": 1e9,
    "bn": 1e9,
    "billion": 1e9,
    "t": 1e12,
    "tn": 1e12,
    "trillion": 1e12,
}

_WORD_NUM_ALT = "|".join(sorted(_WORD_NUMBERS.keys(), key=len, reverse=True))
_QUAL_ALT = (
    r"at\s+least|more\s+than|over|upwards\s+of|"
    r"at\s+most|up\s+to|fewer\s+than|less\s+than|under|"
    r"about|around|roughly|approximately|nearly|almost|between"
)
_UNIT_ALT = (
    r"%|percent|per\s+cent|basis\s+points?|bps|"
    r"dollars?|usd|euros?|eur|pounds?|gbp|naira|ngn|yen|jpy|"
    r"(?:civilians?|people|residents?|protesters?|soldiers?|militants?|children|workers?|passengers?)\s+(?:were\s+)?(?:killed|dead|wounded|injured)|"
    r"killed|dead|deaths?|fatalities|slain|"
    r"wounded|injured|hurt|"
    r"missing|displaced|evacuated|hostages?|detainees?|arrested|"
    r"troops|soldiers|fighters|personnel|officers|"
    r"flights|planes|aircraft|drones|missiles|rockets|ships|vessels|tanks|"
    r"years?|months?|weeks?|days?|hours?|"
    r"kilometers?|kilometres?|km|miles?|"
    r"barrels?|bpd|tons?|tonnes?|megawatts?|mw|gigawatts?|gw"
)

_QUANT_RE = re.compile(
    rf"(?P<qual>\b(?:{_QUAL_ALT})\s+)?"
    rf"(?P<sym>[$€£₦])?\s*"
    rf"(?P<num>\d+(?:,\d{{3}})*(?:\.\d+)?|\b(?:{_WORD_NUM_ALT})\b)"
    rf"(?:\s*(?:-|to|and)\s*(?P<num2>\d+(?:,\d{{3}})*(?:\.\d+)?|\b(?:{_WORD_NUM_ALT})\b))?"
    rf"(?P<plus>\+)?"
    rf"(?:\s*(?P<scale>trillion|billion|million|thousand|bn|mn|tn|b|m|k)(?=\b|\s|$|[^a-zA-Z]))?"
    rf"(?:\s*(?P<unit>{_UNIT_ALT})(?=\b|\s|$|[^a-zA-Z]))?",
    re.IGNORECASE,
)

_SYM_TO_UNIT = {"$": "currency_usd", "€": "currency_eur", "£": "currency_gbp", "₦": "currency_ngn"}


@dataclass(frozen=True)
class FramingArticleInput:
    """Pure-Python article input for cross-newsroom framing & omission analysis."""

    article_id: int | str
    domain: str
    outlet_name: str
    region: str = "global"
    title: str = ""
    excerpt: str = ""
    body_text: str = ""
    is_syndicated: bool = False
    cascade_role: str = ""
    skip_deep_fetch: bool = False


@dataclass(frozen=True)
class QuantitativeMention:
    """Unit-normalized quantitative extraction with interval bounds."""

    raw: str
    normalized: float
    low_bound: float
    high_bound: float
    unit_class: str
    anchor: str
    snippet: str


# ---------------------------------------------------------------------------
# Pure text, entity, JSD, numeric, and hedging helpers
# ---------------------------------------------------------------------------


def _clean_plain_text(text: str) -> str:
    if not text:
        return ""
    return " ".join(html.unescape(_HTML_TAG_RE.sub(" ", text)).split()).strip()


def _split_sentences(text: str) -> list[str]:
    cleaned = _clean_plain_text(text)
    if not cleaned:
        return []
    return [s.strip() for s in _SENT_SPLIT_RE.split(cleaned) if s.strip()]


def _word_list(text: str) -> list[str]:
    return _WORD_TOKEN_RE.findall(text or "")


def _truncate_words(text: str, max_words: int) -> str:
    cleaned = _clean_plain_text(text)
    if not cleaned:
        return ""
    tokens = cleaned.split()
    if len(tokens) <= max_words:
        return cleaned
    return " ".join(tokens[:max_words])


def canonicalize_entity(raw: str) -> str:
    """Normalize an extracted entity string via alias map and possessive stripping."""
    cleaned = _POSSESSIVE_RE.sub("", (raw or "").strip(" .,;:!?\"'()[]"))
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if not cleaned:
        return ""
    low = cleaned.lower()
    if low in ENTITY_ALIASES:
        return ENTITY_ALIASES[low]
    if low.rstrip(".") in ENTITY_ALIASES:
        return ENTITY_ALIASES[low.rstrip(".")]
    if low in _NON_ENTITY_CAPITALS:
        return ""
    # Trim leading noise words ("The Federal Reserve" -> "Federal Reserve")
    if low.startswith("the ") and len(cleaned) > 4:
        sub = cleaned[4:].strip()
        sub_low = sub.lower()
        if sub_low in ENTITY_ALIASES:
            return ENTITY_ALIASES[sub_low]
        cleaned = sub
        low = sub_low
    if low in _NON_ENTITY_CAPITALS or len(cleaned) < 2:
        return ""
    if len(cleaned) == 2 and cleaned.upper() not in _KNOWN_ACRONYMS:
        return ""
    return cleaned


def extract_entities_from_sentence(sentence: str, *, is_headline: bool = False) -> list[str]:
    """Extract canonicalized entities from one sentence or headline."""
    if not sentence:
        return []
    entities: list[str] = []
    for match in _ENTITY_PHRASE_RE.finditer(sentence):
        raw = match.group(0).strip()
        # Drop sentence-initial single capitalized words that are common non-entities
        # unless they are a known acronym or alias.
        is_start = match.start() == 0
        if is_start and " " not in raw and raw.upper() not in _KNOWN_ACRONYMS:
            low = raw.lower().rstrip(".")
            if low in _NON_ENTITY_CAPITALS:
                continue
        canon = canonicalize_entity(raw)
        if not canon:
            continue
        # Reject single-word sentence-initial headline/sentence words that are all-title
        # generic verbs/adjectives if they slip past stops (length <= 3 and not acronym).
        if is_start and not is_headline and " " not in canon and len(canon) <= 3 and canon.upper() not in _KNOWN_ACRONYMS:
            continue
        entities.append(canon)
    return entities


def _collapse_cluster_surname_aliases(
    salience_by_desk: dict[str, dict[str, float]],
    snippets_by_desk: dict[str, dict[str, str]],
    hedged_by_desk: dict[str, dict[str, bool]],
    headline_by_desk: dict[str, dict[str, bool]],
) -> None:
    """
    Collapse unambiguous single-token surname/suffix aliases to their unique
    multi-word cluster entity (e.g. ``Powell`` -> ``Jerome Powell``) in place.
    """
    all_entities: set[str] = set()
    for ent_map in salience_by_desk.values():
        all_entities.update(ent_map.keys())

    multi_word = [e for e in all_entities if " " in e]
    if not multi_word:
        return

    suffix_matches: dict[str, list[str]] = defaultdict(list)
    for mw in multi_word:
        parts = mw.split()
        last = parts[-1]
        if len(last) >= 4:
            suffix_matches[last].append(mw)

    remap: dict[str, str] = {}
    for ent in all_entities:
        if " " in ent or ent in ENTITY_ALIASES.values():
            continue
        cands = suffix_matches.get(ent, [])
        if len(cands) == 1:
            remap[ent] = cands[0]

    if not remap:
        return

    for domain, ent_map in salience_by_desk.items():
        for short_name, full_name in remap.items():
            if short_name in ent_map:
                ent_map[full_name] = ent_map.get(full_name, 0.0) + ent_map.pop(short_name)
                if short_name in snippets_by_desk[domain]:
                    snippets_by_desk[domain].setdefault(full_name, snippets_by_desk[domain].pop(short_name))
                if short_name in hedged_by_desk[domain]:
                    old_h = hedged_by_desk[domain].pop(short_name)
                    hedged_by_desk[domain][full_name] = hedged_by_desk[domain].get(full_name, False) or old_h
                if short_name in headline_by_desk[domain]:
                    old_hl = headline_by_desk[domain].pop(short_name)
                    headline_by_desk[domain][full_name] = headline_by_desk[domain].get(full_name, False) or old_hl


def compute_jsd_base2(p: Mapping[str, float], q: Mapping[str, float], vocab: Sequence[str]) -> float:
    """Compute base-2 Jensen-Shannon Divergence ``JSD_2(P || Q) in [0.0, 1.0]``."""
    if not vocab:
        return 0.0
    kl_pm = 0.0
    kl_qm = 0.0
    for key in vocab:
        pv = max(0.0, float(p.get(key, 0.0)))
        qv = max(0.0, float(q.get(key, 0.0)))
        mv = 0.5 * (pv + qv)
        if mv <= 0.0:
            continue
        if pv > 0.0:
            kl_pm += pv * math.log2(pv / mv)
        if qv > 0.0:
            kl_qm += qv * math.log2(qv / mv)
    jsd = 0.5 * (kl_pm + kl_qm)
    return max(0.0, min(1.0, jsd))


def compute_hedging_index(text: str) -> float:
    """
    Compute epistemic hedging spread ``(H - A) / (H + A + 1) in [-1.0, 1.0]``.

    Positive values indicate hedged/cautious language; negative values indicate
    assertive/confirmed phrasing; 0.0 indicates neutral/balanced phrasing.
    """
    cleaned = _clean_plain_text(text)
    if not cleaned:
        return 0.0
    h = len(_HEDGE_RE.findall(cleaned))
    a = len(_ASSERTIVE_RE.findall(cleaned))
    return round((h - a) / (h + a + 1.0), 4)


def _parse_number_token(tok: str | None) -> float | None:
    if not tok:
        return None
    low = tok.strip().lower().replace(",", "")
    if low in _WORD_NUMBERS:
        return float(_WORD_NUMBERS[low])
    try:
        v = float(low)
        return v if math.isfinite(v) else None
    except ValueError:
        return None


def _classify_unit_and_factor(sym: str, unit_raw: str) -> tuple[str, float]:
    """Map currency/unit text to ``(unit_class, unit_multiplier)``."""
    u = (unit_raw or "").strip().lower()
    if sym in _SYM_TO_UNIT:
        return _SYM_TO_UNIT[sym], 1.0
    if u in ("dollar", "dollars", "usd"):
        return "currency_usd", 1.0
    if u in ("euro", "euros", "eur"):
        return "currency_eur", 1.0
    if u in ("pound", "pounds", "gbp"):
        return "currency_gbp", 1.0
    if u in ("naira", "ngn"):
        return "currency_ngn", 1.0
    if u in ("yen", "jpy"):
        return "currency_jpy", 1.0
    if u in ("%", "percent", "per cent"):
        return "percent", 1.0
    if u in ("bps", "basis point", "basis points"):
        return "bps", 1.0
    if any(k in u for k in ("killed", "dead", "death", "fatalit", "slain")):
        return "casualties_killed", 1.0
    if any(k in u for k in ("wounded", "injured", "hurt")):
        return "casualties_injured", 1.0
    if any(k in u for k in ("missing", "displaced", "evacuated", "hostage", "detainee", "arrested")):
        return "people_affected", 1.0
    if u in ("troops", "soldiers", "fighters", "personnel", "officers"):
        return "personnel", 1.0
    if u in ("flights", "planes", "aircraft", "drones", "missiles", "rockets", "ships", "vessels", "tanks"):
        # Normalize plural/singular closely related equipment classes
        if u in ("flights", "planes", "aircraft"):
            return "count_flights", 1.0
        if u in ("drones", "missiles", "rockets"):
            return "count_ordnance", 1.0
        return "count_vessels_vehicles", 1.0
    if u in ("year", "years"):
        return "duration_days", 365.0
    if u in ("month", "months"):
        return "duration_days", 30.0
    if u in ("week", "weeks"):
        return "duration_days", 7.0
    if u in ("day", "days"):
        return "duration_days", 1.0
    if u in ("hour", "hours"):
        return "duration_days", 1.0 / 24.0
    if u in ("km", "kilometer", "kilometers", "kilometre", "kilometres"):
        return "distance_km", 1.0
    if u in ("mile", "miles"):
        return "distance_km", 1.60934
    if u in ("barrel", "barrels", "bpd"):
        return "commodity_barrels", 1.0
    if u in ("ton", "tons", "tonne", "tonnes"):
        return "commodity_tons", 1.0
    if u in ("mw", "megawatt", "megawatts"):
        return "power_mw", 1.0
    if u in ("gw", "gigawatt", "gigawatts"):
        return "power_mw", 1000.0
    return "", 1.0


def extract_quantitative_mentions(
    text: str,
    *,
    default_anchor: str = "story",
) -> list[QuantitativeMention]:
    """
    Parse unit-normalized quantitative figures with interval bounds and local
    entity anchors from article text.
    """
    sentences = _split_sentences(text)
    mentions: list[QuantitativeMention] = []

    for sent in sentences:
        sent_entities = extract_entities_from_sentence(sent)
        anchor = sent_entities[0] if sent_entities else default_anchor
        for m in _QUANT_RE.finditer(sent):
            sym = (m.group("sym") or "").strip()
            unit_raw = (m.group("unit") or "").strip()
            if not sym and not unit_raw:
                continue

            unit_class, unit_mult = _classify_unit_and_factor(sym, unit_raw)
            if not unit_class:
                continue

            val1 = _parse_number_token(m.group("num"))
            if val1 is None:
                continue
            val2 = _parse_number_token(m.group("num2"))

            scale_raw = (m.group("scale") or "").strip().lower()
            scale_factor = _SCALE_FACTORS.get(scale_raw, 1.0)
            # Guard against matching a trailing "m" from "million" inside a non-scale unit
            if unit_class in ("percent", "bps", "duration_days", "distance_km") and scale_raw in ("m", "b", "k"):
                scale_factor = 1.0

            mult = scale_factor * unit_mult
            norm1 = val1 * mult
            qual = re.sub(r"\s+", " ", (m.group("qual") or "").strip().lower())
            plus = bool(m.group("plus"))

            if val2 is not None:
                norm2 = val2 * mult
                low_b = min(norm1, norm2)
                high_b = max(norm1, norm2)
                norm = 0.5 * (low_b + high_b)
            elif plus or qual in ("at least", "more than", "over", "upwards of"):
                norm = norm1
                low_b, high_b = norm1, math.inf
            elif qual in ("at most", "up to", "fewer than", "less than", "under"):
                norm = norm1
                low_b, high_b = 0.0, norm1
            elif qual in ("about", "around", "roughly", "approximately", "nearly", "almost"):
                norm = norm1
                low_b, high_b = norm1 * 0.9, norm1 * 1.1
            else:
                norm = norm1
                low_b, high_b = norm1, norm1

            # Skip zero-value artifacts or implausible bare years parsed accidentally
            if norm < 0:
                continue

            raw_phrase = " ".join(m.group(0).split()).strip()
            mentions.append(
                QuantitativeMention(
                    raw=raw_phrase,
                    normalized=round(norm, 6),
                    low_bound=low_b,
                    high_bound=high_b,
                    unit_class=unit_class,
                    anchor=anchor,
                    snippet=sent[:240],
                )
            )
    return mentions


# ---------------------------------------------------------------------------
# Pure core engine: compute_framing_matrix
# ---------------------------------------------------------------------------


def _coerce_framing_input(item: FramingArticleInput | Mapping[str, Any], idx: int) -> FramingArticleInput:
    if isinstance(item, FramingArticleInput):
        return item
    d = dict(item)
    return FramingArticleInput(
        article_id=d.get("article_id") if d.get("article_id") is not None else (d.get("id") if d.get("id") is not None else idx),
        domain=str(d.get("domain") or d.get("publisher_domain") or "").strip().lower(),
        outlet_name=str(d.get("outlet_name") or d.get("outlet") or d.get("domain") or f"Desk {idx}").strip(),
        region=str(d.get("region") or "global").strip().lower() or "global",
        title=str(d.get("title") or ""),
        excerpt=str(d.get("excerpt") or ""),
        body_text=str(d.get("body_text") or ""),
        is_syndicated=bool(d.get("is_syndicated", False)),
        cascade_role=str(d.get("cascade_role") or "").strip().lower(),
        skip_deep_fetch=bool(d.get("skip_deep_fetch", False)),
    )


def _select_independent_desks(items: list[FramingArticleInput]) -> list[FramingArticleInput]:
    """
    Deduplicate to independent non-wire desks (one representative article per
    domain, preferring longest text; falls back to all domains only if every
    article in the cluster is syndicated). Caps at ``MAX_DESKS`` while keeping
    regional diversity.
    """
    non_wire = [
        it for it in items
        if not it.is_syndicated and it.cascade_role != "syndicated_wire_copy"
    ]
    pool = non_wire if non_wire else items

    by_domain: dict[str, FramingArticleInput] = {}
    order: list[str] = []
    for idx, it in enumerate(pool):
        dom = it.domain or f"desk-{idx}"
        if dom not in by_domain:
            order.append(dom)
            by_domain[dom] = it
        else:
            existing = by_domain[dom]
            existing_len = len(existing.body_text or existing.excerpt)
            new_len = len(it.body_text or it.excerpt)
            if new_len > existing_len:
                by_domain[dom] = it

    unique = [by_domain[d] for d in order]
    if len(unique) <= MAX_DESKS:
        return unique

    # Region-balanced selection up to MAX_DESKS: take one per region first, then fill.
    chosen: list[FramingArticleInput] = []
    seen_ids: set[str] = set()
    by_region: dict[str, list[FramingArticleInput]] = defaultdict(list)
    for it in unique:
        by_region[it.region].append(it)
    for reg in sorted(by_region.keys()):
        if len(chosen) >= MAX_DESKS:
            break
        first = by_region[reg][0]
        chosen.append(first)
        seen_ids.add(first.domain)
    for it in unique:
        if len(chosen) >= MAX_DESKS:
            break
        if it.domain not in seen_ids:
            chosen.append(it)
            seen_ids.add(it.domain)
    return chosen


def compute_framing_matrix(
    articles: Sequence[FramingArticleInput | Mapping[str, Any]],
) -> dict[str, Any]:
    """
    Compute the deterministic cross-newsroom framing, omission & quantitative
    discrepancy matrix from pure domain inputs.

    Never raises on empty clusters, single-source stories, missing bodies, or
    paywalled excerpts.
    """
    coerced = [_coerce_framing_input(a, i) for i, a in enumerate(articles or [])]
    desks_in = _select_independent_desks(coerced)

    if not desks_in:
        return {
            "schema_version": SCHEMA_VERSION,
            "comparison_scope": "headline_and_lead",
            "cluster_jsd_mean": 0.0,
            "regional_divergence": [],
            "desks": [],
            "entities": [],
            "numeric_discrepancies": [],
        }

    # 1. Determine each desk's text scope & enforce Length-Matched Window Guard.
    desk_meta: list[dict[str, Any]] = []
    for it in desks_in:
        clean_title = _clean_plain_text(it.title)
        clean_body = _clean_plain_text(it.body_text)
        clean_excerpt = _clean_plain_text(it.excerpt)
        primary_prose = clean_body if len(_word_list(clean_body)) >= len(_word_list(clean_excerpt)) else clean_excerpt
        body_words = len(_word_list(clean_body))
        total_words = len(_word_list(f"{clean_title} {primary_prose}"))
        has_full_body = body_words >= FULL_BODY_MIN_WORDS
        lead_prose = _truncate_words(primary_prose, LEAD_WINDOW_WORDS)

        desk_meta.append({
            "input": it,
            "domain": it.domain or f"desk-{it.article_id}",
            "title": clean_title,
            "lead_prose": lead_prose,
            "full_prose": clean_body if has_full_body else primary_prose,
            "has_full_body": has_full_body,
            "scope": "full_body" if has_full_body else "headline_and_lead",
            "word_count": total_words,
            "hedging_index": compute_hedging_index(f"{clean_title}. {primary_prose}"),
        })

    all_full_body = all(dm["has_full_body"] for dm in desk_meta)
    comparison_scope = "full_body" if all_full_body else "headline_and_lead"
    full_body_domains = {dm["domain"] for dm in desk_meta if dm["has_full_body"]}

    # 2. Extract entity salience in BOTH the length-matched universal window AND
    #    (where >= 2 desks have full_body) the deep body.
    window_salience: dict[str, dict[str, float]] = {}
    window_snippets: dict[str, dict[str, str]] = {}
    window_hedged: dict[str, dict[str, bool]] = {}
    window_headline: dict[str, dict[str, bool]] = {}

    full_salience: dict[str, dict[str, float]] = {}
    full_snippets: dict[str, dict[str, str]] = {}
    full_hedged: dict[str, dict[str, bool]] = {}
    full_headline: dict[str, dict[str, bool]] = {}

    def _scan_text(
        title_str: str,
        prose_str: str,
    ) -> tuple[dict[str, float], dict[str, str], dict[str, bool], dict[str, bool]]:
        sal: dict[str, float] = defaultdict(float)
        snips: dict[str, str] = {}
        hedged: dict[str, bool] = {}
        in_hl: dict[str, bool] = {}

        if title_str:
            hl_hedged = bool(_HEDGE_RE.search(title_str))
            for ent in extract_entities_from_sentence(title_str, is_headline=True):
                # Inverted-pyramid weight: 3.0 * I[headline] + 1 / log2(2 + 0) = 4.0
                sal[ent] += 3.0 + (1.0 / math.log2(2.0))
                snips.setdefault(ent, title_str[:220])
                in_hl[ent] = True
                if hl_hedged:
                    hedged[ent] = True

        for s_idx, sent in enumerate(_split_sentences(prose_str), start=1):
            w = 1.0 / math.log2(2.0 + s_idx)
            s_hedged = bool(_HEDGE_RE.search(sent))
            for ent in extract_entities_from_sentence(sent, is_headline=False):
                sal[ent] += w
                snips.setdefault(ent, sent[:220])
                if s_hedged and not in_hl.get(ent, False):
                    hedged[ent] = True

        return dict(sal), snips, hedged, in_hl

    for dm in desk_meta:
        dom = dm["domain"]
        w_prose = dm["full_prose"] if all_full_body else dm["lead_prose"]
        ws, wsn, wh, whl = _scan_text(dm["title"], w_prose)
        window_salience[dom] = ws
        window_snippets[dom] = wsn
        window_hedged[dom] = wh
        window_headline[dom] = whl

        fs, fsn, fh, fhl = _scan_text(dm["title"], dm["full_prose"])
        full_salience[dom] = fs
        full_snippets[dom] = fsn
        full_hedged[dom] = fh
        full_headline[dom] = fhl

    _collapse_cluster_surname_aliases(window_salience, window_snippets, window_hedged, window_headline)
    _collapse_cluster_surname_aliases(full_salience, full_snippets, full_hedged, full_headline)

    # 3. Compute length-matched normalized entity distributions P_a(e), cluster
    #    centroid M, and base-2 JSD_2(P_a || M) in [0, 1].
    window_vocab = sorted({e for sal in window_salience.values() for e in sal})
    desk_distributions: dict[str, dict[str, float]] = {}
    for dm in desk_meta:
        dom = dm["domain"]
        sal = window_salience[dom]
        if not window_vocab:
            desk_distributions[dom] = {}
            continue
        denom = sum(sal.get(e, 0.0) + LAPLACE_EPSILON for e in window_vocab)
        desk_distributions[dom] = {
            e: (sal.get(e, 0.0) + LAPLACE_EPSILON) / denom
            for e in window_vocab
        }

    centroid: dict[str, float] = {}
    if window_vocab:
        n_desks = len(desk_meta)
        centroid = {
            e: sum(desk_distributions[dm["domain"]][e] for dm in desk_meta) / n_desks
            for e in window_vocab
        }

    desks_out: list[dict[str, Any]] = []
    jsd_values: list[float] = []
    for dm in desk_meta:
        dom = dm["domain"]
        it = dm["input"]
        jsd_val = (
            compute_jsd_base2(desk_distributions[dom], centroid, window_vocab)
            if len(desk_meta) > 1 and window_vocab
            else 0.0
        )
        jsd_values.append(jsd_val)
        desks_out.append({
            "article_id": it.article_id,
            "domain": dom,
            "outlet_name": it.outlet_name,
            "region": it.region,
            "scope": dm["scope"],
            "word_count": dm["word_count"],
            "jsd_from_mean": round(jsd_val, 4),
            "hedging_index": dm["hedging_index"],
        })

    cluster_jsd_mean = round(sum(jsd_values) / len(jsd_values), 4) if jsd_values else 0.0

    # 4. Compute Regional-Block Divergence JSD_2(P_regionA || P_regionB).
    by_region: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for dm in desk_meta:
        by_region[dm["input"].region].append(dm)

    regional_divergence: list[dict[str, Any]] = []
    regions_sorted = sorted(by_region.keys())
    if len(regions_sorted) >= 2 and window_vocab:
        region_dists: dict[str, dict[str, float]] = {}
        region_raw: dict[str, dict[str, float]] = {}
        for reg in regions_sorted:
            reg_desks = by_region[reg]
            region_dists[reg] = {
                e: sum(desk_distributions[d["domain"]][e] for d in reg_desks) / len(reg_desks)
                for e in window_vocab
            }
            region_raw[reg] = {
                e: sum(window_salience[d["domain"]].get(e, 0.0) for d in reg_desks)
                for e in window_vocab
            }

        for i in range(len(regions_sorted)):
            for j in range(i + 1, len(regions_sorted)):
                reg_a = regions_sorted[i]
                reg_b = regions_sorted[j]
                r_jsd = compute_jsd_base2(region_dists[reg_a], region_dists[reg_b], window_vocab)
                only_a = sorted(
                    [e for e in window_vocab if region_raw[reg_a][e] > 0.0 and region_raw[reg_b][e] == 0.0],
                    key=lambda e: (-region_raw[reg_a][e], e),
                )[:5]
                only_b = sorted(
                    [e for e in window_vocab if region_raw[reg_b][e] > 0.0 and region_raw[reg_a][e] == 0.0],
                    key=lambda e: (-region_raw[reg_b][e], e),
                )[:5]
                regional_divergence.append({
                    "region_a": reg_a,
                    "region_b": reg_b,
                    "jsd": round(r_jsd, 4),
                    "only_in_a": only_a,
                    "only_in_b": only_b,
                })
        regional_divergence.sort(key=lambda r: (-r["jsd"], r["region_a"], r["region_b"]))

    # 5. Build Entity Omission & Emphasis Rows with Length-Matched Paywall Guard.
    #    - Window entities are comparable across ALL desks.
    #    - Deep-body-only entities (absent from EVERY desk's headline+lead window,
    #      appearing ONLY after word 80 in full-body desks) are comparable ONLY
    #      across desks with `has_full_body == True` (when >= 2 such desks exist);
    #      paywalled/snippet-only desks are explicitly marked `not_comparable`!
    window_entity_set = set(window_vocab)
    deep_only_entities: set[str] = set()
    if len(full_body_domains) >= 2:
        for dom in full_body_domains:
            for ent in full_salience[dom]:
                if ent not in window_entity_set:
                    deep_only_entities.add(ent)

    all_candidate_entities = sorted(window_entity_set | deep_only_entities)
    # Normalize per-desk full salience shares so deep-body entities have a comparable
    # [0, 1] mean_salience scale matching window probabilities.
    full_shares: dict[str, dict[str, float]] = {}
    for dm in desk_meta:
        dom = dm["domain"]
        tot = sum(full_salience[dom].values())
        full_shares[dom] = (
            {e: v / tot for e, v in full_salience[dom].items()}
            if tot > 0.0
            else {}
        )

    entity_rows: list[dict[str, Any]] = []
    for ent in all_candidate_entities:
        is_deep_only = ent in deep_only_entities
        cells: dict[str, dict[str, Any]] = {}
        comparable_saliences: list[float] = []
        present_saliences: list[float] = []
        present_count = 0
        omitted_comparable_count = 0

        for dm in desk_meta:
            dom = dm["domain"]
            if is_deep_only and not dm["has_full_body"]:
                # Paywalled / snippet-only desk: NEVER accuse of deep-body omission!
                cells[dom] = {
                    "status": "not_comparable",
                    "salience": 0.0,
                    "snippet": "",
                }
                continue

            if is_deep_only:
                raw_sal = full_salience[dom].get(ent, 0.0)
                norm_sal = full_shares[dom].get(ent, 0.0)
                snippet = full_snippets[dom].get(ent, "")
                is_hedged = full_hedged[dom].get(ent, False)
                is_hl = full_headline[dom].get(ent, False)
            else:
                raw_sal = window_salience[dom].get(ent, 0.0)
                norm_sal = desk_distributions[dom].get(ent, 0.0) if raw_sal > 0.0 else 0.0
                snippet = window_snippets[dom].get(ent, "")
                is_hedged = window_hedged[dom].get(ent, False)
                is_hl = window_headline[dom].get(ent, False)

            comparable_saliences.append(norm_sal)
            if raw_sal <= 0.0:
                omitted_comparable_count += 1
                cells[dom] = {
                    "status": "omitted",
                    "salience": 0.0,
                    "snippet": "",
                }
            else:
                present_count += 1
                present_saliences.append(norm_sal)
                if is_hedged and not is_hl:
                    status = "hedged"
                elif is_hl or raw_sal >= 0.60:
                    status = "foregrounded"
                else:
                    status = "mentioned"
                cells[dom] = {
                    "status": status,
                    "salience": round(norm_sal, 4),
                    "snippet": snippet,
                }

        if present_count == 0:
            continue
        mean_sal = (
            sum(comparable_saliences) / len(comparable_saliences)
            if comparable_saliences
            else 0.0
        )
        present_mean_sal = sum(present_saliences) / len(present_saliences)
        omission_flagged = (
            present_count >= OMISSION_MIN_DESKS
            and omitted_comparable_count >= 1
            and present_mean_sal >= OMISSION_MIN_MEAN_SALIENCE
        )
        entity_rows.append({
            "entity": ent,
            "mean_salience": round(mean_sal, 4),
            "desk_count": present_count,
            "omission_flagged": omission_flagged,
            "cells": cells,
        })

    entity_rows.sort(
        key=lambda r: (
            not r["omission_flagged"],
            -r["desk_count"],
            -r["mean_salience"],
            r["entity"],
        )
    )
    entity_rows = entity_rows[:MAX_ENTITIES]

    # 6. Unit-Normalized Quantitative Discrepancies across desks.
    #    Group by (unit_class, local_anchor_entity) and flag disjoint intervals
    #    whose relative spread exceeds 0.15.
    top_story_anchor = entity_rows[0]["entity"] if entity_rows else "story"
    grouped_quants: dict[tuple[str, str], dict[str, tuple[str, QuantitativeMention]]] = defaultdict(dict)
    for dm in desk_meta:
        dom = dm["domain"]
        outlet = dm["input"].outlet_name
        desk_text = f"{dm['title']}. {dm['full_prose']}"
        mentions = extract_quantitative_mentions(desk_text, default_anchor=top_story_anchor)
        for qm in mentions:
            key = (qm.unit_class, qm.anchor)
            # Keep first (highest-salience / earliest sentence) mention per desk per bucket
            if dom not in grouped_quants[key]:
                grouped_quants[key][dom] = (outlet, qm)

    # Also check same unit_class across desks when anchors differ only because one
    # headline omitted the entity name (fall back to top_story_anchor grouping if
    # unit_class has distinct desks with disjoint values and one used default anchor).
    numeric_discrepancies: list[dict[str, Any]] = []
    seen_buckets: set[tuple[str, str]] = set()
    for (unit_class, anchor), per_desk in sorted(grouped_quants.items()):
        if len(per_desk) < 2:
            continue
        entries = list(per_desk.items())
        has_disjoint = False
        for i in range(len(entries)):
            _, (_, q_i) = entries[i]
            for j in range(i + 1, len(entries)):
                _, (_, q_j) = entries[j]
                if (q_i.high_bound < q_j.low_bound - 1e-9) or (q_j.high_bound < q_i.low_bound - 1e-9):
                    has_disjoint = True
                    break
            if has_disjoint:
                break
        if not has_disjoint:
            continue

        norms = [q.normalized for _, (_, q) in entries]
        vmax = max(norms)
        vmin = min(norms)
        rel_spread = (vmax - vmin) / max(vmax, 1e-9)
        if rel_spread <= NUMERIC_SPREAD_THRESHOLD:
            continue

        seen_buckets.add((unit_class, anchor))
        numeric_discrepancies.append({
            "anchor": anchor,
            "unit_class": unit_class,
            "relative_spread": round(rel_spread, 4),
            "values": [
                {
                    "domain": dom,
                    "outlet_name": outlet,
                    "raw": qm.raw,
                    "normalized": qm.normalized,
                    "snippet": qm.snippet,
                }
                for dom, (outlet, qm) in entries
            ],
        })

    numeric_discrepancies.sort(key=lambda x: (-x["relative_spread"], x["unit_class"], x["anchor"]))

    return {
        "schema_version": SCHEMA_VERSION,
        "comparison_scope": comparison_scope,
        "cluster_jsd_mean": cluster_jsd_mean,
        "regional_divergence": regional_divergence,
        "desks": desks_out,
        "entities": entity_rows,
        "numeric_discrepancies": numeric_discrepancies,
    }


# ---------------------------------------------------------------------------
# Boundary adapter (Django Story/Article/RawDocument -> pure framing engine)
# ---------------------------------------------------------------------------


def _attr_or_key(obj: Any, key: str, default: Any = "") -> Any:
    if isinstance(obj, Mapping):
        return obj.get(key, default)
    return getattr(obj, key, default)


def build_story_framing_matrix(
    story: Any,
    articles: Sequence[Any] | None = None,
    raw_bodies: Mapping[int | str, str] | None = None,
) -> dict[str, Any]:
    """
    Boundary adapter computing the cross-newsroom framing, omission & numeric
    discrepancy matrix for a Story.

    Defers heavy ``content``, ``embedding``, and ``search_vector`` columns when
    querying ORM articles, and reads full bodies from ``raw_bodies`` or attached
    ``raw_document`` when available.
    """
    if articles is None:
        if story is None or not hasattr(story, "articles"):
            return compute_framing_matrix([])
        qs = story.articles
        if hasattr(qs, "select_related"):
            qs = qs.select_related("source")
        if hasattr(qs, "defer"):
            qs = qs.defer("content", "embedding", "search_vector")
        if hasattr(qs, "order_by"):
            qs = qs.order_by("published_date", "id")
        articles = list(qs)

    if not articles:
        return compute_framing_matrix([])

    bodies = raw_bodies or {}
    inputs: list[FramingArticleInput] = []
    for idx, art in enumerate(articles):
        art_id = _attr_or_key(art, "id", None)
        if art_id is None:
            art_id = _attr_or_key(art, "article_id", idx)
        src = _attr_or_key(art, "source", None)
        domain = (
            str(_attr_or_key(art, "publisher_domain", "") or _attr_or_key(art, "domain", "")).strip()
            or str(_attr_or_key(src, "publisher_domain", "") or _attr_or_key(src, "independence_key", "")).strip()
        ).lower()
        outlet_name = (
            str(_attr_or_key(art, "outlet_name", "") or _attr_or_key(art, "outlet", "")).strip()
            or str(_attr_or_key(src, "name", "")).strip()
            or domain
            or f"Desk {idx}"
        )
        region = (
            str(_attr_or_key(art, "region", "")).strip()
            or str(_attr_or_key(src, "region", "global")).strip()
            or "global"
        ).lower()
        skip_deep_fetch = bool(
            _attr_or_key(art, "skip_deep_fetch", False)
            or _attr_or_key(src, "skip_deep_fetch", False)
        )

        body_text = str(bodies.get(art_id) or bodies.get(str(art_id)) or _attr_or_key(art, "body_text", "") or "")
        if not body_text and not isinstance(art, Mapping):
            try:
                raw_doc = getattr(art, "raw_document", None)
                if raw_doc is not None:
                    from core.services.raw_storage import read_raw_document

                    body_text = read_raw_document(raw_doc)
            except Exception:
                body_text = ""

        inputs.append(
            FramingArticleInput(
                article_id=art_id,
                domain=domain,
                outlet_name=outlet_name,
                region=region,
                title=str(_attr_or_key(art, "title", "") or ""),
                excerpt=str(_attr_or_key(art, "excerpt", "") or ""),
                body_text=body_text,
                is_syndicated=bool(_attr_or_key(art, "is_syndicated", False)),
                cascade_role=str(_attr_or_key(art, "cascade_role", "") or "").strip().lower(),
                skip_deep_fetch=skip_deep_fetch,
            )
        )

    return compute_framing_matrix(inputs)
