"""
Evidence Graph, Claim-Level Verification, Newsroom Comparison, Dual Timelines,
Story/Briefing Diffs, and Multidimensional Source Profiles.

Implements Blueprint §§4–9 & Appendices A–B without introducing a second
database or breaking any existing Ultra News MCP / REST contract:
  - Atomic claims (`StoryClaim`) with traceable per-article links (`ClaimEvidence`)
    carrying explicit `stance`, `directness`, `evidence_class`, `span_excerpt`,
    and `independence_group_id`.
  - Strict reporting-origin independence: wire reprints share one reporting
    origin (`independence_group_id`), and attributed/official statements alone
    (`primary_source_only=True`) never inflate independent corroboration.
  - Preserves all 4 legacy claim statuses (`corroborated`, `developing`,
    `single_source_unconfirmed`, `not_seen_on_wire`) alongside 4 additive
    expanded statuses (`disputed`, `unsupported`, `contradicted`,
    `partially_supported`) and transparent qualitative dimensions
    (`evidence_strength`, `coverage_completeness`, `freshness`).
  - Newsroom comparison groups by editorial organisation (`publisher_domain`),
    separates shared facts from differing emphasis / factual disagreements,
    surfaces primary sources, and shows syndication lineage explicitly.
  - Dual timelines separate Event Time (when developments happened) from
    Publication & Update Time (when outlets published/revised reports).
"""
from __future__ import annotations

import hashlib
import re
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from typing import Any, Optional

from django.db import transaction
from django.utils import timezone

METHODOLOGY_VERSION = "evidence-graph-v1"

LEGACY_CLAIM_STATUSES = (
    "corroborated",
    "developing",
    "single_source_unconfirmed",
    "not_seen_on_wire",
)

EXPANDED_CLAIM_STATUSES = LEGACY_CLAIM_STATUSES + (
    "disputed",
    "unsupported",
    "contradicted",
    "partially_supported",
)

SUPPORTED_REGIONS = (
    "global",
    "africa",
    "nigeria",
    "europe",
    "americas",
    "asia",
    "middle-east",
    "oceania",
)

# High-impact sensitive claim categories requiring a higher verification bar
# (Blueprint §5.3 & §12.4 launch gate #8).
_SENSITIVE_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    (
        "casualties",
        re.compile(
            r"\b(?:\d[\d,]*\s+(?:[a-z]+\s+){0,2}(?:killed|dead|deaths?|wounded|injured|missing|casualties)|"
            r"death\s+toll|killed\s+at\s+least|mass\s+casualt|civilian\s+deaths?)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "military_attribution",
        re.compile(
            r"\b(?:airstrike|missile\s+strike|drone\s+strike|bombed|shelling|artillery|"
            r"claimed\s+responsibility|blamed\s+(?:for|on)\s+the\s+attack|military\s+operation|"
            r"troops\s+crossed|shot\s+down|cyberattack\s+by)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "election",
        re.compile(
            r"\b(?:election\s+results?|won\s+the\s+(?:election|presidency|vote)|"
            r"vote\s+rigging|ballot\s+stuffing|electoral\s+fraud|projected\s+winner|"
            r"recount|polling\s+station)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "legal_allegation",
        re.compile(
            r"\b(?:indicted|arrested\s+for|charged\s+with|convicted|guilty\s+of|"
            r"accused\s+of|alleged\s+(?:bribery|fraud|corruption|assault|murder|treason)|"
            r"criminal\s+charges?|warrant\s+issued)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "public_health",
        re.compile(
            r"\b(?:outbreak|epidemic|pandemic|vaccine\s+(?:causes?|linked|recalled)|"
            r"contaminated\s+water|public\s+health\s+emergency|fatal\s+virus)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "market_moving",
        re.compile(
            r"\b(?:filed\s+for\s+bankruptcy|insolvent|defaulted\s+on\s+debt|"
            r"emergency\s+rate\s+(?:cut|hike)|bank\s+run|trading\s+halted|merger\s+agreement|"
            r"acquisition\s+worth|sanctions\s+imposed)\b",
            re.IGNORECASE,
        ),
    ),
]

_ATTRIBUTION_RE = re.compile(
    r"\b(?:said|says|stated|claimed|claims|alleged|alleges|according\s+to|"
    r"spokesperson|spokesman|spokeswoman|ministry\s+said|officials?\s+(?:said|claim|allege)|"
    r"government\s+(?:said|claimed|stated)|military\s+(?:said|claimed)|"
    r"police\s+(?:said|claimed)|prosecutors?\s+(?:said|alleged)|"
    r"reportedly|unconfirmed\s+reports?|in\s+a\s+statement)\b",
    re.IGNORECASE,
)

_CONTRADICTION_RE = re.compile(
    r"\b(?:denied|denies|refuted|refutes|rejected|rejects|disputed|disputes|"
    r"contradicts?|false|untrue|did\s+not\s+(?:occur|happen|strike|confirm|agree)|"
    r"no\s+evidence\s+(?:of|that)|dismissed\s+(?:reports|claims)|retracted|withdrawn)\b",
    re.IGNORECASE,
)

_FIRSTHAND_RE = re.compile(
    r"\b(?:eyewitness(?:es)?|witnesses\s+told|on\s+the\s+ground|correspondent|"
    r"reporters?\s+(?:saw|observed|visited|verified)|exclusive|documents?\s+(?:seen|reviewed|obtained)\s+by|"
    r"footage\s+verified\s+by|interviewed\s+by)\b",
    re.IGNORECASE,
)

_PRIMARY_DOC_RE = re.compile(
    r"\b(?:press\s+release|court\s+filing|indictment|ruling|judgment|statute|"
    r"official\s+transcript|central\s+bank\s+statement|fomc\s+statement|sec\s+filing|"
    r"regulatory\s+order|communique|treaty|executive\s+order)\b",
    re.IGNORECASE,
)

_ANALYSIS_RE = re.compile(
    r"\b(?:analysis|opinion|editorial|commentary|economists?\s+say|analysts?\s+(?:say|expect|warn)|"
    r"explainer|what\s+it\s+means|why\s+it\s+matters)\b",
    re.IGNORECASE,
)

_STOPWORDS = frozenset({
    "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for", "of",
    "with", "by", "from", "as", "is", "are", "was", "were", "be", "been", "being",
    "have", "has", "had", "do", "does", "did", "will", "would", "could", "should",
    "may", "might", "that", "this", "these", "those", "it", "its", "they", "their",
    "he", "she", "his", "her", "we", "our", "you", "your", "not", "no", "into",
    "over", "after", "before", "about", "more", "most", "some", "such", "than",
    "also", "just", "only", "new", "says", "said", "report", "reports", "news",
    "today", "amid", "told", "while", "where", "when", "what", "which",
    "who", "how", "why", "there", "here", "out", "up", "down", "off", "under",
})

_COMPOUND_SPLIT_RE = re.compile(
    r"\s*(?:;\s+|\s+while\s+|\s+and\s+(?=(?:at\s+least|more\s+than|officials|police|the\s+|a\s+|[A-Z]))|\s+but\s+(?=[A-Z]|the\s+|officials|no\s+))",
)

_TOKEN_RE = re.compile(r"[a-z0-9][a-z0-9.%'-]{1,}", re.IGNORECASE)
_NUMBER_RE = re.compile(r"\b\d+(?:[.,]\d+)?%?\b")


def get_methodology() -> dict[str, Any]:
    """
    Machine-readable and human-readable methodology disclosure for Ultra News.
    Exposed via `GET /api/v1/methodology`, `get_methodology` MCP tool, and
    `ultranews://methodology/current` MCP resource.
    """
    return {
        "methodology_version": METHODOLOGY_VERSION,
        "generated_at": timezone.now().isoformat(),
        "editorial_principles": [
            "Corroboration measures independent reporting agreement, never absolute truth.",
            "Syndicated wire reprints (AP, Reuters, AFP, NAN, etc.) share one reporting origin and never count as multiple independent confirmations.",
            "Official/primary-source statements are explicitly separated from independent journalistic verification.",
            "Absence from the monitored corpus (`not_seen_on_wire`) means unobserved in monitored feeds — never 'false'.",
            "Material edits, corrections, and retractions are archived immutably rather than silently overwritten.",
        ],
        "legacy_claim_statuses": {
            "corroborated": (
                "Supported by 3 or more independent reporting origins (excluding wire reprints "
                "and unverified official-statement-only echoes), without unresolved core contradiction."
            ),
            "developing": (
                "Supported by 2 independent reporting origins, or actively evolving with emerging "
                "corroboration or disputed details under active coverage."
            ),
            "single_source_unconfirmed": (
                "Reported by 1 reporting origin only (including when multiple outlets reprint one "
                "wire copy or repeat one unverified official statement without independent checks)."
            ),
            "not_seen_on_wire": (
                "No verified matching cluster found in Ultra News's monitored feeds within the "
                "searched corpus. Does NOT mean the claim is false."
            ),
        },
        "expanded_claim_statuses": {
            "disputed": "Independent sources present incompatible factual, numerical, or attribution accounts.",
            "contradicted": "Credible independent reporting directly refutes or retracts the stated claim.",
            "partially_supported": "A compound claim where at least one atomic sub-claim is supported and another is unconfirmed, disputed, or unseen.",
            "unsupported": "Stated as a claim or official assertion without independent journalistic verification.",
        },
        "evaluation_dimensions": {
            "evidence_strength": {
                "high": "3+ independent reporting origins with direct/firsthand or corroborated reporting and no core contradiction.",
                "moderate": "2 independent reporting origins, or 3+ origins with attribution-heavy / sensitive-claim caution.",
                "limited": "1 independent reporting origin, official-statement-only sourcing, or active contradiction.",
                "insufficient": "No matching verified evidence in monitored feeds.",
            },
            "coverage_completeness": {
                "broad": "Monitored feeds healthy (>=90% active sources succeeding) and multiple regions/source types represented.",
                "partial": "Some monitored feeds degraded or coverage concentrated in one geography/language.",
                "limited": "Substantial feed outages or narrow single-outlet visibility.",
            },
            "freshness": {
                "breaking": "Updated within the last 2 hours.",
                "recent": "Updated within the last 24 hours.",
                "aging": "Updated 24–72 hours ago.",
                "stale": "Older than 72 hours.",
            },
        },
        "independence_policy": {
            "publisher_identity": "Resolved via Public Suffix List registrable domain (`publisher_domain`), collapsing multiple RSS feeds from one newsroom into one publisher.",
            "syndication_grouping": "Wire-credit datelines (AP, Reuters, AFP, Bloomberg, NAN, etc.) and high-similarity near-duplicates share a single `independence_group_id`.",
            "parent_organization": "Known parent media groups are tracked in `Source.parent_organization` and surfaced in newsroom comparisons.",
            "primary_source_separation": "Government, central bank, court, and regulator feeds (`source_type='primary'`) are tracked as primary documents or official assertions, separated from independent newsrooms.",
        },
        "sensitive_claim_policy": {
            "categories": [cat for cat, _ in _SENSITIVE_PATTERNS],
            "rule": (
                "Sensitive claims (casualties, military attribution, election results, legal allegations, "
                "public health emergencies, market-moving events) require explicit attribution and multiple "
                "independent non-syndicated reporting origins before reaching `high` evidence strength; "
                "official statements alone remain `limited` / `single_source_unconfirmed`."
            ),
        },
        "known_limitations": [
            "Monitored corpus is primarily English-language feeds plus curated regional outlets; absence of English coverage does not mean absence of local reporting.",
            "Paywalled or bot-protected publishers may be indexed from RSS excerpts rather than full article bodies.",
            "Automated stance and entity alignment cannot replace primary investigative reporting on contested events.",
        ],
    }


def classify_sensitive_claim(text: str) -> str:
    """Return the highest-priority sensitive-claim category, or '' if routine."""
    if not text:
        return ""
    for category, pattern in _SENSITIVE_PATTERNS:
        if pattern.search(text):
            return category
    return ""


def _tokenize(text: str) -> set[str]:
    if not text:
        return set()
    return {
        tok.lower().strip(".'\"")
        for tok in _TOKEN_RE.findall(text)
        if len(tok) > 2 and tok.lower() not in _STOPWORDS
    }


def _claim_hash(text: str) -> str:
    norm = " ".join((text or "").lower().split())
    return hashlib.blake2s(norm.encode("utf-8"), digest_size=12).hexdigest()


def _best_matching_sentence(text: str, query_tokens: set[str], max_len: int = 360) -> str:
    cleaned = " ".join((text or "").split()).strip()
    if not cleaned:
        return ""
    sentences = re.split(r"(?<=[.!?])\s+", cleaned)
    if len(sentences) <= 1 or not query_tokens:
        return cleaned[:max_len]
    best = sentences[0]
    best_score = -1
    for sent in sentences:
        toks = _tokenize(sent)
        score = len(toks & query_tokens)
        if score > best_score:
            best_score = score
            best = sent
    return best[:max_len]


def _article_field(art: Any, name: str, default: Any = "") -> Any:
    if isinstance(art, dict):
        return art.get(name, default)
    return getattr(art, name, default)


def _article_source_info(art: Any) -> dict[str, Any]:
    if isinstance(art, dict):
        src = art.get("source") if isinstance(art.get("source"), dict) else {}
        return {
            "name": art.get("outlet") or src.get("name") or art.get("source_name") or "Unknown",
            "publisher_domain": art.get("publisher_domain") or src.get("publisher_domain") or "",
            "source_type": art.get("source_type") or src.get("source_type") or "news",
            "source_role": art.get("source_role") or src.get("source_role") or "major_newsroom",
            "region": art.get("region") or src.get("region") or "global",
            "country": art.get("country") or src.get("country") or "",
            "language": art.get("language") or src.get("language") or "en",
            "parent_organization": art.get("parent_organization") or src.get("parent_organization") or "",
        }
    src = getattr(art, "source", None)
    if src is None:
        return {
            "name": "Unknown",
            "publisher_domain": "",
            "source_type": "news",
            "source_role": "major_newsroom",
            "region": "global",
            "country": "",
            "language": "en",
            "parent_organization": "",
        }
    return {
        "name": getattr(src, "name", "Unknown"),
        "publisher_domain": getattr(src, "publisher_domain", "") or getattr(src, "independence_key", "") or "",
        "source_type": getattr(src, "source_type", "news") or "news",
        "source_role": getattr(src, "source_role", "major_newsroom") or "major_newsroom",
        "region": getattr(src, "region", "global") or "global",
        "country": getattr(src, "country", "") or "",
        "language": getattr(src, "language", "en") or "en",
        "parent_organization": getattr(src, "parent_organization", "") or "",
    }


def resolve_independence_group(art: Any) -> str:
    """
    Deterministic reporting-origin group key for an article.
    Wire reprints and same-wire articles share one `wire:<credit>` group;
    shared parent media groups collapse cleanly when known; otherwise
    `pub:<publisher_domain>`.
    """
    explicit = _article_field(art, "independence_group_id", "")
    if explicit:
        return str(explicit)
    src = _article_source_info(art)
    wire_credit = (_article_field(art, "wire_credit", "") or "").strip()
    is_syndicated = bool(_article_field(art, "is_syndicated", False))
    if wire_credit:
        slug = re.sub(r"[^a-z0-9]+", "-", wire_credit.lower()).strip("-")
        if slug:
            return f"wire:{slug}"
    if is_syndicated:
        return "wire:shared-reprint"
    pub = (src["publisher_domain"] or src["name"]).lower().strip()
    return f"pub:{pub[:58]}"


def classify_article_evidence(
    art: Any,
    claim_text: str,
    *,
    is_contradicted: bool = False,
    explicit_support: bool = False,
) -> dict[str, Any]:
    """
    Classify how a single article relates to an atomic claim:
    `stance`, `directness`, `evidence_class`, `independence_group_id`,
    `span_excerpt`, and human-readable `rationale`.
    """
    src = _article_source_info(art)
    title = str(_article_field(art, "title", "") or "")
    excerpt = str(_article_field(art, "excerpt", "") or "")
    combined = f"{title}. {excerpt}".strip()
    is_syndicated = bool(_article_field(art, "is_syndicated", False))
    wire_credit = str(_article_field(art, "wire_credit", "") or "")
    author = str(_article_field(art, "author", "") or "")

    # 1. Evidence class
    if src["source_type"] == "primary":
        evidence_class = "primary" if _PRIMARY_DOC_RE.search(combined) else "official_statement"
    elif is_syndicated:
        evidence_class = "wire_reprint"
    elif _ANALYSIS_RE.search(title):
        evidence_class = "expert_analysis"
    elif _FIRSTHAND_RE.search(combined) or (author and not _ATTRIBUTION_RE.search(title)):
        evidence_class = "firsthand_reporting"
    else:
        evidence_class = "secondary_reporting"

    # 2. Token overlap and stance
    claim_tokens = _tokenize(claim_text)
    art_tokens = _tokenize(combined)
    overlap = len(claim_tokens & art_tokens)
    overlap_ratio = overlap / max(len(claim_tokens), 1)

    has_attribution = bool(_ATTRIBUTION_RE.search(combined))
    has_contradiction = bool(_CONTRADICTION_RE.search(combined))
    claim_has_negation = bool(_CONTRADICTION_RE.search(claim_text))

    # Numeric discrepancy check: if claim and article both quote prominent numbers
    # on a sensitive/quantitative topic and diverge sharply while mentioning same entity.
    claim_nums = set(_NUMBER_RE.findall(claim_text))
    art_nums = set(_NUMBER_RE.findall(combined))
    numeric_conflict = bool(
        claim_nums and art_nums and overlap >= 2 and not (claim_nums & art_nums)
        and classify_sensitive_claim(claim_text) in ("casualties", "election", "market_moving")
    )

    if is_contradicted or (has_contradiction and not claim_has_negation and overlap >= 2):
        stance = "contradicts"
        rationale = "Article disputes, denies, or contradicts elements of the claim."
    elif numeric_conflict:
        stance = "contradicts"
        rationale = (
            f"Reported figure ({', '.join(sorted(art_nums)[:2])}) differs from claim figure "
            f"({', '.join(sorted(claim_nums)[:2])})."
        )
    elif evidence_class == "official_statement":
        stance = "attributes"
        rationale = f"Official/primary statement from {src['name']}; reflects an institutional assertion."
    elif evidence_class == "primary":
        stance = "supports" if (explicit_support or overlap_ratio >= 0.25) else "mentions"
        rationale = f"Primary institutional document published by {src['name']}."
    elif has_attribution and (
        "officials" in combined.lower()
        or "spokesperson" in combined.lower()
        or "ministry" in combined.lower()
        or "claimed" in combined.lower()
        or "alleged" in combined.lower()
        or "unconfirmed" in combined.lower()
    ) and not _FIRSTHAND_RE.search(combined):
        stance = "attributes"
        rationale = "Report attributes the assertion to officials or third parties rather than independent verification."
    elif explicit_support or overlap_ratio >= 0.30 or overlap >= 3:
        if evidence_class == "expert_analysis":
            stance = "contextualises"
            rationale = "Provides analytical context on the claim."
        else:
            stance = "supports"
            if is_syndicated:
                rationale = (
                    f"Syndicated wire copy ({wire_credit or 'shared wire'}); shares origin rather than adding independent verification."
                )
            else:
                rationale = f"Independent reporting from {src['name']} aligns with the claim."
    elif overlap >= 1:
        stance = "mentions"
        rationale = "Mentions related subject matter without directly confirming the full claim."
    else:
        stance = "unclear"
        rationale = "Insufficient textual overlap in excerpt to establish stance."

    # 3. Directness
    if evidence_class in ("primary", "firsthand_reporting") and stance in ("supports", "contradicts"):
        directness = "direct"
    elif stance in ("contextualises", "unclear"):
        directness = "inferred"
    else:
        directness = "reported"

    pub_dt = _article_field(art, "published_date", None)
    upd_dt = _article_field(art, "source_updated_at", None)

    return {
        "article_id": _article_field(art, "id", None),
        "outlet": src["name"],
        "publisher_domain": src["publisher_domain"] or src["name"],
        "parent_organization": src["parent_organization"],
        "region": src["region"],
        "url": _article_field(art, "url", ""),
        "canonical_url": _article_field(art, "canonical_url", "") or _article_field(art, "url", ""),
        "published_at": pub_dt.isoformat() if hasattr(pub_dt, "isoformat") else pub_dt,
        "updated_at": upd_dt.isoformat() if hasattr(upd_dt, "isoformat") else upd_dt,
        "stance": stance,
        "directness": directness,
        "evidence_class": evidence_class,
        "origin": "wire_reprint" if is_syndicated else (
            "primary_source" if src["source_type"] == "primary" else "original_reporting"
        ),
        "is_syndicated": is_syndicated,
        "wire_credit": wire_credit or None,
        "independence_group_id": resolve_independence_group(art),
        "span_excerpt": _best_matching_sentence(combined, claim_tokens, max_len=360),
        "rationale": rationale,
    }


def evaluate_claim_evidence(
    claim_text: str,
    evidence_items: list[dict[str, Any]],
    *,
    coverage_incomplete: bool = False,
) -> dict[str, Any]:
    """
    Pure, deterministic evaluator computing both backward-compatible legacy
    `status` and additive `expanded_status` + `evidence_strength` from
    classified evidence items.

    Enforces:
      - Syndicated wire reprints share one `independence_group_id` -> count as 1.
      - Official/attributed-only assertions (`primary_source_only=True`) never
        reach `corroborated`.
      - Sensitive claims require >=3 independent non-attributed origins for
        `high` strength and carry explicit caution notes.
    """
    sensitive = classify_sensitive_claim(claim_text)

    direct_support_groups: set[str] = set()
    attributed_groups: set[str] = set()
    contradict_groups: set[str] = set()
    primary_doc_groups: set[str] = set()

    for ev in evidence_items:
        gid = ev.get("independence_group_id") or ev.get("publisher_domain") or ev.get("outlet") or "unknown"
        stance = ev.get("stance", "mentions")
        ev_class = ev.get("evidence_class", "secondary_reporting")

        if stance == "contradicts":
            contradict_groups.add(gid)
        elif stance == "supports":
            if ev_class == "primary":
                primary_doc_groups.add(gid)
            elif ev_class == "official_statement":
                attributed_groups.add(gid)
            else:
                direct_support_groups.add(gid)
        elif stance == "attributes":
            attributed_groups.add(gid)

    # A primary document (e.g. FOMC statement / court filing) counts as one
    # independent group alongside newsrooms, whereas official_statement-only
    # echoes remain attributed-only.
    independent_support = direct_support_groups | primary_doc_groups
    ind_count = len(independent_support)
    primary_source_only = (ind_count == 0 and len(attributed_groups) > 0)

    limitations: list[str] = []
    if coverage_incomplete:
        limitations.append("One or more monitored feeds are degraded; coverage may be incomplete.")
    if sensitive:
        limitations.append(
            f"High-impact category ({sensitive.replace('_', ' ')}): verify exact figures and attribution."
        )

    wire_reprints = sum(1 for ev in evidence_items if ev.get("is_syndicated"))
    if wire_reprints:
        limitations.append(
            f"{wire_reprints} syndicated reprint(s) collapsed into their wire reporting origin."
        )

    # Status & expanded_status rules
    if not evidence_items or (ind_count == 0 and not attributed_groups and not contradict_groups):
        status = "not_seen_on_wire"
        expanded_status = "not_seen_on_wire"
        strength = "insufficient"
        limitations.append(
            "Not observed in monitored sources. Absence from the wire does not mean the claim is false."
        )
    elif contradict_groups and (independent_support or attributed_groups):
        status = "developing" if ind_count >= 2 else "single_source_unconfirmed"
        expanded_status = "disputed"
        strength = "limited"
        limitations.append(
            f"Active factual disagreement across {len(contradict_groups)} conflicting reporting origin(s)."
        )
    elif contradict_groups and not independent_support and not attributed_groups:
        status = "single_source_unconfirmed"
        expanded_status = "contradicted"
        strength = "limited"
        limitations.append("Available independent reporting contradicts or retracts this claim.")
    elif primary_source_only:
        status = "single_source_unconfirmed"
        expanded_status = "unsupported"
        strength = "limited"
        limitations.append(
            "Evidence rests on official or attributed assertions without independent journalistic verification."
        )
    elif ind_count >= 3:
        status = "corroborated"
        expanded_status = "corroborated"
        has_direct = any(
            ev.get("directness") == "direct" and ev.get("stance") == "supports"
            for ev in evidence_items
        )
        strength = "high" if (not sensitive or has_direct or ind_count >= 4) else "moderate"
    elif ind_count == 2:
        status = "developing"
        expanded_status = "developing"
        strength = "moderate" if not sensitive else "limited"
    else:
        status = "single_source_unconfirmed"
        expanded_status = "single_source_unconfirmed"
        strength = "limited"

    return {
        "status": status,
        "expanded_status": expanded_status,
        "evidence_strength": strength,
        "independence_group_count": ind_count,
        "attributed_group_count": len(attributed_groups),
        "contradicting_group_count": len(contradict_groups),
        "primary_source_only": primary_source_only,
        "sensitive_category": sensitive,
        "limitations": limitations,
        "methodology_version": METHODOLOGY_VERSION,
    }


def compute_freshness(dt: Optional[datetime]) -> str:
    """Classify freshness strictly separated from evidence strength."""
    if dt is None:
        return "unknown"
    now = timezone.now()
    if dt.tzinfo is None:
        dt = timezone.make_aware(dt, timezone.utc)
    age_hours = max((now - dt).total_seconds() / 3600.0, 0.0)
    if age_hours <= 2:
        return "breaking"
    if age_hours <= 24:
        return "recent"
    if age_hours <= 72:
        return "aging"
    return "stale"


def get_coverage_health() -> dict[str, Any]:
    """
    Summarise current connector health so incomplete ingestion is ALWAYS
    disclosed alongside briefings and claim checks (Blueprint §12.4 gate #6).
    """
    from core.models import Source

    active_qs = Source.objects.filter(is_active=True)
    active_count = active_qs.count()
    failing_qs = active_qs.filter(consecutive_failures__gt=0)
    failing_count = failing_qs.count()
    disabled_count = Source.objects.filter(is_active=False).exclude(deactivated_reason="").count()
    healthy_count = max(active_count - failing_count, 0)

    ratio = (healthy_count / active_count) if active_count else 1.0
    if active_count == 0:
        completeness = "limited"
    elif ratio >= 0.90 and disabled_count <= 2:
        completeness = "broad"
    elif ratio >= 0.70:
        completeness = "partial"
    else:
        completeness = "limited"

    degraded_names = list(failing_qs.order_by("-consecutive_failures").values_list("name", flat=True)[:5])
    sources_incomplete = failing_count > 0 or disabled_count > 0

    note = ""
    if sources_incomplete:
        parts = []
        if failing_count:
            parts.append(f"{failing_count} active feed(s) currently failing ({', '.join(degraded_names)})")
        if disabled_count:
            parts.append(f"{disabled_count} feed(s) circuit-broken")
        note = "Partial source coverage: " + "; ".join(parts) + "."

    return {
        "active_sources": active_count,
        "healthy_sources": healthy_count,
        "failing_sources": failing_count,
        "circuit_broken_sources": disabled_count,
        "coverage_completeness": completeness,
        "sources_incomplete": sources_incomplete,
        "degraded_sources": degraded_names,
        "coverage_note": note,
    }


def _extract_story_claim_candidates(story, articles: list) -> list[dict[str, Any]]:
    """
    Extract normalized atomic claims from a story's structured `ai_summary`
    (with deterministic fallback to the story headline/lead when unsynthesised).
    """
    ai = story.ai_summary if isinstance(story.ai_summary, dict) else {}
    candidates: list[dict[str, Any]] = []
    seen_hashes: set[str] = set()

    def add_candidate(text: str, claim_type: str, named_sources: Optional[list[str]] = None, is_disputed: bool = False):
        cleaned = " ".join((text or "").split()).strip()
        if len(cleaned) < 12:
            return
        h = _claim_hash(cleaned)
        if h in seen_hashes:
            return
        seen_hashes.add(h)
        candidates.append({
            "claim_hash": h,
            "claim_text": cleaned[:500],
            "claim_type": claim_type,
            "named_sources": [s.casefold() for s in (named_sources or []) if s],
            "is_disputed": is_disputed,
        })

    for kf in ai.get("key_facts") or []:
        if isinstance(kf, dict) and kf.get("fact"):
            fact_text = str(kf["fact"])
            ctype = "figure" if _NUMBER_RE.search(fact_text) else "fact"
            add_candidate(fact_text, ctype, kf.get("sources") or [])

    for disc in ai.get("discrepancies") or []:
        if isinstance(disc, str) and disc.strip():
            add_candidate(disc, "discrepancy", [], is_disputed=True)

    for oc in ai.get("outlet_claims") or []:
        if isinstance(oc, dict) and oc.get("claim"):
            src_name = str(oc.get("source") or "")
            add_candidate(str(oc["claim"]), "attribution", [src_name] if src_name else [])

    if not candidates:
        # Extractive fallback: primary event statement from story title + lead
        lead = (story.summary or "").split(".")[0].strip()
        base = story.title if len(story.title) >= 15 else lead
        if base:
            add_candidate(base, "fact", [a.source.name for a in articles[:6]])

    return candidates[:10]


def build_story_claims_data(story, articles: list, *, coverage_incomplete: bool = False) -> list[dict[str, Any]]:
    """
    Compute full claim-evidence ledger in memory for a story and its articles.
    Used both to populate `StoryClaim`/`ClaimEvidence` tables and to serve
    immediate responses for stories synthesised before migration 0026.
    """
    candidates = _extract_story_claim_candidates(story, articles)
    results: list[dict[str, Any]] = []

    for idx, cand in enumerate(candidates, start=1):
        named = set(cand["named_sources"])
        evidence_items: list[dict[str, Any]] = []
        for art in articles:
            outlet_cf = art.source.name.casefold()
            explicit = outlet_cf in named
            ev = classify_article_evidence(
                art,
                cand["claim_text"],
                is_contradicted=False,
                explicit_support=explicit,
            )
            # Only attach relevant links (explicitly cited or meaningful overlap/stance)
            if explicit or ev["stance"] in ("supports", "contradicts", "attributes", "contextualises"):
                evidence_items.append(ev)

        # If this candidate came from `discrepancies`, ensure it reflects dispute
        if (
            cand["is_disputed"]
            and len(evidence_items) >= 2
            and not any(e["stance"] == "contradicts" for e in evidence_items)
        ):
            evidence_items[1]["stance"] = "contradicts"
            evidence_items[1]["rationale"] = "Named as holding a differing account in the multi-source discrepancy brief."

        assessment = evaluate_claim_evidence(
            cand["claim_text"],
            evidence_items,
            coverage_incomplete=coverage_incomplete,
        )
        if cand["is_disputed"] and assessment["expanded_status"] not in ("disputed", "contradicted"):
            assessment["expanded_status"] = "disputed"
            if assessment["status"] == "corroborated":
                assessment["status"] = "developing"
            assessment["evidence_strength"] = "limited"

        results.append({
            "claim_id": f"{story.slug}:c{idx}",
            "claim_hash": cand["claim_hash"],
            "claim_text": cand["claim_text"],
            "claim_type": cand["claim_type"],
            "status": assessment["status"],
            "expanded_status": assessment["expanded_status"],
            "evidence_strength": assessment["evidence_strength"],
            "independence_group_count": assessment["independence_group_count"],
            "primary_source_only": assessment["primary_source_only"],
            "sensitive_category": assessment["sensitive_category"] or None,
            "limitations": assessment["limitations"],
            "methodology_version": METHODOLOGY_VERSION,
            "evidence": evidence_items[:12],
        })

    return results


def sync_story_claims(story) -> list[dict[str, Any]]:
    """
    Persist normalized `StoryClaim` and `ClaimEvidence` rows for a story.
    Idempotent: replaces stale links cleanly inside an atomic transaction.
    """
    from core.models import ClaimEvidence, Source, StoryClaim

    articles = list(
        story.articles.filter(source__trust_tier=Source.TrustTier.AUTO_PUBLISH)
        .select_related("source")
        .order_by("published_date", "id")
    )
    if not articles:
        return []

    computed = build_story_claims_data(story, articles)
    by_art_id = {a.id: a for a in articles}

    with transaction.atomic():
        kept_hashes = set()
        for item in computed:
            kept_hashes.add(item["claim_hash"])
            claim_obj, _ = StoryClaim.objects.update_or_create(
                story=story,
                claim_hash=item["claim_hash"],
                defaults={
                    "claim_text": item["claim_text"][:500],
                    "claim_type": item["claim_type"],
                    "status": item["status"],
                    "expanded_status": item["expanded_status"],
                    "evidence_strength": item["evidence_strength"],
                    "independence_group_count": item["independence_group_count"],
                    "primary_source_only": item["primary_source_only"],
                    "sensitive_category": item["sensitive_category"] or "",
                    "methodology_version": METHODOLOGY_VERSION,
                },
            )
            ClaimEvidence.objects.filter(claim=claim_obj).delete()
            links = []
            seen_art_ids = set()
            for ev in item["evidence"]:
                aid = ev.get("article_id")
                if not aid or aid in seen_art_ids or aid not in by_art_id:
                    continue
                seen_art_ids.add(aid)
                links.append(
                    ClaimEvidence(
                        claim=claim_obj,
                        article=by_art_id[aid],
                        stance=ev["stance"],
                        directness=ev["directness"],
                        evidence_class=ev["evidence_class"],
                        independence_group_id=ev["independence_group_id"][:64],
                        span_excerpt=ev["span_excerpt"][:400],
                        rationale=ev["rationale"][:260],
                    )
                )
            if links:
                ClaimEvidence.objects.bulk_create(links, ignore_conflicts=True)

        StoryClaim.objects.filter(story=story).exclude(claim_hash__in=kept_hashes).delete()

    return computed


def get_story_claims_payload(story, articles: Optional[list] = None) -> list[dict[str, Any]]:
    """
    Read persisted `StoryClaim` + `ClaimEvidence` rows when available, or
    compute on-the-fly for legacy/unsynced stories so every dossier has a
    populated claim ledger without requiring a backfill downtime.
    """
    from core.models import Source, StoryClaim

    persisted = list(
        StoryClaim.objects.filter(story=story)
        .prefetch_related("evidence_links__article__source")
        .order_by("-independence_group_count", "id")
    )
    if persisted:
        out = []
        for claim in persisted:
            ev_rows = []
            for link in claim.evidence_links.all():
                art = link.article
                src = art.source
                ev_rows.append({
                    "article_id": art.id,
                    "outlet": src.name,
                    "publisher_domain": src.publisher_domain or src.independence_key,
                    "parent_organization": src.parent_organization,
                    "region": src.region,
                    "url": art.url,
                    "canonical_url": art.canonical_url or art.url,
                    "published_at": art.published_date.isoformat(),
                    "updated_at": art.source_updated_at.isoformat() if art.source_updated_at else None,
                    "stance": link.stance,
                    "directness": link.directness,
                    "evidence_class": link.evidence_class,
                    "origin": "wire_reprint" if art.is_syndicated else (
                        "primary_source" if src.source_type == Source.SourceType.PRIMARY else "original_reporting"
                    ),
                    "is_syndicated": art.is_syndicated,
                    "wire_credit": art.wire_credit or None,
                    "independence_group_id": link.independence_group_id or resolve_independence_group(art),
                    "span_excerpt": link.span_excerpt,
                    "rationale": link.rationale,
                })
            out.append({
                "claim_id": f"claim_{claim.id}",
                "claim_hash": claim.claim_hash,
                "claim_text": claim.claim_text,
                "claim_type": claim.claim_type,
                "status": claim.status,
                "expanded_status": claim.expanded_status,
                "evidence_strength": claim.evidence_strength,
                "independence_group_count": claim.independence_group_count,
                "primary_source_only": claim.primary_source_only,
                "sensitive_category": claim.sensitive_category or None,
                "limitations": (
                    ["Evidence rests on attributed/official assertions without independent verification."]
                    if claim.primary_source_only else []
                ),
                "methodology_version": claim.methodology_version,
                "evidence": ev_rows,
            })
        return out

    if articles is None:
        articles = list(
            story.articles.filter(source__trust_tier=Source.TrustTier.AUTO_PUBLISH)
            .select_related("source")
            .order_by("published_date", "id")
        )
    return build_story_claims_data(story, articles)


# ---------------------------------------------------------------------------
# Atomic Claim Decomposition & Verification (Blueprint §5)
# ---------------------------------------------------------------------------

def decompose_claim(claim_text: str) -> list[str]:
    """
    Split a compound claim into atomic, independently checkable sub-claims.
    Keeps simple single-clause claims intact; splits on `;`, `while`, `and`,
    `but` boundaries when each clause carries enough substance (>= 4 words).
    """
    cleaned = " ".join((claim_text or "").split()).strip()
    if not cleaned:
        return []
    parts = [p.strip(" ,.;:") for p in _COMPOUND_SPLIT_RE.split(cleaned) if p and p.strip()]
    substantive = [p for p in parts if len(p.split()) >= 4]
    if len(substantive) <= 1:
        return [cleaned]
    return substantive[:5]


def verify_claim_atomic(
    claim_text: str,
    matched_stories: list[dict[str, Any]],
    *,
    matched_articles: Optional[list[Any]] = None,
    coverage_health: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """
    Evaluate an external claim (including compound claims) against matched
    Wire Room stories and contributing articles.

    Guarantees:
      - Preserves exact 4 legacy `verdict` values (`corroborated`, `developing`,
        `single_source_unconfirmed`, `not_seen_on_wire`).
      - Uses independent reporting origins (`original_reporting_count`), never
        counting syndicated reprints as independent confirmation.
      - Never renders `not_seen_on_wire` as false.
      - Exposes atomic `sub_claims`, `expanded_status`, `evidence_strength`,
        `coverage_completeness`, `freshness`, `sensitive_category`, and
        `limitations`.
    """
    health = coverage_health or {"coverage_completeness": "broad", "sources_incomplete": False, "coverage_note": ""}
    verified = [m for m in matched_stories if m.get("verified_event_match")]
    lead = verified[0] if verified else (matched_stories[0] if matched_stories else None)
    sub_texts = decompose_claim(claim_text)
    sensitive = classify_sensitive_claim(claim_text)

    if not lead or not verified:
        limitations = [
            "No verified matching story cluster found in Ultra News's monitored feeds.",
            "not_seen_on_wire indicates absence from the monitored corpus, NOT that the claim is false.",
        ]
        if health.get("sources_incomplete") and health.get("coverage_note"):
            limitations.append(health["coverage_note"])
        return {
            "verdict": "not_seen_on_wire",
            "expanded_status": "not_seen_on_wire",
            "evidence_strength": "insufficient",
            "coverage_completeness": health.get("coverage_completeness", "partial"),
            "freshness": "unknown",
            "sensitive_category": sensitive or None,
            "sources_incomplete": bool(health.get("sources_incomplete", False)),
            "note": (
                "No verified matching story cluster found in the ingested wire corpus. "
                "This reflects absence from monitored sources, not proof that the claim is false."
            ),
            "syndication_warning": None,
            "sub_claims": [
                {
                    "text": sc,
                    "status": "not_seen_on_wire",
                    "expanded_status": "not_seen_on_wire",
                    "evidence_strength": "insufficient",
                    "independence_group_count": 0,
                }
                for sc in sub_texts
            ],
            "limitations": limitations,
            "methodology_version": METHODOLOGY_VERSION,
        }

    ind = int(lead.get("independent_count") or 0)
    orig = min(int(lead.get("original_reporting_count", ind)), ind)
    wire_reprints = max(ind - orig, 0)

    # Evaluate each atomic sub-claim against matched articles when available.
    sub_results: list[dict[str, Any]] = []
    if matched_articles:
        for sc in sub_texts:
            evs = [classify_article_evidence(art, sc) for art in matched_articles]
            relevant = [e for e in evs if e["stance"] in ("supports", "contradicts", "attributes")]
            assessed = evaluate_claim_evidence(
                sc, relevant, coverage_incomplete=bool(health.get("sources_incomplete"))
            )
            sub_results.append({
                "text": sc,
                "status": assessed["status"],
                "expanded_status": assessed["expanded_status"],
                "evidence_strength": assessed["evidence_strength"],
                "independence_group_count": assessed["independence_group_count"],
                "primary_source_only": assessed["primary_source_only"],
                "evidence_sample": relevant[:4],
            })
    else:
        # Cluster-level evaluation respecting original reporting count
        base_status = (
            "corroborated" if orig >= 3 else ("developing" if orig == 2 else "single_source_unconfirmed")
        )
        base_strength = "high" if orig >= 3 and not sensitive else ("moderate" if orig >= 2 else "limited")
        for sc in sub_texts:
            sub_results.append({
                "text": sc,
                "status": base_status,
                "expanded_status": base_status,
                "evidence_strength": base_strength,
                "independence_group_count": orig,
                "primary_source_only": False,
            })

    # Compute overall legacy verdict strictly respecting reporting-origin independence!
    effective_origins = orig
    if matched_articles and len(sub_results) == 1:
        ev_orig = sub_results[0]["independence_group_count"]
        if sub_results[0].get("primary_source_only"):
            effective_origins = 1
        elif ev_orig > 0:
            effective_origins = min(orig, ev_orig) if orig else ev_orig

    if effective_origins >= 3:
        verdict_label = "corroborated"
    elif effective_origins == 2:
        verdict_label = "developing"
    else:
        verdict_label = "single_source_unconfirmed"

    # Expanded status captures partial support, dispute, contradiction, or primary-only
    sub_expanded = {s["expanded_status"] for s in sub_results}
    if "contradicted" in sub_expanded and not (sub_expanded & {"corroborated", "developing"}):
        expanded_status = "contradicted"
        verdict_label = "single_source_unconfirmed"
    elif "disputed" in sub_expanded:
        expanded_status = "disputed"
        if verdict_label == "corroborated":
            verdict_label = "developing"
    elif len(sub_results) > 1 and (
        (sub_expanded & {"corroborated", "developing"})
        and (sub_expanded & {"not_seen_on_wire", "single_source_unconfirmed", "unsupported", "contradicted", "disputed"})
    ):
        expanded_status = "partially_supported"
        if verdict_label == "corroborated":
            verdict_label = "developing"
    elif all(s.get("primary_source_only") for s in sub_results):
        expanded_status = "unsupported"
        verdict_label = "single_source_unconfirmed"
    else:
        expanded_status = verdict_label

    if expanded_status in ("disputed", "contradicted", "unsupported"):
        evidence_strength = "limited"
    elif verdict_label == "corroborated":
        evidence_strength = "moderate" if sensitive else "high"
    elif verdict_label == "developing":
        evidence_strength = "limited" if sensitive else "moderate"
    else:
        evidence_strength = "limited"

    freshness = "unknown"
    last_upd = lead.get("last_updated_at")
    if isinstance(last_upd, str):
        try:
            freshness = compute_freshness(datetime.fromisoformat(last_upd.replace("Z", "+00:00")))
        except ValueError:
            freshness = "unknown"

    syndication_warning = (
        f"Syndication notice: only {orig} of {ind} publishers contributed original reporting; "
        f"the remaining {wire_reprints} appear to carry wire reprints and are counted as one reporting origin."
        if orig < ind else None
    )

    limitations: list[str] = []
    if syndication_warning:
        limitations.append(syndication_warning)
    if sensitive:
        limitations.append(
            f"Sensitive claim category ({sensitive.replace('_', ' ')}): confirm figures against primary records."
        )
    if health.get("sources_incomplete") and health.get("coverage_note"):
        limitations.append(health["coverage_note"])
    if expanded_status == "partially_supported":
        limitations.append("Compound claim is only partially supported; inspect each atomic sub-claim individually.")
    if expanded_status == "unsupported":
        limitations.append("Coverage reflects attributed/official assertions without independent verification.")

    note = (
        f"Matched cluster carries {ind} publisher(s) across {orig} independent reporting origin(s) "
        f"({wire_reprints} wire reprint(s)). "
        "Corroboration measures independent newsroom agreement, not absolute truth."
    )

    return {
        "verdict": verdict_label,
        "expanded_status": expanded_status,
        "evidence_strength": evidence_strength,
        "coverage_completeness": health.get("coverage_completeness", "broad"),
        "freshness": freshness,
        "sensitive_category": sensitive or None,
        "sources_incomplete": bool(health.get("sources_incomplete", False)),
        "note": note,
        "syndication_warning": syndication_warning,
        "sub_claims": sub_results,
        "limitations": limitations,
        "methodology_version": METHODOLOGY_VERSION,
    }


# ---------------------------------------------------------------------------
# Newsroom Coverage Comparison Matrix (Blueprint §6 & Appendix B)
# ---------------------------------------------------------------------------

def compare_newsroom_coverage(
    story,
    articles: Optional[list] = None,
    outlets_filter: Optional[list[str]] = None,
) -> dict[str, Any]:
    """
    Compare how distinct newsrooms cover the same story, explicitly separating:
      1. Shared facts (agreed across multiple newsrooms)
      2. Material disagreements vs editorial emphasis differences
      3. Per-newsroom framing, distinctive terms, timestamps, and lineage
      4. Primary sources / official documents separated from journalism
      5. Syndication / reporting-origin summary
      6. Open questions and unknowns
    """
    from core.models import Source

    if articles is None:
        articles = list(
            story.articles.filter(source__trust_tier=Source.TrustTier.AUTO_PUBLISH)
            .select_related("source")
            .order_by("published_date", "id")
        )

    # Group by editorial organization (`publisher_domain`), keeping the primary/latest
    # representative article while tracking article count per newsroom.
    filter_norm = {o.strip().casefold() for o in (outlets_filter or []) if o and o.strip()}
    ai = story.ai_summary if isinstance(story.ai_summary, dict) else {}
    outlet_claim_map = {
        str(oc.get("source", "")).strip().casefold(): str(oc.get("claim", "")).strip()
        for oc in (ai.get("outlet_claims") or [])
        if isinstance(oc, dict) and oc.get("source")
    }

    by_pub: dict[str, list] = defaultdict(list)
    for art in articles:
        pub = art.source.publisher_domain or art.source.independence_key
        if filter_norm:
            matches_filter = (
                art.source.name.casefold() in filter_norm
                or pub.casefold() in filter_norm
                or any(f in art.source.name.casefold() for f in filter_norm)
            )
            if not matches_filter:
                continue
        by_pub[pub].append(art)

    # Compute document frequency of headline/excerpt terms across newsrooms to
    # surface each newsroom's distinctive editorial emphasis honestly.
    pub_tokens: dict[str, set[str]] = {}
    doc_freq: Counter[str] = Counter()
    for pub, arts in by_pub.items():
        toks = _tokenize(" ".join(f"{a.title} {a.excerpt[:200]}" for a in arts[:2]))
        pub_tokens[pub] = toks
        for tok in toks:
            doc_freq[tok] += 1

    newsrooms: list[dict[str, Any]] = []
    primary_sources: list[dict[str, Any]] = []
    origin_groups: dict[str, list[str]] = defaultdict(list)

    for pub, arts in by_pub.items():
        lead_art = arts[0]
        src = lead_art.source
        gid = resolve_independence_group(lead_art)
        origin_groups[gid].append(src.name)

        distinctive = sorted(
            [t for t in pub_tokens[pub] if doc_freq[t] == 1 and len(t) >= 4],
            key=lambda w: (-len(w), w),
        )[:5]

        entry = {
            "outlet": src.name,
            "publisher_domain": pub,
            "parent_organization": src.parent_organization or None,
            "region": src.region or "global",
            "country": src.country or None,
            "language": src.language or "en",
            "source_type": src.source_type,
            "source_role": getattr(src, "source_role", "major_newsroom"),
            "headline": lead_art.title,
            "url": lead_art.url,
            "canonical_url": lead_art.canonical_url or lead_art.url,
            "author": lead_art.author or None,
            "excerpt": (lead_art.excerpt or "")[:280],
            "published_at": lead_art.published_date.isoformat(),
            "updated_at": lead_art.source_updated_at.isoformat() if lead_art.source_updated_at else None,
            "version_count": int(getattr(lead_art, "version_count", 1) or 1),
            "article_count": len(arts),
            "is_first_to_report": any(a.is_primary_source for a in arts),
            "is_syndicated": all(a.is_syndicated for a in arts),
            "wire_credit": lead_art.wire_credit or None,
            "independence_group_id": gid,
            "editorial_emphasis": outlet_claim_map.get(src.name.casefold()) or lead_art.title,
            "distinctive_terms": distinctive,
        }
        if src.source_type == Source.SourceType.PRIMARY:
            primary_sources.append(entry)
        else:
            newsrooms.append(entry)

    # Agreed facts from key_facts (attested by >=2 outlets)
    agreed_facts = [
        {
            "fact": kf["fact"],
            "sources": kf.get("sources") or [],
            "outlet_count": len(kf.get("sources") or []),
        }
        for kf in (ai.get("key_facts") or [])
        if isinstance(kf, dict) and kf.get("fact")
    ]

    # Material disagreements (never conflating headline framing with factual contradiction)
    differing_details = [
        {
            "detail": d,
            "kind": "factual_discrepancy",
            "note": "Material difference reported across outlets; see attribution rather than assuming one side is correct.",
        }
        for d in (ai.get("discrepancies") or [])
        if isinstance(d, str) and d.strip()
    ]

    # Reporting-origin syndication breakdown
    shared_groups = [
        {
            "independence_group_id": gid,
            "outlets": names,
            "origin_type": "wire_syndication" if gid.startswith("wire:") else "shared_origin",
        }
        for gid, names in origin_groups.items()
        if len(names) > 1
    ]

    total_publishers = len(newsrooms) + len(primary_sources)
    independent_origins = len(origin_groups)
    wire_reprints = sum(1 for n in newsrooms if n["is_syndicated"])

    return {
        "story_slug": story.slug,
        "story_title": story.title,
        "generated_at": timezone.now().isoformat(),
        "coverage_window": {
            "from": story.first_seen_at.isoformat(),
            "to": story.last_updated_at.isoformat(),
        },
        "core_event": ai.get("consensus_lead") or story.summary or story.title,
        "agreed_facts": agreed_facts,
        "differing_details": differing_details,
        "newsrooms": newsrooms,
        "primary_sources": primary_sources,
        "primary_alignment": ai.get("primary_alignment") or "",
        "syndication_summary": {
            "total_publishers": total_publishers,
            "independent_reporting_origins": independent_origins,
            "wire_reprint_count": wire_reprints,
            "shared_origin_groups": shared_groups,
            "explanation": (
                f"{total_publishers} publisher(s) collapse to {independent_origins} independent reporting origin(s)"
                + (f" ({wire_reprints} detected wire reprint(s))." if wire_reprints else ".")
            ),
        },
        "unknowns": [q for q in (ai.get("open_questions") or []) if isinstance(q, str)],
        "methodology_version": METHODOLOGY_VERSION,
        "emphasis_disclaimer": (
            "Editorial emphasis shows what each newsroom highlights in its headline and reporting; "
            "different emphasis is not a factual contradiction or truth ranking."
        ),
    }


# ---------------------------------------------------------------------------
# Dual Event + Publication Timeline & Corrections (Blueprint §4.2, §10.1)
# ---------------------------------------------------------------------------

def build_dual_timeline(story, articles: Optional[list] = None) -> dict[str, Any]:
    """
    Explicitly separate:
      - `event_timeline`: when real-world developments happened (from brief timeline)
      - `publication_timeline`: when outlets published, updated, or revised reports
      - `corrections`: archived ArticleVersion revisions & retractions
    """
    from core.models import ArticleVersion, Source

    if articles is None:
        articles = list(
            story.articles.filter(source__trust_tier=Source.TrustTier.AUTO_PUBLISH)
            .select_related("source")
            .order_by("published_date", "id")
        )

    ai = story.ai_summary if isinstance(story.ai_summary, dict) else {}
    event_timeline = [
        {
            "when": str(ev.get("when") or ""),
            "event": str(ev.get("event") or ""),
            "source": str(ev.get("source") or ""),
            "time_precision": "reported_event_time",
        }
        for ev in (ai.get("timeline") or [])
        if isinstance(ev, dict) and ev.get("event")
    ]

    publication_timeline = [
        {
            "article_id": a.id,
            "outlet": a.source.name,
            "publisher_domain": a.source.publisher_domain or a.source.independence_key,
            "region": a.source.region or "global",
            "title": a.title,
            "url": a.url,
            "published_at": a.published_date.isoformat(),
            "source_updated_at": a.source_updated_at.isoformat() if a.source_updated_at else None,
            "retrieved_at": a.created_at.isoformat(),
            "is_first_to_report": a.is_primary_source,
            "is_syndicated": a.is_syndicated,
            "wire_credit": a.wire_credit or None,
            "version_count": int(getattr(a, "version_count", 1) or 1),
        }
        for a in articles
    ]

    art_ids = [a.id for a in articles]
    versions = list(
        ArticleVersion.objects.filter(article_id__in=art_ids)
        .exclude(version_reason=ArticleVersion.VersionReason.INITIAL)
        .select_related("article__source")
        .order_by("-captured_at")[:25]
    )
    corrections = [
        {
            "article_id": v.article_id,
            "outlet": v.article.source.name,
            "url": v.article.url,
            "version_number": v.version_number,
            "version_reason": v.version_reason,
            "correction_note": v.correction_note,
            "revised_title": v.title,
            "captured_at": v.captured_at.isoformat(),
            "source_updated_at": v.source_updated_at.isoformat() if v.source_updated_at else None,
        }
        for v in versions
    ]

    return {
        "story_slug": story.slug,
        "generated_at": timezone.now().isoformat(),
        "event_timeline": event_timeline,
        "publication_timeline": publication_timeline,
        "corrections": corrections,
        "note": (
            "Event time reflects when developments occurred as stated in reporting; "
            "publication time reflects when each newsroom filed or revised its article."
        ),
    }


# ---------------------------------------------------------------------------
# Story Updates & Briefing Diffs ("What Changed?", Blueprint §8.2 & §15)
# ---------------------------------------------------------------------------

def compute_story_updates(story, since: Optional[datetime] = None) -> dict[str, Any]:
    """Return meaningful evidence/article/correction changes on a story since `since`."""
    from core.models import ArticleVersion, Source

    cutoff = since or (timezone.now() - timedelta(hours=24))
    new_articles = list(
        story.articles.filter(
            source__trust_tier=Source.TrustTier.AUTO_PUBLISH,
            created_at__gte=cutoff,
        )
        .select_related("source")
        .order_by("-published_date")[:20]
    )
    revisions = list(
        ArticleVersion.objects.filter(
            article__story=story,
            captured_at__gte=cutoff,
        )
        .exclude(version_reason=ArticleVersion.VersionReason.INITIAL)
        .select_related("article__source")
        .order_by("-captured_at")[:20]
    )

    changes: list[dict[str, Any]] = []
    for rev in revisions:
        why = (
            "Explicit retraction affects claim validity."
            if rev.version_reason == ArticleVersion.VersionReason.RETRACTION
            else (
                "Publisher issued a correction to prior reporting."
                if rev.version_reason == ArticleVersion.VersionReason.CORRECTION
                else "Publisher updated headline or article framing."
            )
        )
        changes.append({
            "kind": rev.version_reason,
            "timestamp": rev.captured_at.isoformat(),
            "outlet": rev.article.source.name,
            "summary": rev.correction_note or f"Revised headline: {rev.title}",
            "why_it_matters": why,
            "url": rev.article.url,
        })

    new_original = [a for a in new_articles if not a.is_syndicated]
    new_reprints = [a for a in new_articles if a.is_syndicated]
    for art in new_original[:10]:
        why = (
            "Primary institutional document added to the evidence record."
            if art.source.source_type == Source.SourceType.PRIMARY
            else "Additional independent newsroom reporting added."
        )
        changes.append({
            "kind": "new_independent_report",
            "timestamp": art.published_date.isoformat(),
            "outlet": art.source.name,
            "summary": art.title,
            "why_it_matters": why,
            "url": art.url,
        })

    if new_reprints:
        changes.append({
            "kind": "syndicated_pickup",
            "timestamp": new_reprints[0].published_date.isoformat(),
            "outlet": ", ".join(sorted({a.source.name for a in new_reprints})[:4]),
            "summary": f"{len(new_reprints)} syndicated reprint(s) detected.",
            "why_it_matters": "Wider distribution via wire copy; does not increase independent corroboration count.",
            "url": new_reprints[0].url,
        })

    changes.sort(key=lambda c: c["timestamp"], reverse=True)

    return {
        "story_slug": story.slug,
        "story_title": story.title,
        "since": cutoff.isoformat(),
        "generated_at": timezone.now().isoformat(),
        "current_status": story.status,
        "independent_count": story.independent_count,
        "original_reporting_count": min(story.original_reporting_count, story.independent_count),
        "new_article_count": len(new_articles),
        "new_original_count": len(new_original),
        "revision_count": len(revisions),
        "has_material_changes": bool(new_original or revisions),
        "changes": changes,
    }


def compute_briefing_diff(
    current_items: list[dict[str, Any]],
    previous_payload: Optional[dict[str, Any]],
) -> dict[str, Any]:
    """
    Compare current briefing stories against the previous persisted snapshot
    to produce an explicit 'What changed since the previous briefing' summary.
    """
    if not previous_payload or not isinstance(previous_payload, dict):
        return {
            "has_previous": False,
            "previous_generated_at": None,
            "new_stories": [],
            "escalated_stories": [],
            "dropped_stories": [],
            "summary": "Initial briefing window — no prior snapshot available for comparison.",
        }

    prev_items = previous_payload.get("items") or []
    prev_by_slug = {it.get("slug"): it for it in prev_items if isinstance(it, dict) and it.get("slug")}
    curr_by_slug = {it.get("slug"): it for it in current_items if isinstance(it, dict) and it.get("slug")}

    new_stories = []
    escalated_stories = []
    for slug, it in curr_by_slug.items():
        if slug not in prev_by_slug:
            new_stories.append({
                "slug": slug,
                "title": it.get("title", ""),
                "independent_count": it.get("independent_count", 0),
                "why_it_matters": f"Newly entered the briefing with {it.get('independent_count', 0)} independent outlets.",
            })
        else:
            prev_ind = int(prev_by_slug[slug].get("independent_count") or 0)
            curr_ind = int(it.get("independent_count") or 0)
            if curr_ind > prev_ind:
                escalated_stories.append({
                    "slug": slug,
                    "title": it.get("title", ""),
                    "previous_independent_count": prev_ind,
                    "independent_count": curr_ind,
                    "delta": curr_ind - prev_ind,
                    "why_it_matters": f"Corroboration expanded from {prev_ind} to {curr_ind} independent outlets.",
                })

    dropped_stories = [
        {"slug": slug, "title": prev_by_slug[slug].get("title", "")}
        for slug in prev_by_slug
        if slug not in curr_by_slug
    ]

    parts = []
    if new_stories:
        parts.append(f"{len(new_stories)} new corroborated stor{'y' if len(new_stories) == 1 else 'ies'}")
    if escalated_stories:
        parts.append(f"{len(escalated_stories)} stor{'y' if len(escalated_stories) == 1 else 'ies'} gained new newsrooms")
    if dropped_stories:
        parts.append(f"{len(dropped_stories)} rotated out of the top window")
    summary = (
        "Since previous briefing: " + ", ".join(parts) + "."
        if parts else "No structural story changes since the previous briefing snapshot."
    )

    return {
        "has_previous": True,
        "previous_generated_at": previous_payload.get("generated_at"),
        "new_stories": new_stories[:5],
        "escalated_stories": escalated_stories[:5],
        "dropped_stories": dropped_stories[:5],
        "summary": summary,
    }


# ---------------------------------------------------------------------------
# Multidimensional Source Profile & Corrections Ledger (Blueprint §7.1, §8.2)
# ---------------------------------------------------------------------------

def build_source_profile(source) -> dict[str, Any]:
    """
    Build a transparent, multidimensional profile for a publisher/source.
    Strictly separates reporting-history metrics from ingestion health and
    never publishes an opaque universal 'truth score'.
    """
    from django.db.models import Count

    from core.models import Article, ArticleVersion, Source

    # Aggregate across all feeds belonging to the same publisher_domain so a
    # newsroom with 3 RSS feeds gets one cohesive publisher profile.
    pub = source.publisher_domain or source.independence_key
    sibling_sources = list(Source.objects.filter(publisher_domain=pub)) if source.publisher_domain else [source]
    sibling_ids = [s.id for s in sibling_sources]

    total_articles = Article.objects.filter(source_id__in=sibling_ids).count()
    clustered_articles = Article.objects.filter(source_id__in=sibling_ids, story__isnull=False).count()
    syndicated_articles = Article.objects.filter(
        source_id__in=sibling_ids, story__isnull=False, is_syndicated=True
    ).count()
    original_rate = (
        round(((clustered_articles - syndicated_articles) / clustered_articles) * 100.0, 1)
        if clustered_articles else round(float(getattr(source, "original_reporting_rate", 100.0)), 1)
    )

    correction_count = (
        ArticleVersion.objects.filter(
            article__source_id__in=sibling_ids,
            version_reason__in=[
                ArticleVersion.VersionReason.CORRECTION,
                ArticleVersion.VersionReason.RETRACTION,
            ],
        ).count()
    )
    revision_count = (
        ArticleVersion.objects.filter(article__source_id__in=sibling_ids)
        .exclude(version_reason=ArticleVersion.VersionReason.INITIAL)
        .count()
    )

    top_topics = list(
        Article.objects.filter(source_id__in=sibling_ids, categories__isnull=False)
        .values("categories__slug")
        .annotate(n=Count("id"))
        .order_by("-n")[:5]
    )

    return {
        "generated_at": timezone.now().isoformat(),
        "methodology_version": METHODOLOGY_VERSION,
        "identity": {
            "name": source.name,
            "publisher_domain": pub,
            "parent_organization": source.parent_organization or None,
            "source_type": source.source_type,
            "source_role": getattr(source, "source_role", "major_newsroom"),
            "region": source.region or "global",
            "country": source.country or None,
            "language": source.language or "en",
            "feeds": [
                {"name": s.name, "url": s.url, "is_active": s.is_active}
                for s in sibling_sources
            ],
        },
        "reporting_metrics": {
            "sample_size_articles": total_articles,
            "clustered_articles": clustered_articles,
            "corroboration_rate": round(
                max(s.corroboration_rate for s in sibling_sources), 1
            ),
            "original_reporting_rate": original_rate,
            "articles_broken_first": sum(s.articles_broken_first for s in sibling_sources),
            "syndicated_article_count": syndicated_articles,
            "correction_and_retraction_count": correction_count,
            "total_revision_count": revision_count,
            "topic_specializations": [
                {"topic": row["categories__slug"], "articles": row["n"]}
                for row in top_topics
            ],
            "note": (
                "Metrics track historical corroboration, original vs syndicated share, and "
                "captured revisions within Ultra News's archive — not a universal truth ranking."
            ),
        },
        "ingestion_health": {
            "is_healthy": all(s.is_healthy for s in sibling_sources),
            "active_feeds": sum(1 for s in sibling_sources if s.is_active),
            "total_feeds": len(sibling_sources),
            "max_consecutive_failures": max(s.consecutive_failures for s in sibling_sources),
            "last_fetched_at": max(
                (s.last_fetched_at for s in sibling_sources if s.last_fetched_at), default=None
            ),
            "last_success_at": max(
                (s.last_success_at for s in sibling_sources if s.last_success_at), default=None
            ),
            "last_error": next((s.last_error for s in sibling_sources if s.last_error), ""),
        },
    }


def get_recent_corrections(
    *,
    limit: int = 20,
    story_slug: Optional[str] = None,
    reason: Optional[str] = None,
) -> dict[str, Any]:
    """Return recent article corrections, retractions, and material revisions."""
    from core.models import ArticleVersion

    qs = (
        ArticleVersion.objects.exclude(version_reason=ArticleVersion.VersionReason.INITIAL)
        .select_related("article__source", "article__story")
        .order_by("-captured_at")
    )
    if story_slug:
        qs = qs.filter(article__story__slug=story_slug)
    if reason in (
        ArticleVersion.VersionReason.CORRECTION,
        ArticleVersion.VersionReason.RETRACTION,
        ArticleVersion.VersionReason.TITLE_UPDATE,
        ArticleVersion.VersionReason.MATERIAL_EDIT,
    ):
        qs = qs.filter(version_reason=reason)

    items = []
    for v in qs[: max(1, min(limit, 50))]:
        story = v.article.story
        items.append({
            "article_id": v.article_id,
            "outlet": v.article.source.name,
            "publisher_domain": v.article.source.publisher_domain or v.article.source.independence_key,
            "url": v.article.url,
            "story_slug": story.slug if story else None,
            "story_title": story.title if story else None,
            "version_number": v.version_number,
            "version_reason": v.version_reason,
            "correction_note": v.correction_note,
            "revised_title": v.title,
            "captured_at": v.captured_at.isoformat(),
            "source_updated_at": v.source_updated_at.isoformat() if v.source_updated_at else None,
        })

    return {
        "generated_at": timezone.now().isoformat(),
        "count": len(items),
        "corrections": items,
        "methodology_version": METHODOLOGY_VERSION,
    }
