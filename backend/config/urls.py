from django.contrib import admin
from django.urls import path

from api.api import api
from api.feeds import (
    BriefingPodcastFeed,
    DevelopingFeed,
    RecordFeed,
    TopicFeed,
    WatchlistFeed,
    WireFeed,
)
from api.mcp_http import mcp_endpoint
from api.metrics import metrics_view
from api.stream import breaking_news_stream

urlpatterns = [
    path('admin/', admin.site.urls),
    path("api/v1/stream", breaking_news_stream),

    # Remote Streamable HTTP MCP endpoint (GET for discovery, POST for JSON-RPC 2.0).
    path("api/v1/mcp", mcp_endpoint, name="mcp-endpoint"),

    # Prometheus scrape target. Access-controlled — see api/metrics.py.
    path("metrics", metrics_view, name="metrics"),

    # Outbound RSS, one feed per edition plus topic, watchlist, and audio podcast feeds.
    # `reporting.xml` is kept as an alias for `record.xml` because it was the
    # advertised path before the edition was renamed.
    path("api/v1/feeds/wire.xml", WireFeed(), name="feed-wire"),
    path("api/v1/feeds/developing.xml", DevelopingFeed(), name="feed-developing"),
    path("api/v1/feeds/record.xml", RecordFeed(), name="feed-record"),
    path("api/v1/feeds/reporting.xml", RecordFeed(), name="feed-reporting-alias"),
    path("api/v1/feeds/topic/<slug:topic_slug>.xml", TopicFeed(), name="feed-topic"),
    path("api/v1/feeds/watch.xml", WatchlistFeed(), name="feed-watch"),
    path("api/v1/feeds/briefing-audio.xml", BriefingPodcastFeed(), name="feed-briefing-audio"),

    # V3: Versioned API endpoint
    path("api/v1/", api.urls),
]
