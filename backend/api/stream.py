"""
Postgres-backed, shared-snapshot Server-Sent Events (SSE) stream (`/api/v1/stream`).

Replaces the legacy Redis-only `ticker:recent` polling loop and permanently
leak-prone cache counter (`sse:active_streams`) with two production invariants:

  1. **Coalesced Shared Snapshot (`_SharedTickerBuffer`)**:
     Up to 100 concurrent SSE readers share a single in-process `asyncio.Lock`-guarded
     ring buffer of `StoryStatusEvent` transitions. The buffer refreshes at most
     once every 5 seconds across the entire process — and skips Postgres completely
     when `CorpusState` (`current_generation()`) has not advanced.
  2. **Leak-Proof Process-Local Stream Accounting**:
     Active stream slots are incremented and decremented strictly inside
     `_event_stream()`'s `try / finally` block (with an admission check returning
     HTTP 503 when `>= MAX_CONCURRENT_STREAMS`), guaranteeing zero leaked slots
     across client disconnects, `CancelledError`, timeouts, or unconsumed responses.

Supports standard `Last-Event-ID` header resume alongside `?last_event_id=`,
`?since_id=`, `?min_sources=`, and `?event_type=` filters, emitting both typed
`status_event` frames (`id: <ev.id>`) and legacy `new_story` frames on
`developing` / `corroborated` promotions.
"""
from __future__ import annotations

import asyncio
import json
import logging
import time
from collections import deque
from typing import Any

from asgiref.sync import sync_to_async
from django.core.signals import setting_changed
from django.http import HttpRequest, StreamingHttpResponse
from django.utils import timezone

from core.models import StoryStatusEvent
from core.services.answer_cache import current_generation

logger = logging.getLogger(__name__)

POLL_INTERVAL_SECONDS = 5
# Close cleanly after 5 minutes and let EventSource / SDK reconnect with Last-Event-ID.
MAX_STREAM_SECONDS = 300
MAX_ITEMS_PER_POLL = 10
BUFFER_MAX_EVENTS = 100

# Hard ceiling on simultaneous open SSE coroutines per process.
MAX_CONCURRENT_STREAMS = 100
_active_streams: int = 0

_PROMOTION_EVENT_TYPES: frozenset[str] = frozenset(
    {
        StoryStatusEvent.EventType.DEVELOPING,
        StoryStatusEvent.EventType.CORROBORATED,
    }
)

_ONLY_FIELDS: tuple[str, ...] = (
    "id",
    "story_id",
    "event_type",
    "from_status",
    "to_status",
    "independent_count",
    "original_reporting_count",
    "belief",
    "conflict_k",
    "trigger_domain",
    "trigger_outlet",
    "note",
    "created_at",
    "story__id",
    "story__slug",
    "story__title",
    "story__status",
    "story__independent_count",
    "story__original_reporting_count",
    "story__first_seen_at",
    "story__proof_hash",
)


def get_active_stream_count() -> int:
    """Return the current number of active SSE generator coroutines in this process."""
    return _active_streams


def _serialize_status_event(ev: StoryStatusEvent) -> dict[str, Any]:
    story = ev.story
    to_status = ev.to_status or story.status
    ind_count = int(ev.independent_count or story.independent_count or 0)
    orig_count = int(
        ev.original_reporting_count
        or getattr(story, "original_reporting_count", 0)
        or ind_count
    )
    return {
        "id": int(ev.id),
        "event_id": int(ev.id),
        "story_id": int(ev.story_id),
        "story_slug": story.slug,
        "slug": story.slug,
        "story_title": story.title,
        "title": story.title,
        "event_type": ev.event_type,
        "from_status": ev.from_status or "",
        "to_status": to_status,
        "status": to_status,
        "independent_count": ind_count,
        "original_reporting_count": min(orig_count, ind_count) if ind_count else orig_count,
        "belief": round(float(ev.belief or 0.0), 4),
        "conflict_k": round(float(ev.conflict_k or 0.0), 4),
        "trigger_domain": ev.trigger_domain or "",
        "trigger_outlet": ev.trigger_outlet or "",
        "note": ev.note or "",
        "proof_hash": getattr(story, "proof_hash", "") or "",
        "first_seen_at": story.first_seen_at.isoformat() if story.first_seen_at else "",
        "created_at": ev.created_at.isoformat() if ev.created_at else "",
    }


def _legacy_new_story_payload(ev_dict: dict[str, Any]) -> dict[str, Any]:
    """Backward-compatible `event: new_story` payload for legacy V3/V6 ticker listeners."""
    return {
        "id": ev_dict["story_id"],
        "event_id": ev_dict["id"],
        "title": ev_dict["story_title"],
        "slug": ev_dict["story_slug"],
        "status": ev_dict["to_status"],
        "independent_count": ev_dict["independent_count"],
        "original_reporting_count": ev_dict["original_reporting_count"],
        "first_seen_at": ev_dict["first_seen_at"],
        "event_type": ev_dict["event_type"],
    }


def _fetch_events_sync(*, after_id: int | None, limit: int = BUFFER_MAX_EVENTS) -> list[dict[str, Any]]:
    """
    Fetch compact `StoryStatusEvent` + `Story` projections from Postgres.
    Never touches `Article`, `Story.embedding`, `Story.ai_summary`, or JSONB DAGs.
    """
    qs = StoryStatusEvent.objects.select_related("story").only(*_ONLY_FIELDS)
    if after_id is not None:
        rows = list(qs.filter(id__gt=after_id).order_by("id")[:limit])
        return [_serialize_status_event(r) for r in rows]
    rows = list(qs.order_by("-id")[:limit])
    rows.reverse()
    return [_serialize_status_event(r) for r in rows]


class _SharedTickerBuffer:
    """
    Process-wide `asyncio.Lock`-guarded snapshot of recent `StoryStatusEvent` rows.

    Guarantees at most 1 Postgres refresh every `refresh_interval` seconds across
    all concurrent SSE connections, and 0 `StoryStatusEvent` queries when
    `current_generation()` has not changed.
    """

    def __init__(
        self,
        *,
        refresh_interval: float = POLL_INTERVAL_SECONDS,
        max_items: int = BUFFER_MAX_EVENTS,
    ) -> None:
        self.refresh_interval = float(refresh_interval)
        self.max_items = int(max_items)
        self._events: deque[dict[str, Any]] = deque(maxlen=self.max_items)
        self._high_water_id: int = 0
        self._last_generation: int | None = None
        self._last_refresh_mono: float = 0.0
        self._initialized: bool = False
        self._lock: asyncio.Lock | None = None
        self._lock_loop: asyncio.AbstractEventLoop | None = None

    def _get_lock(self) -> asyncio.Lock:
        loop = asyncio.get_running_loop()
        if self._lock is None or self._lock_loop is not loop:
            self._lock = asyncio.Lock()
            self._lock_loop = loop
        return self._lock

    def reset(self) -> None:
        self._events.clear()
        self._high_water_id = 0
        self._last_generation = None
        self._last_refresh_mono = 0.0
        self._initialized = False
        self._lock = None
        self._lock_loop = None

    async def snapshot(self, *, since_id: int | None = None) -> list[dict[str, Any]]:
        now_mono = time.monotonic()
        if (
            not self._initialized
            or (now_mono - self._last_refresh_mono) >= self.refresh_interval
        ):
            async with self._get_lock():
                now_mono = time.monotonic()
                if (
                    not self._initialized
                    or (now_mono - self._last_refresh_mono) >= self.refresh_interval
                ):
                    gen = await sync_to_async(current_generation, thread_sensitive=True)()
                    if not self._initialized:
                        fresh = await sync_to_async(
                            _fetch_events_sync, thread_sensitive=True
                        )(after_id=None, limit=self.max_items)
                        self._events.clear()
                        self._events.extend(fresh)
                        if fresh:
                            self._high_water_id = fresh[-1]["id"]
                        self._last_generation = gen
                        self._initialized = True
                    elif gen != self._last_generation:
                        fresh = await sync_to_async(
                            _fetch_events_sync, thread_sensitive=True
                        )(after_id=self._high_water_id, limit=self.max_items)
                        for item in fresh:
                            if item["id"] > self._high_water_id:
                                self._events.append(item)
                                self._high_water_id = item["id"]
                        self._last_generation = gen
                    self._last_refresh_mono = time.monotonic()

        buffered = list(self._events)
        if since_id is not None and buffered and since_id < buffered[0]["id"]:
            # Reconnecting client requested replay older than the in-memory ring window.
            older = await sync_to_async(
                _fetch_events_sync, thread_sensitive=True
            )(after_id=since_id, limit=self.max_items)
            seen_ids = {e["id"] for e in older}
            merged = older + [e for e in buffered if e["id"] not in seen_ids]
            merged.sort(key=lambda e: e["id"])
            return merged
        return buffered


_SHARED_TICKER = _SharedTickerBuffer()


def reset_stream_state() -> None:
    """Reset shared buffer and active stream counter (for isolated test fixtures)."""
    global _active_streams
    _active_streams = 0
    _SHARED_TICKER.reset()


def _on_setting_changed(**kwargs: Any) -> None:
    if kwargs.get("setting") in ("CACHES", "DATABASES"):
        _SHARED_TICKER.reset()


setting_changed.connect(_on_setting_changed)


def _sse(event: str, payload: dict[str, Any], event_id: int | str | None = None) -> str:
    prefix = f"id: {event_id}\n" if event_id is not None else ""
    return f"{prefix}event: {event}\ndata: {json.dumps(payload)}\n\n"


def _parse_since_id(request: HttpRequest) -> int | None:
    raw_candidates = (
        request.headers.get("Last-Event-ID"),
        request.META.get("HTTP_LAST_EVENT_ID"),
        request.GET.get("last_event_id"),
        request.GET.get("since_id"),
    )
    for raw in raw_candidates:
        if raw is None:
            continue
        cleaned = str(raw).strip()
        if not cleaned:
            continue
        try:
            val = int(cleaned)
            if val >= 0:
                return val
        except ValueError:
            continue
    return None


def _parse_min_sources(request: HttpRequest) -> int:
    raw = request.GET.get("min_sources") or request.GET.get("min_independent")
    if not raw:
        return 1
    try:
        return max(1, min(50, int(str(raw).strip())))
    except ValueError:
        return 1


def _parse_event_types(request: HttpRequest) -> frozenset[str] | None:
    raw = request.GET.get("event_type")
    if not raw:
        return None
    parts = {p.strip().lower() for p in str(raw).split(",") if p.strip()}
    return frozenset(parts) if parts else None


def _matches_filters(
    ev: dict[str, Any],
    *,
    min_sources: int,
    event_types: frozenset[str] | None,
) -> bool:
    if min_sources > 1 and int(ev.get("independent_count") or 0) < min_sources:
        return False
    return not (event_types is not None and ev.get("event_type") not in event_types)


async def _event_stream(
    *,
    since_id: int | None = None,
    min_sources: int = 1,
    event_types: frozenset[str] | None = None,
    poll_interval: float = POLL_INTERVAL_SECONDS,
    max_stream_seconds: float = MAX_STREAM_SECONDS,
):
    global _active_streams
    if _active_streams >= MAX_CONCURRENT_STREAMS:
        yield _sse("error", {"error": "capacity"})
        return

    _active_streams += 1
    started = time.monotonic()
    cursor_id: int | None = since_id
    initial_poll = True

    try:
        yield f"retry: {int(max(1.0, poll_interval) * 1000)}\n" + _sse(
            "connected",
            {"status": "listening", "last_event_id": since_id},
        )

        while (time.monotonic() - started) < max_stream_seconds:
            try:
                events = await _SHARED_TICKER.snapshot(
                    since_id=cursor_id if initial_poll else None
                )
                initial_poll = False

                if cursor_id is not None:
                    candidates = [e for e in events if e["id"] > cursor_id]
                    if events:
                        cursor_id = max(cursor_id, events[-1]["id"])
                    to_emit = [
                        e
                        for e in candidates
                        if _matches_filters(e, min_sources=min_sources, event_types=event_types)
                    ]
                else:
                    matched = [
                        e
                        for e in events
                        if _matches_filters(e, min_sources=min_sources, event_types=event_types)
                    ]
                    to_emit = matched[-MAX_ITEMS_PER_POLL:]
                    cursor_id = events[-1]["id"] if events else 0

                for ev in to_emit:
                    ev_id = ev["id"]
                    yield _sse("status_event", ev, event_id=ev_id)
                    if ev["event_type"] in _PROMOTION_EVENT_TYPES:
                        yield _sse("new_story", _legacy_new_story_payload(ev), event_id=ev_id)
            except Exception:
                logger.exception("Ticker snapshot read failed")
                yield _sse("error", {"error": "unavailable"})

            yield _sse("ping", {"ts": timezone.now().isoformat()})
            await asyncio.sleep(poll_interval)

        yield _sse("reconnect", {"reason": "max_lifetime", "last_event_id": cursor_id})
    except asyncio.CancelledError:
        raise
    finally:
        _active_streams = max(0, _active_streams - 1)


class _LeakSafeStreamingHttpResponse(StreamingHttpResponse):
    """
    StreamingHttpResponse subclass that deterministically closes the underlying
    async generator (`await _iterator.aclose()`) as soon as `streaming_content`
    exits (ASGI client disconnect, cancellation, break, or `aclose()`).

    Django's stock `StreamingHttpResponse.streaming_content` wraps async
    iterators in a bare `async for part in _iterator:` without `try / finally:
    await _iterator.aclose()`, which otherwise leaves `_event_stream`'s `finally:`
    block unexecuted until non-deterministic GC finalization.
    """

    @property
    def streaming_content(self):
        if self.is_async:
            _iterator = self._iterator

            async def awrapper():
                try:
                    async for part in _iterator:
                        yield self.make_bytes(part)
                finally:
                    aclose = getattr(_iterator, "aclose", None)
                    if aclose is not None:
                        await aclose()

            return awrapper()
        return super().streaming_content

    @streaming_content.setter
    def streaming_content(self, value):
        self._set_streaming_content(value)


async def _rejected(reason: str):
    yield _sse("error", {"error": reason})


def breaking_news_stream(request: HttpRequest) -> StreamingHttpResponse:
    """Postgres-backed SSE endpoint for live story corroboration transitions."""
    if _active_streams >= MAX_CONCURRENT_STREAMS:
        response: StreamingHttpResponse = _LeakSafeStreamingHttpResponse(
            _rejected("capacity"), content_type="text/event-stream", status=503
        )
        response["Retry-After"] = str(POLL_INTERVAL_SECONDS)
    else:
        since_id = _parse_since_id(request)
        min_sources = _parse_min_sources(request)
        event_types = _parse_event_types(request)
        response = _LeakSafeStreamingHttpResponse(
            _event_stream(
                since_id=since_id,
                min_sources=min_sources,
                event_types=event_types,
            ),
            content_type="text/event-stream",
        )

    response["Cache-Control"] = "no-cache"
    response["X-Accel-Buffering"] = "no"
    return response
