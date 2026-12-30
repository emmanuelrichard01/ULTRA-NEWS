"""
Cloudflare R2 offloading for `RawDocument` full extracted article text.

Why this exists
---------------
Neon's free tier enforces a strict 512 MB database cap. Full extracted article
HTML (`RawDocument.raw_content`, ~4-12 KB per article) was previously stored
directly inside Postgres TOAST tables, which dominated storage and egress even
though raw text is only ever read internally by batch syndication, framing,
cascade, evidence, and primary-source synthesis jobs (never served to readers).

When `AUDIO_STORAGE_URL` and `AUDIO_UPLOAD_TOKEN` are configured (the existing
`ultra-news-audio` Cloudflare R2 Worker extended with an auth-only `raw-docs/`
prefix), `save_raw_document` gzips the extracted text, uploads it to R2, and
persists only the 50-byte `r2_key` pointer in Postgres (`raw_content=""`).
When R2 is unconfigured (local dev, CI tests, keyless forks), it transparently
stores `raw_content` in Postgres with zero configuration required.

Security invariant: `raw-docs/` objects on the Worker require Bearer token
authentication on EVERY HTTP method including GET/HEAD — copyrighted publisher
text is never exposed publicly.
"""
from __future__ import annotations

import gzip
import hashlib
import logging
import os
from collections import OrderedDict
from threading import Lock

import httpx

logger = logging.getLogger(__name__)

RAW_DOC_PREFIX = "raw-docs"
_UPLOAD_TIMEOUT = 10.0
_READ_TIMEOUT = 8.0
_CACHE_MAX_ENTRIES = 256

_mem_cache: OrderedDict[str, str] = OrderedDict()
_mem_lock = Lock()


def _storage_config() -> tuple[str, str]:
    base = (os.environ.get("AUDIO_STORAGE_URL") or "").strip().rstrip("/")
    token = (os.environ.get("AUDIO_UPLOAD_TOKEN") or "").strip()
    return base, token


def is_r2_raw_storage_configured() -> bool:
    base, token = _storage_config()
    return bool(base and token)


def build_r2_key(article_url: str) -> str:
    digest = hashlib.sha256((article_url or "").encode("utf-8")).hexdigest()[:32]
    return f"{RAW_DOC_PREFIX}/{digest}.txt.gz"


def _cache_get(key: str) -> str | None:
    with _mem_lock:
        val = _mem_cache.get(key)
        if val is not None:
            _mem_cache.move_to_end(key)
        return val


def _cache_put(key: str, text: str) -> None:
    with _mem_lock:
        _mem_cache[key] = text
        _mem_cache.move_to_end(key)
        while len(_mem_cache) > _CACHE_MAX_ENTRIES:
            _mem_cache.popitem(last=False)


def upload_raw_text(article_url: str, text: str) -> str | None:
    """
    Compress and upload extracted article text to R2 under `raw-docs/`.
    Returns the object key on success, or None if R2 is unconfigured or fails.
    """
    if not text:
        return None
    base, token = _storage_config()
    if not base or not token:
        return None

    key = build_r2_key(article_url)
    payload = gzip.compress(text.encode("utf-8"), compresslevel=6)
    try:
        resp = httpx.put(
            f"{base}/{key}",
            content=payload,
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/gzip",
            },
            timeout=_UPLOAD_TIMEOUT,
        )
        if resp.status_code in (200, 201):
            _cache_put(key, text)
            return key
        logger.warning("R2 raw-doc upload failed (%s) for %s", resp.status_code, key)
    except httpx.HTTPError as exc:
        logger.warning("R2 raw-doc upload error for %s: %s", key, type(exc).__name__)
    return None


def fetch_raw_text(r2_key: str) -> str:
    """Fetch and decompress an auth-protected raw-doc object from R2."""
    if not r2_key:
        return ""
    cached = _cache_get(r2_key)
    if cached is not None:
        return cached

    base, token = _storage_config()
    if not base or not token:
        return ""

    try:
        resp = httpx.get(
            f"{base}/{r2_key.lstrip('/')}",
            headers={"Authorization": f"Bearer {token}"},
            timeout=_READ_TIMEOUT,
        )
        if resp.status_code != 200:
            return ""
        raw_bytes = resp.content
        if r2_key.endswith(".gz") or raw_bytes[:2] == b"\x1f\x8b":
            text = gzip.decompress(raw_bytes).decode("utf-8", errors="replace")
        else:
            text = raw_bytes.decode("utf-8", errors="replace")
        _cache_put(r2_key, text)
        return text
    except Exception as exc:  # noqa: BLE001 - raw text fetch must never break analysis
        logger.debug("R2 raw-doc read failed for %s: %s", r2_key, type(exc).__name__)
        return ""


def delete_raw_objects(r2_keys: list[str]) -> int:
    """Delete expired R2 raw-doc objects during retention pruning."""
    keys = [k for k in r2_keys if k]
    if not keys:
        return 0
    base, token = _storage_config()
    if not base or not token:
        return 0

    deleted = 0
    with httpx.Client(
        headers={"Authorization": f"Bearer {token}"},
        timeout=_READ_TIMEOUT,
    ) as client:
        for key in keys:
            try:
                resp = client.delete(f"{base}/{key.lstrip('/')}")
                if resp.status_code in (200, 204, 404):
                    deleted += 1
            except httpx.HTTPError:
                continue
    return deleted


def read_raw_document(raw_doc) -> str:
    """
    Read full text from a `RawDocument` instance without extra DB queries.
    Prefers inline `raw_content` (local dev/tests) and transparently fetches
    from R2 when `r2_key` is populated.
    """
    if raw_doc is None:
        return ""
    inline = getattr(raw_doc, "raw_content", "") or ""
    if inline:
        return inline
    r2_key = getattr(raw_doc, "r2_key", "") or ""
    if r2_key:
        return fetch_raw_text(r2_key)
    return ""


def save_raw_document(source, article, url: str, text: str):
    """
    Create or update a `RawDocument`, offloading the body to R2 when configured
    and falling back cleanly to Postgres `raw_content` otherwise.
    """
    from core.models import RawDocument

    r2_key = upload_raw_text(url, text) if text else None
    defaults = {
        "source": source,
        "article": article,
        "r2_key": r2_key or "",
        "raw_content": "" if r2_key else text,
    }
    raw_doc, _ = RawDocument.objects.update_or_create(url=url, defaults=defaults)
    return raw_doc
