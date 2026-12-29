"""
Story & article image quality intelligence for Ultra News.

Solves four compounding production failure modes observed across global news feeds:
  1. Publisher placeholder / generic logo URLs (e.g. Japan Times `no-image.png`,
     NPR `facebook-default-wide`, Straits Times 10KB blue `ST` slate) masquerading
     as lead photography.
  2. Naive first-article-wins selection picking a low-res thumbnail, placeholder,
     or hotlink-hostile host when another newsroom in the exact same story cluster
     (e.g. BBC, Al Jazeera, Guardian, CBS, NPR Brightspot) carries a clean 1200px+
     newsroom photograph.
  3. Single-URL fragility: returning only one `image_url` leaves the browser with
     a dead frame if that single CDN stalls, rate-limits, or blocks cross-origin
     embedding. Returning ranked, host-diversified `image_candidates` lets the
     frontend cascade seamlessly to Candidate #2/#3 from different newsroom CDNs.
  4. Inaccurate photo credits: tracking the winning candidate's outlet ensures
     "Image via <Newsroom>" always matches the photograph actually rendered.
"""
from __future__ import annotations

import re
from typing import Any, Iterable, Optional
from urllib.parse import parse_qs, urlparse, urlunparse

# Unmistakable placeholder / default-logo path or filename signatures.
# Deliberately precise so legitimate Drupal/CDN image-style names such as
# `og_image_scmp_generic` or `imformat=generic` (which carry real canvas photos)
# are NOT falsely rejected.
_PLACEHOLDER_SUBSTRINGS = (
    "no-image",
    "no_image",
    "noimage",
    "placeholder",
    "default-og",
    "default_og",
    "default-image",
    "default_image",
    "default-share",
    "default_share",
    "default-thumb",
    "default_thumb",
    "facebook-default",
    "twitter-default",
    "social-default",
    "og-default",
    "og_default",
    "share-default",
    "share_default",
    "site-logo",
    "site_logo",
    "brand-logo",
    "brand_logo",
    "fallback-image",
    "fallback_image",
    "missing-image",
    "missing_image",
    "bbc_news_logo",
    "default_bbc",
    "blank.gif",
    "spacer.gif",
    "pixel.gif",
    "1x1.gif",
    "1x1.png",
    "transparent.png",
)

# Verified publisher default-slate URLs/hashes observed in live production.
_KNOWN_PLACEHOLDER_HASHES = (
    # Straits Times 10.4KB blue "ST" brand slate returned on articles without photos.
    "4e77bf2f50f582021268b732c0c75bc468d09bd4549f5672fd2ca6140ad0dada",
    # Times of India generic default logo asset.
    "/photo/47529300.cms",
)

_NON_PHOTO_EXTENSIONS = (
    ".svg",
    ".ico",
    ".mp4",
    ".webm",
    ".m3u8",
    ".mov",
    ".mp3",
    ".wav",
    ".pdf",
    ".json",
    ".xml",
)

_LOGO_SEGMENT_RE = re.compile(
    r"/(?:favicon|apple-touch-icon|site-icon|brand-mark|avatars?|icons?|logos?)(?:/|\.|$)",
    re.IGNORECASE,
)

# High-reliability global photojournalism CDNs (zero hotlink/CORP friction, crisp
# responsive photography, strong global edge caches).
_TIER_A_CLEAN_HOSTS: dict[str, int] = {
    "npr.brightspotcdn.com": 38,
    "i.guim.co.uk": 34,
    "ichef.bbci.co.uk": 34,
    "www.aljazeera.com": 34,
    "assets1.cbsnewsstatic.com": 34,
    "assets2.cbsnewsstatic.com": 34,
    "assets3.cbsnewsstatic.com": 34,
    "media-cldnry.s-nbcnews.com": 34,
    "i.abcnewsfe.com": 34,
    "s.france24.com": 32,
    "static.dw.com": 32,
    "static01.nyt.com": 32,
    "e3.365dm.com": 32,
    "www.theglobeandmail.com": 30,
    "live-production.wcms.abc-cdn.net.au": 28,
    "dims.apnews.com": 36,
    "cloudfront-us-east-2.images.arcpublishing.com": 30,
    "www.washingtonpost.com": 28,
    "media.wired.com": 30,
    "cdn.arstechnica.net": 28,
    "platform.theverge.com": 30,
    "duet-cdn.vox-cdn.com": 30,
    "images.newscientist.com": 28,
    "wp.technologyreview.com": 28,
    "scx2.b-cdn.net": 28,
    "images.axios.com": 28,
    "www.politico.com": 26,
    "static.politico.com": 26,
    "akm-img-a-in.tosshub.com": 20,
    "static.toiimg.com": 18,
    "www.japantimes.co.jp": 20,
    "cdn.i-scmp.com": 18,
    "cassette.sphdigital.com.sg": 16,
    "img.lemde.fr": 16,
    "cdn.punchng.com": 14,
}

# Hosts observed to enforce Referer / WAF / hotlink checks in production.
# Never dropped when they are the only image (the frontend loads them with
# `referrerPolicy="no-referrer"` and `/api/image-proxy` fallback), just ranked
# below friction-free photojournalism CDNs when a cluster has multiple outlets.
_HOTLINK_FRICTION_HOSTS = frozenset({
    "media.premiumtimesng.com",
    "premiumtimesng.com",
    "techcrunch.com",
    "dailytrust.com",
    "www.vanguardngr.com",
    "vanguardngr.com",
})

# Hosts known to support HTTPS cleanly so http:// feed links can be upgraded
# safely (preventing mixed-content / CSP `upgrade-insecure-requests` surprises).
_HTTPS_UPGRADE_SUFFIXES = (
    ".bbci.co.uk",
    ".bbc.co.uk",
    ".guim.co.uk",
    ".nyt.com",
    ".nytimes.com",
    ".aljazeera.com",
    ".npr.org",
    ".brightspotcdn.com",
    ".cbsnewsstatic.com",
    ".s-nbcnews.com",
    ".abcnewsfe.com",
    ".abc-cdn.net.au",
    ".france24.com",
    ".dw.com",
    ".365dm.com",
    ".lemde.fr",
    ".theglobeandmail.com",
    ".tosshub.com",
    ".toiimg.com",
    ".i-scmp.com",
    ".japantimes.co.jp",
    ".sphdigital.com.sg",
    ".punchng.com",
    ".premiumtimesng.com",
    ".dailytrust.com",
    ".vanguardngr.com",
    ".techcabal.com",
    ".techcrunch.com",
    ".theverge.com",
    ".vox-cdn.com",
    ".arstechnica.net",
    ".wired.com",
    ".wp.com",
    ".cloudfront.net",
    ".akamaized.net",
)

_DIM_PAIR_RE = re.compile(r"(?:^|[^0-9])(\d{2,4})[xX×](\d{2,4})(?:[^0-9]|$)")
_WIDTH_HINT_RE = re.compile(r"(?:width=|w:|w=|resize=|/w_)(\d{2,4})", re.IGNORECASE)


def normalize_image_url(raw_url: Optional[str]) -> Optional[str]:
    """
    Clean and normalise a raw candidate image URL.

    Returns `None` for empty, malformed, non-HTTP(S), or placeholder URLs.
    """
    raw = (raw_url or "").strip()
    if not raw or len(raw) > 2000:
        return None
    if raw.startswith("//"):
        raw = "https:" + raw
    try:
        parsed = urlparse(raw)
    except ValueError:
        return None

    scheme = (parsed.scheme or "").lower()
    if scheme not in ("http", "https"):
        return None
    host = (parsed.hostname or "").lower().rstrip(".")
    if not host or "." not in host:
        return None
    if parsed.username or parsed.password:
        return None

    if scheme == "http" and any(host == s.lstrip(".") or host.endswith(s) for s in _HTTPS_UPGRADE_SUFFIXES):
        parsed = parsed._replace(scheme="https")
        raw = urlunparse(parsed)

    if is_placeholder_image_url(raw):
        return None
    return raw


def is_placeholder_image_url(raw_url: Optional[str]) -> bool:
    """True when the URL is clearly a generic logo, fallback tile, icon, or non-photo asset."""
    raw = (raw_url or "").strip()
    if not raw:
        return True
    low = raw.lower()
    if low.startswith(("data:", "javascript:", "blob:")):
        return True

    try:
        parsed = urlparse(raw if "://" in raw else f"https:{raw}" if raw.startswith("//") else raw)
    except ValueError:
        return True

    if parsed.scheme.lower() not in ("http", "https"):
        return True

    path = (parsed.path or "").lower()
    full_path = f"{path}?{(parsed.query or '').lower()}"

    if any(path.endswith(ext) for ext in _NON_PHOTO_EXTENSIONS):
        return True
    if any(token in full_path for token in _PLACEHOLDER_SUBSTRINGS):
        return True
    if any(h in low for h in _KNOWN_PLACEHOLDER_HASHES):
        return True
    if _LOGO_SEGMENT_RE.search(path):
        return True

    # NPR generic fallback directory (`/include/images/...default...`)
    if (parsed.hostname or "").lower().endswith("npr.org") and "/include/images/" in path:
        return True

    # Tiny explicit pixel dimensions in URL (e.g. 1x1, 32x32, 100x100)
    m = _DIM_PAIR_RE.search(path)
    if m:
        w, h = int(m.group(1)), int(m.group(2))
        if w < 180 or h < 120:
            return True

    return False


def _extract_dimension_hint(url: str, width: Optional[int] = None, height: Optional[int] = None) -> tuple[int, int]:
    """Return best-effort `(width, height)` from explicit metadata or URL tokens."""
    if width and width > 0:
        return int(width), int(height or 0)
    try:
        parsed = urlparse(url)
    except ValueError:
        return 0, 0

    qs = parse_qs(parsed.query)
    for k in ("width", "w", "resize"):
        vals = qs.get(k)
        if vals:
            nums = re.findall(r"\d{2,4}", vals[0])
            if nums:
                w = int(nums[0])
                h = int(nums[1]) if len(nums) > 1 else 0
                if not h and qs.get("height"):
                    h_nums = re.findall(r"\d{2,4}", qs["height"][0])
                    if h_nums:
                        h = int(h_nums[0])
                return w, h

    m = _DIM_PAIR_RE.search(parsed.path or "")
    if m:
        return int(m.group(1)), int(m.group(2))

    wm = _WIDTH_HINT_RE.search(url)
    if wm:
        return int(wm.group(1)), 0

    # Le Monde Resizer path: `/YYYY/MM/DD/x/y/origW/origH/outW/outH/...`
    if (parsed.hostname or "").lower() == "img.lemde.fr":
        parts = [p for p in (parsed.path or "").split("/") if p]
        if len(parts) >= 9 and parts[7].isdigit() and parts[8].isdigit():
            return int(parts[7]), int(parts[8])

    return 0, 0


def score_image_url(
    raw_url: Optional[str],
    *,
    width: Optional[int] = None,
    height: Optional[int] = None,
    is_syndicated: bool = False,
    from_og: bool = False,
) -> int:
    """
    Score a candidate image URL for lead photojournalism quality & reliability.

    Returns `-10_000` for invalid or placeholder URLs. Higher is better.
    """
    url = normalize_image_url(raw_url)
    if not url:
        return -10_000

    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    low = url.lower()

    score = 50

    # 1. Host reliability & editorial photography quality
    if host in _TIER_A_CLEAN_HOSTS:
        score += _TIER_A_CLEAN_HOSTS[host]
    elif host in _HOTLINK_FRICTION_HOSTS:
        score -= 18
    elif any(host.endswith(sfx) for sfx in (".bbci.co.uk", ".guim.co.uk", ".nyt.com", ".apnews.com", ".reuters.com")):
        score += 30
    elif any(host.endswith(sfx) for sfx in (".cloudfront.net", ".akamaized.net", ".brightspotcdn.com", ".vox-cdn.com")):
        score += 18

    # 2. Resolution & aspect ratio hints
    w, h = _extract_dimension_hint(url, width=width, height=height)
    if w >= 1200:
        score += 18
    elif w >= 800:
        score += 12
    elif w >= 600:
        score += 5
    elif 0 < w < 420:
        score -= 22

    if w > 0 and h > 0:
        ratio = w / h
        if 1.25 <= ratio <= 2.15:
            score += 8  # Clean editorial landscape (4:3, 3:2, 16:9, OG 1.91:1)
        elif ratio < 0.85:
            score -= 10  # Tall portrait — crops poorly in widescreen hero frames

    if "16x9" in low or "p:16x9" in low or "/master/" in low or "highres" in low:
        score += 6

    # 3. Clean photo vs heavy social-card brand overlays / WhatsApp forwards
    if "overlay-base64" in low or "overlay-toi" in low:
        score -= 10  # Real photo, but carries publisher bottom banner strip
    if "branded_news" in low:
        score -= 6  # BBC red corner brand bar; prefer clean BBC or clean peer when available
    if "og_image_scmp_" in low:
        score -= 10  # SCMP social card frame
    if "t=og" in low and "straitstimes" in low:
        score -= 12  # Straits Times OG wrapper; often carries ST badge/frame
    if "whatsapp-image" in low or "whatsapp_image" in low:
        score -= 12  # Low-consistency forwarded phone screenshot
    if "thumbnail" in low and w < 600:
        score -= 8

    # 4. Format preference & HTTPS cleanliness
    if parsed.scheme == "http":
        score -= 14
    if from_og and w >= 1000:
        score += 4

    # 5. Mild tie-breaker favoring original reporting over wire reprints
    if not is_syndicated:
        score += 3

    return score


def select_story_images(
    items: Iterable[dict[str, Any]],
    *,
    max_candidates: int = 4,
) -> tuple[Optional[str], Optional[str], list[dict[str, str]]]:
    """
    Pick the highest-quality lead photograph and host-diversified fallback queue
    from all articles in a story cluster.

    Each item in `items` may provide:
      - `image_url`: str | None
      - `credit` (or `source_name` / `outlet`): str
      - `is_syndicated`: bool (optional)

    Returns `(best_url, best_credit, candidates)` where `candidates` is a list of
    `{"url": ..., "credit": ...}` dicts ordered best-first, preferring distinct
    hostnames so a single degraded CDN never leaves a card blank.
    """
    scored: list[tuple[int, int, str, str, str]] = []
    seen_urls: set[str] = set()

    for idx, item in enumerate(items):
        raw_url = item.get("image_url")
        url = normalize_image_url(raw_url)
        if not url or url in seen_urls:
            continue
        seen_urls.add(url)

        credit = (
            item.get("credit")
            or item.get("source_name")
            or item.get("outlet")
            or ""
        ).strip()
        is_syn = bool(item.get("is_syndicated", False))
        s = score_image_url(url, is_syndicated=is_syn)
        if s <= -1000:
            continue
        host = (urlparse(url).hostname or "").lower()
        # Preserve deterministic ordering: higher score first, then earlier article.
        scored.append((-s, idx, url, credit, host))

    if not scored:
        return None, None, []

    scored.sort()

    # Pass 1: pick highest-scoring candidate from each distinct host first so
    # fallback candidates survive single-CDN outages or hotlink blocks.
    selected: list[dict[str, str]] = []
    used_hosts: set[str] = set()
    overflow: list[dict[str, str]] = []

    for _, _, url, credit, host in scored:
        entry = {"url": url, "credit": credit}
        if host not in used_hosts and len(selected) < max_candidates:
            selected.append(entry)
            used_hosts.add(host)
        else:
            overflow.append(entry)

    # Pass 2: top up from overflow if the cluster has multiple distinct photos on
    # the same host and fewer than `max_candidates` unique hosts.
    for entry in overflow:
        if len(selected) >= max_candidates:
            break
        selected.append(entry)

    best = selected[0]
    return best["url"], (best["credit"] or None), selected
