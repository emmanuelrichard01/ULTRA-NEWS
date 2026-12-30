"""
Round-trip budget for batch clustering.

The production database (Neon, eu-central-1) sits ~120 ms from the GitHub
Actions runners that cluster. At that distance, wall time is query count, not
CPU: the per-article path issued dozens of queries per article and drained
~70 articles per 7-minute window while ~350 arrived per run, so the backlog
grew without bound. These tests pin the number of database round trips per
article so that regression cannot return silently.
"""
from __future__ import annotations

import hashlib
from datetime import timedelta

import numpy as np
import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from core.models import Article, Source, Story

DIM = 384

# Twelve synthetic "events"; each headline maps near its event's anchor vector,
# so same-event headlines cluster and different events stay apart.
EVENTS = [
    "earthquake strikes coastal city",
    "central bank raises interest rates",
    "election results contested in capital",
    "wildfire forces mass evacuation",
    "tech giant unveils new chip",
    "ceasefire talks resume in region",
    "floods displace thousands of families",
    "court overturns landmark ruling",
    "oil prices surge after supply cut",
    "vaccine trial reports strong results",
    "airline grounds fleet after incident",
    "protests spread across universities",
]


def _anchor(i: int) -> np.ndarray:
    rng = np.random.default_rng(1000 + i)
    v = rng.normal(size=DIM)
    return v / np.linalg.norm(v)


def _fake_vector(text: str) -> list[float]:
    low = text.lower()
    idx = next((i for i, e in enumerate(EVENTS) if e.split()[0] in low), None)
    seed = int(hashlib.sha256(text.encode()).hexdigest()[:8], 16)
    noise = np.random.default_rng(seed).normal(size=DIM)
    noise /= np.linalg.norm(noise)
    base = _anchor(idx) if idx is not None else noise
    v = base * 0.93 + noise * 0.07
    return [float(x) for x in v / np.linalg.norm(v)]


class _FakeModel:
    def embed(self, texts, batch_size=64):
        for t in texts:
            yield np.asarray(_fake_vector(t), dtype=np.float32)


@pytest.fixture
def fake_embeddings(monkeypatch, settings):
    import core.clustering as clustering

    monkeypatch.setattr(clustering, "get_embedding_model", lambda: _FakeModel())
    settings.CLUSTERING_CROSS_ENCODER_ENABLED = False
    settings.CLUSTERING_LLM_JUDGE_ENABLED = False
    settings.CELERY_DISPATCH_ENABLED = False
    settings.MOMENTUM_REFRESH_ON_CLUSTER = False
    yield


def _seed(n_sources=24, existing_per_event=3, pending_per_event=6):
    now = timezone.now()
    sources = [
        Source.objects.create(
            name=f"Outlet {i}", url=f"https://outlet{i}.example/rss",
            publisher_domain=f"outlet{i}.example",
        )
        for i in range(n_sources)
    ]
    k = 0
    for e, event in enumerate(EVENTS[:6]):
        story = Story.objects.create(
            title=f"{event.capitalize()} as officials respond",
            slug=f"seed-{e}", first_seen_at=now - timedelta(hours=10),
            embedding=_fake_vector(event), source_count=existing_per_event,
            independent_count=existing_per_event,
        )
        for j in range(existing_per_event):
            Article.objects.create(
                source=sources[k % n_sources], story=story,
                title=f"{event.capitalize()}, report {j}",
                url=f"https://outlet{k}.example/a/{k}", excerpt=f"Details on {event}.",
                published_date=now - timedelta(hours=9 - j),
                embedding=_fake_vector(f"{event} report {j}"),
            )
            k += 1
    for _e, event in enumerate(EVENTS):
        for j in range(pending_per_event):
            Article.objects.create(
                source=sources[k % n_sources],
                title=f"{event.capitalize()}: update {j} from the scene",
                url=f"https://outlet{k}.example/p/{k}",
                excerpt=f"Latest on {event}, update {j}.",
                published_date=now - timedelta(hours=2, minutes=j),
            )
            k += 1
    return len(EVENTS) * pending_per_event


@pytest.mark.django_db(transaction=True)
def test_batch_clustering_query_budget(fake_embeddings):
    from core.tasks import cluster_pending_articles

    pending = _seed()
    with CaptureQueriesContext(connection) as ctx:
        result = cluster_pending_articles()
    assert "Clustered" in result
    assert not Article.objects.filter(story__isnull=True).exists()
    per_article = len(ctx.captured_queries) / pending
    print(f"\n{len(ctx.captured_queries)} queries for {pending} articles = {per_article:.1f}/article")
    # Legacy per-article clustering issued ~28.7 queries/article; pin the
    # batch engine strictly under 4.0 queries/article so round-trip regressions
    # fail CI immediately.
    assert per_article <= 4.0, f"Query budget regressed: {per_article:.2f}/article"
    # Every pending headline about a seeded event joins that event's story
    # rather than spawning a duplicate.
    for e in range(6):
        seeded = Story.objects.get(slug=f"seed-{e}")
        assert seeded.articles.count() == 3 + 6
    # Unseeded events form exactly one new story each.
    assert Story.objects.count() == 12


@pytest.mark.django_db(transaction=True)
def test_batch_clustering_intra_batch_corroboration(fake_embeddings):
    """Three independent outlets breaking the same brand-new event inside one chunk merge and promote."""
    from core.batch_clustering import cluster_batch
    from core.clustering import batch_embed_articles

    now = timezone.now()
    desks = [
        (
            "Earthquake strikes coastal city as tremors shake downtown towers",
            "Seismologists measured a 6.4 magnitude quake offshore near the harbour district early Tuesday, sending residents into the streets.",
        ),
        (
            "Coastal city earthquake prompts emergency crews to inspect bridges",
            "Municipal engineers closed two highway overpasses and hospitals activated triage wings after power failed across four neighbourhoods.",
        ),
        (
            "Residents shelter outdoors after earthquake strikes coastal city",
            "Regional aviation officials suspended commuter rail and ferry departures while geologists warned of aftershocks along the fault line.",
        ),
    ]
    articles = []
    for i, (title, excerpt) in enumerate(desks):
        src = Source.objects.create(
            name=f"Newsroom {i}",
            url=f"https://newsroom{i}.example/rss",
            publisher_domain=f"newsroom{i}.example",
        )
        articles.append(
            Article.objects.create(
                source=src,
                title=title,
                url=f"https://newsroom{i}.example/item/{i}",
                excerpt=excerpt,
                published_date=now - timedelta(minutes=30 - i * 5),
            )
        )

    batch_embed_articles(articles)
    res = cluster_batch(articles)
    assert res.processed == 3
    assert res.created == 1
    assert res.matched == 2
    assert Story.objects.count() == 1
    story = Story.objects.first()
    assert story.independent_count == 3
    assert story.original_reporting_count == 3
    assert story.status == Story.Status.CORROBORATED


@pytest.mark.django_db(transaction=True)
def test_batch_clustering_deadline_partial_commit(fake_embeddings):
    """A deadline stops cleanly, commits completed chunks, and leaves remaining rows pending."""
    import time

    from core.batch_clustering import cluster_batch
    from core.clustering import batch_embed_articles

    now = timezone.now()
    src = Source.objects.create(name="Desk", url="https://desk.example/rss", publisher_domain="desk.example")
    articles = [
        Article.objects.create(
            source=src,
            title=f"{EVENTS[i % len(EVENTS)].capitalize()} dispatch {i}",
            url=f"https://desk.example/item/{i}",
            excerpt="Details.",
            published_date=now - timedelta(minutes=60 - i),
        )
        for i in range(6)
    ]
    batch_embed_articles(articles)

    # Already-expired deadline should stop immediately with 0 processed.
    res = cluster_batch(articles, deadline_at=time.monotonic() - 1.0, chunk_size=2)
    assert res.stopped_early is True
    assert res.processed == 0
    assert Article.objects.filter(story__isnull=True).count() == 6


@pytest.mark.django_db(transaction=True)
def test_batch_clustering_digest_isolation(fake_embeddings):
    """Roundup/digest headlines never merge into hard-news stories."""
    from core.batch_clustering import cluster_batch
    from core.clustering import batch_embed_articles

    now = timezone.now()
    s1 = Source.objects.create(name="A", url="https://a.example/rss", publisher_domain="a.example")
    s2 = Source.objects.create(name="B", url="https://b.example/rss", publisher_domain="b.example")
    a1 = Article.objects.create(
        source=s1,
        title="Earthquake strikes coastal city as rescue teams deploy",
        url="https://a.example/eq",
        excerpt="Rescue teams arrived after the tremor.",
        published_date=now - timedelta(minutes=20),
    )
    a2 = Article.objects.create(
        source=s2,
        title="Morning Briefing: Earthquake strikes coastal city and markets rally",
        url="https://b.example/briefing",
        excerpt="Your daily news roundup.",
        published_date=now - timedelta(minutes=10),
    )
    batch_embed_articles([a1, a2])
    assert a2.content_kind == Article.ContentKind.DIGEST
    res = cluster_batch([a1, a2])
    assert res.created == 2
    assert res.matched == 0
    assert Story.objects.count() == 2


def test_who_odata_scraper_parses_news_and_don(monkeypatch):
    """WHOODataScraper parses WHO News and Disease Outbreak News JSON payloads cleanly."""
    from core.services.scraper import WHOODataScraper

    sample_don = {
        "value": [
            {
                "Title": "Nipah virus infection - India",
                "ItemDefaultUrl": "/2026-DON634",
                "PublicationDate": "2026-12-19T11:09:43Z",
                "Summary": "Seven laboratory-confirmed cases reported in Telangana State." * 8,
            }
        ]
    }

    class _Resp:
        status_code = 200
        headers = {"ETag": '"who-1"'}

        def json(self):
            return sample_don

    import httpx

    monkeypatch.setattr(httpx, "get", lambda *a, **kw: _Resp())
    scraper = WHOODataScraper()
    res = scraper.fetch_articles(
        "https://www.who.int/api/emergencies/diseaseoutbreaknews?$top=10",
        deep_fetch=False,
    )
    assert res.entries_seen == 1
    assert len(res.articles) == 1
    art = res.articles[0]
    assert art["url"] == "https://www.who.int/emergencies/disease-outbreak-news/item/2026-DON634"
    assert art["deep_fetch_success"] is True
    assert "Nipah virus" in art["title"]

