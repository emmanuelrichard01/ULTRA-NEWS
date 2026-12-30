"""
Directed Information Cascade & Scoop-Origin DAG Reconstruction.

Reconstructs causal reporting lineage inside a story cluster instead of treating
all articles as a flat set or naively crediting the earliest timestamp:

  - **Signal 1 (Explicit Cross-Outlet Attribution & Outbound Links)**: Matches
    phrases like ``"according to X"``, ``"first reported by X"``, ``"citing X"``,
    ``"as reported by X"``, ``"told X"``, ``"via X"``, and outbound ``<a href>``
    links against both monitored publishers AND major unmonitored scoop outlets
    (FT, WSJ, Bloomberg, Reuters, AP, AFP, NYT, WaPo, Politico, Axios, The
    Information, etc.), creating typed ``external_origins`` virtual nodes
    (``ext:<slug>``) when an unmonitored outlet broke the story. Explicit
    attribution ALWAYS overrides timestamp ordering (immune to feed clock skew).
  - **Signal 2 (Quote-Stripped Asymmetric 5-Gram Containment)**: Strips direct
    quotes (``"..."``, ``“...”``, ``«...»``) and boilerplate datelines BEFORE
    computing ``C(v_j <= v_i) = |S_5(v_j) & S_5(v_i)| / max(1, |S_5(v_j)|)`` so
    two independent newsrooms quoting the same official press release are NEVER
    falsely flagged as plagiarism or wire syndication.
  - **Signal 3 (Wire Datelines & Corporate Ownership)**: Recognizes AP, Reuters,
    AFP, UPI, Yonhap, Anadolu, PA Media, dpa, EFE, NAN, Bloomberg, and Xinhua
    datelines plus ``parent_organization`` links.

Clean Architecture boundary: the DAG builder ``build_cascade_dag`` operates
strictly on pure Python dataclasses/dicts with ZERO Django ORM imports.
``build_story_cascade`` is the thin boundary adapter reading Django models or
plain dicts.
"""
from __future__ import annotations

import html
import re
import unicodedata
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlparse

SCHEMA_VERSION = "cascade-v1"
CLOCK_JITTER_SECONDS = 15 * 60  # 15-minute feed-clock tolerance
WIRE_CONTAINMENT_THRESHOLD = 0.55
CITATION_CONTAINMENT_THRESHOLD = 0.25
MIN_SHARED_SHINGLES = 4
MIN_SHINGLE_COUNT = 5

# ---------------------------------------------------------------------------
# Outlet & wire gazetteer (monitored + major unmonitored scoop origins)
# ---------------------------------------------------------------------------

# (slug, canonical_name, domains, aliases)
_KNOWN_OUTLETS: tuple[tuple[str, str, tuple[str, ...], tuple[str, ...]], ...] = (
    ("ap", "Associated Press", ("apnews.com",), ("associated press", "the associated press", "ap")),
    ("reuters", "Reuters", ("reuters.com",), ("reuters", "thomson reuters")),
    ("afp", "AFP", ("afp.com",), ("afp", "agence france-presse", "agence france presse")),
    ("upi", "UPI", ("upi.com",), ("upi", "united press international")),
    ("yonhap", "Yonhap News Agency", ("yna.co.kr",), ("yonhap", "yonhap news", "yonhap news agency")),
    ("anadolu", "Anadolu Agency", ("aa.com.tr",), ("anadolu", "anadolu agency")),
    ("pa-media", "PA Media", ("pa.media",), ("pa media", "press association")),
    ("dpa", "dpa", ("dpa.com",), ("dpa", "deutsche presse-agentur")),
    ("efe", "EFE", ("efe.com",), ("efe", "agencia efe")),
    ("nan", "News Agency of Nigeria", ("nannews.ng",), ("news agency of nigeria", "nan")),
    ("xinhua", "Xinhua", ("xinhuanet.com", "news.cn"), ("xinhua", "xinhua news agency")),
    ("bloomberg", "Bloomberg", ("bloomberg.com",), ("bloomberg", "bloomberg news")),
    ("ft", "Financial Times", ("ft.com",), ("financial times", "the financial times", "ft")),
    ("wsj", "The Wall Street Journal", ("wsj.com",), ("wall street journal", "the wall street journal", "wsj")),
    ("nyt", "The New York Times", ("nytimes.com",), ("new york times", "the new york times", "nyt")),
    ("wapo", "The Washington Post", ("washingtonpost.com",), ("washington post", "the washington post", "wapo")),
    ("politico", "Politico", ("politico.com", "politico.eu"), ("politico", "politico europe")),
    ("axios", "Axios", ("axios.com",), ("axios",)),
    ("the-information", "The Information", ("theinformation.com",), ("the information",)),
    ("bbc", "BBC News", ("bbci.co.uk", "bbc.com", "bbc.co.uk"), ("bbc", "bbc news")),
    ("guardian", "The Guardian", ("theguardian.com",), ("the guardian", "guardian")),
    ("aljazeera", "Al Jazeera", ("aljazeera.com",), ("al jazeera",)),
    ("cnn", "CNN", ("cnn.com",), ("cnn",)),
    ("nbc", "NBC News", ("nbcnews.com",), ("nbc", "nbc news")),
    ("cbs", "CBS News", ("cbsnews.com",), ("cbs", "cbs news")),
    ("abc-news", "ABC News", ("abcnews.go.com",), ("abc news",)),
    ("npr", "NPR", ("npr.org",), ("npr", "national public radio")),
    ("sky-news", "Sky News", ("skynews.com", "news.sky.com"), ("sky news",)),
    ("france24", "France 24", ("france24.com",), ("france 24", "france24")),
    ("dw", "Deutsche Welle", ("dw.com",), ("deutsche welle", "dw")),
    ("economist", "The Economist", ("economist.com",), ("the economist", "economist")),
    ("cnbc", "CNBC", ("cnbc.com",), ("cnbc",)),
    ("semafor", "Semafor", ("semafor.com",), ("semafor",)),
    ("propublica", "ProPublica", ("propublica.org",), ("propublica",)),
    ("techcrunch", "TechCrunch", ("techcrunch.com",), ("techcrunch",)),
    ("the-verge", "The Verge", ("theverge.com",), ("the verge",)),
    ("wired", "Wired", ("wired.com",), ("wired",)),
    ("ars-technica", "Ars Technica", ("arstechnica.com",), ("ars technica",)),
    ("premium-times", "Premium Times", ("premiumtimesng.com",), ("premium times",)),
    ("punch", "The Punch", ("punchng.com",), ("the punch", "punch newspapers")),
    ("channels-tv", "Channels Television", ("channelstv.com",), ("channels tv", "channels television")),
    ("nairametrics", "Nairametrics", ("nairametrics.com",), ("nairametrics",)),
    ("daily-maverick", "Daily Maverick", ("dailymaverick.co.za",), ("daily maverick",)),
    ("elpais", "El País", ("elpais.com",), ("el pais", "el país")),
    ("euronews", "Euronews", ("euronews.com",), ("euronews",)),
    ("lemonde", "Le Monde", ("lemonde.fr",), ("le monde",)),
    ("spiegel", "Der Spiegel", ("spiegel.de",), ("der spiegel", "spiegel")),
    ("nikkei", "Nikkei Asia", ("asia.nikkei.com", "nikkei.com"), ("nikkei", "nikkei asia")),
    ("scmp", "South China Morning Post", ("scmp.com",), ("south china morning post", "scmp")),
    ("the-hindu", "The Hindu", ("thehindu.com",), ("the hindu",)),
    ("cna", "CNA", ("channelnewsasia.com",), ("channel newsasia", "channel news asia")),
    ("dawn", "Dawn", ("dawn.com",), ("dawn",)),
    ("rappler", "Rappler", ("rappler.com",), ("rappler",)),
    ("smh", "Sydney Morning Herald", ("smh.com.au",), ("sydney morning herald",)),
    ("jpost", "The Jerusalem Post", ("jpost.com",), ("jerusalem post", "the jerusalem post")),
    ("arab-news", "Arab News", ("arabnews.com",), ("arab news",)),
    ("middle-east-eye", "Middle East Eye", ("middleeasteye.net",), ("middle east eye",)),
    ("stat-news", "STAT News", ("statnews.com",), ("stat news",)),
    ("rest-of-world", "Rest of World", ("restofworld.org",), ("rest of world",)),
    ("404-media", "404 Media", ("404media.co",), ("404 media",)),
)

# Canonical wire services and their native domains (a wire's own domain is the
# origin, never a syndicated reprint of itself).
_WIRE_ORIGIN_DOMAINS: dict[str, set[str]] = {
    "AP": {"apnews.com"},
    "Reuters": {"reuters.com"},
    "AFP": {"afp.com"},
    "UPI": {"upi.com"},
    "Yonhap": {"yna.co.kr"},
    "Anadolu": {"aa.com.tr"},
    "PA Media": {"pa.media"},
    "dpa": {"dpa.com"},
    "EFE": {"efe.com"},
    "NAN": {"nannews.ng"},
    "Bloomberg": {"bloomberg.com"},
    "Xinhua": {"xinhuanet.com", "news.cn"},
}

_WIRE_SLUG_AND_NAME: dict[str, tuple[str, str]] = {
    "AP": ("ap", "Associated Press"),
    "Reuters": ("reuters", "Reuters"),
    "AFP": ("afp", "AFP"),
    "UPI": ("upi", "UPI"),
    "Yonhap": ("yonhap", "Yonhap News Agency"),
    "Anadolu": ("anadolu", "Anadolu Agency"),
    "PA Media": ("pa-media", "PA Media"),
    "dpa": ("dpa", "dpa"),
    "EFE": ("efe", "EFE"),
    "NAN": ("nan", "News Agency of Nigeria"),
    "Bloomberg": ("bloomberg", "Bloomberg"),
    "Xinhua": ("xinhua", "Xinhua"),
}

_BY = r"(?:^|\n|[—–\-|]\s*)By\s+"
_WIRE_DATELINE_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("AP", re.compile(
        rf"\(\s*AP\s*\)|\bAssociated Press\b\s*[—–\-:]|{_BY}(?:The\s+)?Associated Press\b|\bAP\s+Photo\b",
        re.IGNORECASE,
    )),
    ("Reuters", re.compile(
        rf"\(\s*Reuters\s*\)|{_BY}Reuters\b|\bReuters\s*[—–\-]\s|Reporting by .{{3,60}};\s*Editing by",
        re.IGNORECASE,
    )),
    ("AFP", re.compile(
        rf"\(\s*AFP\s*\)|\bAgence France-Presse\b|{_BY}AFP\b|\bAFP\s*[—–\-]\s",
        re.IGNORECASE,
    )),
    ("UPI", re.compile(
        rf"\(\s*UPI\s*\)|\bUnited Press International\b|{_BY}UPI\b|\bUPI\s*[—–\-]\s",
        re.IGNORECASE,
    )),
    ("Yonhap", re.compile(
        rf"\(\s*Yonhap\s*\)|{_BY}Yonhap\b|\bYonhap\s*[—–\-]\s",
        re.IGNORECASE,
    )),
    ("Anadolu", re.compile(
        rf"\(\s*AA\s*\)|\bAnadolu Agency\b|{_BY}Anadolu\b",
        re.IGNORECASE,
    )),
    ("PA Media", re.compile(
        rf"\(\s*PA(?:\s+Media)?\s*\)|{_BY}PA\s+Media\b",
        re.IGNORECASE,
    )),
    ("dpa", re.compile(
        rf"\(\s*dpa\s*\)|{_BY}dpa\b|\bdpa\s*[—–\-]\s",
        re.IGNORECASE,
    )),
    ("EFE", re.compile(
        rf"\(\s*EFE\s*\)|{_BY}EFE\b|\bAgencia\s+EFE\b|\bEFE\s*[—–\-]\s",
        re.IGNORECASE,
    )),
    ("NAN", re.compile(
        rf"\(\s*NAN\s*\)|\bNews Agency of Nigeria\b|{_BY}NAN\b",
        re.IGNORECASE,
    )),
    ("Bloomberg", re.compile(
        rf"\(\s*Bloomberg\s*\)|{_BY}Bloomberg(?:\s+News)?\b",
        re.IGNORECASE,
    )),
    ("Xinhua", re.compile(
        rf"\(\s*Xinhua\s*\)|{_BY}Xinhua\b",
        re.IGNORECASE,
    )),
)

# ---------------------------------------------------------------------------
# Quote stripping & text normalization helpers
# ---------------------------------------------------------------------------

_HTML_TAG_RE = re.compile(r"<[^>]+>")
_HREF_RE = re.compile(r"""<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']""", re.IGNORECASE)
_DOUBLE_QUOTE_RE = re.compile(r'"[^"\n]{6,}"|“[^”\n]{6,}”|«[^»\n]{6,}»')
_SINGLE_QUOTE_SPAN_RE = re.compile(r"(?<!\w)[‘'][^’'\n]{12,}[’'](?!\w)")
_DATELINE_PREFIX_RE = re.compile(
    r"^(?:[A-Z][A-Z\s.,/]{2,35}\s*(?:\([A-Za-z0-9.\s-]{2,20}\))?\s*[—–\-:]+\s*|"
    r"By\s+[A-Z][A-Za-z.\s-]{2,45}\s*[—–\-|:]\s*)",
    re.MULTILINE,
)
_BOILERPLATE_TAIL_RE = re.compile(
    r"(?:Reporting by .{3,80};\s*Editing by .{3,80}\.?|"
    r"With reporting (?:by|from) .{3,80}\.?|"
    r"Copyright \d{4} .{3,60}\.?)",
    re.IGNORECASE,
)
_WORD_RE = re.compile(r"[a-z0-9]+")


def strip_quotes_and_datelines(text: str) -> str:
    """
    Remove direct quotations and boilerplate wire datelines/credits before
    computing n-gram containment.

    Prevents independent newsrooms quoting the same official press release or
    speech from appearing as wire syndication or plagiarism.
    """
    if not text:
        return ""
    plain = html.unescape(_HTML_TAG_RE.sub(" ", text))
    plain = _DOUBLE_QUOTE_RE.sub(" ", plain)
    plain = _SINGLE_QUOTE_SPAN_RE.sub(" ", plain)
    plain = _DATELINE_PREFIX_RE.sub(" ", plain)
    plain = _BOILERPLATE_TAIL_RE.sub(" ", plain)
    return " ".join(plain.split()).strip()


def build_quote_stripped_shingles(text: str, k: int = 5) -> set[tuple[str, ...]]:
    """Build word k-gram set over quote-stripped, dateline-stripped text."""
    cleaned = strip_quotes_and_datelines(text).lower()
    words = _WORD_RE.findall(cleaned)
    if len(words) < k:
        return set()
    return {tuple(words[i:i + k]) for i in range(len(words) - k + 1)}


def quote_stripped_containment(
    child_text: str,
    parent_text: str,
    *,
    k: int = 5,
) -> tuple[float, int]:
    """
    Compute asymmetric quote-stripped k-gram containment:

        C(v_child <= v_parent) = |S_k(v_child) & S_k(v_parent)| / max(1, |S_k(v_child)|)

    Returns ``(containment_ratio, shared_shingle_count)``.
    """
    s_child = build_quote_stripped_shingles(child_text, k=k)
    s_parent = build_quote_stripped_shingles(parent_text, k=k)
    if len(s_child) < MIN_SHINGLE_COUNT or len(s_parent) < MIN_SHINGLE_COUNT:
        return 0.0, 0
    shared = len(s_child & s_parent)
    if shared < MIN_SHARED_SHINGLES:
        return 0.0, shared
    return shared / max(1, len(s_child)), shared


def detect_cascade_wire_credit(title: str = "", excerpt: str = "", body_text: str = "") -> str:
    """Detect an explicit upstream wire agency dateline/byline, or return ''."""
    plain_body = _HTML_TAG_RE.sub(" ", body_text or "")
    sample = f"{title or ''}\n{excerpt or ''}\n{plain_body[:900]}\n{plain_body[-400:]}"
    for agency, pattern in _WIRE_DATELINE_PATTERNS:
        if pattern.search(sample):
            return agency
    return ""


def _extract_host_domain(url: str) -> str:
    if not url:
        return ""
    host = (urlparse(url).hostname or "").lower().strip(".")
    if host.startswith("www."):
        host = host[4:]
    return host


def _extract_outbound_domains(raw_html_or_text: str, explicit_links: Sequence[str] = ()) -> set[str]:
    domains: set[str] = set()
    for link in explicit_links or ():
        dom = _extract_host_domain(str(link))
        if dom:
            domains.add(dom)
    if raw_html_or_text and "<a" in raw_html_or_text.lower():
        for href in _HREF_RE.findall(raw_html_or_text):
            dom = _extract_host_domain(href)
            if dom:
                domains.add(dom)
    return domains


def _parse_datetime_utc(value: Any) -> datetime | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)
    if isinstance(value, str):
        try:
            dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                return dt.replace(tzinfo=timezone.utc)
            return dt.astimezone(timezone.utc)
        except ValueError:
            return None
    return None


def _normalize_org(org: str) -> str:
    folded = unicodedata.normalize("NFKD", org or "").encode("ascii", "ignore").decode("ascii")
    return re.sub(r"[^a-z0-9]+", " ", folded.lower()).strip()


def _slugify_name(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", (name or "").lower()).strip("-")
    return slug[:40] or "external"


# ---------------------------------------------------------------------------
# Pure domain input & DAG builder
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class CascadeArticleInput:
    """Pure-Python article representation for causal cascade reconstruction."""

    article_id: int | str
    domain: str
    outlet_name: str
    parent_organization: str = ""
    source_role: str = "major_newsroom"
    source_type: str = "news"
    title: str = ""
    excerpt: str = ""
    url: str = ""
    published_at: datetime | str | None = None
    wire_credit: str = ""
    is_syndicated: bool = False
    body_text: str = ""
    outbound_links: tuple[str, ...] = ()


def _coerce_cascade_input(item: CascadeArticleInput | Mapping[str, Any], idx: int) -> CascadeArticleInput:
    if isinstance(item, CascadeArticleInput):
        return item
    d = dict(item)
    links_raw = d.get("outbound_links") or ()
    links = tuple(str(x) for x in links_raw if x)
    return CascadeArticleInput(
        article_id=d.get("article_id") if d.get("article_id") is not None else (d.get("id") if d.get("id") is not None else idx),
        domain=str(d.get("domain") or d.get("publisher_domain") or "").strip().lower(),
        outlet_name=str(d.get("outlet_name") or d.get("outlet") or d.get("domain") or f"Outlet {idx}").strip(),
        parent_organization=str(d.get("parent_organization") or "").strip(),
        source_role=str(d.get("source_role") or "major_newsroom").strip().lower(),
        source_type=str(d.get("source_type") or "news").strip().lower(),
        title=str(d.get("title") or ""),
        excerpt=str(d.get("excerpt") or ""),
        url=str(d.get("url") or ""),
        published_at=d.get("published_at") or d.get("published_date"),
        wire_credit=str(d.get("wire_credit") or "").strip(),
        is_syndicated=bool(d.get("is_syndicated", False)),
        body_text=str(d.get("body_text") or ""),
        outbound_links=links,
    )


def _domain_matches(candidate: str, target: str) -> bool:
    c = (candidate or "").lower().strip(".")
    t = (target or "").lower().strip(".")
    if not c or not t:
        return False
    return c == t or c.endswith(f".{t}") or t.endswith(f".{c}")


def _build_attribution_patterns(
    items: list[CascadeArticleInput],
) -> tuple[list[tuple[str, str, tuple[str, ...], re.Pattern[str]]], dict[str, tuple[str, str]]]:
    """
    Build compiled explicit-attribution regexes and domain->(slug, name) lookup
    covering both known global outlets and every outlet present in the cluster.
    """
    registry: dict[str, tuple[str, set[str], set[str]]] = {}
    domain_to_entry: dict[str, tuple[str, str]] = {}

    for slug, name, domains, aliases in _KNOWN_OUTLETS:
        dom_set = {d.lower() for d in domains}
        alias_set = {a.lower() for a in aliases if len(a) >= 2}
        registry[slug] = (name, dom_set, alias_set)
        for dom in dom_set:
            domain_to_entry[dom] = (slug, name)

    # Register cluster-specific publishers so custom outlets are matched too.
    for it in items:
        dom = it.domain.lower().strip()
        if dom and dom in domain_to_entry:
            slug, _ = domain_to_entry[dom]
            if it.outlet_name and len(it.outlet_name) >= 3:
                registry[slug][2].add(it.outlet_name.lower())
            continue
        slug = _slugify_name(it.outlet_name or dom)
        if slug not in registry:
            aliases = set()
            if it.outlet_name and len(it.outlet_name) >= 3:
                aliases.add(it.outlet_name.lower())
                if it.outlet_name.lower().startswith("the "):
                    aliases.add(it.outlet_name[4:].lower())
            registry[slug] = (it.outlet_name or dom, {dom} if dom else set(), aliases)
        else:
            if dom:
                registry[slug][1].add(dom)
            if it.outlet_name and len(it.outlet_name) >= 3:
                registry[slug][2].add(it.outlet_name.lower())
        if dom:
            domain_to_entry[dom] = (slug, registry[slug][0])

    # Attribution cue prefixes/suffixes
    compiled: list[tuple[str, str, tuple[str, ...], re.Pattern[str]]] = []
    for slug, (name, doms, aliases) in registry.items():
        if not aliases:
            continue
        # Sort longest aliases first so "The New York Times" beats "NYT".
        sorted_aliases = sorted(aliases, key=len, reverse=True)
        # Short acronyms (<= 3 chars like AP, FT, WSJ, NYT, BBC, CNN, AFP) require
        # strict word boundary & case-awareness in ambiguous contexts, while multi-word
        # names match case-insensitively.
        alias_alt = "|".join(re.escape(a) for a in sorted_aliases)
        pattern = re.compile(
            rf"(?:"
            rf"(?:first\s+reported\s+by|as\s+(?:first\s+)?reported\s+by|"
            rf"according\s+to(?:\s+(?:a|an)\s+(?:report|investigation|exclusive)\s+(?:by|in|from))?|"
            rf"citing(?:\s+(?:a|an)\s+(?:report|investigation)\s+(?:by|in|from))?|"
            rf"reported\s+by|told|via|quoting|in\s+an\s+interview\s+with)\s+(?:the\s+)?(?P<a1>{alias_alt})\b"
            rf"|\b(?P<a2>{alias_alt})\s+(?:first\s+)?reported\b"
            rf"|\b(?:a|an)\s+(?P<a3>{alias_alt})\s+(?:report|exclusive|investigation)\b"
            rf")",
            re.IGNORECASE,
        )
        compiled.append((slug, name, tuple(sorted(doms)), pattern))

    return compiled, domain_to_entry


def _detect_explicit_attributions(
    item: CascadeArticleInput,
    text: str,
    outbound_domains: set[str],
    compiled_patterns: list[tuple[str, str, tuple[str, ...], re.Pattern[str]]],
    domain_to_entry: dict[str, tuple[str, str]],
) -> list[tuple[str, str, tuple[str, ...], str]]:
    """
    Return ``[(slug, display_name, known_domains, evidence_cue), ...]`` for every
    external publisher explicitly credited by ``item`` (excluding self-credit).
    """
    found: list[tuple[str, str, tuple[str, ...], str]] = []
    seen_slugs: set[str] = set()
    self_dom = item.domain.lower()
    self_name = item.outlet_name.lower()

    # 1. Textual attribution phrases
    plain = html.unescape(_HTML_TAG_RE.sub(" ", text))
    for slug, name, doms, pat in compiled_patterns:
        if any(_domain_matches(self_dom, d) for d in doms) or (self_name and self_name == name.lower()):
            continue
        match = pat.search(plain)
        if not match:
            continue
        matched_alias = (match.group("a1") or match.group("a2") or match.group("a3") or "").strip()
        # Guard ultra-short 2-3 letter acronyms ("ap", "ft", "dw", "aa") against
        # lowercase accidental matches inside prose (e.g. "via ap" vs "via AP").
        if len(matched_alias) <= 3 and matched_alias.islower():
            continue
        if slug not in seen_slugs:
            seen_slugs.add(slug)
            cue_phrase = " ".join(match.group(0).split())[:80]
            found.append((slug, name, doms, f"attribution:{cue_phrase}"))

    # 2. Outbound link domain matching
    for link_dom in sorted(outbound_domains):
        if _domain_matches(self_dom, link_dom):
            continue
        for known_dom, (slug, name) in domain_to_entry.items():
            if _domain_matches(link_dom, known_dom) and slug not in seen_slugs:
                seen_slugs.add(slug)
                found.append((slug, name, (known_dom,), f"outbound_link:{link_dom}"))
                break

    return found


def _would_create_cycle(parent_map: dict[int, int], child_idx: int, parent_idx: int) -> bool:
    curr: int | None = parent_idx
    seen: set[int] = {child_idx}
    while curr is not None:
        if curr in seen:
            return True
        seen.add(curr)
        curr = parent_map.get(curr)
    return False


def build_cascade_dag(
    articles: Sequence[CascadeArticleInput | Mapping[str, Any]],
) -> dict[str, Any]:
    """
    Reconstruct the directed information cascade DAG for a story cluster.

    Pure-Python domain core: deterministic, cycle-free, and safe on empty or
    single-article clusters.
    """
    raw_items = [_coerce_cascade_input(a, i) for i, a in enumerate(articles or [])]
    if not raw_items:
        return {
            "schema_version": SCHEMA_VERSION,
            "true_origin_article_id": None,
            "external_origins": [],
            "nodes": [],
            "edges": [],
            "collapsed_wire_count": 0,
            "independent_origin_count": 0,
        }

    # Parse timestamps and sort chronologically (missing timestamps last, tie-break by id).
    parsed_dts = [_parse_datetime_utc(it.published_at) for it in raw_items]
    indexed = list(enumerate(raw_items))
    indexed.sort(
        key=lambda pair: (
            parsed_dts[pair[0]] is None,
            parsed_dts[pair[0]] or datetime.max.replace(tzinfo=timezone.utc),
            str(pair[1].article_id),
        )
    )
    ordered = [pair[1] for pair in indexed]
    ordered_dts = [parsed_dts[pair[0]] for pair in indexed]

    n = len(ordered)
    full_texts = [
        f"{it.title}\n{it.body_text or it.excerpt}".strip()
        for it in ordered
    ]
    outbound_doms = [
        _extract_outbound_domains(f"{it.excerpt}\n{it.body_text}", it.outbound_links)
        for it in ordered
    ]
    wire_credits = [
        it.wire_credit or detect_cascade_wire_credit(it.title, it.excerpt, it.body_text)
        for it in ordered
    ]

    compiled_patterns, domain_to_entry = _build_attribution_patterns(ordered)

    # Map known domains & slugs to earliest cluster index (for resolving citations in-cluster)
    slug_to_cluster_indices: dict[str, list[int]] = {}
    for idx, it in enumerate(ordered):
        dom = it.domain.lower()
        if dom in domain_to_entry:
            slug = domain_to_entry[dom][0]
        else:
            slug = _slugify_name(it.outlet_name or dom)
        slug_to_cluster_indices.setdefault(slug, []).append(idx)

    # Per-node state
    roles: list[str] = [""] * n
    parent_idx_map: dict[int, int] = {}
    external_parent_map: dict[int, str] = {}
    containment_scores: list[float] = [0.0] * n
    evidence_cues: list[str] = [""] * n
    edges: list[dict[str, Any]] = []
    ext_origins: dict[str, dict[str, Any]] = {}

    def _register_external_origin(slug: str, name: str, cited_by_id: int | str) -> str:
        ext_id = f"ext:{slug}"
        if ext_id not in ext_origins:
            ext_origins[ext_id] = {
                "id": ext_id,
                "name": name,
                "cited_by_article_ids": [],
            }
        if cited_by_id not in ext_origins[ext_id]["cited_by_article_ids"]:
            ext_origins[ext_id]["cited_by_article_ids"].append(cited_by_id)
        return ext_id

    # Track earliest carrier index for each wire agency in the cluster,
    # preferring the wire's own canonical domain if present.
    wire_first_carrier: dict[str, int] = {}
    for idx, credit in enumerate(wire_credits):
        if not credit or credit in wire_first_carrier:
            continue
        native_doms = _WIRE_ORIGIN_DOMAINS.get(credit, set())
        if any(_domain_matches(ordered[idx].domain, d) for d in native_doms):
            wire_first_carrier[credit] = idx
    for idx, credit in enumerate(wire_credits):
        if credit and credit not in wire_first_carrier:
            wire_first_carrier[credit] = idx

    # Precompute explicit cross-outlet attributions for every node
    explicit_attrs = [
        _detect_explicit_attributions(
            ordered[idx],
            full_texts[idx],
            outbound_doms[idx],
            compiled_patterns,
            domain_to_entry,
        )
        for idx in range(n)
    ]

    # Pass 1: Assign wire syndication, explicit cross-outlet attribution (overrides
    # timestamp ordering!), and quote-stripped 5-gram containment.
    for j in range(n):
        art_j = ordered[j]
        credit_j = wire_credits[j]
        native_wire_doms = _WIRE_ORIGIN_DOMAINS.get(credit_j, set()) if credit_j else set()
        is_native_wire = bool(
            credit_j and any(_domain_matches(art_j.domain, d) for d in native_wire_doms)
        )

        # 1a. Wire syndication via explicit wire credit (non-native carrier)
        if credit_j and not is_native_wire:
            anchor_idx = wire_first_carrier.get(credit_j)
            anchor_is_native = (
                anchor_idx is not None
                and any(_domain_matches(ordered[anchor_idx].domain, d) for d in native_wire_doms)
            )
            if anchor_is_native and anchor_idx is not None and anchor_idx != j and not _would_create_cycle(parent_idx_map, j, anchor_idx):
                roles[j] = "syndicated_wire_copy"
                parent_idx_map[j] = anchor_idx
                containment_scores[j], _ = quote_stripped_containment(full_texts[j], full_texts[anchor_idx])
                evidence_cues[j] = f"wire_credit:{credit_j}"
                edges.append({
                    "from_id": ordered[anchor_idx].article_id,
                    "to_id": art_j.article_id,
                    "relation": "syndicated_wire_copy",
                    "weight": round(max(0.9, containment_scores[j]), 4),
                    "cue": evidence_cues[j],
                })
                continue
            else:
                # Non-wire outlet carrying an external wire's dateline when the wire
                # itself is not in the cluster -> link to virtual external wire origin.
                w_slug, w_name = _WIRE_SLUG_AND_NAME.get(credit_j, (_slugify_name(credit_j), credit_j))
                ext_id = _register_external_origin(w_slug, w_name, art_j.article_id)
                roles[j] = "syndicated_wire_copy"
                external_parent_map[j] = ext_id
                if anchor_idx is not None and anchor_idx != j:
                    containment_scores[j], _ = quote_stripped_containment(full_texts[j], full_texts[anchor_idx])
                evidence_cues[j] = f"wire_credit:{credit_j}"
                edges.append({
                    "from_id": ext_id,
                    "to_id": art_j.article_id,
                    "relation": "syndicated_wire_copy",
                    "weight": round(max(0.95, containment_scores[j]), 4),
                    "cue": evidence_cues[j],
                })
                continue

        # 1b. Explicit cross-outlet attribution (overrides timestamp ordering!)
        matched_attr = False
        for attr_slug, attr_name, _attr_doms, attr_cue in explicit_attrs[j]:
            in_cluster = [
                cand_idx for cand_idx in slug_to_cluster_indices.get(attr_slug, [])
                if cand_idx != j and not _domain_matches(ordered[cand_idx].domain, art_j.domain)
            ]
            if in_cluster:
                parent_i = in_cluster[0]
                if not _would_create_cycle(parent_idx_map, j, parent_i):
                    c_score, _ = quote_stripped_containment(full_texts[j], full_texts[parent_i])
                    roles[j] = "secondary_citation"
                    parent_idx_map[j] = parent_i
                    containment_scores[j] = round(c_score, 4)
                    evidence_cues[j] = attr_cue
                    edges.append({
                        "from_id": ordered[parent_i].article_id,
                        "to_id": art_j.article_id,
                        "relation": "secondary_citation",
                        "weight": round(max(0.85, c_score), 4),
                        "cue": attr_cue,
                    })
                    matched_attr = True
                    break
            else:
                # Unmonitored scoop origin -> create virtual external_origin node!
                ext_id = _register_external_origin(attr_slug, attr_name, art_j.article_id)
                roles[j] = "secondary_citation"
                external_parent_map[j] = ext_id
                evidence_cues[j] = attr_cue
                edges.append({
                    "from_id": ext_id,
                    "to_id": art_j.article_id,
                    "relation": "secondary_citation",
                    "weight": 0.9,
                    "cue": attr_cue,
                })
                matched_attr = True
                break
        if matched_attr:
            continue

        # 1c. Quote-stripped asymmetric 5-gram containment against earlier
        #     (or within 15-min clock-jitter delta) distinct-domain articles.
        best_parent: int | None = None
        best_c = 0.0
        t_j = ordered_dts[j]
        for i in range(n):
            if i == j:
                continue
            if _domain_matches(ordered[i].domain, art_j.domain):
                continue
            # Temporal eligibility: t_i <= t_j + delta; if within jitter window and
            # i > j (i is later in sorted order), allow only if asymmetric containment
            # is strictly higher in direction i -> j (j contained in i).
            t_i = ordered_dts[i]
            if t_i is not None and t_j is not None:
                diff_s = (t_i - t_j).total_seconds()
                if diff_s > CLOCK_JITTER_SECONDS:
                    continue
                if diff_s > 0:
                    c_fwd, _ = quote_stripped_containment(full_texts[j], full_texts[i])
                    c_rev, _ = quote_stripped_containment(full_texts[i], full_texts[j])
                    if c_fwd <= c_rev + 0.05:
                        continue
            elif i > j:
                continue

            c_val, _ = quote_stripped_containment(full_texts[j], full_texts[i])
            if c_val > best_c and not _would_create_cycle(parent_idx_map, j, i):
                best_c = c_val
                best_parent = i

        if best_parent is not None and best_c >= WIRE_CONTAINMENT_THRESHOLD:
            roles[j] = "syndicated_wire_copy"
            parent_idx_map[j] = best_parent
            containment_scores[j] = round(best_c, 4)
            evidence_cues[j] = f"shingle_containment:{best_c:.2f}"
            edges.append({
                "from_id": ordered[best_parent].article_id,
                "to_id": art_j.article_id,
                "relation": "syndicated_wire_copy",
                "weight": round(best_c, 4),
                "cue": evidence_cues[j],
            })
            continue
        if best_parent is not None and best_c >= CITATION_CONTAINMENT_THRESHOLD:
            roles[j] = "secondary_citation"
            parent_idx_map[j] = best_parent
            containment_scores[j] = round(best_c, 4)
            evidence_cues[j] = f"shingle_containment:{best_c:.2f}"
            edges.append({
                "from_id": ordered[best_parent].article_id,
                "to_id": art_j.article_id,
                "relation": "secondary_citation",
                "weight": round(best_c, 4),
                "cue": evidence_cues[j],
            })
            continue

        # 1d. Honor explicit upstream `is_syndicated=True` flag if no earlier match
        if art_j.is_syndicated:
            fallback_parent = next(
                (i for i in range(j) if not _domain_matches(ordered[i].domain, art_j.domain)),
                None,
            )
            roles[j] = "syndicated_wire_copy"
            if fallback_parent is not None and not _would_create_cycle(parent_idx_map, j, fallback_parent):
                parent_idx_map[j] = fallback_parent
                evidence_cues[j] = "flagged_syndicated"
                edges.append({
                    "from_id": ordered[fallback_parent].article_id,
                    "to_id": art_j.article_id,
                    "relation": "syndicated_wire_copy",
                    "weight": 0.75,
                    "cue": "flagged_syndicated",
                })
            else:
                evidence_cues[j] = "flagged_syndicated"

    # Pass 2: Assign primary_origin, true_origin, and independent_corroborator
    #         to all unparented non-reprint non-citation nodes.
    true_origin_idx: int | None = None
    for idx in range(n):
        if roles[idx]:
            continue
        it = ordered[idx]
        if it.source_role == "primary_institution" or it.source_type == "primary":
            roles[idx] = "primary_origin"
            if true_origin_idx is None:
                true_origin_idx = idx
            if not evidence_cues[idx]:
                evidence_cues[idx] = "primary_institution"
        elif true_origin_idx is None:
            roles[idx] = "true_origin"
            true_origin_idx = idx
            if not evidence_cues[idx]:
                evidence_cues[idx] = "earliest_original"
        else:
            roles[idx] = "independent_corroborator"
            if not evidence_cues[idx]:
                evidence_cues[idx] = "independent_reporting"

    # Pass 3: Annotate shared parent_organization ownership edges among distinct
    #         domains that are not already connected by a causal edge.
    org_first_idx: dict[str, int] = {}
    for idx, it in enumerate(ordered):
        norm_org = _normalize_org(it.parent_organization)
        if not norm_org:
            continue
        if norm_org not in org_first_idx:
            org_first_idx[norm_org] = idx
        else:
            first_i = org_first_idx[norm_org]
            if not _domain_matches(ordered[first_i].domain, it.domain) and parent_idx_map.get(idx) != first_i:
                edges.append({
                    "from_id": ordered[first_i].article_id,
                    "to_id": it.article_id,
                    "relation": "shared_parent",
                    "weight": 0.5,
                    "cue": f"parent_organization:{it.parent_organization}",
                })

    # Compute lag_seconds relative to true_origin timestamp (or earliest timestamp).
    anchor_dt = (
        ordered_dts[true_origin_idx]
        if true_origin_idx is not None and ordered_dts[true_origin_idx] is not None
        else next((dt for dt in ordered_dts if dt is not None), None)
    )

    nodes: list[dict[str, Any]] = []
    for idx, it in enumerate(ordered):
        dt = ordered_dts[idx]
        lag_s = 0
        if anchor_dt is not None and dt is not None:
            lag_s = max(0, int(round((dt - anchor_dt).total_seconds())))
        p_idx = parent_idx_map.get(idx)
        nodes.append({
            "article_id": it.article_id,
            "domain": it.domain,
            "outlet_name": it.outlet_name,
            "parent_organization": it.parent_organization,
            "title": it.title,
            "url": it.url,
            "published_at": dt.isoformat() if dt is not None else None,
            "lag_seconds": lag_s,
            "cascade_role": roles[idx],
            "parent_article_id": ordered[p_idx].article_id if p_idx is not None else None,
            "external_parent_id": external_parent_map.get(idx),
            "wire_credit": wire_credits[idx],
            "containment_score": round(containment_scores[idx], 4),
            "evidence_cue": evidence_cues[idx],
        })

    collapsed_wire_count = sum(1 for r in roles if r == "syndicated_wire_copy")
    # Distinct independent reporting origins (deduplicated by publisher domain among
    # non-reprint, non-citation roots; plus any external origins if no internal root exists).
    origin_domains = {
        ordered[idx].domain or str(ordered[idx].article_id)
        for idx, r in enumerate(roles)
        if r in ("primary_origin", "true_origin", "independent_corroborator")
    }
    independent_origin_count = len(origin_domains)
    if independent_origin_count == 0 and ext_origins:
        independent_origin_count = len(ext_origins)

    return {
        "schema_version": SCHEMA_VERSION,
        "true_origin_article_id": ordered[true_origin_idx].article_id if true_origin_idx is not None else None,
        "external_origins": list(ext_origins.values()),
        "nodes": nodes,
        "edges": edges,
        "collapsed_wire_count": collapsed_wire_count,
        "independent_origin_count": independent_origin_count,
    }


# ---------------------------------------------------------------------------
# Boundary adapter (Django Story/Article/RawDocument -> pure DAG builder)
# ---------------------------------------------------------------------------


def _attr_or_key(obj: Any, key: str, default: Any = "") -> Any:
    if isinstance(obj, Mapping):
        return obj.get(key, default)
    return getattr(obj, key, default)


def build_story_cascade(
    story: Any,
    articles: Sequence[Any] | None = None,
    raw_bodies: Mapping[int | str, str] | None = None,
) -> dict[str, Any]:
    """
    Boundary adapter reconstructing the causal information cascade DAG for a Story.

    Accepts Django ORM models or plain dicts. Defers heavy ``content``,
    ``embedding``, and ``search_vector`` columns when querying ``story.articles``
    and optionally reads full bodies from ``raw_bodies`` (mapping ``article_id``
    to text) or attached ``raw_document``.
    """
    if articles is None:
        if story is None or not hasattr(story, "articles"):
            return build_cascade_dag([])
        qs = story.articles
        if hasattr(qs, "select_related"):
            qs = qs.select_related("source")
        if hasattr(qs, "defer"):
            qs = qs.defer("content", "embedding", "search_vector")
        if hasattr(qs, "order_by"):
            qs = qs.order_by("published_date", "id")
        articles = list(qs)

    if not articles:
        return build_cascade_dag([])

    bodies = raw_bodies or {}
    inputs: list[CascadeArticleInput] = []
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
            or f"Outlet {idx}"
        )
        parent_org = (
            str(_attr_or_key(art, "parent_organization", "")).strip()
            or str(_attr_or_key(src, "parent_organization", "")).strip()
        )
        source_role = (
            str(_attr_or_key(art, "source_role", "")).strip()
            or str(_attr_or_key(src, "source_role", "major_newsroom")).strip()
        ).lower()
        source_type = (
            str(_attr_or_key(art, "source_type", "")).strip()
            or str(_attr_or_key(src, "source_type", "news")).strip()
        ).lower()

        body_text = str(bodies.get(art_id) or bodies.get(str(art_id)) or _attr_or_key(art, "body_text", "") or "")
        if not body_text and not isinstance(art, Mapping):
            try:
                raw_doc = getattr(art, "raw_document", None)
                if raw_doc is not None:
                    from core.services.raw_storage import read_raw_document

                    body_text = read_raw_document(raw_doc)
            except Exception:
                # OneToOne Reverse relation raises RelatedObjectDoesNotExist when absent.
                body_text = ""

        outbound_links_raw = _attr_or_key(art, "outbound_links", ()) or ()
        inputs.append(
            CascadeArticleInput(
                article_id=art_id,
                domain=domain,
                outlet_name=outlet_name,
                parent_organization=parent_org,
                source_role=source_role,
                source_type=source_type,
                title=str(_attr_or_key(art, "title", "") or ""),
                excerpt=str(_attr_or_key(art, "excerpt", "") or ""),
                url=str(_attr_or_key(art, "url", "") or ""),
                published_at=_attr_or_key(art, "published_date", None) or _attr_or_key(art, "published_at", None),
                wire_credit=str(_attr_or_key(art, "wire_credit", "") or ""),
                is_syndicated=bool(_attr_or_key(art, "is_syndicated", False)),
                body_text=body_text,
                outbound_links=tuple(str(x) for x in outbound_links_raw if x),
            )
        )

    return build_cascade_dag(inputs)
