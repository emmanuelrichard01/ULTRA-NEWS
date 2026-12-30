import hashlib
import html
import logging
import random
import re
import threading
from abc import ABC, abstractmethod
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from time import mktime, sleep
from typing import Any, Dict, Iterable, List, Optional
from urllib.parse import urljoin, urlparse

import feedparser
import httpx
import nh3

logger = logging.getLogger(__name__)

# HTML tags allowed in excerpts/content after sanitization
ALLOWED_TAGS = {
    'p', 'br', 'strong', 'em', 'b', 'i', 'a', 'ul', 'ol', 'li',
    'h2', 'h3', 'h4', 'blockquote',
}
ALLOWED_ATTRIBUTES: dict[str, set[str]] = {
    'a': {'href', 'title'},
}

# Maximum words for the public-facing excerpt
EXCERPT_WORD_LIMIT = 40

# Network budget. The whole point of these limits is that one source's scrape has
# a predictable worst case, so the Celery task's time limit can be set to
# something that is actually achievable.
FEED_TIMEOUT_SECONDS = 10.0
ARTICLE_TIMEOUT_SECONDS = 8.0
DEEP_FETCH_CONCURRENCY = 8

# Cap on how many new articles we deep-fetch per source per run. A feed that
# suddenly publishes 200 items should not monopolise the worker.
MAX_DEEP_FETCH_PER_RUN = 25

# Cap parsed entries per feed to the newest N items before diffing against the
# database. Some primary-source feeds (e.g. OpenAI News, DeepMind, Hugging Face)
# expose multi-year archives of 100-1,500 items; without this cap, successive
# runs would walk backwards through years of old posts.
MAX_FEED_ENTRIES = 40

# Refuse to buffer enormous responses into memory.
MAX_HTML_BYTES = 4 * 1024 * 1024
MAX_ARTICLE_BYTES = MAX_HTML_BYTES

USER_AGENT = (
    "Mozilla/5.0 (compatible; UltraNewsBot/3.0; +https://github.com/emmanuelrichard01/ULTRA-NEWS)"
)

# Transient transport failures — our side, or a momentary blip on theirs. These
# are retried rather than recorded against the source's health.
TRANSIENT_ERRORS = (
    httpx.ConnectError,      # DNS resolution failures under fan-out load
    httpx.ConnectTimeout,
    httpx.ReadTimeout,
    httpx.WriteTimeout,
    httpx.PoolTimeout,
    httpx.RemoteProtocolError,
)
FEED_FETCH_ATTEMPTS = 3
FEED_RETRY_BASE_DELAY = 0.6


def sanitize_html(html: str) -> str:
    """Sanitize HTML content to prevent XSS. Uses nh3 (Rust-based, fast)."""
    if not html:
        return ""
    return nh3.clean(
        html,
        tags=ALLOWED_TAGS,
        attributes=ALLOWED_ATTRIBUTES,
    )


def strip_to_text(raw: str) -> str:
    """
    Reduce HTML to plain text, preserving word boundaries.

    Tags are replaced with a SPACE rather than removed. Deleting them outright —
    which is what nh3.clean(tags=set()) does — welds the last word of one block
    to the first word of the next: "…Russia says</h1><p>Published August 4"
    becomes "saysPublished August 4".

    That corrupted more than display text. Excerpts are what get embedded, so
    fused tokens degraded clustering similarity and topic classification as well.
    """
    if not raw:
        return ""
    # Replace tags with whitespace before any entity decoding, so a literal
    # "&lt;b&gt;" in the source is never treated as markup.
    text = re.sub(r"<[^>]*>", " ", raw)
    text = html.unescape(text)
    # Drop anything that decoding revealed as markup, and normalise whitespace.
    text = re.sub(r"<[^>]*>", " ", text)
    return " ".join(text.split()).strip()


def clean_title(raw: str) -> str:
    """
    Reduce a feed title to plain text.

    Feeds are inconsistent: some ship HTML in <title>, some ship escaped
    entities, some ship both. Titles are rendered as text and embedded for
    clustering, so markup in them is corrupting on both counts.
    """
    return strip_to_text(raw)


def generate_content_hash(text: str) -> str:
    """Generate a SHA-256 hash of normalized text for deduplication."""
    normalized = " ".join(text.lower().split())
    return hashlib.sha256(normalized.encode('utf-8')).hexdigest()


# Page furniture that publishers embed in article bodies. It carries no
# information, but it does get embedded into the vector used for clustering and
# topic classification, and it surfaces verbatim in excerpts — which is how a
# story summary ended up reading "…Russia says Published August 4, 2026 last
# updated August 4, 2026 What you need to know".
_BOILERPLATE_PATTERNS = [
    re.compile(r"\b(published|last updated|updated|first published)\b[:\s]*"
               r"[A-Z][a-z]+ \d{1,2},? \d{4}[^.]*", re.I),
    re.compile(r"\bwhat you need to know\b[:\s]*", re.I),
    # Consent/embed/video-blocker interstitials that trafilatura pulls in with the body.
    re.compile(r"\bto display this content[^.]*", re.I),
    re.compile(
        r"\bone of your browser extensions seems to be blocking[^.]*\.?"
        r"(?:\s*to watch this content[^.]*\.?)?",
        re.I,
    ),
    re.compile(r"\b(share this article|sign up|subscribe to|read more|advertisement)\b[^.]*", re.I),
    re.compile(r"\bby\s+[A-Z][a-z]+ [A-Z][a-z]+,?\s+(BBC|CNN|Reuters|AP)\b[^.]*", re.I),
]

# Full-page bot challenges, JS-disabled walls, and WAF error pages returned with
# HTTP 200 OK (observed in production on DataDome/Cloudflare-gated publishers
# such as Le Monde). Deep-fetched text matching these is rejected so the clean
# RSS summary is preserved instead of poisoning the story's excerpt and summary.
_INTERSTITIAL_PATTERNS = [
    re.compile(r"\bjavascript is disabled in your browser\b", re.I),
    re.compile(r"\bplease enable javascript\b", re.I),
    re.compile(r"\benable javascript and cookies\b", re.I),
    re.compile(r"\ba required part of this site couldn['’]?t load\b", re.I),
    re.compile(r"\bchecking your browser before accessing\b", re.I),
    re.compile(r"\battention required!?\s*\|\s*cloudflare\b", re.I),
    re.compile(r"\bpardon our interruption\b", re.I),
    re.compile(r"\bverify you are human\b", re.I),
    re.compile(r"\bplease verify (?:that )?you are not a robot\b", re.I),
    re.compile(r"\baccess to this page has been denied\b", re.I),
    re.compile(r"\bunusual traffic from your computer network\b", re.I),
    re.compile(r"\bone of your browser extensions seems to be blocking the video player\b", re.I),
]


def is_interstitial_text(text: str) -> bool:
    """True when extracted text looks like a JS/bot challenge rather than reporting."""
    if not text:
        return False
    # Check the opening window where bot/WAF interstitials always appear.
    lead = text[:600]
    return any(p.search(lead) for p in _INTERSTITIAL_PATTERNS)


# Furniture phrases that show up welded to the preceding word in text stored
# before the extraction fix ("…claims more than 100 livesPublished August 5").
# Splitting on a lowercase→phrase boundary lets the patterns above match text
# that is already fused and can no longer be separated by tag position.
_FUSED_FURNITURE = re.compile(
    r"(?<=[a-z0-9])(?=(?:Published|Last updated|Updated|First published|"
    r"What you need to know|To display this content|Share this|Advertisement|"
    r"Sign up|Subscribe|Read more)\b)"
)


def strip_boilerplate(text: str) -> str:
    """Remove publisher page furniture from extracted text."""
    if not text:
        return ""
    text = _FUSED_FURNITURE.sub(" ", text)
    for pattern in _BOILERPLATE_PATTERNS:
        text = pattern.sub(" ", text)
    return " ".join(text.split()).strip()


# ---------------------------------------------------------------------------
# Video detection
#
# Ultra News never plays or re-hosts publisher video — it links to reporting,
# it does not republish it. What it records is WHETHER an article carries
# video, so a story can say "3 outlets have video" and send the reader to each
# publisher's own player. The URL is kept for that link and for a possible
# click-to-load official embed later; it is never streamed from here.
# ---------------------------------------------------------------------------

# Whole path segments only: a slug like /watch-this-space/ is an article about
# watching something, and a wrong "has video" badge is worse than a missing one.
_VIDEO_PAGE_PATH = re.compile(r"/(videos?|watch|video-news|clips?)(/|$)", re.IGNORECASE)
_EMBED_HOSTS = ("youtube.com/embed/", "youtube-nocookie.com/embed/", "player.vimeo.com/video/", "dailymotion.com/embed/")


# Affiliate commerce: coupon pages, promo codes, deal roundups. Publishers run
# them through the same feeds as their reporting (Wired's coupon pages arrive
# in its main feed), and each one then sat on the Technology page as a
# "story". They are not news, cannot be corroborated, and are dropped at the
# door. Matched on the URL's own path segments or on unmistakable title
# phrasing, so a news story ABOUT coupons ("FTC sues over fake coupons") stays.
_COMMERCE_SEGMENT = re.compile(r"^(coupons?|promo-codes?|deals|shopping|affiliate)$", re.IGNORECASE)
# "hoka-coupon-code", "ulta-coupon" — but not "ftc-fake-coupons", which is reporting.
_COMMERCE_SLUG = re.compile(r"(^|-)(promo-codes?|coupon-codes?)(-|$)|^[a-z0-9]+-coupons?$", re.IGNORECASE)
_COMMERCE_TITLE = re.compile(
    r"\b(promo codes?|coupon codes?|coupons?)\b.*(\b\d+% off\b|\boff\b|\bdeals?\b)|"
    r"\b\d+% off\b.*\b(promo|coupon)",
    re.IGNORECASE,
)


def is_commerce(url: str, title: str = "") -> bool:
    """True for affiliate coupon / promo-code / deals pages rather than reporting."""
    try:
        segments = [s for s in urlparse(url or "").path.split("/") if s]
    except ValueError:
        segments = []
    if any(_COMMERCE_SEGMENT.match(seg) for seg in segments[:-1]):
        return True
    if segments and _COMMERCE_SLUG.search(segments[-1]):
        return True
    return bool(_COMMERCE_TITLE.search(title or ""))


def is_non_latin_script(text: str, *, min_alpha: int = 6, min_latin_ratio: float = 0.65) -> bool:
    """
    True when a headline is predominantly written in a non-Latin Unicode script
    (e.g. Devanagari, Arabic, CJK, Cyrillic).

    Our embedding model (`BAAI/bge-small-en-v1.5`) uses an English WordPiece
    vocabulary that maps non-Latin characters to `[UNK]`, causing unrelated
    foreign-script articles to collapse to 0.90-0.97 cosine similarity and
    false-merge into bogus clusters. Filtering at ingestion (and guarding in
    `verify_event_match`) prevents both front-page pollution and `[UNK]`-collapse
    false corroboration while preserving accented European Latin names.
    """
    import unicodedata

    if not text:
        return False
    alpha = 0
    latin = 0
    for ch in text:
        if ch.isalpha():
            alpha += 1
            if "LATIN" in unicodedata.name(ch, ""):
                latin += 1
    if alpha < min_alpha:
        return False
    return (latin / alpha) < min_latin_ratio


def looks_like_video_page(url: str) -> bool:
    """A URL whose path marks it as a video page (/video/, /videos/, /watch/)."""
    try:
        return bool(_VIDEO_PAGE_PATH.search(urlparse(url).path))
    except ValueError:
        return False


_LXML_LOCK = threading.RLock()


def _parse_html_tree(page_html: str) -> Any:
    """Parse HTML into an lxml tree once so metadata and body extractors can share it."""
    if not page_html:
        return None
    try:
        from lxml import html as lxml_html

        with _LXML_LOCK:
            return lxml_html.fromstring(page_html)
    except Exception:
        return None


def extract_video(html: str, base_url: str, *, tree: Any = None) -> Optional[str]:
    """
    The video an article page carries, if any.

    In order of how explicitly the publisher declares it: Open Graph video, a
    video Open Graph type (the page itself), a Twitter player card, an official
    embed iframe, then a native <video> element.
    """
    if tree is None:
        tree = _parse_html_tree(html)
    if tree is None:
        return None

    def absolute(value: str) -> str:
        value = value.strip()
        return value if value.startswith(("http://", "https://")) else urljoin(base_url, value)

    for xpath in (
        '//meta[@property="og:video:secure_url"]/@content',
        '//meta[@property="og:video:url"]/@content',
        '//meta[@property="og:video"]/@content',
    ):
        found = tree.xpath(xpath)
        if found and found[0].strip():
            return absolute(found[0])

    og_type = tree.xpath('//meta[@property="og:type"]/@content')
    if og_type and og_type[0].strip().lower().startswith("video"):
        return base_url

    player = tree.xpath('//meta[@name="twitter:card"][@content="player"]')
    if player:
        src = tree.xpath('//meta[@name="twitter:player"]/@content')
        return absolute(src[0]) if src and src[0].strip() else base_url

    for src in tree.xpath('//iframe/@src'):
        if any(host in src for host in _EMBED_HOSTS):
            return absolute(src)

    for src in tree.xpath('//video/@src | //video/source/@src'):
        if src.strip() and not src.startswith("blob:"):
            return absolute(src)

    return None


def generate_excerpt(full_text: str, max_words: int = EXCERPT_WORD_LIMIT) -> str:
    """Generate a ~40 word excerpt from full text."""
    if not full_text:
        return ""
    clean_text = strip_boilerplate(strip_to_text(full_text))
    if not clean_text:
        return ""
    words = clean_text.split()
    if len(words) <= max_words:
        return clean_text
    return " ".join(words[:max_words]) + "…"


class FeedFetchError(Exception):
    """
    The feed could not be retrieved or parsed.

    Raised rather than returning an empty list so callers can tell "this source
    is broken" apart from "this source published nothing new". Conflating those
    two is how four dead feeds — including both Tier-1 wire services — sat at
    `consecutive_failures = 0` and rendered green on the health dashboard.
    """


class FeedNotModified(Exception):
    """The publisher answered 304; the feed is unchanged since our last fetch."""


class FeedResult:
    """Articles plus the cache validators to replay on the next request."""

    def __init__(
        self,
        articles: List[Dict[str, Any]],
        etag: str = "",
        last_modified: str = "",
        entries_seen: int = 0,
        existing_entries: Optional[List[Dict[str, Any]]] = None,
    ):
        self.articles = articles
        self.etag = etag
        self.last_modified = last_modified
        self.entries_seen = entries_seen
        self.existing_entries = existing_entries or []


class BaseScraper(ABC):
    @abstractmethod
    def fetch_articles(self, url: str, skip_urls: Optional[set] = None) -> List[Dict[str, Any]]:
        pass


class RSSScraper(BaseScraper):
    """
    Two-phase RSS scraper.

    Phase 1 parses the feed — cheap, one request. Phase 2 deep-fetches article
    pages for full text and og:image, but *only* for URLs the caller says are new.

    The previous implementation deep-fetched every entry on every run with a 15s
    timeout each, before deduplication happened downstream. A 50-item feed could
    therefore need 750s under a 30s task limit, and every unchanged article was
    re-downloaded every 30 minutes — wasted bandwidth and a fast route to being
    rate-limited or IP-banned by publishers.
    """

    def fetch_articles(
        self,
        url: str,
        skip_urls: Optional[set] = None,
        etag: str = "",
        last_modified: str = "",
        deep_fetch: bool = True,
        since: Optional[datetime] = None,
        max_entries: Optional[int] = None,
        max_deep_fetch: Optional[int] = None,
    ) -> FeedResult:
        entries, new_etag, new_last_modified = self._parse_feed(url, etag, last_modified)

        # `skip_urls` is either a set, or a lookup called with this feed's URLs
        # only — resolved AFTER the conditional GET, so a 304 costs nothing.
        from core.embeddings import is_multilingual_embedding_model

        filter_non_latin = not is_multilingual_embedding_model()
        entries = [
            e for e in entries
            if not is_commerce(e['url'], e.get('title', ''))
            and (not filter_non_latin or not is_non_latin_script(e.get('title', '')))
            and (since is None or e['published_date'] >= since)
        ]
        entry_cap = MAX_FEED_ENTRIES if max_entries is None else max_entries
        if entry_cap and len(entries) > entry_cap:
            entries.sort(key=lambda e: e['published_date'], reverse=True)
            entries = entries[:entry_cap]

        # Reconcile duplicates within the same feed by canonical URL as well as raw URL.
        deduped_entries: list[dict[str, Any]] = []
        seen_in_feed: set[str] = set()
        for e in entries:
            canon = e.get('canonical_url') or e.get('url') or ''
            if not canon or canon in seen_in_feed:
                continue
            seen_in_feed.add(canon)
            deduped_entries.append(e)
        entries = deduped_entries

        candidate_urls = list(
            {u for e in entries for u in (e['url'], e.get('canonical_url', '')) if u}
        )
        if callable(skip_urls):
            skip_urls = skip_urls(candidate_urls) if candidate_urls else set()
        skip_urls = skip_urls or set()

        pending = [
            e for e in entries
            if e['url']
            and e['url'] not in skip_urls
            and (e.get('canonical_url') or '') not in skip_urls
        ]
        existing_entries = [
            self._finalize(e) for e in entries
            if e['url']
            and (e['url'] in skip_urls or (e.get('canonical_url') or '') in skip_urls)
        ]
        skipped = len(existing_entries)

        deep_cap = MAX_DEEP_FETCH_PER_RUN if max_deep_fetch is None else max_deep_fetch
        if deep_cap and len(pending) > deep_cap:
            # Newest first — a backlog should surface current news, not history.
            pending.sort(key=lambda e: e['published_date'], reverse=True)
            logger.info(
                "Feed %s has %d new items; deep-fetching the newest %d this run.",
                url, len(pending), deep_cap,
            )
            pending = pending[:deep_cap]

        if pending and deep_fetch:
            self._enrich_all(pending)

        logger.info(
            "Feed %s: %d entries, %d already stored, %d prepared%s.",
            url, len(entries), skipped, len(pending),
            "" if deep_fetch else " (rss-only)",
        )
        return FeedResult(
            articles=[self._finalize(entry) for entry in pending],
            etag=new_etag,
            last_modified=new_last_modified,
            entries_seen=len(entries),
            existing_entries=existing_entries,
        )

    # -- phase 1 -----------------------------------------------------------

    def _parse_feed(self, url: str, etag: str = "", last_modified: str = ""):
        """
        Fetch and parse the feed.

        Downloads with httpx rather than letting feedparser fetch the URL itself,
        because feedparser's internal fetch has no timeout and will hang a worker
        indefinitely on an unresponsive host.

        Raises FeedFetchError on any transport or parse failure — the caller needs
        to record that as a failure, not silently treat it as "no new articles".
        """
        from core.url_safety import is_safe_outbound_url

        safe, reason = is_safe_outbound_url(url)
        if not safe:
            raise FeedFetchError(f"Blocked unsafe feed URL ({reason})")

        headers = {"User-Agent": USER_AGENT, "Accept": "application/rss+xml, application/xml, text/xml, */*"}
        if etag:
            headers["If-None-Match"] = etag
        if last_modified:
            headers["If-Modified-Since"] = last_modified

        # Retry transient transport failures before blaming the source.
        #
        # Fanning 41 feed fetches out at once overwhelms the container's DNS
        # resolver, producing "No address associated with hostname" for feeds
        # that are perfectly healthy — Al Jazeera, DW, NYT and The Guardian all
        # got marked failing this way. A resolver blip on our side must not
        # count against a publisher, or the health dashboard measures our
        # infrastructure instead of theirs.
        last_exception: Exception | None = None
        for attempt in range(FEED_FETCH_ATTEMPTS):
            try:
                response = httpx.get(
                    url,
                    headers=headers,
                    timeout=FEED_TIMEOUT_SECONDS,
                    follow_redirects=True,
                )
                break
            except TRANSIENT_ERRORS as e:
                last_exception = e
                if attempt < FEED_FETCH_ATTEMPTS - 1:
                    # Jittered backoff so retries from parallel workers don't
                    # re-converge and reproduce the same stampede.
                    sleep(FEED_RETRY_BASE_DELAY * (2 ** attempt) + random.uniform(0, 0.4))  # noqa: S311 - scheduling jitter, not a secret
                    continue
            except httpx.HTTPError as e:
                # Non-transient (malformed URL, too many redirects, TLS refusal).
                raise FeedFetchError(f"{type(e).__name__}: {str(e)[:120]}") from e
        else:
            raise FeedFetchError(
                f"{type(last_exception).__name__} after {FEED_FETCH_ATTEMPTS} attempts: "
                f"{str(last_exception)[:100]}"
            ) from last_exception

        if response.status_code == 304:
            raise FeedNotModified()

        if response.status_code >= 400:
            raise FeedFetchError(f"HTTP {response.status_code}")

        feed = feedparser.parse(response.content)

        # bozo means the parser hit malformed XML. With entries present it's
        # usually a recoverable quirk; with none it's a real failure — commonly
        # an HTML error page or interstitial served with a 200.
        if not feed.entries:
            reason = getattr(feed, 'bozo_exception', None)
            raise FeedFetchError(
                f"No entries parsed ({type(reason).__name__ if reason else 'empty feed'})"
            )

        return (
            [self._parse_entry(entry) for entry in feed.entries],
            response.headers.get("ETag", "")[:300],
            response.headers.get("Last-Modified", "")[:120],
        )

    def _parse_entry(self, entry) -> Dict[str, Any]:
        from core.url_safety import canonicalize_url

        # Keep publication timestamp and update timestamp distinct whenever the
        # publisher supplies both. Always produce timezone-aware UTC datetimes.
        published_parsed = getattr(entry, 'published_parsed', None)
        updated_parsed = getattr(entry, 'updated_parsed', None)
        published_date = (
            datetime.fromtimestamp(mktime(published_parsed), tz=timezone.utc)
            if published_parsed
            else (
                datetime.fromtimestamp(mktime(updated_parsed), tz=timezone.utc)
                if updated_parsed
                else datetime.now(tz=timezone.utc)
            )
        )
        source_updated_at = (
            datetime.fromtimestamp(mktime(updated_parsed), tz=timezone.utc)
            if updated_parsed
            else None
        )
        if source_updated_at and abs((source_updated_at - published_date).total_seconds()) < 60:
            source_updated_at = None

        summary = entry.get('summary', '') or entry.get('description', '')
        raw_url = (entry.get('link', '') or '').strip()
        canon_url = canonicalize_url(raw_url) or raw_url
        raw_author = entry.get('author') or entry.get('dc_creator') or ''
        author = strip_to_text(str(raw_author))[:255] if raw_author else ''

        return {
            # Some feeds put markup in <title> — one Sky News item arrived as a
            # literal `<a href="...">`. Titles are rendered as text everywhere,
            # so strip tags and unescape entities at the boundary rather than
            # leaving every consumer to cope.
            'title': clean_title(entry.get('title', '')) or 'Untitled',
            'url': raw_url,
            'canonical_url': canon_url,
            'author': author,
            'summary': summary,
            'content': summary,
            'published_date': published_date,
            'source_updated_at': source_updated_at,
            'image_url': self._entry_image(entry),
            'video_url': self._entry_video(entry),
            'feed_tags': self._entry_tags(entry),
            'deep_fetch_success': False,
        }

    @staticmethod
    def _is_video_media(item) -> bool:
        kind = (item.get('type') or '').lower()
        return kind.startswith('video/') or (item.get('medium') or '').lower() == 'video'

    @classmethod
    def _entry_image(cls, entry) -> Optional[str]:
        """
        Extract the highest-quality non-placeholder image from a feed item.

        Inspects every `media:content` item (skipping videos and reading declared
        dimensions), `media:thumbnail`, image `enclosure` links, and embedded
        `<img src>` tags inside `content`/`summary`, then ranks candidates via
        `image_quality.score_image_url` so low-res thumbnails and publisher
        placeholders never beat a real high-resolution photo.
        """
        from core.services.image_quality import normalize_image_url, score_image_url

        base_url = (entry.get('link') or '').strip()
        candidates: list[tuple[int, str]] = []

        def _add(raw: Optional[str], width=None, height=None) -> None:
            if not raw:
                return
            candidate = raw.strip()
            if base_url and not candidate.startswith(('http://', 'https://', '//')):
                candidate = urljoin(base_url, candidate)
            norm = normalize_image_url(candidate)
            if not norm:
                return
            w = cls._parse_int(width)
            h = cls._parse_int(height)
            s = score_image_url(norm, width=w, height=h)
            if s > -1000:
                candidates.append((s, norm))

        # Skip video items: `media_content[0]` used to be taken whatever it was,
        # so a feed that lists its clip first set an .mp4 as the article's image
        # and every card for it rendered a broken picture.
        for item in entry.get('media_content') or []:
            if item.get('url') and not cls._is_video_media(item):
                _add(item.get('url'), item.get('width'), item.get('height'))

        for thumb in entry.get('media_thumbnail') or []:
            if thumb.get('url'):
                _add(thumb.get('url'), thumb.get('width'), thumb.get('height'))

        for link in entry.get('links', []):
            if getattr(link, 'rel', '') == 'enclosure' and getattr(link, 'type', '').startswith('image/'):
                _add(getattr(link, 'href', None))

        # WordPress / Substack / regional feeds often place the lead photo inside
        # HTML `content` or `summary` rather than `media:content`.
        html_blobs: list[str] = []
        for block in entry.get('content') or []:
            if isinstance(block, dict) and block.get('value'):
                html_blobs.append(str(block['value']))
        if entry.get('summary'):
            html_blobs.append(str(entry.get('summary')))
        if entry.get('description'):
            html_blobs.append(str(entry.get('description')))

        if html_blobs:
            combined_html = "\n".join(html_blobs)
            for match in re.finditer(
                r'<img\b[^>]*\b(?:src|data-src|data-lazy-src)=["\']([^"\']+)["\']',
                combined_html,
                re.IGNORECASE,
            ):
                _add(html.unescape(match.group(1)))

        if not candidates:
            return None
        candidates.sort(key=lambda pair: -pair[0])
        return candidates[0][1]

    @staticmethod
    def _parse_int(value) -> Optional[int]:
        try:
            n = int(str(value).strip())
            return n if n > 0 else None
        except (TypeError, ValueError):
            return None

    @staticmethod
    def _entry_tags(entry) -> list[str]:
        """The publisher's <category> terms: how their own desk filed the piece."""
        tags = []
        for tag in entry.get('tags') or []:
            term = (tag.get('term') or '').strip()
            if term and len(term) <= 40 and term not in tags:
                tags.append(term)
        return tags[:8]

    @classmethod
    def _entry_video(cls, entry) -> Optional[str]:
        """Video the FEED declares: media:content or an enclosure typed video."""
        for item in entry.get('media_content') or []:
            if item.get('url') and cls._is_video_media(item):
                return item.get('url')
        for link in entry.get('links', []):
            if getattr(link, 'rel', '') == 'enclosure' and getattr(link, 'type', '').startswith('video/'):
                return link.href
        return None

    # -- phase 2 -----------------------------------------------------------

    def _enrich_all(self, entries: List[Dict[str, Any]]) -> None:
        """Deep-fetch article pages in parallel; mutates entries in place."""
        with httpx.Client(
            headers={"User-Agent": USER_AGENT},
            timeout=ARTICLE_TIMEOUT_SECONDS,
            follow_redirects=True,
        ) as client, ThreadPoolExecutor(max_workers=DEEP_FETCH_CONCURRENCY) as pool:
            list(pool.map(lambda e: self._enrich(client, e), entries))

    def _enrich(self, client: httpx.Client, entry: Dict[str, Any]) -> None:
        from core.services.image_quality import normalize_image_url, score_image_url
        from core.url_safety import is_safe_outbound_url

        safe, reason = is_safe_outbound_url(entry['url'])
        if not safe:
            logger.warning("Blocked unsafe article deep-fetch URL (%s): %s", reason, entry['url'][:80])
            return

        try:
            with client.stream("GET", entry['url']) as response:
                response.raise_for_status()
                # Guard against open-redirect SSRF targets after following redirects.
                final_url = str(getattr(response, 'url', '') or '')
                if final_url:
                    final_safe, final_reason = is_safe_outbound_url(final_url)
                    if not final_safe:
                        logger.warning(
                            "Blocked unsafe redirect target (%s): %s",
                            final_reason,
                            final_url[:80],
                        )
                        return

                content_type = (response.headers.get("content-type") or "").lower()
                if content_type.startswith(
                    (
                        "video/",
                        "audio/",
                        "image/",
                        "application/pdf",
                        "application/zip",
                        "application/octet-stream",
                    )
                ):
                    logger.debug("Skipping binary asset %s (%s)", entry['url'][:80], content_type)
                    return

                declared_len = self._parse_int(response.headers.get("content-length"))
                if declared_len is not None and declared_len > MAX_HTML_BYTES:
                    logger.debug("Skipping oversized page %s (%d bytes)", entry['url'][:80], declared_len)
                    return

                chunks: list[bytes] = []
                total_bytes = 0
                for chunk in response.iter_bytes(chunk_size=65536):
                    if not chunk:
                        continue
                    total_bytes += len(chunk)
                    if total_bytes > MAX_HTML_BYTES:
                        logger.debug("Skipping oversized streamed page %s", entry['url'][:80])
                        return
                    chunks.append(chunk)

                if not chunks:
                    return
                encoding = response.encoding or "utf-8"
                downloaded = b"".join(chunks).decode(encoding, errors="replace")
        except httpx.HTTPError as e:
            logger.debug("Deep-fetch failed for %s: %s", entry['url'][:80], type(e).__name__)
            return

        if not downloaded:
            return

        # Parse ONE shared lxml DOM tree under `_LXML_LOCK` so concurrent
        # threads never trip libxml2 C-heap corruption inside lxml/trafilatura.
        with _LXML_LOCK:
            tree = _parse_html_tree(downloaded)

            image = self._extract_og_image(downloaded, entry['url'], tree=tree)
            if image:
                existing = normalize_image_url(entry.get('image_url'))
                if not existing or score_image_url(image, from_og=True) >= score_image_url(existing):
                    entry['image_url'] = image
            if not entry.get('video_url'):
                entry['video_url'] = extract_video(downloaded, entry['url'], tree=tree)

            try:
                import trafilatura

                full_text = trafilatura.extract(
                    tree if tree is not None else downloaded,
                    include_comments=False,
                    include_tables=False,
                )
                if full_text and is_interstitial_text(full_text):
                    logger.debug("Rejected bot/JS interstitial page for %s", entry['url'][:80])
                elif full_text and len(full_text) > len(entry['summary']):
                    entry['content'] = "".join(
                        f"<p>{nh3.clean(line, tags=set())}</p>"
                        for line in full_text.split('\n')
                        if line.strip()
                    )
                    entry['deep_fetch_success'] = True
            except Exception as e:
                logger.debug("Text extraction failed for %s: %s", entry['url'][:80], type(e).__name__)

    @staticmethod
    def _extract_og_image(
        page_html: str,
        base_url: str,
        *,
        tree: Any = None,
    ) -> Optional[str]:
        """
        Extract the best non-placeholder editorial image from article HTML.

        Checks `og:image:secure_url`, `og:image`, `twitter:image`,
        `twitter:image:src`, `<link rel="image_src">`, and JSON-LD `image`
        declarations, filtering out known publisher placeholders (`no-image.png`,
        `facebook-default`, logos, icons) and ranking remaining candidates.
        """
        import json as _json

        from core.services.image_quality import normalize_image_url, score_image_url

        if tree is None:
            tree = _parse_html_tree(page_html)
        if tree is None:
            return None

        candidates: list[tuple[int, str]] = []
        seen: set[str] = set()

        def _consider(raw: Optional[str], *, from_og: bool = True) -> None:
            if not raw or not isinstance(raw, str):
                return
            candidate = raw.strip()
            if not candidate:
                return
            if not candidate.startswith(('http://', 'https://', '//')):
                candidate = urljoin(base_url, candidate)
            norm = normalize_image_url(candidate)
            if not norm or norm in seen:
                return
            seen.add(norm)
            s = score_image_url(norm, from_og=from_og)
            if s > -1000:
                candidates.append((s, norm))

        for xpath in (
            '//meta[@property="og:image:secure_url"]/@content',
            '//meta[@property="og:image"]/@content',
            '//meta[@name="og:image"]/@content',
            '//meta[@name="twitter:image"]/@content',
            '//meta[@property="twitter:image"]/@content',
            '//meta[@name="twitter:image:src"]/@content',
            '//link[@rel="image_src"]/@href',
        ):
            for found in tree.xpath(xpath):
                _consider(found, from_og=True)

        # JSON-LD NewsArticle / Article `image` fallback (often cleaner than OG
        # social cards because it omits publisher watermark banners).
        def _walk_jsonld(obj: Any) -> None:
            if isinstance(obj, list):
                for el in obj:
                    _walk_jsonld(el)
            elif isinstance(obj, dict):
                img = obj.get("image") or obj.get("thumbnailUrl")
                if isinstance(img, str):
                    _consider(img, from_og=False)
                elif isinstance(img, dict):
                    _consider(img.get("url") or img.get("contentUrl"), from_og=False)
                elif isinstance(img, list):
                    for item in img:
                        if isinstance(item, str):
                            _consider(item, from_og=False)
                        elif isinstance(item, dict):
                            _consider(item.get("url") or item.get("contentUrl"), from_og=False)
                if "@graph" in obj:
                    _walk_jsonld(obj["@graph"])

        import contextlib

        for script_text in tree.xpath('//script[@type="application/ld+json"]/text()')[:6]:
            if not script_text or len(script_text) > 150_000:
                continue
            with contextlib.suppress(ValueError, TypeError):
                _walk_jsonld(_json.loads(script_text))

        if not candidates:
            return None
        candidates.sort(key=lambda pair: -pair[0])
        return candidates[0][1]

    # -- output ------------------------------------------------------------

    @staticmethod
    def _finalize(entry: Dict[str, Any]) -> Dict[str, Any]:
        content = entry.get('content') or entry.get('summary') or ''
        title = entry.get('title') or ''
        url = entry.get('url') or ''
        return {
            'title': title,
            'url': url,
            'canonical_url': entry.get('canonical_url') or url,
            'author': entry.get('author') or '',
            'content': sanitize_html(content),
            'excerpt': generate_excerpt(content),
            'content_hash': generate_content_hash(f"{title} {content}"),
            'published_date': entry.get('published_date'),
            'source_updated_at': entry.get('source_updated_at'),
            'image_url': entry.get('image_url'),
            # Pages whose URL says they are video (/video/, /watch/) count even
            # when no page was fetched — the feed item IS the clip.
            'video_url': entry.get('video_url') or (url if looks_like_video_page(url) else None),
            'feed_tags': entry.get('feed_tags') or [],
            'deep_fetch_success': bool(entry.get('deep_fetch_success', False)),
        }


class WHOODataScraper(BaseScraper):
    """
    Native JSON OData scraper for World Health Organization live feeds:
      - WHO News: https://www.who.int/api/news/newsitems?sf_culture=en&$top=25&$orderby=PublicationDateAndTime%20desc
      - WHO Disease Outbreak News (DON): https://www.who.int/api/emergencies/diseaseoutbreaknews?$top=20&$orderby=PublicationDate%20desc

    Replaces WHO's retired RSS XML endpoint (frozen since July 2020) with WHO's
    live official JSON API.
    """

    def fetch_articles(
        self,
        url: str,
        skip_urls: Optional[set] = None,
        etag: str = "",
        last_modified: str = "",
        deep_fetch: bool = False,
        since: Optional[datetime] = None,
        max_entries: Optional[int] = None,
        max_deep_fetch: Optional[int] = None,
    ) -> FeedResult:
        from core.url_safety import canonicalize_url, is_safe_outbound_url

        safe, reason = is_safe_outbound_url(url)
        if not safe:
            raise FeedFetchError(f"Blocked unsafe feed URL ({reason})")

        headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
        if etag:
            headers["If-None-Match"] = etag
        if last_modified:
            headers["If-Modified-Since"] = last_modified

        last_exception: Exception | None = None
        for attempt in range(FEED_FETCH_ATTEMPTS):
            try:
                response = httpx.get(
                    url,
                    headers=headers,
                    timeout=FEED_TIMEOUT_SECONDS,
                    follow_redirects=True,
                )
                break
            except TRANSIENT_ERRORS as e:
                last_exception = e
                if attempt < FEED_FETCH_ATTEMPTS - 1:
                    sleep(FEED_RETRY_BASE_DELAY * (2 ** attempt) + random.uniform(0, 0.4))  # noqa: S311
                    continue
            except httpx.HTTPError as e:
                raise FeedFetchError(f"{type(e).__name__}: {str(e)[:120]}") from e
        else:
            raise FeedFetchError(
                f"{type(last_exception).__name__} after {FEED_FETCH_ATTEMPTS} attempts: "
                f"{str(last_exception)[:100]}"
            ) from last_exception

        if response.status_code == 304:
            raise FeedNotModified()
        if response.status_code >= 400:
            raise FeedFetchError(f"HTTP {response.status_code}")

        try:
            payload = response.json()
        except ValueError as e:
            raise FeedFetchError(f"Invalid JSON from WHO API: {str(e)[:100]}") from e

        items = payload.get("value") if isinstance(payload, dict) else None
        if not isinstance(items, list) or not items:
            raise FeedFetchError("No entries parsed (empty WHO OData payload)")

        is_don = "diseaseoutbreaknews" in url.lower()
        base_prefix = (
            "https://www.who.int/emergencies/disease-outbreak-news/item"
            if is_don
            else "https://www.who.int/news/item"
        )

        parsed_entries: list[dict[str, Any]] = []
        for item in items:
            if not isinstance(item, dict):
                continue
            title = clean_title(item.get("OverrideTitle") or item.get("Title") or "")
            item_path = (item.get("ItemDefaultUrl") or item.get("UrlName") or "").strip()
            if not title or not item_path:
                continue
            if item_path.startswith(("http://", "https://")):
                item_url = item_path
            else:
                item_url = f"{base_prefix}/{item_path.lstrip('/')}"
            raw_dt = (
                item.get("PublicationDateAndTime")
                or item.get("PublicationDate")
                or item.get("DateCreated")
                or ""
            )
            pub_dt = self._parse_iso_dt(raw_dt)
            if since is not None and pub_dt < since:
                continue

            parts = [
                str(item.get(k) or "").strip()
                for k in ("Summary", "Overview", "Assessment", "Epidemiology", "Advice")
                if item.get(k)
            ]
            body = "\n\n".join(parts)
            summary = parts[0] if parts else title
            thumb = (item.get("ThumbnailUrl") or "").strip() or None
            if thumb and not thumb.startswith(("http://", "https://")):
                thumb = urljoin("https://www.who.int/", thumb)

            parsed_entries.append({
                "title": title,
                "url": item_url,
                "canonical_url": canonicalize_url(item_url) or item_url,
                "author": "World Health Organization",
                "summary": summary,
                "content": body or summary,
                "published_date": pub_dt,
                "source_updated_at": None,
                "image_url": thumb,
                "video_url": None,
                "feed_tags": ["health", "disease-outbreak"] if is_don else ["health"],
                "deep_fetch_success": bool(body and len(body) > 220),
            })

        entry_cap = MAX_FEED_ENTRIES if max_entries is None else max_entries
        if entry_cap and len(parsed_entries) > entry_cap:
            parsed_entries.sort(key=lambda e: e["published_date"], reverse=True)
            parsed_entries = parsed_entries[:entry_cap]

        candidate_urls = list(
            {u for e in parsed_entries for u in (e["url"], e.get("canonical_url", "")) if u}
        )
        if callable(skip_urls):
            skip_urls = skip_urls(candidate_urls) if candidate_urls else set()
        skip_urls = skip_urls or set()

        pending = [
            e for e in parsed_entries
            if e["url"] not in skip_urls and (e.get("canonical_url") or "") not in skip_urls
        ]
        existing = [
            RSSScraper._finalize(e) for e in parsed_entries
            if e["url"] in skip_urls or (e.get("canonical_url") or "") in skip_urls
        ]

        if pending and deep_fetch:
            to_enrich = [e for e in pending if not e.get("deep_fetch_success")]
            if to_enrich:
                RSSScraper()._enrich_all(to_enrich[: (max_deep_fetch or MAX_DEEP_FETCH_PER_RUN)])

        return FeedResult(
            articles=[RSSScraper._finalize(e) for e in pending],
            etag=response.headers.get("ETag", "")[:300],
            last_modified=response.headers.get("Last-Modified", "")[:120],
            entries_seen=len(parsed_entries),
            existing_entries=existing,
        )

    @staticmethod
    def _parse_iso_dt(value: str) -> datetime:
        if not value:
            return datetime.now(tz=timezone.utc)
        cleaned = str(value).strip().replace("Z", "+00:00")
        try:
            dt = datetime.fromisoformat(cleaned)
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except ValueError:
            return datetime.now(tz=timezone.utc)


class NewsSitemapScraper(BaseScraper):
    """Parse Google News Sitemap XML (<urlset> with <news:news>) feeds."""

    def fetch_articles(
        self,
        url: str,
        skip_urls: Optional[set] = None,
        etag: str = "",
        last_modified: str = "",
        deep_fetch: bool = False,
        since: Optional[datetime] = None,
        max_entries: Optional[int] = None,
        max_deep_fetch: Optional[int] = None,
    ) -> FeedResult:
        from lxml import etree

        from core.url_safety import canonicalize_url, is_safe_outbound_url

        safe, reason = is_safe_outbound_url(url)
        if not safe:
            raise FeedFetchError(f"Blocked unsafe sitemap URL ({reason})")

        headers = {"User-Agent": USER_AGENT, "Accept": "application/xml, text/xml, */*"}
        if etag:
            headers["If-None-Match"] = etag
        if last_modified:
            headers["If-Modified-Since"] = last_modified

        try:
            response = httpx.get(url, headers=headers, timeout=FEED_TIMEOUT_SECONDS, follow_redirects=True)
        except httpx.HTTPError as e:
            raise FeedFetchError(f"{type(e).__name__}: {str(e)[:120]}") from e

        if response.status_code == 304:
            raise FeedNotModified()
        if response.status_code >= 400:
            raise FeedFetchError(f"HTTP {response.status_code}")

        try:
            parser = etree.XMLParser(resolve_entities=False, no_network=True, recover=True)
            with _LXML_LOCK:
                root = etree.fromstring(response.content, parser=parser)
        except Exception as e:  # noqa: BLE001
            raise FeedFetchError(f"Invalid sitemap XML: {str(e)[:100]}") from e

        ns = {
            "sm": "http://www.sitemaps.org/schemas/sitemap/0.9",
            "news": "http://www.google.com/schemas/sitemap-news/0.9",
            "image": "http://www.google.com/schemas/sitemap-image/1.1",
        }
        parsed: list[dict[str, Any]] = []
        for url_el in root.xpath(".//sm:url | .//url", namespaces=ns):
            loc = "".join(url_el.xpath("./sm:loc/text() | ./loc/text()", namespaces=ns)).strip()
            title = clean_title("".join(url_el.xpath(".//news:title/text()", namespaces=ns)))
            if not loc or not title or is_commerce(loc, title):
                continue
            raw_dt = "".join(
                url_el.xpath(".//news:publication_date/text() | ./sm:lastmod/text() | ./lastmod/text()", namespaces=ns)
            ).strip()
            pub_dt = WHOODataScraper._parse_iso_dt(raw_dt)
            if since is not None and pub_dt < since:
                continue
            kw_raw = "".join(url_el.xpath(".//news:keywords/text()", namespaces=ns))
            tags = [k.strip() for k in kw_raw.split(",") if k.strip() and len(k.strip()) <= 40][:8]
            img = "".join(url_el.xpath(".//image:loc/text()", namespaces=ns)).strip() or None
            parsed.append({
                "title": title,
                "url": loc,
                "canonical_url": canonicalize_url(loc) or loc,
                "author": "",
                "summary": "",
                "content": "",
                "published_date": pub_dt,
                "source_updated_at": None,
                "image_url": img,
                "video_url": None,
                "feed_tags": tags,
                "deep_fetch_success": False,
            })

        if not parsed:
            raise FeedFetchError("No entries parsed (empty news sitemap)")

        entry_cap = MAX_FEED_ENTRIES if max_entries is None else max_entries
        parsed.sort(key=lambda e: e["published_date"], reverse=True)
        parsed = parsed[:entry_cap] if entry_cap else parsed

        candidate_urls = list({u for e in parsed for u in (e["url"], e["canonical_url"]) if u})
        if callable(skip_urls):
            skip_urls = skip_urls(candidate_urls) if candidate_urls else set()
        skip_urls = skip_urls or set()
        pending = [e for e in parsed if e["url"] not in skip_urls and e["canonical_url"] not in skip_urls]
        existing = [RSSScraper._finalize(e) for e in parsed if e["url"] in skip_urls or e["canonical_url"] in skip_urls]
        if pending and deep_fetch:
            RSSScraper()._enrich_all(pending[: (max_deep_fetch or MAX_DEEP_FETCH_PER_RUN)])
        return FeedResult(
            articles=[RSSScraper._finalize(e) for e in pending],
            etag=response.headers.get("ETag", "")[:300],
            last_modified=response.headers.get("Last-Modified", "")[:120],
            entries_seen=len(parsed),
            existing_entries=existing,
        )


class ReliefWebScraper(BaseScraper):
    """Parse UN OCHA ReliefWeb v1/v2 JSON humanitarian reports API."""

    def fetch_articles(
        self,
        url: str,
        skip_urls: Optional[set] = None,
        etag: str = "",
        last_modified: str = "",
        deep_fetch: bool = False,
        since: Optional[datetime] = None,
        max_entries: Optional[int] = None,
        max_deep_fetch: Optional[int] = None,
    ) -> FeedResult:
        from core.url_safety import canonicalize_url, is_safe_outbound_url

        safe, reason = is_safe_outbound_url(url)
        if not safe:
            raise FeedFetchError(f"Blocked unsafe ReliefWeb URL ({reason})")

        headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
        if etag:
            headers["If-None-Match"] = etag
        if last_modified:
            headers["If-Modified-Since"] = last_modified

        try:
            response = httpx.get(url, headers=headers, timeout=FEED_TIMEOUT_SECONDS, follow_redirects=True)
        except httpx.HTTPError as e:
            raise FeedFetchError(f"{type(e).__name__}: {str(e)[:120]}") from e

        if response.status_code == 304:
            raise FeedNotModified()
        if response.status_code >= 400:
            raise FeedFetchError(f"HTTP {response.status_code}")

        try:
            data = (response.json() or {}).get("data") or []
        except ValueError as e:
            raise FeedFetchError(f"Invalid ReliefWeb JSON: {str(e)[:100]}") from e

        parsed: list[dict[str, Any]] = []
        for row in data:
            f = (row or {}).get("fields") or {}
            title = clean_title(f.get("title") or "")
            item_url = (f.get("url_alias") or f.get("url") or "").strip()
            if not title or not item_url:
                continue
            dt_map = f.get("date") or {}
            pub_dt = WHOODataScraper._parse_iso_dt(dt_map.get("created") or dt_map.get("original") or "")
            if since is not None and pub_dt < since:
                continue
            body = str(f.get("body") or "")
            sources = f.get("source") or []
            author = (sources[0].get("name") if sources and isinstance(sources[0], dict) else "") or "ReliefWeb / UN OCHA"
            country = ((f.get("primary_country") or {}).get("name") or "").strip()
            tags = ["humanitarian"] + ([country] if country and len(country) <= 40 else [])
            parsed.append({
                "title": title,
                "url": item_url,
                "canonical_url": canonicalize_url(item_url) or item_url,
                "author": author[:255],
                "summary": body or title,
                "content": body or title,
                "published_date": pub_dt,
                "source_updated_at": None,
                "image_url": None,
                "video_url": None,
                "feed_tags": tags,
                "deep_fetch_success": len(body) > 220,
            })

        if not parsed:
            raise FeedFetchError("No entries parsed (empty ReliefWeb payload)")

        entry_cap = MAX_FEED_ENTRIES if max_entries is None else max_entries
        parsed.sort(key=lambda e: e["published_date"], reverse=True)
        parsed = parsed[:entry_cap] if entry_cap else parsed
        candidate_urls = list({u for e in parsed for u in (e["url"], e["canonical_url"]) if u})
        if callable(skip_urls):
            skip_urls = skip_urls(candidate_urls) if candidate_urls else set()
        skip_urls = skip_urls or set()
        pending = [e for e in parsed if e["url"] not in skip_urls and e["canonical_url"] not in skip_urls]
        existing = [RSSScraper._finalize(e) for e in parsed if e["url"] in skip_urls or e["canonical_url"] in skip_urls]
        return FeedResult(
            articles=[RSSScraper._finalize(e) for e in pending],
            etag=response.headers.get("ETag", "")[:300],
            last_modified=response.headers.get("Last-Modified", "")[:120],
            entries_seen=len(parsed),
            existing_entries=existing,
        )


class ScraperService:
    def __init__(self):
        rss = RSSScraper()
        who = WHOODataScraper()
        sitemap = NewsSitemapScraper()
        reliefweb = ReliefWebScraper()
        self.scrapers = {
            'rss': rss,
            'sec_edgar': rss,
            'who_odata': who,
            'json_api': who,
            'sitemap': sitemap,
            'news_sitemap': sitemap,
            'reliefweb': reliefweb,
        }

    def scrape_source(
        self,
        source,
        skip_urls: Optional[Iterable[str]] = None,
        *,
        url_override: Optional[str] = None,
        bypass_cache: bool = False,
        since: Optional[datetime] = None,
        max_entries: Optional[int] = None,
        max_deep_fetch: Optional[int] = None,
        deep_fetch_override: Optional[bool] = None,
    ) -> FeedResult:
        """
        Scrape one source, skipping URLs the caller already has stored.

        Passing `skip_urls` keeps deep-fetching proportional to *new* articles
        rather than to feed size. Raises FeedFetchError / FeedNotModified so the
        caller can record health accurately.
        """
        scraper = self.scrapers.get(source.scraper_type)
        if not scraper:
            raise FeedFetchError(f"No scraper registered for type '{source.scraper_type}'")

        target_url = url_override or source.url
        if deep_fetch_override is None:
            should_deep_fetch = not getattr(source, 'skip_deep_fetch', False)
        else:
            should_deep_fetch = bool(deep_fetch_override) and not getattr(source, 'skip_deep_fetch', False)
        return scraper.fetch_articles(
            target_url,
            skip_urls=skip_urls if callable(skip_urls) else set(skip_urls or ()),
            etag="" if (bypass_cache or url_override) else source.etag,
            last_modified="" if (bypass_cache or url_override) else source.last_modified,
            deep_fetch=should_deep_fetch,
            since=since,
            max_entries=max_entries,
            max_deep_fetch=max_deep_fetch,
        )
