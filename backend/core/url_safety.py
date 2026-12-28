"""
URL canonicalisation, SSRF protection, and article correction detection.

Built for Phase 1 of the Ultra News evidence blueprint:
  1. Deterministic URL canonicalisation strips ad/analytics tracking parameters
     (`utm_*`, `fbclid`, `gclid`, `mc_*`, `ocid`, `ref`, etc.), normalises
     scheme/host/ports/fragments, and sorts remaining query arguments so two
     feeds pointing at the same article reconcile to one canonical identity.
  2. Outbound SSRF protection blocks non-HTTP(S) schemes, credentials in URLs,
     localhost/internal hostnames, and private/loopback/link-local/metadata IP
     ranges (including optional DNS resolution verification against rebinding).
  3. Explicit correction and retraction detection classifies substantive
     article revisions so publishers' updates never silently erase prior claims.
"""
from __future__ import annotations

import ipaddress
import re
import socket
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

# Query parameters that identify referral/analytics campaigns rather than the
# underlying article resource.
_TRACKING_PARAM_PREFIXES = (
    "utm_",
    "at_",
    "ns_",
    "mc_",
    "ito",
    "cmpid",
    "icid",
    "ncid",
    "ga_",
    "hsa_",
    "oly_",
)
_TRACKING_PARAM_EXACT = frozenset({
    "fbclid",
    "gclid",
    "gbraid",
    "wbraid",
    "dclid",
    "msclkid",
    "yclid",
    "twclid",
    "ttclid",
    "igshid",
    "si",
    "s",
    "smid",
    "smtyp",
    "ocid",
    "taid",
    "ref",
    "ref_src",
    "ref_url",
    "referrer",
    "source",
    "src",
    "share",
    "partner",
    "guccounter",
    "guce_referrer",
    "guce_referrer_sig",
    "ved",
    "usg",
    "feature",
    "campaign",
    "medium",
    "outputtype",
    "amp",
    "__twitter_impression",
    "_hsenc",
    "_hsmi",
    "mkt_tok",
    "trk",
    "mod",
})

_BLOCKED_HOSTNAMES = frozenset({
    "localhost",
    "localhost.localdomain",
    "ip6-localhost",
    "ip6-loopback",
    "metadata",
    "metadata.google.internal",
    "metadata.goog",
    "instance-data",
})
_BLOCKED_HOST_SUFFIXES = (".localhost", ".local", ".internal", ".home.arpa")

_RETRACTION_RE = re.compile(
    r"\b(?:retracted|retraction|withdrawn\s+by\s+editors?|story\s+removed|"
    r"editor['’]?s?\s+note\s*:\s*(?:this\s+(?:article|story)\s+has\s+been\s+)?(?:retracted|withdrawn|removed))\b",
    re.IGNORECASE,
)
_CORRECTION_RE = re.compile(
    r"\b(?:correction\s*:|clarification\s*:|editor['’]?s?\s+note\s*:|"
    r"an\s+earlier\s+version\s+(?:of\s+this\s+(?:article|story)\s+)?(?:incorrectly|misstated|erroneously|gave|said|stated)|"
    r"this\s+(?:article|story)\s+(?:has\s+been|was)\s+(?:corrected|amended|updated\s+to\s+correct|clarified)|"
    r"corrected\s+on\s+\w+\s+\d{1,2})\b",
    re.IGNORECASE,
)


def canonicalize_url(raw_url: str) -> str:
    """
    Produce a deterministic canonical URL for article deduplication.

    Preserves meaningful query parameters (such as `?id=12345` or `?p=99`)
    while stripping analytics trackers, fragments, default ports, and case
    variation in scheme/host.
    """
    raw = (raw_url or "").strip()
    if not raw:
        return ""
    try:
        parsed = urlparse(raw)
    except ValueError:
        return raw

    scheme = (parsed.scheme or "").lower()
    if scheme not in ("http", "https"):
        return raw

    host = (parsed.hostname or "").lower().rstrip(".")
    if not host:
        return raw

    # Strip default HTTP/HTTPS ports; preserve non-default ports cleanly.
    port = parsed.port
    if (scheme == "http" and port == 80) or (scheme == "https" and port == 443):
        port = None
    if ":" in host:  # IPv6 literal
        netloc = f"[{host}]:{port}" if port else f"[{host}]"
    else:
        netloc = f"{host}:{port}" if port else host

    # Collapse redundant slashes in path and strip trailing slash (except root).
    path = re.sub(r"/{2,}", "/", parsed.path or "/")
    if len(path) > 1:
        path = path.rstrip("/")

    # Strip tracking query parameters and sort remaining pairs deterministically.
    kept_params: list[tuple[str, str]] = []
    for k, v in parse_qsl(parsed.query, keep_blank_values=False):
        kl = k.lower()
        if kl in _TRACKING_PARAM_EXACT or any(kl.startswith(p) for p in _TRACKING_PARAM_PREFIXES):
            continue
        kept_params.append((k, v))
    kept_params.sort(key=lambda pair: (pair[0].lower(), pair[1]))
    query = urlencode(kept_params, doseq=True)

    return urlunparse((scheme, netloc, path, "", query, ""))


def _is_non_public_ip(ip_str: str) -> bool:
    try:
        addr = ipaddress.ip_address(ip_str)
    except ValueError:
        return False
    # Unwrap IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1) so they cannot
    # bypass IPv4 private/loopback checks.
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
        addr = addr.ipv4_mapped
    return not addr.is_global


def is_safe_outbound_url(url: str, *, resolve_dns: bool = False) -> tuple[bool, str]:
    """
    Validate that an outbound fetch URL is safe against SSRF.

    Returns `(True, "")` when safe, or `(False, reason)` when blocked.
    """
    raw = (url or "").strip()
    if not raw or len(raw) > 2048:
        return False, "empty_or_oversized_url"
    try:
        parsed = urlparse(raw)
    except ValueError:
        return False, "malformed_url"

    scheme = (parsed.scheme or "").lower()
    if scheme not in ("http", "https"):
        return False, f"disallowed_scheme:{scheme or 'none'}"

    if parsed.username or parsed.password:
        return False, "embedded_credentials_disallowed"

    host = (parsed.hostname or "").lower().rstrip(".")
    if not host:
        return False, "missing_host"

    if host in _BLOCKED_HOSTNAMES or any(host.endswith(sfx) for sfx in _BLOCKED_HOST_SUFFIXES):
        return False, f"blocked_internal_host:{host}"

    # Direct IP literal check (IPv4, IPv6, IPv4-mapped IPv6).
    if _is_non_public_ip(host):
        return False, f"blocked_non_public_ip:{host}"

    # Reject single-label hostnames (e.g. Docker internal services like `db`, `redis`).
    try:
        ipaddress.ip_address(host)
    except ValueError:
        if "." not in host:
            return False, f"blocked_single_label_host:{host}"

    if resolve_dns:
        try:
            infos = socket.getaddrinfo(host, parsed.port or (443 if scheme == "https" else 80), proto=socket.IPPROTO_TCP)
        except socket.gaierror:
            # DNS resolution failure will be handled by httpx as a transient error.
            return True, ""
        for info in infos:
            ip = info[4][0]
            if _is_non_public_ip(ip):
                return False, f"dns_resolved_non_public_ip:{ip}"

    return True, ""


def detect_correction_signal(
    title: str,
    excerpt: str = "",
    *,
    prev_title: str = "",
    prev_excerpt: str = "",
) -> tuple[str, str]:
    """
    Classify an article update and extract any explicit correction note.

    Returns `(version_reason, correction_note)` where `version_reason` is one of:
      `retraction`, `correction`, `title_update`, `material_edit`, or `unchanged`.
    """
    combined = f"{title or ''}\n{excerpt or ''}"
    retract_match = _RETRACTION_RE.search(combined)
    if retract_match:
        return "retraction", _extract_sentence_around(combined, retract_match.start())

    corr_match = _CORRECTION_RE.search(combined)
    if corr_match:
        return "correction", _extract_sentence_around(combined, corr_match.start())

    norm_title = " ".join((title or "").split()).strip()
    norm_prev_title = " ".join((prev_title or "").split()).strip()
    norm_excerpt = " ".join((excerpt or "").split()).strip()
    norm_prev_excerpt = " ".join((prev_excerpt or "").split()).strip()

    if norm_prev_title and norm_title and norm_title.casefold() != norm_prev_title.casefold():
        return "title_update", f"Headline revised from “{norm_prev_title[:140]}” to “{norm_title[:140]}”."

    if norm_prev_excerpt and norm_excerpt and norm_excerpt.casefold() != norm_prev_excerpt.casefold():
        # Ignore trivial whitespace/punctuation differences.
        old_words = set(re.findall(r"[a-z0-9]+", norm_prev_excerpt.lower()))
        new_words = set(re.findall(r"[a-z0-9]+", norm_excerpt.lower()))
        union = old_words | new_words
        if union and (len(old_words & new_words) / len(union)) < 0.85:
            return "material_edit", "Article summary/body materially revised after initial publication."

    return "unchanged", ""


def _extract_sentence_around(text: str, pos: int, max_len: int = 260) -> str:
    start = max(0, text.rfind(".", 0, pos) + 1, text.rfind("\n", 0, pos) + 1)
    end_candidates = [idx for idx in (text.find(".", pos), text.find("\n", pos)) if idx != -1]
    end = min(end_candidates) + 1 if end_candidates else len(text)
    snippet = " ".join(text[start:end].split()).strip()
    if len(snippet) > max_len:
        snippet = snippet[:max_len].rsplit(" ", 1)[0] + "…"
    return snippet
