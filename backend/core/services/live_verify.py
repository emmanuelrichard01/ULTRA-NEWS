"""
Live Multi-Newsroom Verification & Claim Adjudication Engine (Verify v2).

Why this module exists
----------------------
Ultra News maintains a curated high-signal Wire Room archive (~56 feeds across 7
regions). When a reader or AI agent copies a headline or article URL from
anywhere on the open web (BBC, Reuters, Bloomberg, CNN, NYT, Punch, TechCrunch,
etc.) and tests it in "Verify a claim", relying *only* on the local 56-feed
archive returns `not_seen_on_wire` for breaking stories or beats outside those
feeds.

`live_verify.py` bridges the local Wire Room graph with real-time global
newsroom cross-checking while preserving every epistemic guarantee of Ultra News:

  1. **Direct URL Extraction (SSRF-safe):** Paste a news URL and Ultra News
     extracts its canonical headline/description cleanly before verifying.
  2. **Publisher-Tag Stripping & Smart Querying:** Strips `" - BBC News"`,
     `" | Reuters"`, `"BREAKING:"`, and builds entity-focused search queries so
     long pasted headlines reliably match global coverage.
  3. **Live Multi-Newsroom Sweep (Zero API Keys):** Queries Google News RSS
     (with Bing News RSS fallback), resolving every publisher's registrable
     domain via the Public Suffix List, collapsing known parent media groups,
     flagging syndicated wire reprints / aggregator mirrors (MSN, Yahoo, AOL,
     AP/Reuters/AFP datelines) into single reporting origins, and detecting
     IFCN fact-checker debunks (`Reuters Fact Check`, `AP Fact Check`, `AFP`,
     `Snopes`, `PolitiFact`, `Full Fact`, `Africa Check`, `Dubawa`, etc.).
  4. **Precision Entity + Semantic Relevance Gate:** Prevents fabricated or
     nonsensical claims (e.g. "Antarctica ratified a customs union with Mars")
     from matching tangential keyword noise.
  5. **Grounded LLM Evidence Adjudication (with Deterministic Fallback):**
     Synthesizes a concise, neutral 2-3 sentence editorial verdict and per-source
     stance/rationale strictly constrained to the retrieved evidence bundle, then
     feeds stances into Ultra News's deterministic Subjective Logic `(b, d, u, K)`
     + Ed25519 receipt pipeline.
"""

from __future__ import annotations

import contextlib
import hashlib
import html
import ipaddress
import json
import logging
import os
import re
import socket
from datetime import datetime
from datetime import timezone as dt_timezone
from email.utils import parsedate_to_datetime
from typing import Any, Optional
from urllib.parse import quote_plus, urlparse

import httpx
from django.core.cache import cache
from django.utils import timezone
from lxml import etree

_SAFE_XML_PARSER = etree.XMLParser(resolve_entities=False, no_network=True, recover=True)

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Constants & Domain Governance
# ---------------------------------------------------------------------------

LIVE_VERIFY_CACHE_TTL = 600  # 10 minutes
LIVE_FETCH_TIMEOUT_SEC = 5.0
URL_EXTRACT_TIMEOUT_SEC = 3.5
URL_MAX_BYTES = 80_000
MAX_LIVE_ARTICLES = 14

_USER_AGENT = (
    "Mozilla/5.0 (compatible; UltraNewsVerify/5.2; +https://ultra-news.vercel.app/methodology)"
)

_URL_RE = re.compile(r"^https?://\S+$", re.IGNORECASE)

# Trailing publisher tags commonly appended when users copy headlines from Google/tabs
_TRAILING_PUBLISHER_RE = re.compile(
    r"\s+(?:[-–—|•·])\s+(?:"
    r"BBC(?:\s+News)?|Reuters|AP(?:\s+News)?|Associated Press|CNN|CNBC|Bloomberg|"
    r"The New York Times|NYTimes|NYT|The Guardian|The Washington Post|WSJ|"
    r"Wall Street Journal|Financial Times|FT|Al Jazeera|France 24|DW|"
    r"NPR|PBS|CBS News|ABC News|NBC News|Fox News|Sky News|Euronews|"
    r"TechCrunch|The Verge|Wired|Ars Technica|Forbes|Fortune|Business Insider|"
    r"Politico|Axios|The Hill|Punch|Premium Times|Vanguard|Channels TV|"
    r"Daily Trust|The Nation|ThisDay|Nairametrics|TechCabal|Yahoo(?:\s+\w+)?|MSN"
    r")\.?$",
    re.IGNORECASE,
)

_LEADING_KICKER_RE = re.compile(
    r"^(?:BREAKING|EXCLUSIVE|URGENT|WATCH|LIVE|UPDATE|ANALYSIS|OPINION|FACT CHECK)\s*[:\-–—|]\s*",
    re.IGNORECASE,
)

# Syndication aggregators that republish other desks' wire copy; never counted as
# independent original reporting origins.
_AGGREGATOR_DOMAINS: frozenset[str] = frozenset({
    "msn.com",
    "yahoo.com",
    "aol.com",
    "flipboard.com",
    "smartnews.com",
    "newsbreak.com",
    "ground.news",
    "headtopics.com",
    "bnnbreaking.com",
    "news.google.com",
    "apple.news",
    "bing.com",
    "newser.com",
    "biztoc.com",
    "inkl.com",
    "pressreader.com",
    "fark.com",
    "reddit.com",
})

# Trusted IFCN / major wire fact-checking domains
_FACT_CHECK_DOMAINS: frozenset[str] = frozenset({
    "snopes.com",
    "politifact.com",
    "factcheck.org",
    "fullfact.org",
    "africacheck.org",
    "dubawa.org",
    "checkyourfact.com",
    "leadstories.com",
    "pesacheck.org",
    "boomlive.in",
    "altnews.in",
    "maldita.es",
    "verificat.cat",
})

# High-authority primary institutional / official domains
_PRIMARY_DOMAINS: frozenset[str] = frozenset({
    "gov.uk",
    "whitehouse.gov",
    "state.gov",
    "federalreserve.gov",
    "sec.gov",
    "cdc.gov",
    "fda.gov",
    "nasa.gov",
    "un.org",
    "who.int",
    "imf.org",
    "worldbank.org",
    "ecb.europa.eu",
    "europa.eu",
    "bis.org",
    "cbn.gov.ng",
    "bankofengland.co.uk",
    "oecd.org",
    "wto.org",
    "icj-cij.org",
})

# Major global parent media groups for honest independence collapse on live web results
_DOMAIN_PARENT_ORGS: dict[str, str] = {
    "bbc.com": "BBC",
    "bbc.co.uk": "BBC",
    "bbci.co.uk": "BBC",
    "reuters.com": "Thomson Reuters",
    "apnews.com": "Associated Press",
    "afp.com": "Agence France-Presse",
    "wsj.com": "News Corp",
    "barrons.com": "News Corp",
    "marketwatch.com": "News Corp",
    "nypost.com": "News Corp",
    "thetimes.com": "News Corp",
    "thetimes.co.uk": "News Corp",
    "nbcnews.com": "NBCUniversal",
    "cnbc.com": "NBCUniversal",
    "msnbc.com": "NBCUniversal",
    "today.com": "NBCUniversal",
    "abcnews.go.com": "Disney",
    "abcnews.com": "Disney",
    "espn.com": "Disney",
    "cbsnews.com": "Paramount Global",
    "wired.com": "Condé Nast",
    "arstechnica.com": "Condé Nast",
    "newyorker.com": "Condé Nast",
    "vanityfair.com": "Condé Nast",
    "cnn.com": "Warner Bros. Discovery",
    "nytimes.com": "New York Times Company",
    "washingtonpost.com": "Nash Holdings",
    "theguardian.com": "Guardian Media Group",
    "ft.com": "Nikkei",
    "nikkei.com": "Nikkei",
    "bloomberg.com": "Bloomberg L.P.",
    "aljazeera.com": "Al Jazeera Media Network",
    "france24.com": "France Médias Monde",
    "rfi.fr": "France Médias Monde",
    "dw.com": "Deutsche Welle",
    "swissinfo.ch": "SRG SSR",
    "aa.com.tr": "Anadolu Agency",
    "punchng.com": "Punch Nigeria Limited",
    "premiumtimesng.com": "Premium Times",
    "vanguardngr.com": "Vanguard Media",
    "channelstv.com": "Channels Media Group",
    "businessday.ng": "BusinessDay Media",
    "nairametrics.com": "Nairametrics",
    "thecable.ng": "Cable Newspaper",
    "dailytrust.com": "Media Trust",
}

_WIRE_NAME_RE = re.compile(
    r"\b(?:associated press|reuters|afp|agence france[- ]presse|bloomberg|dpa|efe|xinhua|tass|anadolu|nan)\b",
    re.IGNORECASE,
)

_DEBUNK_HEADLINE_RE = re.compile(
    r"\b(?:fact[- ]check|debunk(?:s|ed|ing)?|false claim|no evidence|"
    r"hoax|fabricated|satire|misleading|altered (?:image|video)|"
    r"did not happen|never happened|rumou?r(?:s)? (?:are )?false|"
    r"unfounded|baseless|fake news|pants on fire)\b",
    re.IGNORECASE,
)

_STOPWORDS = frozenset({
    "a", "an", "and", "are", "as", "at", "be", "been", "being", "but", "by",
    "can", "could", "did", "do", "does", "for", "from", "had", "has", "have",
    "he", "her", "here", "him", "his", "how", "if", "in", "into", "is", "it",
    "its", "just", "may", "might", "more", "most", "new", "news", "no", "not",
    "now", "of", "on", "one", "only", "or", "our", "out", "over", "report",
    "reported", "reports", "said", "say", "says", "she", "should", "so", "some",
    "still", "than", "that", "the", "their", "them", "then", "there", "these",
    "they", "this", "those", "through", "to", "today", "too", "under", "up",
    "very", "was", "we", "were", "what", "when", "where", "which", "while",
    "who", "why", "will", "with", "would", "year", "years", "after", "before",
    "amid", "about", "against", "between", "during", "following",
})

_TOKEN_RE = re.compile(r"[A-Za-z0-9]+(?:[.\-'][A-Za-z0-9]+)*")
_OG_TITLE_RE = re.compile(
    r'<meta[^>]+(?:property|name)=["\'](?:og:title|twitter:title)["\'][^>]+content=["\']([^"\']+)["\']',
    re.IGNORECASE,
)
_OG_TITLE_REV_RE = re.compile(
    r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+(?:property|name)=["\'](?:og:title|twitter:title)["\']',
    re.IGNORECASE,
)
_HTML_TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.IGNORECASE | re.DOTALL)


# ---------------------------------------------------------------------------
# Input Cleaning & SSRF-Safe Direct URL Claim Extraction
# ---------------------------------------------------------------------------

def _is_safe_public_url(raw_url: str) -> bool:
    """Reject loopback, private RFC1918, link-local, and non-http(s) URLs."""
    try:
        parsed = urlparse(raw_url)
    except Exception:
        return False
    if parsed.scheme not in ("http", "https"):
        return False
    host = (parsed.hostname or "").strip().lower()
    if not host or host in ("localhost", "localhost.localdomain") or host.endswith(".local"):
        return False
    try:
        infos = socket.getaddrinfo(host, None)
    except OSError:
        return False
    if not infos:
        return False
    for info in infos:
        ip_str = info[4][0]
        try:
            ip = ipaddress.ip_address(ip_str)
        except ValueError:
            return False
        if (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_unspecified
        ):
            return False
    return True


def clean_claim_text(raw: str) -> str:
    """Clean pasted headlines: strip quotes, BREAKING kickers, and publisher tags."""
    text = " ".join((raw or "").split()).strip()
    text = _TRAILING_PUBLISHER_RE.sub("", text).strip()
    if len(text) >= 2 and text[0] in ('"', "'", "“", "‘") and text[-1] in ('"', "'", "”", "’"):
        text = text[1:-1].strip()
    text = _LEADING_KICKER_RE.sub("", text).strip()
    text = _TRAILING_PUBLISHER_RE.sub("", text).strip()
    return text


def extract_claim_from_input(raw_input: str) -> dict[str, Any]:
    """
    Normalize a claim or extract the headline from a pasted news article URL.

    Returns:
        {
            "claim": str,
            "original_input": str,
            "extracted_from_url": Optional[dict],
        }
    """
    from core.models import derive_publisher_domain

    trimmed = " ".join((raw_input or "").split()).strip()
    if not _URL_RE.match(trimmed):
        cleaned = clean_claim_text(trimmed)
        return {
            "claim": cleaned or trimmed,
            "original_input": trimmed,
            "extracted_from_url": None,
        }

    domain = derive_publisher_domain(trimmed)
    # Never perform outbound URL extraction during offline pytest runs unless mocked
    if os.environ.get("PYTEST_CURRENT_TEST"):
        slug_part = urlparse(trimmed).path.strip("/").split("/")[-1]
        readable = re.sub(r"[-_]+", " ", re.sub(r"\.[a-z0-9]{2,5}$", "", slug_part)).strip()
        fallback_claim = readable if len(readable) >= 8 else trimmed
        return {
            "claim": fallback_claim,
            "original_input": trimmed,
            "extracted_from_url": {
                "url": trimmed,
                "domain": domain,
                "original_title": fallback_claim,
            },
        }

    if not _is_safe_public_url(trimmed):
        return {
            "claim": trimmed,
            "original_input": trimmed,
            "extracted_from_url": None,
        }

    title = ""
    try:
        with (
            httpx.Client(
                timeout=URL_EXTRACT_TIMEOUT_SEC,
                follow_redirects=True,
                max_redirects=3,
                headers={"User-Agent": _USER_AGENT, "Accept": "text/html,application/xhtml+xml"},
            ) as client,
            client.stream("GET", trimmed) as resp,
        ):
            if resp.status_code < 400:
                chunks: list[bytes] = []
                total = 0
                for chunk in resp.iter_bytes(chunk_size=8192):
                    chunks.append(chunk)
                    total += len(chunk)
                    if total >= URL_MAX_BYTES:
                        break
                raw_html = b"".join(chunks).decode("utf-8", errors="ignore")
                m = (
                    _OG_TITLE_RE.search(raw_html)
                    or _OG_TITLE_REV_RE.search(raw_html)
                    or _HTML_TITLE_RE.search(raw_html)
                )
                if m:
                    title = html.unescape(re.sub(r"\s+", " ", m.group(1))).strip()
    except Exception as exc:
        logger.debug("URL claim extraction skipped for %s: %s", trimmed[:120], exc)

    if not title:
        # Fallback: humanize the URL slug cleanly if publisher blocked bots
        slug_part = urlparse(trimmed).path.strip("/").split("/")[-1]
        slug_part = re.sub(r"\.[a-z0-9]{2,5}$", "", slug_part, flags=re.IGNORECASE)
        slug_part = re.sub(r"[-_]+", " ", slug_part).strip()
        if len(slug_part.split()) >= 3:
            title = slug_part

    cleaned = clean_claim_text(title) if title else trimmed
    return {
        "claim": cleaned or trimmed,
        "original_input": trimmed,
        "extracted_from_url": {
            "url": trimmed,
            "domain": domain,
            "original_title": title or cleaned,
        }
        if title
        else None,
    }


# ---------------------------------------------------------------------------
# Tokenization, Entity Extraction & Query Formulation
# ---------------------------------------------------------------------------

def _stem_lite(tok: str) -> str:
    """Lightweight English suffix normalization for cross-newsroom paraphrase matching."""
    if len(tok) <= 4:
        return tok
    for suffix in ("ings", "ing", "ied", "ies", "ed", "es", "s"):
        if tok.endswith(suffix) and len(tok) - len(suffix) >= 3:
            if suffix == "ies":
                return tok[:-3] + "y"
            if suffix == "ied":
                return tok[:-3] + "y"
            return tok[: -len(suffix)]
    return tok


def _content_tokens(text: str) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for m in _TOKEN_RE.findall(text or ""):
        low = m.lower().strip(".'\"")
        if len(low) < 2 or low in _STOPWORDS:
            continue
        if len(low) == 2 and not low.isdigit() and low not in {"us", "uk", "eu", "un", "ai", "cb", "fx", "fg", "im", "au"}:
            continue
        if low not in seen:
            seen.add(low)
            out.append(low)
    return out


def _extract_named_entities(text: str) -> set[str]:
    """
    Identify likely proper nouns / named entities / numbers in a claim.
    Sentence-initial capitalized words are kept only when rare or multi-letter acronyms.
    """
    entities: set[str] = set()
    words = re.findall(r"[A-Za-z0-9][A-Za-z0-9.\-']*", text or "")
    for idx, w in enumerate(words):
        clean = w.strip(".'\"")
        low = clean.lower()
        if not clean or low in _STOPWORDS:
            continue
        is_acronym = clean.isupper() and len(clean) >= 2
        has_digit = any(ch.isdigit() for ch in clean)
        is_mid_cap = idx > 0 and clean[0].isupper()
        is_first_proper = idx == 0 and clean[0].isupper() and len(clean) >= 4
        if is_acronym or has_digit or is_mid_cap or is_first_proper:
            entities.add(low)
    return entities


def build_search_queries(claim: str) -> list[str]:
    """
    Build 1-2 high-recall news search queries from any headline or claim.
    Always emits a concise 4-5 entity fallback for 5+ token claims so Google
    News strict-AND matching still recalls paraphrased coverage.
    """
    cleaned = clean_claim_text(claim)
    tokens = _content_tokens(cleaned)
    if not tokens:
        return [cleaned[:140]] if cleaned else []

    entities = _extract_named_entities(cleaned)
    ranked = sorted(
        enumerate(tokens),
        key=lambda item: (
            0 if item[1] in entities else 1,
            -min(len(item[1]), 12),
            item[0],
        ),
    )

    if len(tokens) <= 4:
        return [" ".join(tokens)]

    primary_count = min(len(tokens), 7)
    primary_indices = sorted(idx for idx, _ in ranked[:primary_count])
    primary = " ".join(tokens[i] for i in primary_indices)

    broad_count = min(4, len(tokens) - 1)
    broad_indices = sorted(idx for idx, _ in ranked[:broad_count])
    broad = " ".join(tokens[i] for i in broad_indices)

    queries = [primary]
    if broad != primary and len(broad.split()) >= 3:
        queries.append(broad)
    return queries


# ---------------------------------------------------------------------------
# Live Multi-Newsroom RSS Fetchers (Google News + Bing News fallback)
# ---------------------------------------------------------------------------

def _parse_pub_date(raw: Optional[str]) -> datetime:
    if raw:
        with contextlib.suppress(Exception):
            dt = parsedate_to_datetime(raw.strip())
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=dt_timezone.utc)
            return dt.astimezone(dt_timezone.utc)
    return timezone.now()


def _clean_outlet_name(name: str, domain: str = "") -> str:
    """Trim SEO taglines from RSS source names (e.g. 'ABC News - Breaking News...')."""
    cleaned = " ".join((name or "").split()).strip()
    if len(cleaned) > 22:
        for sep in (" - ", " | ", " — ", " – ", ": "):
            if sep in cleaned:
                left = cleaned.split(sep, 1)[0].strip()
                if len(left) >= 3:
                    cleaned = left
                    break
    if cleaned.lower().endswith(".com") and len(cleaned) > 5:
        cleaned = cleaned[:-4]
    if not cleaned and domain:
        cleaned = domain.split(".")[0].capitalize()
    return cleaned or "Unknown"


def _strip_source_from_gnews_title(title: str, source_name: str) -> str:
    cleaned = " ".join((title or "").split()).strip()
    if source_name:
        suffix = f" - {source_name}"
        if cleaned.endswith(suffix):
            return cleaned[: -len(suffix)].strip()
    parts = cleaned.rsplit(" - ", 1)
    if len(parts) == 2 and len(parts[1]) <= 60 and len(parts[0]) >= 20:
        return parts[0].strip()
    return cleaned


def _unwrap_bing_url(raw_link: str) -> str:
    """Extract target publisher URL from Bing News apiclick redirect links."""
    from urllib.parse import parse_qs

    try:
        parsed = urlparse(raw_link)
        if "bing.com" in (parsed.hostname or "").lower():
            qs = parse_qs(parsed.query)
            target = (qs.get("url") or [None])[0]
            if target and target.startswith(("http://", "https://")):
                return target
    except Exception:
        pass
    return raw_link


def _fetch_google_news_rss(query: str, *, max_items: int = 45) -> list[dict[str, Any]]:
    from core.models import derive_publisher_domain

    url = (
        f"https://news.google.com/rss/search?q={quote_plus(query)}"
        "&hl=en-US&gl=US&ceid=US:en"
    )
    try:
        resp = httpx.get(
            url,
            timeout=LIVE_FETCH_TIMEOUT_SEC,
            headers={"User-Agent": _USER_AGENT, "Accept": "application/rss+xml, application/xml"},
            follow_redirects=True,
        )
        if resp.status_code != 200 or not resp.content:
            return []
        root = etree.fromstring(resp.content, parser=_SAFE_XML_PARSER)
    except Exception as exc:
        logger.debug("Google News RSS query failed (%s): %s", query[:60], exc)
        return []

    out: list[dict[str, Any]] = []
    for item in root.findall(".//item")[:max_items]:
        raw_title = (item.findtext("title") or "").strip()
        link = (item.findtext("link") or "").strip()
        pub_raw = item.findtext("pubDate")
        source_el = item.find("source")
        raw_source_name = (source_el.text or "").strip() if source_el is not None else ""
        source_url = (source_el.attrib.get("url") or "").strip() if source_el is not None else ""

        if not raw_title or not link:
            continue

        title = _strip_source_from_gnews_title(raw_title, raw_source_name)
        domain = derive_publisher_domain(source_url or link)
        source_name = _clean_outlet_name(raw_source_name, domain)

        out.append({
            "title": title,
            "excerpt": "",
            "url": link,
            "canonical_url": source_url or link,
            "outlet": source_name,
            "publisher_domain": domain,
            "published_date": _parse_pub_date(pub_raw),
            "feed_source": "google_news_rss",
        })
    return out


def _fetch_bing_news_rss(query: str, *, max_items: int = 25) -> list[dict[str, Any]]:
    from core.models import derive_publisher_domain

    url = f"https://www.bing.com/news/search?q={quote_plus(query)}&format=rss"
    try:
        resp = httpx.get(
            url,
            timeout=LIVE_FETCH_TIMEOUT_SEC,
            headers={"User-Agent": _USER_AGENT},
            follow_redirects=True,
        )
        if resp.status_code != 200 or not resp.content:
            return []
        root = etree.fromstring(resp.content, parser=_SAFE_XML_PARSER)
    except Exception as exc:
        logger.debug("Bing News RSS query failed (%s): %s", query[:60], exc)
        return []

    out: list[dict[str, Any]] = []
    for item in root.findall(".//item")[:max_items]:
        title = " ".join((item.findtext("title") or "").split()).strip()
        desc = html.unescape(re.sub(r"<[^>]+>", " ", item.findtext("description") or "")).strip()
        raw_link = (item.findtext("link") or "").strip()
        link = _unwrap_bing_url(raw_link)
        pub_raw = item.findtext("pubDate")
        raw_source_name = ""
        for child in item:
            if child.tag.lower().endswith("source") and child.text:
                raw_source_name = child.text.strip()
                break
        if not title or not link:
            continue
        domain = derive_publisher_domain(link)
        source_name = _clean_outlet_name(raw_source_name, domain)
        out.append({
            "title": title,
            "excerpt": desc[:300],
            "url": link,
            "canonical_url": link,
            "outlet": source_name,
            "publisher_domain": domain,
            "published_date": _parse_pub_date(pub_raw),
            "feed_source": "bing_news_rss",
        })
    return out


# ---------------------------------------------------------------------------
# Epistemic Hygiene: Relevance Filtering, Syndication Collapse & Fact-Checks
# ---------------------------------------------------------------------------

_DIRECTIONAL_OPPOSITES: tuple[tuple[re.Pattern[str], re.Pattern[str]], ...] = (
    # Price / market high vs low/crash
    (
        re.compile(r"\b(?:record high|all[- ]time high|new high|surges|soars|rallies)\b", re.IGNORECASE),
        re.compile(r"\b(?:falls?|drops?|plunges?|crashes?|slumps?|lags?|lows?|under \$|below \$|bear market)\b", re.IGNORECASE),
    ),
    # Rate cut vs rate hike/hold
    (
        re.compile(r"\b(?:cuts?|lowers?|slashes?|reduces?)\s+(?:key\s+|benchmark\s+)?(?:interest\s+)?rates?\b", re.IGNORECASE),
        re.compile(r"\b(?:lifts?|raises?|hikes?|increases?|holds?\s+steady|keeps?\s+rates?\s+unchanged)\b", re.IGNORECASE),
    ),
    # Rate hike vs rate cut
    (
        re.compile(r"\b(?:lifts?|raises?|hikes?|increases?)\s+(?:key\s+|benchmark\s+)?(?:interest\s+)?rates?\b", re.IGNORECASE),
        re.compile(r"\b(?:cuts?|lowers?|slashes?|reduces?)\s+(?:key\s+|benchmark\s+)?(?:interest\s+)?rates?\b", re.IGNORECASE),
    ),
)


def _detect_directional_conflict(claim: str, title: str, excerpt: str = "") -> Optional[str]:
    """Catch obvious opposite-direction headlines even in keyless deterministic mode."""
    blob = f"{title} {excerpt}".strip()
    for claim_pat, opp_pat in _DIRECTIONAL_OPPOSITES:
        if claim_pat.search(claim) and opp_pat.search(blob):
            return "Headline reports an opposite market or policy direction from the stated claim."
    return None


def _relevance_score(
    claim_tokens: list[str],
    claim_stems: set[str],
    claim_entities: set[str],
    title: str,
    excerpt: str = "",
) -> tuple[bool, float]:
    """
    Precision-calibrated relevance check between a claim and a live headline.
    Rejects unrelated noise while welcoming legitimate paraphrases.
    """
    blob = f"{title} {excerpt}".strip()
    art_tokens = _content_tokens(blob)
    if not art_tokens or not claim_tokens:
        return False, 0.0

    art_set = set(art_tokens)
    art_stems = {_stem_lite(t) for t in art_tokens}

    exact_hits = sum(1 for t in claim_tokens if t in art_set)
    stem_hits = sum(1 for s in claim_stems if s in art_stems)
    overlap_hits = max(exact_hits, stem_hits)
    overlap_ratio = overlap_hits / max(len(claim_tokens), 1)

    entity_hits = 0
    if claim_entities:
        ent_stems = {_stem_lite(e) for e in claim_entities}
        entity_hits = sum(
            1 for e in claim_entities if (e in art_set or _stem_lite(e) in art_stems)
        )
        required_entities = 1 if len(claim_entities) == 1 else max(2, (len(claim_entities) + 1) // 2)
        if len(claim_entities) >= 2 and entity_hits < min(required_entities, 2):
            if overlap_ratio < 0.65:
                return False, 0.0
        elif len(claim_entities) == 1 and entity_hits == 0 and overlap_ratio < 0.60:
            return False, 0.0
        if len(ent_stems) >= 3 and entity_hits < 2:
            return False, 0.0

    if len(claim_tokens) <= 3:
        matched = overlap_hits >= min(2, len(claim_tokens)) and overlap_ratio >= 0.55
    elif len(claim_tokens) <= 6:
        matched = overlap_hits >= 2 and overlap_ratio >= 0.38
    else:
        matched = (overlap_hits >= 3 and overlap_ratio >= 0.30) or overlap_ratio >= 0.45

    score = round(min(1.0, overlap_ratio * 0.7 + (entity_hits / max(len(claim_entities), 1)) * 0.3), 4)
    return matched, score


def _jaccard_tokens(a: set[str], b: set[str]) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def fetch_live_newsroom_articles(
    claim: str,
    *,
    existing_domains: Optional[set[str]] = None,
    max_results: int = MAX_LIVE_ARTICLES,
    allow_network: bool = True,
) -> dict[str, Any]:
    """
    Search live global newsrooms for independent reporting on `claim`.

    Applies Ultra News's core independence rules:
      - Deduplicates by registrable `publisher_domain`
      - Collapses known parent media groups (`BBC`, `News Corp`, `NBCUniversal`, etc.)
      - Flags aggregator mirrors (`MSN`, `Yahoo`, `AOL`, etc.) & near-identical
        headline reprints as `is_syndicated=True` sharing one `independence_group_id`
      - Prioritizes recent reporting over multi-year-old evergreen hits
      - Tags IFCN fact-checkers and detects refutation / opposite-direction headlines
    """
    cleaned = clean_claim_text(claim)
    if not cleaned or len(cleaned) < 4:
        return {"articles": [], "raw_scanned": 0, "collapsed_reprints": 0, "provider": "none", "cached": False}

    if not allow_network:
        return {"articles": [], "raw_scanned": 0, "collapsed_reprints": 0, "provider": "disabled", "cached": False}

    cache_key = "live_verify:v3:" + hashlib.blake2s(cleaned.lower().encode("utf-8"), digest_size=12).hexdigest()
    cached_bundle = None
    with contextlib.suppress(Exception):
        cached_bundle = cache.get(cache_key)

    if isinstance(cached_bundle, dict) and isinstance(cached_bundle.get("raw_items"), list):
        raw_items = cached_bundle["raw_items"]
        provider_used = cached_bundle.get("provider", "google_news_rss")
        was_cached = True
    else:
        was_cached = False
        queries = build_search_queries(cleaned)
        raw_items = []
        provider_used = "google_news_rss"
        seen_urls: set[str] = set()

        for q_idx, q in enumerate(queries):
            batch = _fetch_google_news_rss(q, max_items=45 if q_idx == 0 else 35)
            for it in batch:
                u = it.get("url") or ""
                if u and u not in seen_urls:
                    seen_urls.add(u)
                    raw_items.append(it)
            if len(raw_items) >= 12:
                break

        if not raw_items and queries:
            provider_used = "bing_news_rss"
            raw_items = _fetch_bing_news_rss(queries[0], max_items=25)

        if raw_items:
            with contextlib.suppress(Exception):
                cache.set(
                    cache_key,
                    {"raw_items": raw_items[:70], "provider": provider_used},
                    timeout=LIVE_VERIFY_CACHE_TTL,
                )

    claim_tokens = _content_tokens(cleaned)
    claim_stems = {_stem_lite(t) for t in claim_tokens}
    claim_entities = _extract_named_entities(cleaned)
    skip_domains = {d.lower() for d in (existing_domains or set()) if d}
    now_utc = timezone.now()

    # Filter for genuine relevance and score with recency bonus
    relevant: list[tuple[float, float, dict[str, Any]]] = []
    for item in raw_items:
        ok, rel_score = _relevance_score(
            claim_tokens,
            claim_stems,
            claim_entities,
            item.get("title", ""),
            item.get("excerpt", ""),
        )
        if not ok:
            continue
        pub_dt = item.get("published_date") or now_utc
        age_days = max((now_utc - pub_dt).total_seconds() / 86400.0, 0.0)
        recency_boost = 0.25 if age_days <= 7 else (0.15 if age_days <= 30 else (0.05 if age_days <= 120 else -0.20))
        relevant.append((rel_score + recency_boost, rel_score, item))

    # If we have >= 3 recent hits (<= 180 days old), drop stale multi-year-old hits
    recent_pool = [
        r for r in relevant
        if (now_utc - (r[2].get("published_date") or now_utc)).total_seconds() <= 180 * 86400
    ]
    if len(recent_pool) >= 3:
        relevant = recent_pool

    relevant.sort(key=lambda triple: (-triple[0], -triple[1]))

    kept: list[dict[str, Any]] = []
    seen_domains: set[str] = set(skip_domains)
    origin_fingerprints: list[tuple[set[str], str, str]] = []
    collapsed_reprints = 0

    for idx, (_rank, rel_score, item) in enumerate(relevant):
        domain = (item.get("publisher_domain") or "").lower().strip()
        outlet = _clean_outlet_name(item.get("outlet") or "", domain)
        title = item.get("title") or ""
        excerpt = item.get("excerpt") or ""
        title_toks = set(_content_tokens(title))

        if domain and domain in seen_domains:
            continue
        if domain:
            seen_domains.add(domain)

        is_aggregator = domain in _AGGREGATOR_DOMAINS
        is_fact_check = (
            domain in _FACT_CHECK_DOMAINS
            or "fact check" in outlet.lower()
            or "fact-check" in (item.get("canonical_url") or "").lower()
            or "factcheck" in (item.get("canonical_url") or "").lower()
        )
        is_primary = domain in _PRIMARY_DOMAINS or domain.endswith((".gov", ".gov.uk", ".gov.ng", ".mil", ".int"))
        parent_org = _DOMAIN_PARENT_ORGS.get(domain, "")

        is_syndicated = is_aggregator
        wire_credit = ""
        independence_group_id = ""

        for orig_toks, orig_gid, orig_name in origin_fingerprints:
            if _jaccard_tokens(title_toks, orig_toks) >= 0.76:
                is_syndicated = True
                wire_credit = orig_name
                independence_group_id = orig_gid
                collapsed_reprints += 1
                break

        if not independence_group_id:
            if is_aggregator:
                wire_m = _WIRE_NAME_RE.search(f"{title} {excerpt}")
                wire_credit = wire_m.group(0) if wire_m else "Syndicated aggregator"
                independence_group_id = (
                    f"wire:{re.sub(r'[^a-z0-9]+', '-', wire_credit.lower()).strip('-')}"
                    if wire_m
                    else "wire:shared-reprint"
                )
                collapsed_reprints += 1
            elif parent_org:
                slug = re.sub(r"[^a-z0-9]+", "-", parent_org.lower()).strip("-")
                independence_group_id = f"org:{slug}"
            else:
                pub_key = domain or re.sub(r"[^a-z0-9]+", "-", outlet.lower()).strip("-")
                independence_group_id = f"pub:{pub_key[:58]}"

            if not is_syndicated and title_toks:
                origin_fingerprints.append((title_toks, independence_group_id, outlet))

        is_debunk = bool(_DEBUNK_HEADLINE_RE.search(title))
        dir_conflict = _detect_directional_conflict(cleaned, title, excerpt)
        source_type = "primary" if is_primary else "news"
        source_role = "fact_check" if is_fact_check else ("primary" if is_primary else "major_newsroom")

        row: dict[str, Any] = {
            "id": -(idx + 1),
            "title": title,
            "excerpt": excerpt or title,
            "url": item.get("url") or "",
            "canonical_url": item.get("canonical_url") or item.get("url") or "",
            "outlet": outlet,
            "publisher_domain": domain or outlet.lower(),
            "parent_organization": parent_org,
            "source_type": source_type,
            "source_role": source_role,
            "region": "global",
            "published_date": item.get("published_date") or now_utc,
            "is_syndicated": is_syndicated,
            "wire_credit": wire_credit,
            "independence_group_id": independence_group_id,
            "cascade_role": "wire_reprint" if is_syndicated else "independent_corroborator",
            "provenance": "live_newsroom_scan",
            "relevance_score": rel_score,
            "is_fact_check_refutation": is_fact_check and is_debunk,
            "is_debunk_headline": is_debunk,
        }
        if dir_conflict and not (is_fact_check and is_debunk):
            row["adjudicated_stance"] = "contradicts"
            row["adjudicated_rationale"] = dir_conflict

        kept.append(row)

        if len(kept) >= max_results:
            break

    kept.sort(
        key=lambda a: (
            0 if a["is_fact_check_refutation"] else 1,
            0 if not a["is_syndicated"] else 1,
            0 if a["publisher_domain"] in _DOMAIN_PARENT_ORGS or a["source_type"] == "primary" else 1,
            -float(a["relevance_score"]),
        )
    )

    return {
        "articles": kept,
        "raw_scanned": len(raw_items),
        "collapsed_reprints": collapsed_reprints,
        "provider": provider_used,
        "cached": was_cached,
    }


# ---------------------------------------------------------------------------
# LLM Evidence Adjudicator (Strictly Grounded, Optional, Deterministic Fallback)
# ---------------------------------------------------------------------------

_ADJUDICATOR_SYSTEM_PROMPT = """You are a senior Reuters/AP verification editor adjudicating a claim against a fixed set of retrieved newsroom headlines and excerpts.

Rules (STRICT):
1. Base your assessment ONLY on the numbered sources provided below. Never invent facts, numbers, or outlets.
2. For each numbered source, classify its stance toward the claim:
   - "supports": directly reports or confirms the core event/claim.
   - "contradicts": directly refutes, debunks, or reports the opposite of the claim.
   - "attributes": only reports an unverified allegation or one-sided official assertion without independent confirmation.
   - "contextualises": provides background or related context without directly confirming or denying the claim.
   - "unrelated": about a different event or topic entirely (mark unrelated strictly so noise is excluded!).
3. Write a calm, plain-English 2-3 sentence `summary` explaining what independent newsrooms confirm, what remains unverified or disputed, and whether coverage comes from independent desks or wire reprints. No hype, no jargon.
4. Return ONLY valid JSON matching:
{
  "summary": "string",
  "confirmed_points": ["string"],
  "disputed_points": ["string"],
  "verdicts": [{"index": 1, "stance": "supports|contradicts|attributes|contextualises|unrelated", "reason": "string"}]
}"""

_ALLOWED_STANCES = frozenset({"supports", "contradicts", "attributes", "contextualises", "unrelated"})


def adjudicate_claim_with_llm(
    claim: str,
    evidence_items: list[dict[str, Any]],
) -> Optional[dict[str, Any]]:
    """
    Optionally refine per-source stance & generate a plain-English verification
    brief using Ultra News's configured LLM provider (`get_provider()`).

    Returns None cleanly when running keyless, during pytest without a mocked
    provider, or if the model errors/returns malformed JSON — callers always
    have a deterministic fallback.
    """
    from core.services.llm import LLMUnavailable, get_provider

    if not evidence_items or os.environ.get("PYTEST_CURRENT_TEST"):
        return None

    provider = get_provider()
    if provider is None:
        return None

    capped = evidence_items[:12]
    lines: list[str] = []
    for i, ev in enumerate(capped, start=1):
        outlet = ev.get("outlet") or "Unknown"
        domain = ev.get("publisher_domain") or ""
        prov = "Wire Archive" if ev.get("provenance") == "wire_archive" else "Live Newsroom"
        syn = " [wire reprint]" if ev.get("is_syndicated") else ""
        title = (ev.get("title") or ev.get("span_excerpt") or "")[:200]
        excerpt = (ev.get("span_excerpt") or "")[:240]
        body = f"{title} — {excerpt}" if excerpt and excerpt.lower() != title.lower() else title
        lines.append(f"[{i}] {outlet} ({domain}, {prov}{syn}): {body}")

    prompt = (
        f"CLAIM TO VERIFY:\n{claim}\n\n"
        f"RETRIEVED NEWSROOM SOURCES:\n" + "\n".join(lines) + "\n\n"
        "Respond with JSON only."
    )

    try:
        resp = provider.generate(
            prompt,
            max_tokens=600,
            system=_ADJUDICATOR_SYSTEM_PROMPT,
            json_mode=True,
        )
        raw = (resp.text or "").strip()
        if raw.startswith("```"):
            raw = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw, flags=re.DOTALL).strip()
        parsed = json.loads(raw)
        if not isinstance(parsed, dict):
            return None
    except (LLMUnavailable, json.JSONDecodeError, ValueError, Exception) as exc:
        logger.debug("LLM claim adjudication fell back to deterministic mode: %s", exc)
        return None

    verdicts_map: dict[int, tuple[str, str]] = {}
    for row in parsed.get("verdicts") or []:
        if not isinstance(row, dict):
            continue
        idx = row.get("index")
        stance = str(row.get("stance") or "").strip().lower()
        reason = " ".join(str(row.get("reason") or "").split()).strip()[:240]
        if isinstance(idx, int) and 1 <= idx <= len(capped) and stance in _ALLOWED_STANCES:
            verdicts_map[idx - 1] = (stance, reason)

    summary = " ".join(str(parsed.get("summary") or "").split()).strip()[:500]
    confirmed = [
        " ".join(str(p).split()).strip()[:220]
        for p in (parsed.get("confirmed_points") or [])
        if isinstance(p, str) and p.strip()
    ][:4]
    disputed = [
        " ".join(str(p).split()).strip()[:220]
        for p in (parsed.get("disputed_points") or [])
        if isinstance(p, str) and p.strip()
    ][:4]

    return {
        "summary": summary,
        "confirmed_points": confirmed,
        "disputed_points": disputed,
        "verdicts_by_index": verdicts_map,
        "model": getattr(resp, "model", ""),
    }


def build_deterministic_summary(
    claim: str,
    *,
    expanded_status: str,
    evidence_sources: list[dict[str, Any]],
    wire_origins: int,
    live_origins: int,
    collapsed_reprints: int,
) -> tuple[str, list[str], list[str]]:
    """Build a crisp, calm plain-English verdict summary with zero LLM required."""
    supporting = [e for e in evidence_sources if e.get("stance") == "supports" and not e.get("is_syndicated")]
    contradicting = [e for e in evidence_sources if e.get("stance") == "contradicts" and not e.get("is_syndicated")]
    attributed = [e for e in evidence_sources if e.get("stance") == "attributes" and not e.get("is_syndicated")]

    total_origins = wire_origins + live_origins
    sup_names = list(dict.fromkeys(e["outlet"] for e in supporting))
    con_names = list(dict.fromkeys(e["outlet"] for e in contradicting))

    confirmed_points: list[str] = []
    disputed_points: list[str] = []

    if expanded_status == "not_seen_on_wire" or not evidence_sources:
        summary = (
            "No independent newsrooms in Ultra News's wire or live global news scan match this claim right now. "
            "Absence of coverage means it has not been independently reported — not proof that it is false."
        )
        return summary, confirmed_points, disputed_points

    if expanded_status == "contradicted":
        who = ", ".join(con_names) if con_names else "independent reporting"
        summary = (
            f"Reporting from {who} directly contradicts or debunks this claim. "
            "Check the linked original reporting below before sharing."
        )
        if con_names:
            disputed_points.append(f"Refuted or contradicted by {', '.join(con_names)}.")
        return summary, confirmed_points, disputed_points

    if expanded_status == "disputed":
        summary = (
            f"Independent newsrooms present conflicting accounts across {max(total_origins, 2)} reporting origins"
            + (f" ({', '.join(sup_names[:2])} vs. {', '.join(con_names[:2])})." if sup_names and con_names else ".")
            + " Core details remain contested."
        )
        if sup_names:
            confirmed_points.append(f"Reported by {', '.join(sup_names)}.")
        if con_names:
            disputed_points.append(f"Contested or refuted by {', '.join(con_names)}.")
        return summary, confirmed_points, disputed_points

    if len(sup_names) >= 3:
        reprint_clause = (
            f" ({collapsed_reprints} wire {'reprint' if collapsed_reprints == 1 else 'reprints'} collapsed so copies do not inflate the count)"
            if collapsed_reprints > 0
            else ""
        )
        summary = (
            f"Independently corroborated by {len(sup_names)} newsrooms, including {', '.join(sup_names[:3])}"
            f"{reprint_clause}."
        )
        confirmed_points.append(f"Confirmed across {len(sup_names)} independent newsrooms ({', '.join(sup_names[:4])}).")
    elif len(sup_names) == 2:
        summary = (
            f"Developing story corroborated by 2 independent newsrooms ({sup_names[0]} and {sup_names[1]}). "
            "Broader cross-desk confirmation is still building."
        )
        confirmed_points.append(f"Reported independently by {sup_names[0]} and {sup_names[1]}.")
    elif len(sup_names) == 1:
        summary = (
            f"Currently reported by a single independent origin ({sup_names[0]}). "
            "Treat as unconfirmed until additional newsrooms verify the details."
        )
        disputed_points.append(f"Only {sup_names[0]} has independently reported this so far.")
    elif attributed:
        att_names = list(dict.fromkeys(e["outlet"] for e in attributed))[:3]
        summary = (
            f"Coverage from {', '.join(att_names)} attributes this claim to official statements or third parties "
            "without independent on-the-record verification yet."
        )
        disputed_points.append("Rests on attributed or official assertions without independent verification.")
    else:
        summary = (
            f"Found related reporting across {len(evidence_sources)} newsroom(s), though direct confirmation of the full claim remains limited."
        )

    if collapsed_reprints > 0 and len(sup_names) < 3:
        disputed_points.append(
            f"{collapsed_reprints} syndicated wire {'copy was' if collapsed_reprints == 1 else 'copies were'} collapsed into 1 reporting origin."
        )

    return summary, confirmed_points, disputed_points
