"""
Stage-2 event verification & content-class hygiene for V6 Hybrid Event Resolution.

Single-stage bi-encoder cosine similarity (`bge-small-en-v1.5`) hits an
irreducible overlap between roughly 0.62 and 0.88:

  - Heavy paraphrases ("CBN Retains Benchmark Interest Rate at 27.25%" vs
    "Apex Bank Keeps Monetary Policy Rate Unchanged at 27.25 Percent", or
    "Experts call Cuban drones 'small'" vs "A military menace or a 'garage
    experiment'? Experts question US claims about Cuban drones") land around
    0.66–0.77.
  - Same-topic different-event traps ("Truck crash kills at least 41 in Nigeria"
    vs "Ukrainian pilot among four killed in plane crash near Nigerian airport",
    or "Morning recap: Owerri plane crash..., Tinubu budget..." merged into a
    single crash cluster) reach 0.73–0.86.

This module implements the deterministic + ONNX cross-encoder precision engine:

  1. Pre-cluster content-class hygiene (`classify_content_kind`): isolates
     multi-topic digests/roundups, live blogs, photo galleries, and commentary
     columns from poisoning single-event clusters or dragging centroids.
  2. Clean title-weighted embedding builder (`clean_headline_for_embedding`):
     strips wire/format boilerplate ("VIDEO:", "BREAKING:", "FULL LIST:") so
     RSS wrappers don't distort vector similarity.
  3. Canonical entity & institutional alias matching + proper-noun anchoring.
  4. Quantitative fact alignment WITH written-number normalization ("four" → 4,
     "forty-one" → 41) so "41 killed" vs "four killed" fires a hard numeric
     discrepancy signal instead of silently passing.
  5. Mutually exclusive physical & editorial event frames (`aviation_crash` vs
     `road_crash` vs `maritime_accident` vs `natural_disaster`, `rate_hold` vs
     `rate_hike` vs `rate_cut`, `social_reaction` vs `kinetic_attack`) enforced
     EVEN above the 0.85 auto-merge ceiling.
  6. Continuous temporal decay prior anchored on `last_updated_at` (replaces
     the binary 72-hour cliff on `first_seen_at`).
  7. Batched CPU ONNX Cross-Encoder reranking (`Xenova/ms-marco-MiniLM-L-12-v2`
     via `fastembed`) enabled on 7 GB CI runners while defaulting OFF on 512 MB
     read-only API hosts, plus an optional pure-NumPy calibrated logistic
     combiner (`core/evals/clustering_calibrator.json`).
  8. Explicit `needs_llm_judge` & `relation_hint` ("same_event" |
     "same_storyline" | "unrelated") signals so Stage-3 batched LLM
     adjudication runs ONLY on the narrow ~3–5% uncertain band.

Designed to be precision-first: a false merge invents corroboration and is far
worse than leaving two singletons separate (which Stage-4 graph reconciliation
can heal safely once bridging coverage arrives).
"""
from __future__ import annotations

import json
import logging
import math
import re
from dataclasses import dataclass
from pathlib import Path

from django.conf import settings

logger = logging.getLogger(__name__)

# Stage-1 bi-encoder bounds defining the gray zone.
# Below GRAY_ZONE_FLOOR (for dense-only hits): reject immediately (Stage 1).
# Below HYBRID_LEXICAL_FLOOR (even for Stage-1 lexical GIN hits): reject.
# At or above AUTO_MERGE_THRESHOLD: high-confidence wire match — STILL guarded
# by non-Latin, digest, and conflicting-modality vetoes.
# Inside [GRAY_ZONE_FLOOR, AUTO_MERGE_THRESHOLD) (or [HYBRID_LEXICAL_FLOOR, ...)
# when backed by lexical recall): Stage 2 + optional Stage 3 decide.
HYBRID_LEXICAL_FLOOR = 0.58
GRAY_ZONE_FLOOR = 0.71
AUTO_MERGE_THRESHOLD = 0.85
VERIFIED_SCORE_THRESHOLD = 0.80
MAX_TEMPORAL_GAP_HOURS = 120.0  # 5-day outer ceiling for multi-day developing crises

CALIBRATOR_PATH = Path(__file__).resolve().parent / "evals" / "clustering_calibrator.json"

# ---------------------------------------------------------------------------
# Content-Class Hygiene Classifier (P0)
# ---------------------------------------------------------------------------
_DIGEST_TITLE_RE = re.compile(
    r"^\s*(?:morning|evening|afternoon|daily|weekly|weekend|monday|tuesday|"
    r"wednesday|thursday|friday|saturday|sunday)\s+(?:news\s+)?"
    r"(?:recap|briefing|brief|roundup|round-up|digest|bulletin|wrap|summary)\b"
    r"|\bother\s+top\s+stories\b"
    r"|^\s*the\s+papers\s*:"
    r"|^\s*(?:top|latest)\s+(?:stories|headlines)\s*:"
    r"|^\s*\d+\s+things\s+to\s+know\b"
    r"|\bneed\s+to\s+know\s*:",
    re.IGNORECASE,
)

_LIVE_BLOG_RE = re.compile(
    r"^\s*live\s+(?:updates?|blog|coverage)\b[:\s\-–—]?"
    r"|\bas\s+it\s+happened\b"
    r"|\blive\s+updates?\s*:",
    re.IGNORECASE,
)

_GALLERY_RE = re.compile(
    r"^\s*(?:photos?|in\s+pictures|photo\s+gallery|pictures)\s*:"
    r"|^\s*watch\s*:\s*(?:the\s+possible|how|why|what|inside|analysis)\b",
    re.IGNORECASE,
)

# Explainer / commentary / opinion lead patterns.
_COMMENTARY_LEAD = re.compile(
    r"^\s*(?:opinion|analysis|editorial|commentary|explainer|review|column|"
    r"perspective|op-ed|why|when|how)\b[:\s]",
    re.IGNORECASE,
)

_COMMENTARY_BODY_CUES = re.compile(
    r"\bis\s+a\s+(?:pipe\s+dream|trap|mistake|myth)\b"
    r"|\bcould\s+be\s+the\s+(?:man|woman|person)\s+to\b"
    r"|\bhow\s+did\s+[\w\s]{2,30}\s+social\s+media\s+users\s+respond\b"
    r"|\bgloves\s+are\s+off\b"
    r"|\bdefy\s+voters['’]\s+midterm\s+rebuke\b"
    r"|\bcalls?\s+[A-Z][\w\s]{1,24}\s+(?:cheap\s+)?(?:street\s+)?bully\b"
    r"|\bwhat\s+(?:you\s+need\s+)?to\s+know\s+about\b",
    re.IGNORECASE,
)

_COMMENTARY_URL_RE = re.compile(
    r"/(?:opinion|commentisfree|editorial|commentary|op-ed|columns?|perspectives?)/",
    re.IGNORECASE,
)
_LIVE_URL_RE = re.compile(r"/live(?:-updates|-blog)?/", re.IGNORECASE)
_GALLERY_URL_RE = re.compile(r"/(?:gallery|pictures|in-pictures|photos)/", re.IGNORECASE)

# Wrapper prefixes stripped when computing semantic embeddings so formatting
# tags don't dilute cosine similarity or create spurious cluster splits.
_EMBED_PREFIX_RE = re.compile(
    r"^\s*(?:breaking|live|video|watch|update|updated|just\s+in|exclusive|"
    r"full\s+list|developing|alert|read|look|listen)\s*:\s*",
    re.IGNORECASE,
)
_EMBED_SUFFIX_RE = re.compile(
    r"\s*(?:\||—|–|\s-\s)\s*(?:BBC\s+News|Reuters|AP\s+News|The\s+Guardian|"
    r"Al\s+Jazeera|CNN|Fox\s+News|Sky\s+News|France\s+24|Punch|Vanguard|"
    r"Premium\s+Times|The\s+New\s+York\s+Times)\s*$",
    re.IGNORECASE,
)
_NEWSLETTER_BOILERPLATE_RE = re.compile(
    r"(?:sign\s+up\s+for\s+our\b|subscribe\s+to\s+our\b|follow\s+us\s+on\b|"
    r"read\s+more\s*:|click\s+here\s+to\b).*",
    re.IGNORECASE | re.DOTALL,
)


def classify_content_kind(title: str, excerpt: str = "", url: str = "") -> str:
    """
    Classify an article's editorial format for pre-cluster hygiene.

    Returns one of: 'report', 'digest', 'live_blog', 'gallery', 'commentary'.
    Digests/roundups (e.g. "Morning recap: Owerri plane crash..., Tinubu budget...")
    must NEVER merge into atomic single-event clusters or drag centroids.
    """
    t = (title or "").strip()
    u = (url or "").strip()
    if not t:
        return "report"

    if _DIGEST_TITLE_RE.search(t):
        return "digest"
    if _LIVE_BLOG_RE.search(t) or (u and _LIVE_URL_RE.search(u)):
        return "live_blog"
    if _GALLERY_RE.search(t) or (u and _GALLERY_URL_RE.search(u)):
        return "gallery"
    if _COMMENTARY_LEAD.search(t) or _COMMENTARY_BODY_CUES.search(t) or (
        u and _COMMENTARY_URL_RE.search(u)
    ):
        return "commentary"
    return "report"


def clean_headline_for_embedding(title: str, excerpt: str = "") -> str:
    """
    Build a clean, title-weighted embedding string free of RSS wrapper tags
    ("VIDEO:", "FULL LIST:") and trailing newsletter boilerplate.
    """
    clean_title = _EMBED_PREFIX_RE.sub("", (title or "").strip())
    clean_title = _EMBED_SUFFIX_RE.sub("", clean_title).strip()
    if not clean_title:
        clean_title = (title or "").strip()

    clean_excerpt = _NEWSLETTER_BOILERPLATE_RE.sub("", (excerpt or "").strip()).strip()
    clean_excerpt = " ".join(clean_excerpt.split())[:220]

    # Weight headline twice relative to excerpt so boilerplate RSS summaries
    # don't overpower the concrete event stated in the headline.
    if clean_excerpt and clean_excerpt.lower() != clean_title.lower():
        return f"{clean_title}. {clean_title}. {clean_excerpt}"
    return clean_title


# ---------------------------------------------------------------------------
# Canonical Entity Aliases
# ---------------------------------------------------------------------------
_ENTITY_ALIAS_GROUPS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("ent:cbn", ("cbn", "central bank of nigeria", "apex bank", "cardoso")),
    ("ent:fed", ("federal reserve", "the fed", "fed", "fomc", "jerome powell", "powell", "reserva federal", "réserve fédérale")),
    ("ent:ecb", ("european central bank", "ecb", "bce", "ezb", "christine lagarde", "lagarde", "banque centrale européenne", "banco central europeo", "europäische zentralbank")),
    ("ent:boe", ("bank of england", "boe", "andrew bailey", "banque d'angleterre")),
    ("ent:imf", ("imf", "fmi", "iwf", "international monetary fund", "fonds monétaire international", "fondo monetario internacional")),
    ("ent:who", ("world health organization", "who", "oms", "منظمة الصحة العالمية")),
    ("ent:un", ("united nations", "u.n.", "un security council", "onu", "nations unies", "naciones unidas", "vereinte nationen", "الأمم المتحدة", "مجلس الأمن")),
    ("ent:sec", ("securities and exchange commission", "u.s. sec", "sec")),
    ("ent:ftc", ("federal trade commission", "ftc")),
    ("ent:opec", ("opec+", "opec", "opep", "أوبك")),
    ("ent:nnpc", ("nnpcl", "nnpc", "nigerian national petroleum")),
    ("ent:openai", ("openai", "sam altman", "chatgpt")),
    ("ent:anthropic", ("anthropic", "dario amodei", "claude")),
    ("ent:google", ("google", "alphabet", "deepmind", "gemini", "sundar pichai")),
    ("ent:meta", ("meta", "facebook", "mark zuckerberg", "zuckerberg")),
    ("ent:apple", ("apple", "tim cook", "iphone")),
    ("ent:microsoft", ("microsoft", "satya nadella")),
    ("ent:nvidia", ("nvidia", "jensen huang")),
    ("ent:tesla", ("tesla", "elon musk", "spacex")),
    ("ent:us", ("united states", "u.s.", "white house", "pentagon", "state department", "washington", "états-unis", "estados unidos", "vereinigte staaten", "الولايات المتحدة")),
    ("ent:uk", ("united kingdom", "u.k.", "britain", "british", "downing street", "westminster", "royaume-uni", "reino unido", "großbritannien", "بريطانيا")),
    ("ent:eu", ("european union", "brussels", "union européenne", "unión europea", "europäische union", "الاتحاد الأوروبي")),
    ("ent:nigeria", ("nigeria", "nigerian", "abuja", "lagos", "tinubu", "owerri", "imo state", "in imo", "xejet", "xe jet", "نيجيريا")),
    ("ent:imo_owerri", ("owerri", "imo state", "in imo", "xejet", "xe jet", "sam mbakwe")),
    ("ent:ukraine", ("ukraine", "ukrainian", "kyiv", "zelensky", "zelenskyy", "ucrania", "україна", "україни", "київ", "أوكرانيا")),
    ("ent:russia", ("russia", "russian", "moscow", "kremlin", "putin", "russie", "rusia", "russland", "росія", "روسيا")),
    ("ent:finland", ("finland", "finnish", "helsinki", "stubb")),
    ("ent:cuba", ("cuba", "cuban", "havana", "diaz-canel", "díaz-canel", "la havane", "la habana")),
    ("ent:china", ("china", "chinese", "beijing", "xi jinping", "chine", "pékin", "pekín", "الصين", "中国")),
    ("ent:brazil", ("brazil", "brazilian", "brasilia", "lula", "brasil", "brésil", "brasilien", "البرازيل")),
    ("ent:israel", ("israel", "israeli", "tel aviv", "netanyahu", "idf", "israël", "إسرائيل")),
    ("ent:iran", ("iran", "iranian", "tehran", "téhéran", "teherán", "إيران")),
    ("ent:gaza", ("gaza", "hamas", "rafah", "غزة")),
    ("ent:canada", ("canada", "canadian", "ottawa", "winnipeg", "canadá")),
    ("ent:serbia", ("serbia", "serbian", "belgrade")),
    ("ent:sudan", ("sudan", "sudanese", "khartoum", "darfur", "soudan", "sudán", "السودان")),
    ("ent:india", ("india", "indian", "new delhi", "modi", "inde", "indien", "भारत", "الهند")),
    ("ent:japan", ("japan", "japanese", "tokyo", "japon", "japón", "日本", "اليابان")),
    ("ent:germany", ("germany", "german", "berlin", "deutschland", "allemagne", "alemania", "ألمانيا")),
    ("ent:france", ("france", "french", "paris", "macron", "francia", "frankreich", "فرنسا")),
    ("ent:kenya", ("kenya", "kenyan", "nairobi", "كينيا")),
    ("ent:mexico", ("mexico", "mexican", "méxico", "mexique", "mexiko")),
)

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

# ---------------------------------------------------------------------------
# Event Frames (split into mutually exclusive physical & editorial modalities)
# ---------------------------------------------------------------------------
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
        r"\b(airstrikes?|military\s+strikes?|missile\s+strikes?|drone\s+strikes?|drone\s+attacks?|shelling|bombed?|explodes?|explosion|blasts?|strikes?\s+kill)\b"
        r"|\b(missile|drone)\b.*\b(entering|airspace|intercept|shot\s+down|hits?|kills?)\b",
        re.IGNORECASE,
    )),
    ("aviation_crash", re.compile(
        r"\b(plane\s+crash(?:es|ed)?|aircraft\s+crash(?:es|ed)?|jet\s+crash(?:es|ed)?|"
        r"helicopter\s+crash(?:es|ed)?|chopper\s+crash|airliner|embraer|boeing\s+\d+|"
        r"airbus\s+a\d+|ill-fated\s+(?:plane|jet|aircraft)|xe\s*jet|runway\s+crash|"
        r"plane\s+crashes|crashes?\s+near\s+[\w\s]{0,20}airport|pilot\s+among)\b",
        re.IGNORECASE,
    )),
    ("road_crash", re.compile(
        r"\b(truck\s+crash(?:es|ed)?|tanker\s+(?:crash|explosion|blast)|bus\s+crash(?:es|ed)?|"
        r"car\s+crash(?:es|ed)?|road\s+crash|motorway|highway\s+crash|pile-?up|"
        r"lorry|trailer\s+crash|train\s+derail(?:s|ed|ment)|derails?)\b",
        re.IGNORECASE,
    )),
    ("maritime_accident", re.compile(
        r"\b(burning\s+boat|boat\s+catches?\s+fire|capsiz\w+|sinks?|sinking|"
        r"ferry\s+(?:sinks?|accident|disaster)|shipwreck|migrants?\s+rescued)\b",
        re.IGNORECASE,
    )),
    ("natural_disaster", re.compile(
        r"\b(wildfire|earthquake|floods?|flooding|hurricane|cyclone|typhoon|"
        r"volcano|landslide|avalanche|heavy\s+snowfall)\b",
        re.IGNORECASE,
    )),
    ("diplomacy_sanction", re.compile(
        r"\b(revokes?|visa|sanctions?|tariffs?|ceasefire|truce|peace\s+talks|"
        r"summit|treaty|embassy|consulate|expels?|deports?|security\s+council\s+to\s+hold)\b",
        re.IGNORECASE,
    )),
    ("protest_march", re.compile(
        r"\b(protests?\s+erupt|thousands?\s+(?:of\s+[\w\s]{1,20}\s+)?march\b|demonstrators|"
        r"rallies?\s+against|march(?:es|ed|ing)?\s+(?:in|through|across|on)\s+[A-Z]|solidarity\s+protest)\b",
        re.IGNORECASE,
    )),
    ("social_reaction", re.compile(
        r"\b(social\s+media\s+users|netizens|viral\s+reaction|online\s+backlash|"
        r"calls?\s+[A-Z][\w\s]{1,24}\s+(?:cheap\s+)?(?:street\s+)?bully)\b",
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
# other, they describe different real-world events even for the same entity
# or country (e.g. a truck crash vs a plane crash in Nigeria).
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
    # Physical accident modalities must NEVER cross-merge:
    frozenset({"aviation_crash", "road_crash"}),
    frozenset({"aviation_crash", "maritime_accident"}),
    frozenset({"aviation_crash", "natural_disaster"}),
    frozenset({"road_crash", "maritime_accident"}),
    frozenset({"road_crash", "natural_disaster"}),
    frozenset({"maritime_accident", "natural_disaster"}),
    # Celebrity/online chatter & street marches must NEVER collapse into strikes:
    frozenset({"social_reaction", "kinetic_attack"}),
    frozenset({"social_reaction", "diplomacy_sanction"}),
    frozenset({"social_reaction", "aviation_crash"}),
    frozenset({"social_reaction", "road_crash"}),
    frozenset({"protest_march", "kinetic_attack"}),
})

# ---------------------------------------------------------------------------
# Quantitative Fact Extraction (with Written-Number Normalization)
# ---------------------------------------------------------------------------
_PCT_RE = re.compile(r"\b(\d+(?:\.\d+)?)\s*(?:%|(?:percent|per\s+cent)\b)", re.IGNORECASE)
_MAG_RE = re.compile(
    r"(?:\$|€|£|₦)?\b(\d+(?:\.\d+)?)\s*(trillion|billion|million|bn|mn|b|m|k|bps|basis\s+points)\b",
    re.IGNORECASE,
)
_BARE_NUM_RE = re.compile(r"(?<![\d.])(\d{2,4})(?![\d.%])")

# Single-digit digits paired with explicit event-count nouns ("4 die", "7 killed", "killing 7", "3 missing")
_SMALL_COUNT_DIGIT_RE = re.compile(
    r"(?<![\d.])([1-9])\s+(?:people\s+)?(?:die|dies|dead|killed|missing|injured|wounded|"
    r"victims?|survivors?|crew|pilots?|troops?|soldiers?|migrants?|civilians?|children|"
    r"cases?|patients?|outlets?|planes?|jets?|missiles?|drones?)\b"
    r"|\b(?:kills?|killed|killing|leaving|leaves?|injur(?:es?|ed|ing)|wound(?:s|ed|ing))\s+"
    r"(?:at\s+least\s+)?([1-9])(?![\d.%])",
    re.IGNORECASE,
)

# Written-out numbers ("four killed", "five near Moscow", "seven die", "forty-one")
_WORD_NUMS: dict[str, int] = {
    "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7,
    "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12,
    "thirteen": 13, "fourteen": 14, "fifteen": 15, "sixteen": 16,
    "seventeen": 17, "eighteen": 18, "nineteen": 19, "twenty": 20,
    "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60,
    "seventy": 70, "eighty": 80, "ninety": 90, "dozen": 12,
}
_TENS_WORDS = ("twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety")
_ONES_WORDS = ("one", "two", "three", "four", "five", "six", "seven", "eight", "nine")
_COMPOUND_WORD_NUM_RE = re.compile(
    r"\b(" + "|".join(_TENS_WORDS) + r")[\s-]+(" + "|".join(_ONES_WORDS) + r")\b",
    re.IGNORECASE,
)
_WRITTEN_COUNT_RE = re.compile(
    r"\b(" + "|".join(_WORD_NUMS.keys()) + r")\s+"
    r"(?:people\s+|female\s+|male\s+|naga\s+|crew\s+|suspected\s+)?"
    r"(?:die|dies|dead|killed|missing|injured|wounded|victims?|survivors?|"
    r"crew|members?|pilots?|troops?|soldiers?|migrants?|civilians?|children|"
    r"cases?|patients?|near|in\s+[A-Z])\b"
    r"|\b(?:kills?|killed|leaving|leaves?)\s+(" + "|".join(_WORD_NUMS.keys()) + r")\b",
    re.IGNORECASE,
)
_WRITTEN_ONE_COUNT_RE = re.compile(
    r"\bone\s+(?:dies?|dead|killed|missing|injured|survivor|victim)\b",
    re.IGNORECASE,
)

# Distinctive location / proper-noun extractor.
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
    "Video", "Watch", "Photos", "Full", "List", "Morning", "Recap", "Briefing",
    "Plane", "Truck", "Aircraft", "Experts", "Potential", "Unclear",
    "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
    "Eleven", "Twelve", "Twenty", "Thirty", "Forty", "Fifty", "Hundred", "Thousand",
}

_UPPER_US_RE = re.compile(r"(?<!\w)US(?!\w)")


def extract_canonical_entities(text: str) -> set[str]:
    """Return canonical entity IDs plus normalized distinctive proper nouns."""
    entities: set[str] = set()
    if not text:
        return entities

    for canonical, pattern in _ENTITY_MATCHERS:
        if pattern.search(text):
            entities.add(canonical)
    if _UPPER_US_RE.search(text):
        entities.add("ent:us")

    for match in _PROPER_NOUN_RE.finditer(text):
        token = match.group(1)
        if token in _COMMON_CAPS:
            continue
        low = token.lower()
        if len(low) >= 4 and low not in {"more", "than", "with", "amid", "says", "after", "near"}:
            entities.add(f"pn:{low}")

    return entities


def extract_quantities(text: str) -> set[str]:
    """
    Extract normalized percentages, magnitudes, digit counts, AND written-out
    casualty/event counts ("four killed" → `num:4`, "forty-one" → `num:41`).
    """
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
        consumed.append((start, end))

    for m in _SMALL_COUNT_DIGIT_RE.finditer(text):
        grp = 1 if m.group(1) is not None else 2
        start, end = m.span(grp)
        if any(cs <= start and end <= ce for cs, ce in consumed):
            continue
        quants.add(f"num:{int(m.group(grp))}")

    for m in _COMPOUND_WORD_NUM_RE.finditer(text):
        tens = _WORD_NUMS.get(m.group(1).lower(), 0)
        ones = 1 if m.group(2).lower() == "one" else _WORD_NUMS.get(m.group(2).lower(), 0)
        if tens and ones:
            quants.add(f"num:{tens + ones}")

    for m in _WRITTEN_COUNT_RE.finditer(text):
        word = (m.group(1) or m.group(2) or "").lower()
        if word in _WORD_NUMS:
            quants.add(f"num:{_WORD_NUMS[word]}")

    if _WRITTEN_ONE_COUNT_RE.search(text):
        quants.add("num:1")

    return quants


def extract_event_frames(text: str) -> set[str]:
    """Return all matched event-frame labels for a headline/text."""
    if not text:
        return set()
    return {name for name, pat in _EVENT_FRAMES if pat.search(text)}


def frames_conflict(frames_a: set[str], frames_b: set[str]) -> bool:
    """
    Return True iff `frames_a` and `frames_b` contain an exclusive conflicting
    modality pair where NEITHER side shares the other's conflicting frame.

    Example:
      - {"protest_march", "kinetic_attack"} vs {"protest_march"} -> False
        (both are protest marches mentioning military strikes).
      - {"road_crash"} vs {"aviation_crash"} -> True (distinct physical events).
    """
    return any(
        frozenset({fa, fb}) in _CONFLICTING_FRAME_PAIRS
        for fa in frames_a
        for fb in frames_b
        if fa != fb and fa not in frames_b and fb not in frames_a
    )


def temporal_decay_adjustment(delta_hours: float | None) -> tuple[float, str | None]:
    """
    Continuous temporal prior anchored on `last_updated_at`.

    Replaces the brittle binary 72-hour cliff on `first_seen_at`:
      - 0–12h: mild freshness alignment (+0.01)
      - 12–48h: neutral (0.0)
      - 48–120h: smooth decay from 0.0 down to -0.08
      - >120h (5 days): reject (-0.25)
    """
    if delta_hours is None:
        return 0.0, None
    gap = abs(float(delta_hours))
    if gap > MAX_TEMPORAL_GAP_HOURS:
        return -0.25, "temporal_window_exceeded"
    if gap <= 12.0:
        return 0.01, None
    if gap <= 48.0:
        return 0.0, None
    # Smooth decay across [48h, 120h]
    frac = (gap - 48.0) / (MAX_TEMPORAL_GAP_HOURS - 48.0)
    penalty = round(-0.08 * frac, 4)
    return penalty, f"temporal_decay:{gap:.0f}h"


# ---------------------------------------------------------------------------
# Batched CPU ONNX Cross-Encoder & Optional Calibrated Logistic Combiner
# ---------------------------------------------------------------------------
_cross_encoder = None
_cross_encoder_loaded = False
_calibrator_weights: dict | None = None
_calibrator_loaded = False


def reset_cross_encoder_cache() -> None:
    """Test helper to reset lazy singletons after override_settings."""
    global _cross_encoder, _cross_encoder_loaded, _calibrator_weights, _calibrator_loaded
    _cross_encoder = None
    _cross_encoder_loaded = False
    _calibrator_weights = None
    _calibrator_loaded = False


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
            settings,
            "CLUSTERING_CROSS_ENCODER_MODEL",
            "Xenova/ms-marco-MiniLM-L-12-v2",
        )
        _cross_encoder = TextCrossEncoder(model_name=model_name)
        logger.info("Loaded clustering cross-encoder: %s", model_name)
    except Exception as e:
        logger.warning("Cross-encoder unavailable; using deterministic verifier: %s", e)
        _cross_encoder = None
    return _cross_encoder


def _sigmoid(x: float) -> float:
    if x >= 0:
        z = math.exp(-min(x, 60.0))
        return 1.0 / (1.0 + z)
    z = math.exp(max(x, -60.0))
    return z / (1.0 + z)


def score_pairs_batch_cross_encoder(
    pairs: list[tuple[str, str]],
) -> list[float | None]:
    """
    Score a list of `(text_a, text_b)` pairs using the local ONNX cross-encoder.

    Returns raw logits aligned with `pairs`, or `[None, ...]` when disabled.
    Using `rerank_pairs()` runs one batched ONNX pass across all candidates,
    amortising tokenization and inference overhead.
    """
    if not pairs:
        return []
    ce = _get_cross_encoder()
    if ce is None:
        return [None] * len(pairs)
    try:
        if hasattr(ce, "rerank_pairs"):
            return [float(s) for s in ce.rerank_pairs(pairs)]
        out: list[float | None] = []
        for a, b in pairs:
            out.append(float(next(iter(ce.rerank(a, [b])))))
        return out
    except Exception as e:
        logger.warning("Cross-encoder batch scoring failed: %s", e)
        return [None] * len(pairs)


def _get_calibrator() -> dict | None:
    """Load optional learned logistic weights if present on disk."""
    global _calibrator_weights, _calibrator_loaded
    if _calibrator_loaded:
        return _calibrator_weights
    _calibrator_loaded = True
    try:
        if CALIBRATOR_PATH.exists():
            data = json.loads(CALIBRATOR_PATH.read_text(encoding="utf-8"))
            if isinstance(data, dict) and "weights" in data and "bias" in data:
                _calibrator_weights = data
    except Exception as e:
        logger.debug("Clustering calibrator load skipped: %s", e)
        _calibrator_weights = None
    return _calibrator_weights


def extract_pair_features(
    title_a: str,
    title_b: str,
    cosine_sim: float,
    *,
    excerpt_a: str = "",
    excerpt_b: str = "",
    delta_hours: float | None = None,
    cross_encoder_logit: float | None = None,
) -> dict[str, float]:
    """
    Extract numerical feature vector for pairwise calibration & audit logging.
    """
    text_a = f"{title_a} {excerpt_a[:200]}".strip()
    text_b = f"{title_b} {excerpt_b[:200]}".strip()

    ents_a = extract_canonical_entities(title_a)
    ents_b = extract_canonical_entities(title_b)
    shared_ents = ents_a & ents_b
    shared_canonical = {e for e in shared_ents if e.startswith("ent:")}
    if not shared_canonical and (excerpt_a or excerpt_b):
        ext_a = extract_canonical_entities(text_a)
        ext_b = extract_canonical_entities(text_b)
        shared_canonical = {e for e in (ext_a & ext_b) if e.startswith("ent:")}

    quants_a = extract_quantities(title_a)
    quants_b = extract_quantities(title_b)
    shared_quants = quants_a & quants_b

    frames_a = extract_event_frames(title_a)
    frames_b = extract_event_frames(title_b)
    shared_frames = frames_a & frames_b
    has_conflict = frames_conflict(frames_a, frames_b)

    kind_a = classify_content_kind(title_a, excerpt_a)
    kind_b = classify_content_kind(title_b, excerpt_b)
    ce_prob = _sigmoid(cross_encoder_logit) if cross_encoder_logit is not None else 0.5

    return {
        "raw_cosine": float(cosine_sim),
        "shared_canonical": 1.0 if shared_canonical else 0.0,
        "shared_entity_any": 1.0 if (shared_ents or shared_canonical) else 0.0,
        "shared_quantity": 1.0 if shared_quants else 0.0,
        "disjoint_quantity": 1.0 if (quants_a and quants_b and not shared_quants) else 0.0,
        "shared_frame": 1.0 if shared_frames else 0.0,
        "conflicting_frame": 1.0 if has_conflict else 0.0,
        "commentary_mismatch": 1.0 if (kind_a == "commentary" or kind_b == "commentary") else 0.0,
        "temporal_gap_days": min(abs(delta_hours) / 24.0, 5.0) if delta_hours is not None else 0.0,
        "cross_encoder_prob": ce_prob,
        "has_cross_encoder": 1.0 if cross_encoder_logit is not None else 0.0,
    }


@dataclass(frozen=True)
class VerificationResult:
    matched: bool
    raw_cosine: float
    adjusted_score: float
    stage: str  # "auto_reject" | "auto_merge" | "gray_zone_verified" | "gray_zone_rejected" | "digest_isolation_guard" | "modality_conflict_guard" | ...
    reasons: tuple[str, ...]
    cross_encoder_prob: float | None = None
    needs_llm_judge: bool = False
    relation_hint: str = "unrelated"  # "same_event" | "same_storyline" | "unrelated"


def verify_event_match(
    title_a: str,
    title_b: str,
    cosine_sim: float,
    *,
    excerpt_a: str = "",
    excerpt_b: str = "",
    url_a: str = "",
    url_b: str = "",
    delta_hours: float | None = None,
    lexical_hit: bool = False,
    cross_encoder_logit: float | None = None,
    use_calibrator: bool = False,
    allow_non_latin: bool | None = None,
) -> VerificationResult:
    """
    Precision-first multi-signal same-event verifier (V6).

    Guard order:
      1. Non-Latin `[UNK]` collapse guard (hard reject ONLY under English-only models;
         bypassed when a native multilingual embedding model such as
         `multilingual-e5-small` is active unless `allow_non_latin=False`).
      2. Pre-cluster digest / roundup isolation guard (hard reject).
      3. Temporal outer-ceiling check (> 120h → reject).
      4. Stage-1 floor check (`HYBRID_LEXICAL_FLOOR` if `lexical_hit` else `GRAY_ZONE_FLOOR`).
      5. Event-frame modality conflict & commentary guards (applied EVEN when
         `cosine_sim >= AUTO_MERGE_THRESHOLD`, eliminating unguarded auto-merge
         false positives).
      6. Structured alignment + temporal decay + optional ONNX Cross-Encoder +
         optional calibrated logistic combiner.
      7. Sets `needs_llm_judge=True` ONLY in the narrow uncertain band so
         Stage-3 batched LLM adjudication handles hard paraphrases and subtle
         sub-event splits at negligible cost.
    """
    from core.embeddings import is_multilingual_embedding_model
    from core.services.scraper import is_non_latin_script

    non_latin_ok = is_multilingual_embedding_model() if allow_non_latin is None else bool(allow_non_latin)
    if not non_latin_ok and (is_non_latin_script(title_a) or is_non_latin_script(title_b)):
        return VerificationResult(
            matched=False,
            raw_cosine=cosine_sim,
            adjusted_score=0.0,
            stage="non_latin_guard",
            reasons=("non_latin_unk_collapse_guard",),
        )

    kind_a = classify_content_kind(title_a, excerpt_a, url_a)
    kind_b = classify_content_kind(title_b, excerpt_b, url_b)
    if kind_a == "digest" or kind_b == "digest":
        return VerificationResult(
            matched=False,
            raw_cosine=cosine_sim,
            adjusted_score=0.0,
            stage="digest_isolation_guard",
            reasons=("digest_roundup_isolated",),
            relation_hint="same_storyline" if cosine_sim >= 0.68 else "unrelated",
        )

    time_delta, time_reason = temporal_decay_adjustment(delta_hours)
    if time_reason == "temporal_window_exceeded":
        return VerificationResult(
            matched=False,
            raw_cosine=cosine_sim,
            adjusted_score=0.0,
            stage="temporal_window_guard",
            reasons=(time_reason,),
        )

    floor = HYBRID_LEXICAL_FLOOR if lexical_hit else GRAY_ZONE_FLOOR
    if cosine_sim < floor:
        return VerificationResult(
            matched=False,
            raw_cosine=cosine_sim,
            adjusted_score=cosine_sim,
            stage="auto_reject",
            reasons=("below_gray_zone",),
        )

    # Extract structured signals BEFORE auto-merge so conflicting modalities
    # (e.g. truck crash vs plane crash) or disjoint casualties NEVER slip
    # through an unguarded >= 0.85 bypass.
    text_a = f"{title_a} {excerpt_a[:200]}".strip()
    text_b = f"{title_b} {excerpt_b[:200]}".strip()

    ents_a = extract_canonical_entities(title_a)
    ents_b = extract_canonical_entities(title_b)
    shared_ents = ents_a & ents_b
    shared_canonical = {e for e in shared_ents if e.startswith("ent:")}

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

    has_frame_conflict = frames_conflict(frames_a, frames_b)
    if has_frame_conflict:
        conflict_reasons = ["conflicting_event_frames"]
        if quants_a and quants_b and not shared_quants:
            conflict_reasons.append("disjoint_quantities")
        if (
            kind_a == "commentary"
            or kind_b == "commentary"
            or bool(_COMMENTARY_LEAD.search(title_a))
            or bool(_COMMENTARY_LEAD.search(title_b))
        ):
            conflict_reasons.append("commentary_or_explainer_guard")
        return VerificationResult(
            matched=False,
            raw_cosine=cosine_sim,
            adjusted_score=round(max(0.0, cosine_sim - 0.18), 4),
            stage="modality_conflict_guard",
            reasons=tuple(conflict_reasons),
            relation_hint="same_storyline" if (shared_canonical and cosine_sim >= 0.65) else "unrelated",
        )

    # Photo galleries & live blogs shouldn't silently auto-merge into atomic
    # hard-news clusters at >= 0.85 without verification.
    editorial_mismatch = (
        (kind_a in ("commentary", "gallery", "live_blog"))
        != (kind_b in ("commentary", "gallery", "live_blog"))
    )
    both_non_report = (
        kind_a in ("commentary", "gallery") and kind_b in ("commentary", "gallery")
    )

    if (
        cosine_sim >= AUTO_MERGE_THRESHOLD
        and not editorial_mismatch
        and not both_non_report
        and not (quants_a and quants_b and not shared_quants)
        and time_delta >= -0.02
    ):
        return VerificationResult(
            matched=True,
            raw_cosine=cosine_sim,
            adjusted_score=cosine_sim,
            stage="auto_merge",
            reasons=("high_cosine_auto_merge",),
            relation_hint="same_event",
        )

    delta = time_delta
    reasons: list[str] = []
    if time_reason:
        reasons.append(time_reason)
    if lexical_hit and cosine_sim < GRAY_ZONE_FLOOR:
        reasons.append("hybrid_lexical_candidate")

    # 1. Shared event frame alignment
    if shared_frames:
        delta += 0.05
        reasons.append(f"shared_frame:{','.join(sorted(shared_frames))}")

    # 2. Quantitative alignment (digits + written numbers)
    if shared_quants:
        delta += 0.10
        reasons.append(f"shared_quantity:{','.join(sorted(shared_quants))}")
    elif quants_a and quants_b and not shared_quants:
        delta -= 0.10
        reasons.append("disjoint_quantities")
    elif (quants_a or quants_b) and not shared_frames:
        delta -= 0.05
        reasons.append("asymmetric_quantity")

    # 3. Canonical entity / proper-noun alignment
    if shared_canonical:
        delta += 0.04
        reasons.append(f"shared_entity:{','.join(sorted(shared_canonical))}")
    elif shared_ents:
        delta += 0.02
        reasons.append("shared_proper_noun")
    else:
        delta -= 0.06
        reasons.append("no_shared_entity")

    # 4. Commentary / explainer / photo-gallery guard
    commentary_a = kind_a == "commentary" or bool(_COMMENTARY_LEAD.search(title_a))
    commentary_b = kind_b == "commentary" or bool(_COMMENTARY_LEAD.search(title_b))
    if (commentary_a or commentary_b) and not (
        shared_quants or (shared_canonical and shared_frames)
    ):
        delta -= 0.08
        reasons.append("commentary_or_explainer_guard")
    if kind_a == "gallery" or kind_b == "gallery":
        delta -= 0.09
        reasons.append("gallery_guard")
    if kind_a == "live_blog" or kind_b == "live_blog":
        delta -= 0.06
        reasons.append("live_blog_guard")

    # 5. Distinct geographic / proper-noun anchors inside same country
    pn_a = {e for e in ents_a if e.startswith("pn:")}
    pn_b = {e for e in ents_b if e.startswith("pn:")}
    if pn_a and pn_b and not (pn_a & pn_b) and not shared_quants and not shared_frames:
        delta -= 0.04
        reasons.append("disjoint_proper_nouns")

    # 6. ONNX Cross-Encoder reranking (uses pre-scored batch logit if supplied,
    #    otherwise lazily scores title + lead excerpt when enabled on CI runners).
    ce_logit = cross_encoder_logit
    ce_prob: float | None = None
    if ce_logit is None:
        ce = _get_cross_encoder()
        if ce is not None:
            try:
                pair_a = f"{title_a}. {excerpt_a[:160]}".strip(" .")
                pair_b = f"{title_b}. {excerpt_b[:160]}".strip(" .")
                ce_logit = float(next(iter(ce.rerank(pair_a, [pair_b]))))
            except Exception as e:
                logger.debug("Cross-encoder scoring skipped: %s", e)

    has_disjoint_quants = bool(quants_a and quants_b and not shared_quants)
    has_shared_entity = bool(shared_canonical or shared_ents)

    if ce_logit is not None:
        ce_prob = round(_sigmoid(ce_logit), 4)
        # MS-MARCO MiniLM emits unbounded passage-relevance logits (~[-11, +11]),
        # NOT zero-centered event-equivalence probabilities: loosely related stories
        # in the same country/topic often score +3 to +5. Only apply a mild boost
        # at very high raw logits (>= 6.5) with entity alignment and no numeric
        # discrepancy, and veto only on decisively negative logits (<= -4.5);
        # leave the middle range neutral so Stage-3 LLM adjudication decides.
        if ce_logit >= 6.5 and has_shared_entity and not has_disjoint_quants:
            delta += 0.04
            reasons.append(f"cross_encoder_strong_boost:{ce_logit:.1f}")
        elif ce_logit <= -4.5:
            delta -= 0.14
            reasons.append(f"cross_encoder_strong_veto:{ce_logit:.1f}")

    adjusted = max(0.0, min(1.0, cosine_sim + delta))

    # Optional calibrated logistic blend when explicitly requested and trained.
    if use_calibrator:
        cal = _get_calibrator()
        if cal is not None:
            feats = extract_pair_features(
                title_a, title_b, cosine_sim,
                excerpt_a=excerpt_a, excerpt_b=excerpt_b,
                delta_hours=delta_hours, cross_encoder_logit=ce_logit,
            )
            z = float(cal.get("bias", 0.0))
            for k, w in (cal.get("weights") or {}).items():
                z += float(w) * float(feats.get(k, 0.0))
            cal_prob = _sigmoid(z)
            adjusted = round(0.65 * adjusted + 0.35 * cal_prob, 4)
            reasons.append(f"calibrated_prob:{cal_prob:.2f}")

    matched = adjusted >= VERIFIED_SCORE_THRESHOLD

    # Narrow uncertainty band eligible for Stage-3 batched LLM adjudication:
    # avoids burning LLM calls on clear rejects (<0.68) or clear matches (>=0.88).
    in_score_band = 0.68 <= adjusted <= 0.86
    ce_uncertain = ce_logit is None or (-4.5 < ce_logit < 6.5)
    needs_llm_judge = bool(
        in_score_band
        and ce_uncertain
        and (shared_ents or shared_canonical or lexical_hit or cosine_sim >= 0.73)
    )

    if matched:
        relation_hint = "same_event"
    elif (shared_canonical or shared_ents) and cosine_sim >= 0.64:
        relation_hint = "same_storyline"
    else:
        relation_hint = "unrelated"

    return VerificationResult(
        matched=matched,
        raw_cosine=cosine_sim,
        adjusted_score=round(adjusted, 4),
        stage="gray_zone_verified" if matched else "gray_zone_rejected",
        reasons=tuple(reasons) or ("gray_zone_unchanged",),
        cross_encoder_prob=ce_prob,
        needs_llm_judge=needs_llm_judge,
        relation_hint=relation_hint,
    )
