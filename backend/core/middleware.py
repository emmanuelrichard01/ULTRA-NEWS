"""
Request correlation and HTTP metrics.

structlog was configured but nothing bound context to it, so every log line
stood alone: given a slow or failing request there was no way to find the other
lines belonging to it. This binds a request id for the life of the request and
clears it afterwards, so JSON logs can be grouped by `request_id` in whatever
aggregator an operator runs.
"""
import logging
import time
import uuid

import structlog
from asgiref.sync import iscoroutinefunction, markcoroutinefunction
from django.middleware.gzip import GZipMiddleware

from core.observability import http_duration, http_requests

logger = logging.getLogger(__name__)

# Header an upstream proxy may already have set. Reusing it means the id spans
# the proxy, the app and the frontend rather than starting over at our door.
REQUEST_ID_HEADER = "HTTP_X_REQUEST_ID"


def _endpoint_label(request) -> str:
    """
    A LOW-CARDINALITY label for the URL.

    The resolved route pattern, never the raw path: `/story/<slug>` would
    otherwise mint a new Prometheus time series per story and eventually take
    the metrics endpoint down on its own.
    """
    match = getattr(request, "resolver_match", None)
    if match and match.route:
        return f"/{match.route.rstrip('/')}" if not match.route.startswith("/") else match.route
    return "<unmatched>"


class RequestContextMiddleware:
    """
    Bind a request id to the log context and record HTTP metrics.

    Sync AND async capable. A sync-only middleware anywhere in the stack makes
    Django adapt the whole ASGI chain onto its single thread-sensitive
    executor, so one slow async view (studio TTS, model calls) would serialize
    behind — and block — every other request on the 1-worker deployment.
    """

    sync_capable = True
    async_capable = True

    def __init__(self, get_response):
        self.get_response = get_response
        self._is_async = iscoroutinefunction(get_response)
        if self._is_async:
            markcoroutinefunction(self)

    @staticmethod
    def _begin(request) -> str:
        request_id = request.META.get(REQUEST_ID_HEADER) or uuid.uuid4().hex[:12]
        request.request_id = request_id

        structlog.contextvars.clear_contextvars()
        structlog.contextvars.bind_contextvars(
            request_id=request_id,
            method=request.method,
            path=request.path,
        )
        return request_id

    @staticmethod
    def _record_failure(request, started: float) -> None:
        # Metrics for the failure path too — otherwise a 500 storm is
        # invisible in the request counters and only shows up in logs.
        http_requests.labels(_endpoint_label(request), request.method, "5xx").inc()
        http_duration.labels(_endpoint_label(request)).observe(time.perf_counter() - started)

    @staticmethod
    def _finish(request, response, request_id: str, started: float):
        elapsed = time.perf_counter() - started
        endpoint = _endpoint_label(request)

        # Status CLASS, not the exact code — same cardinality reasoning.
        http_requests.labels(
            endpoint, request.method, f"{response.status_code // 100}xx"
        ).inc()
        http_duration.labels(endpoint).observe(elapsed)

        # Lets a reader correlate a slow page with a server-side log line.
        response["X-Request-ID"] = request_id
        return response

    def __call__(self, request):
        if self._is_async:
            return self.__acall__(request)

        request_id = self._begin(request)
        started = time.perf_counter()
        try:
            response = self.get_response(request)
        except Exception:
            self._record_failure(request, started)
            raise
        finally:
            structlog.contextvars.clear_contextvars()
        return self._finish(request, response, request_id, started)

    async def __acall__(self, request):
        request_id = self._begin(request)
        started = time.perf_counter()
        try:
            response = await self.get_response(request)
        except Exception:
            self._record_failure(request, started)
            raise
        finally:
            structlog.contextvars.clear_contextvars()
        return self._finish(request, response, request_id, started)


# ==========================================================================
# Compression that leaves event streams alone
# ==========================================================================


class StreamSafeGZipMiddleware(GZipMiddleware):
    """
    GZipMiddleware, except for `text/event-stream`.

    Django's GZipMiddleware compresses an ASYNC streaming response one chunk at
    a time with `compress_string`, so every SSE event goes out as its own
    complete gzip member. Standard decoders — httpx, and most browsers' fetch —
    stop at the end of the first member, so a reader of /ask received the
    metadata event and then silence: no answer text, no `done`. It went
    unnoticed only because the old /ask buffered its whole answer into a single
    chunk, which made one member.

    Compressing an event stream is wrong even when done correctly: a
    compressor holds bytes back until it has enough to emit, which is the
    opposite of what a stream of small, latency-sensitive events needs. So
    event streams are sent uncompressed and everything else is unchanged.
    """

    def process_response(self, request, response):
        if response.get("Content-Type", "").startswith("text/event-stream"):
            return response
        return super().process_response(request, response)
