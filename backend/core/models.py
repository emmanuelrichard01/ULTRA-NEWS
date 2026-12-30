import uuid
from urllib.parse import urlparse

from django.contrib.postgres.indexes import GinIndex
from django.contrib.postgres.search import SearchVectorField
from django.db import models
from django.utils.text import slugify
from pgvector.django import HnswIndex, VectorField

try:
    import tldextract

    # Use the bundled Public Suffix List snapshot only. Left to its defaults,
    # tldextract fetches the live PSL on first use — an outbound request during
    # request handling, and a hard failure in a sandboxed container.
    #
    # cache_dir=None because there is nothing to cache with no remote list, and
    # the unprivileged container user has no writable cache path — leaving it set
    # emits a permission warning on every process start.
    _extractor = tldextract.TLDExtract(suffix_list_urls=(), cache_dir=None)
except ImportError:  # pragma: no cover - exercised only in trimmed environments
    tldextract = None
    _extractor = None


def derive_publisher_domain(url: str) -> str:
    """
    Reduce a feed URL to the registrable domain that identifies its publisher.

    Corroboration is only meaningful across *independent* publishers, so two
    feeds from the same newsroom must collapse to one identity:

        https://feeds.bbci.co.uk/news/world/rss.xml   -> bbci.co.uk
        https://www.bbci.co.uk/news/tech/rss.xml      -> bbci.co.uk
        https://www.theeastafrican.co.ke/rss          -> theeastafrican.co.ke

    Resolved against the Public Suffix List rather than by counting dots. A
    hand-maintained list of compound suffixes cannot be complete, and every gap
    silently merges unrelated publishers into one identity — an earlier version
    of this function reduced `theeastafrican.co.ke` to `co.ke`, which would have
    made every Kenyan outlet the same source for corroboration purposes.

    Returns an empty string for unparseable input so callers can fall back to
    the feed URL rather than merging unrelated sources.
    """
    if not url:
        return ""

    host = (urlparse(url).hostname or "").lower().strip('.')
    if not host:
        return ""

    if _extractor is None:
        # Degraded fallback: keep the last two labels. Wrong for compound
        # suffixes, but tldextract is a hard requirement in requirements.txt.
        parts = host.split('.')
        return '.'.join(parts[-2:]) if len(parts) > 2 else host

    extracted = _extractor(host)
    if not extracted.domain or not extracted.suffix:
        return ""
    return f"{extracted.domain}.{extracted.suffix}"


class Source(models.Model):
    class SourceType(models.TextChoices):
        NEWS = 'news', 'News Outlet'
        PRIMARY = 'primary', 'Primary Source (Gov/Corporate)'

    class SourceRole(models.TextChoices):
        WIRE_SERVICE = 'wire_service', 'Wire Service'
        MAJOR_NEWSROOM = 'major_newsroom', 'Major Newsroom'
        SPECIALIST = 'specialist', 'Specialist Publication'
        REGIONAL_NEWSROOM = 'regional_newsroom', 'Regional Newsroom'
        PRIMARY_INSTITUTION = 'primary_institution', 'Primary Institution'
        AGGREGATOR = 'aggregator', 'Aggregator'

    class TrustTier(models.TextChoices):
        AUTO_PUBLISH = 'auto_publish', 'Auto Publish'
        REVIEW_QUEUE = 'review_queue', 'Review Queue'

    class FetchTier(models.TextChoices):
        WIRE = 'wire', 'Wire (5m)'
        NEWSROOM = 'newsroom', 'Newsroom (15m)'
        PRIMARY = 'primary', 'Primary (60m)'

    name = models.CharField(max_length=255)
    url = models.URLField(max_length=1000, unique=True)
    publisher_domain = models.CharField(
        max_length=255, blank=True, db_index=True,
        help_text=(
            "Registrable domain identifying the publisher. Multiple feeds from one "
            "newsroom share a domain and count as a SINGLE independent source."
        ),
    )
    region = models.CharField(
        max_length=32, blank=True, default='global', db_index=True,
        help_text="Primary editorial coverage region (global, africa, europe, americas, asia, middle-east, oceania).",
    )
    country = models.CharField(
        max_length=64, blank=True, default='',
        help_text="Country of editorial headquarters (ISO alpha-2 or country name).",
    )
    language = models.CharField(
        max_length=16, blank=True, default='en',
        help_text="BCP 47 primary feed language tag.",
    )
    parent_organization = models.CharField(
        max_length=160, blank=True, default='',
        help_text="Verified parent media organisation or institution where known.",
    )
    source_role = models.CharField(
        max_length=32,
        choices=SourceRole.choices,
        default=SourceRole.MAJOR_NEWSROOM,
        help_text="Editorial role separating wire services, original newsrooms, and official primary sources.",
    )
    scraper_type = models.CharField(max_length=50, default='rss')
    source_type = models.CharField(
        max_length=20,
        choices=SourceType.choices,
        default=SourceType.NEWS,
    )
    trust_tier = models.CharField(
        max_length=20,
        choices=TrustTier.choices,
        default=TrustTier.REVIEW_QUEUE,
        help_text="Sources in review_queue require manual approval before articles appear in public feeds."
    )
    # Adaptive ingestion cadence tier (wires 5m, regional/national newsrooms 15m,
    # primary institutions 60m) + dynamic backoff state for unchanged feeds.
    fetch_tier = models.CharField(
        max_length=16,
        choices=FetchTier.choices,
        default=FetchTier.NEWSROOM,
        db_index=True,
        help_text="Adaptive polling cadence tier: wire (5m), newsroom (15m), or primary (60m).",
    )
    # Health tracking for the source dashboard and the circuit breaker.
    is_active = models.BooleanField(default=True)
    skip_deep_fetch = models.BooleanField(
        default=False,
        help_text=(
            "Skip per-article HTML deep fetch for paywalled or bot-blocked domains "
            "and rely on RSS metadata instead of hammering guaranteed 403s."
        ),
    )
    fetch_interval_minutes = models.PositiveIntegerField(default=30)
    next_fetch_at = models.DateTimeField(
        null=True, blank=True, db_index=True,
        help_text="Earliest timestamp when the adaptive scheduler should poll this feed again.",
    )
    unchanged_streak = models.PositiveIntegerField(
        default=0,
        help_text="Consecutive 304 Not Modified or zero-new-article polls used for adaptive backoff.",
    )
    consecutive_empty_parses = models.PositiveIntegerField(
        default=0,
        help_text="Consecutive HTTP 200 polls that produced zero fresh in-window items (catches silent frozen feeds).",
    )
    last_fetched_at = models.DateTimeField(
        null=True, blank=True,
        help_text="Last time a fetch was ATTEMPTED (success or failure).",
    )
    # Attempted and succeeded are tracked separately on purpose. Previously only
    # `last_fetched_at` existed and it was stamped even when the fetch failed, so
    # a source returning 404 for weeks still looked freshly fetched.
    last_success_at = models.DateTimeField(
        null=True, blank=True,
        help_text="Last time this source returned a parseable feed.",
    )
    consecutive_failures = models.PositiveIntegerField(default=0)
    last_error = models.CharField(
        max_length=300, blank=True,
        help_text="Why the most recent fetch failed. Empty when healthy.",
    )
    deactivated_reason = models.CharField(
        max_length=300, blank=True,
        help_text="Set when the circuit breaker disables a persistently failing source.",
    )

    # Conditional-GET state. Sending these back lets a publisher answer 304 Not
    # Modified instead of retransmitting an unchanged feed — cheaper for us and
    # markedly better manners toward the outlets we depend on.
    etag = models.CharField(max_length=300, blank=True)
    last_modified = models.CharField(max_length=120, blank=True)

    # V3/V5 Trust Graph Metrics (strictly separated from ingestion health)
    articles_broken_first = models.PositiveIntegerField(
        default=0, help_text="Number of times this source was the primary (earliest) article in a Corroborated story."
    )
    corroboration_rate = models.FloatField(
        default=0.0, help_text="Percentage of this source's articles that reach the Corroborated tier."
    )
    original_reporting_rate = models.FloatField(
        default=100.0,
        help_text="Percentage of this source's clustered articles classified as original (non-syndicated) reporting.",
    )

    def save(self, *args, **kwargs):
        # Derived from the feed URL only as a fallback. The registry may set this
        # explicitly, which matters whenever the feed is served from a different
        # host than the newsroom that wrote the articles — a syndication proxy
        # would otherwise register as its own publisher and let genuinely
        # independent outlets appear to corroborate each other.
        if not self.publisher_domain:
            self.publisher_domain = derive_publisher_domain(self.url)
            update_fields = kwargs.get('update_fields')
            if update_fields is not None and 'publisher_domain' not in update_fields:
                kwargs['update_fields'] = list(update_fields) + ['publisher_domain']
        super().save(*args, **kwargs)

    # Consecutive failures after which the circuit breaker deactivates a source.
    # Feeds have transient outages; ~6 hours of solid failure at the default
    # 30-minute cadence is a dead source, not a blip.
    FAILURE_THRESHOLD = 12

    @property
    def is_healthy(self) -> bool:
        return self.is_active and self.consecutive_failures == 0

    @property
    def independence_key(self) -> str:
        """
        Identity used for corroboration counting. Falls back to the feed URL so an
        unparseable source stays distinct rather than merging with everything else.
        """
        return self.publisher_domain or derive_publisher_domain(self.url) or self.url

    def __str__(self):
        return self.name


class Category(models.Model):
    name = models.CharField(max_length=100)
    slug = models.SlugField(unique=True)

    class Meta:
        verbose_name_plural = "Categories"

    def __str__(self):
        return self.name


class Storyline(models.Model):
    """
    V6: Macro developing saga / ongoing thread linking multiple distinct atomic
    `Story` clusters (e.g. "2026 U.S.–Cuba Military Crisis" grouping "UN Security
    Council emergency meeting", "Experts question Cuban drone claims", and
    "Cuba vows defiance") WITHOUT fusing their claim ledgers or corrupting
    event-level corroboration counts.
    """
    title = models.CharField(max_length=300)
    slug = models.SlugField(max_length=300, unique=True)
    summary = models.TextField(blank=True, default='')
    primary_category = models.ForeignKey(
        Category, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='storylines',
    )
    embedding = VectorField(dimensions=384, null=True, blank=True)
    story_count = models.PositiveIntegerField(default=0)
    independent_outlet_count = models.PositiveIntegerField(default=0)
    first_seen_at = models.DateTimeField()
    last_updated_at = models.DateTimeField(auto_now=True)
    is_active = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ['-last_updated_at', '-story_count']
        indexes = [
            models.Index(fields=['is_active', '-last_updated_at'], name='storyline_active_updated_idx'),
        ]

    def __str__(self):
        return self.title


class Story(models.Model):
    """
    V3: Represents a real-world event/story cluster.
    Multiple Articles from different sources can belong to one Story.
    This is the core V3 concept — "12 outlets covering the same event
    collapsed into one verified story."
    """
    class Status(models.TextChoices):
        WIRE = 'wire', 'The Wire'                    # 1 source, unverified
        DEVELOPING = 'developing', 'Developing'      # 2 independent sources confirming
        CORROBORATED = 'corroborated', 'Reporting'   # 3+ independent domains

    class SynthesisStatus(models.TextChoices):
        IDLE = 'idle', 'Idle'
        PENDING = 'pending', 'Synthesis Pending'
        COMPLETED = 'completed', 'Synthesis Completed'
        FAILED = 'failed', 'Synthesis Failed'

    title = models.CharField(max_length=500)
    slug = models.SlugField(max_length=500, unique=True)
    summary = models.TextField(
        blank=True,
        help_text="AI-generated summary or lead paragraph. Clearly labeled in UI.",
    )
    # V3.5 Structured AI Intelligence Brief
    ai_summary = models.JSONField(
        null=True, blank=True,
        help_text="Structured multi-source intelligence brief generated by Gemini."
    )
    synthesis_status = models.CharField(
        max_length=20,
        choices=SynthesisStatus.choices,
        default=SynthesisStatus.IDLE,
        db_index=True,
    )
    synthesized_at = models.DateTimeField(null=True, blank=True)
    synthesis_source_count = models.PositiveIntegerField(
        default=0,
        help_text="Number of articles in cluster when last synthesized."
    )
    synthesis_independent_count = models.PositiveIntegerField(
        default=0,
        help_text=(
            "Independent publishers in cluster when last synthesized. This — not "
            "the article count — is what decides whether re-synthesis is worth "
            "paying for: a second article from an outlet already represented adds "
            "almost nothing to a multi-source brief, whereas a new outlet does."
        ),
    )
    first_seen_at = models.DateTimeField()
    last_updated_at = models.DateTimeField(auto_now=True)
    source_count = models.PositiveIntegerField(default=1, help_text="Total articles in cluster")
    independent_count = models.PositiveIntegerField(default=1, help_text="Unique independent domains in cluster")
    original_reporting_count = models.PositiveIntegerField(
        default=1,
        help_text=(
            "Distinct publishers contributing non-syndicated original reporting. "
            "Excludes detected wire reprints so ten outlets running identical AP/AFP "
            "copy cannot masquerade as ten independent investigations."
        ),
    )
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.WIRE,
    )
    velocity_score = models.FloatField(
        default=0.0, db_index=True,
        help_text="Trending score based on accumulation rate of sources."
    )
    momentum_outlets = models.PositiveIntegerField(
        default=0,
        help_text=(
            "Independent publishers that published on this story inside the "
            "momentum window. Materialised, because computing it per request "
            "meant a filtered COUNT(DISTINCT) joined across every article of "
            "every story on the page."
        ),
    )
    momentum_computed_at = models.DateTimeField(
        null=True, blank=True,
        help_text="When momentum_outlets was last recomputed. Momentum DECAYS as "
                  "the window slides, so a stale value silently overstates it.",
    )
    categories = models.ManyToManyField(Category, related_name='stories', blank=True)
    primary_category = models.ForeignKey(
        Category, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='primary_stories',
        help_text="The story's main topic by publisher consensus (core.topics.story_topics). "
                  "Listed first wherever topics are shown.",
    )
    storyline = models.ForeignKey(
        Storyline, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='stories',
        help_text="Optional macro developing saga linking distinct atomic stories without fusing their claim ledgers.",
    )
    # V7: Hierarchical Subjective Logic & Dempster Conflict Calculus
    belief = models.FloatField(default=0.0)
    disbelief = models.FloatField(default=0.0)
    uncertainty = models.FloatField(default=1.0)
    conflict_k = models.FloatField(default=0.0)
    effective_origins = models.FloatField(default=0.0)
    # V7: Cryptographic Verification Receipt, Cascade DAG & Framing Matrix
    proof_hash = models.CharField(max_length=64, blank=True, default="")
    cascade_dag = models.JSONField(null=True, blank=True)
    framing_matrix = models.JSONField(null=True, blank=True)
    embedding = VectorField(dimensions=384, null=True, blank=True)
    # V3 Phase 3: centroid_embedding = VectorField(dimensions=768) — deferred

    class Meta:
        verbose_name_plural = "Stories"
        ordering = ['-first_seen_at']
        indexes = [
            models.Index(fields=['-first_seen_at'], name='story_first_seen_idx'),
            models.Index(fields=['status', '-first_seen_at'], name='story_status_idx'),
            models.Index(fields=['-velocity_score', '-first_seen_at', '-id'], name='story_cursor_idx'),
            # Serves the corroboration filter ("2+ outlets", "3+ outlets")
            # together with the feed's chronological ordering.
            models.Index(
                fields=['independent_count', '-first_seen_at', '-id'],
                name='story_corroboration_idx',
            ),
            # Serves the Developing edition directly — the ordering it needs is
            # now a plain index scan rather than an aggregate over articles.
            models.Index(
                fields=['-momentum_outlets', '-last_updated_at', '-id'],
                name='story_momentum_idx',
                condition=models.Q(momentum_outlets__gt=0),
            ),
            # ANN index for clustering. Without it, matching one article against
            # story centroids is a sequential scan over the whole table.
            HnswIndex(
                name='story_embedding_hnsw_idx',
                fields=['embedding'],
                m=16,
                ef_construction=64,
                opclasses=['vector_cosine_ops'],
            ),
        ]

    def __str__(self):
        return self.title

    def update_primary_source(self):
        """
        Flag the true origin article as the primary source — the outlet that
        broke the story. Feeds Source.articles_broken_first in the trust graph.

        Prefers DAG-verified origins (`primary_origin`, `true_origin`) and
        non-syndicated, non-secondary-citation reports before falling back to
        the chronologically earliest article if none are tagged yet.
        Ordered by (published_date, id) so ties resolve deterministically.
        """
        candidates = list(
            self.articles.order_by('published_date', 'id').values(
                'id', 'is_primary_source', 'is_syndicated', 'cascade_role'
            )
        )
        if not candidates:
            return

        chosen = next(
            (
                c for c in candidates
                if c['cascade_role'] in ('primary_origin', 'true_origin')
                and not c['is_syndicated']
            ),
            None,
        )
        if chosen is None:
            chosen = next(
                (
                    c for c in candidates
                    if c['cascade_role'] in ('primary_origin', 'true_origin')
                ),
                None,
            )
        if chosen is None:
            chosen = next(
                (
                    c for c in candidates
                    if not c['is_syndicated']
                    and c['cascade_role'] not in (
                        'secondary_citation',
                        'syndicated_wire_copy',
                        'retracted',
                    )
                ),
                None,
            )
        if chosen is None:
            chosen = next((c for c in candidates if not c['is_syndicated']), None)
        if chosen is None:
            chosen = candidates[0]

        chosen_pk = chosen['id']
        if any(c['is_primary_source'] and c['id'] != chosen_pk for c in candidates):
            self.articles.exclude(pk=chosen_pk).filter(is_primary_source=True).update(
                is_primary_source=False
            )
        if not chosen['is_primary_source']:
            self.articles.filter(pk=chosen_pk).update(is_primary_source=True)



class Article(models.Model):
    class ContentKind(models.TextChoices):
        REPORT = 'report', 'News Report'
        DIGEST = 'digest', 'Digest / Roundup'
        LIVE_BLOG = 'live_blog', 'Live Blog'
        COMMENTARY = 'commentary', 'Opinion / Analysis'
        GALLERY = 'gallery', 'Photo / Video Gallery'

    title = models.CharField(max_length=500)
    slug = models.SlugField(max_length=500, unique=True, blank=True)
    source = models.ForeignKey(Source, on_delete=models.CASCADE, related_name='articles')
    url = models.URLField(max_length=1000, unique=True)
    canonical_url = models.URLField(
        max_length=1000, blank=True, default='', db_index=True,
        help_text="Deterministic canonical URL with tracking parameters stripped for deduplication.",
    )
    author = models.CharField(
        max_length=255, blank=True, default='',
        help_text="Publisher-declared byline or correspondent name, when present.",
    )
    image_url = models.URLField(max_length=1000, blank=True, null=True)
    # Where the publisher's video for this article lives, when it has one:
    # og:video, a video enclosure, an official embed, or the article page itself
    # when it is a video page. Recorded so a story can say which outlets have
    # video and link to each publisher's own player — never streamed from here.
    video_url = models.URLField(max_length=1000, blank=True, null=True)
    feed_tags = models.JSONField(
        default=list, blank=True,
        help_text="The publisher's own RSS <category> terms, kept as a topic hint.",
    )
    topic_scores = models.JSONField(
        null=True, blank=True,
        help_text="Topic evidence {slug: score} from core.topics.topic_evidence; "
                  "the story's consensus is computed from these.",
    )
    # V3: excerpt-only model — short excerpt for display, full text in RawDocument
    excerpt = models.TextField(
        blank=True,
        help_text="~40 word excerpt for display. Full text stored in RawDocument.",
    )
    # Keep content field for backward compatibility during migration,
    # but new code should use excerpt for rendering
    content = models.TextField(blank=True)
    content_hash = models.CharField(
        max_length=64, blank=True, db_index=True,
        help_text="SHA-256 hash of normalized content for deduplication.",
    )
    published_date = models.DateTimeField()
    source_updated_at = models.DateTimeField(
        null=True, blank=True,
        help_text="Publisher-declared last-modified / update timestamp when distinct from published_date.",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    categories = models.ManyToManyField(Category, related_name='articles', blank=True)
    # V3: Story clustering
    story = models.ForeignKey(
        Story, on_delete=models.SET_NULL,
        null=True, blank=True,
        related_name='articles',
        help_text="The story cluster this article belongs to.",
    )
    is_primary_source = models.BooleanField(
        default=False,
        help_text="True if this was the earliest published report in the cluster."
    )
    is_syndicated = models.BooleanField(
        default=False,
        help_text="True when detected as wire-copy syndication or near-duplicate reprint of an earlier report in the cluster.",
    )
    wire_credit = models.CharField(
        max_length=64, blank=True, default="",
        help_text="Detected upstream wire agency (e.g. 'AP', 'Reuters', 'AFP', 'NAN') when explicitly credited.",
    )
    independence_group_id = models.CharField(
        max_length=64, blank=True, default="", db_index=True,
        help_text="Reporting-origin group linking syndicated reprints or shared parent-org reports so they count once.",
    )
    version_count = models.PositiveSmallIntegerField(
        default=1,
        help_text="Number of captured revisions for this article (1 = initial capture; >1 = updated/corrected).",
    )
    content_kind = models.CharField(
        max_length=24,
        choices=ContentKind.choices,
        default=ContentKind.REPORT,
        db_index=True,
        help_text="Editorial format classification isolating multi-topic digests, live blogs, galleries, and opinion pieces from single-event centroids.",
    )
    # V7: Directed Information Cascade DAG attribution
    cascade_role = models.CharField(max_length=28, blank=True, default="")
    cascade_parent = models.ForeignKey(
        "self",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="cascade_children",
        db_index=False,
    )
    # V3: Full-text search with stored vector + GIN index
    search_vector = SearchVectorField(null=True)
    embedding = VectorField(dimensions=384, null=True, blank=True)

    class Meta:
        ordering = ['-published_date']
        indexes = [
            models.Index(fields=['-published_date'], name='article_pub_date_idx'),
            models.Index(fields=['source', '-published_date'], name='article_source_pub_idx'),
            models.Index(
                fields=['story'],
                name='article_no_story_idx',
                condition=models.Q(story__isnull=True),
            ),
            GinIndex(fields=['search_vector'], name='article_search_gin_idx'),
            # Serves the "Developing" edition, which counts distinct publishers
            # whose article landed inside a recent window.
            models.Index(fields=['-created_at', 'story'], name='article_recent_idx'),
            # ANN index for /ask RAG retrieval.
            HnswIndex(
                name='article_embedding_hnsw_idx',
                fields=['embedding'],
                m=16,
                ef_construction=64,
                opclasses=['vector_cosine_ops'],
            ),
        ]

    def save(self, *args, **kwargs):
        """
        Guarantee a unique slug and canonical URL.

        `slug` is unique *and* blank=True with no default, so every write path
        that didn't hand-roll a slug produced '' — and the second such row hit a
        UniqueViolation. Only the ingest task generated one, leaving the admin,
        shell, fixtures and tests to trip over it. Generating here makes the
        invariant hold no matter who writes the row.
        """
        update_fields = kwargs.get('update_fields')
        if not self.slug:
            self.slug = self._build_unique_slug()
            if update_fields is not None and 'slug' not in update_fields:
                update_fields = list(update_fields) + ['slug']
                kwargs['update_fields'] = update_fields
        if not self.canonical_url and self.url:
            from core.url_safety import canonicalize_url

            self.canonical_url = canonicalize_url(self.url)[:1000]
            if update_fields is not None and 'canonical_url' not in update_fields:
                kwargs['update_fields'] = list(update_fields) + ['canonical_url']
        super().save(*args, **kwargs)

    def _build_unique_slug(self) -> str:
        base = slugify(self.title)[:180] or f"article-{uuid.uuid4().hex[:8]}"
        candidate = base
        # Bounded retries, then fall back to a guaranteed-unique suffix rather
        # than looping against a hot table.
        for _ in range(5):
            if not Article.objects.filter(slug=candidate).exclude(pk=self.pk).exists():
                return candidate
            candidate = f"{base}-{uuid.uuid4().hex[:6]}"
        return f"{base}-{uuid.uuid4().hex[:12]}"

    def __str__(self):
        return self.title


class RawDocument(models.Model):
    """
    V3: Stores the full extracted text privately for internal processing
    (embedding, clustering, summarization). Never rendered to end users.
    Per V3 architecture spec §13.1 — excerpt-only display model.
    """
    source = models.ForeignKey(Source, on_delete=models.CASCADE, related_name='raw_documents')
    article = models.OneToOneField(
        Article, on_delete=models.CASCADE,
        related_name='raw_document',
        null=True, blank=True,
    )
    url = models.URLField(max_length=1000, unique=True)
    raw_content = models.TextField(
        blank=True,
        default="",
        help_text="Full extracted text. Internal use only — empty when offloaded to R2 via r2_key.",
    )
    r2_key = models.CharField(
        max_length=255,
        blank=True,
        default="",
        help_text="Cloudflare R2 object key storing gzipped extracted text off-DB.",
    )
    fetched_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [
            models.Index(fields=['-fetched_at'], name='rawdoc_fetched_idx'),
        ]

    def __str__(self):
        return f"RawDocument: {self.url[:80]}"


class CorpusState(models.Model):
    """
    Cross-process coordination state persisted in Postgres.

    On a worker-less ($0) deployment, ingestion runs on one host (e.g. a CI
    runner) with its own `locmem` cache while the API serves from another host.
    Any invalidation counter stored only in `locmem` cannot cross that process
    boundary — so bumping the corpus generation after clustering never expired
    the API's feed or semantic answer caches. Keeping the monotonic generation
    in Postgres makes cache invalidation work identically with or without Redis.
    """
    key = models.CharField(max_length=64, primary_key=True)
    generation = models.PositiveBigIntegerField(default=1)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.key}={self.generation}"


class BriefingSnapshot(models.Model):
    """
    Persisted hourly Briefing snapshot.

    `run_pipeline` warms the Briefing at the end of each batch run. Previously
    the result lived only in Django's cache backend — so on a `locmem` runner
    the generated LLM briefing vanished when the job exited and the API had to
    regenerate it cold on the first reader's request. Storing the snapshot in
    Postgres shares it across every API process and restart boundary.
    """
    cache_key = models.CharField(max_length=120, unique=True)
    window_hours = models.PositiveSmallIntegerField(default=24)
    synthesis_type = models.CharField(max_length=20, default="extractive")
    model = models.CharField(max_length=120, blank=True, default="")
    payload = models.JSONField()
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f"BriefingSnapshot({self.cache_key}, {self.synthesis_type})"


class AlertDelivery(models.Model):
    """
    Deduplication ledger for outbound personal-intelligence watchlist alerts.

    Each `(rule_name, channel, story)` pair fires once when a story satisfies a
    user's corroboration/keyword rule, and optionally re-fires only if
    independent corroboration escalates significantly (`escalate_delta`).
    """
    rule_name = models.CharField(max_length=100, db_index=True)
    channel = models.CharField(max_length=32)
    story = models.ForeignKey(
        Story, on_delete=models.CASCADE, related_name='alert_deliveries'
    )
    independent_count_at_send = models.PositiveIntegerField(default=1)
    sent_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ['-sent_at']
        constraints = [
            models.UniqueConstraint(
                fields=['rule_name', 'channel', 'story'],
                name='uniq_alert_rule_channel_story',
            ),
        ]

    def __str__(self):
        return f"AlertDelivery({self.rule_name} -> {self.channel}: {self.story_id})"


class ArticleVersion(models.Model):
    """
    Compact immutable revision snapshot for an Article.

    Preserves prior headlines, excerpts, and explicit correction/retraction
    notes without storing megabytes of raw HTML (sized for Neon's 512 MB cap).
    Never silently overwrites a corrected article.
    """
    class VersionReason(models.TextChoices):
        INITIAL = 'initial', 'Initial Capture'
        TITLE_UPDATE = 'title_update', 'Headline Revision'
        MATERIAL_EDIT = 'material_edit', 'Material Edit'
        CORRECTION = 'correction', 'Explicit Correction'
        RETRACTION = 'retraction', 'Retraction'

    article = models.ForeignKey(Article, on_delete=models.CASCADE, related_name='versions')
    version_number = models.PositiveSmallIntegerField(default=1)
    title = models.CharField(max_length=500)
    excerpt = models.TextField(blank=True)
    content_hash = models.CharField(max_length=64, blank=True, default='')
    captured_at = models.DateTimeField(auto_now_add=True, db_index=True)
    source_updated_at = models.DateTimeField(null=True, blank=True)
    version_reason = models.CharField(
        max_length=24,
        choices=VersionReason.choices,
        default=VersionReason.INITIAL,
        db_index=True,
    )
    correction_note = models.CharField(max_length=400, blank=True, default='')

    class Meta:
        ordering = ['-captured_at', '-version_number']
        constraints = [
            models.UniqueConstraint(
                fields=['article', 'version_number'],
                name='uniq_article_version_number',
            ),
        ]
        indexes = [
            models.Index(fields=['version_reason', '-captured_at'], name='artver_reason_captured_idx'),
        ]

    def __str__(self):
        return f"ArticleVersion({self.article_id} v{self.version_number} {self.version_reason})"


class StoryClaim(models.Model):
    """
    Atomic, independently evaluable factual claim inside a Story cluster.

    Separates broad story status from claim-level verification so a story can
    carry corroborated core facts alongside disputed figures or attributed-only
    official assertions.
    """
    class ClaimType(models.TextChoices):
        FACT = 'fact', 'Factual Proposition'
        ATTRIBUTION = 'attribution', 'Attributed Statement'
        FIGURE = 'figure', 'Quantitative Figure'
        TIMELINE = 'timeline', 'Timeline Event'
        DISCREPANCY = 'discrepancy', 'Disputed Detail'

    class LegacyStatus(models.TextChoices):
        CORROBORATED = 'corroborated', 'Corroborated'
        DEVELOPING = 'developing', 'Developing'
        SINGLE_SOURCE = 'single_source_unconfirmed', 'Single Source Unconfirmed'
        NOT_SEEN = 'not_seen_on_wire', 'Not Seen on Wire'

    class ExpandedStatus(models.TextChoices):
        CORROBORATED = 'corroborated', 'Corroborated'
        DEVELOPING = 'developing', 'Developing'
        SINGLE_SOURCE = 'single_source_unconfirmed', 'Single Source Unconfirmed'
        NOT_SEEN = 'not_seen_on_wire', 'Not Seen on Wire'
        DISPUTED = 'disputed', 'Disputed'
        UNSUPPORTED = 'unsupported', 'Unsupported'
        CONTRADICTED = 'contradicted', 'Contradicted'
        PARTIALLY_SUPPORTED = 'partially_supported', 'Partially Supported'

    class EvidenceStrength(models.TextChoices):
        HIGH = 'high', 'High'
        MODERATE = 'moderate', 'Moderate'
        LIMITED = 'limited', 'Limited'
        INSUFFICIENT = 'insufficient', 'Insufficient'

    story = models.ForeignKey(Story, on_delete=models.CASCADE, related_name='claims')
    claim_hash = models.CharField(max_length=32)
    claim_text = models.CharField(max_length=500)
    claim_type = models.CharField(
        max_length=24, choices=ClaimType.choices, default=ClaimType.FACT
    )
    status = models.CharField(
        max_length=32, choices=LegacyStatus.choices, default=LegacyStatus.SINGLE_SOURCE
    )
    expanded_status = models.CharField(
        max_length=32, choices=ExpandedStatus.choices, default=ExpandedStatus.SINGLE_SOURCE
    )
    evidence_strength = models.CharField(
        max_length=16, choices=EvidenceStrength.choices, default=EvidenceStrength.LIMITED
    )
    independence_group_count = models.PositiveSmallIntegerField(default=1)
    primary_source_only = models.BooleanField(
        default=False,
        help_text="True when supporting evidence traces only to official/primary assertions without independent reporting.",
    )
    sensitive_category = models.CharField(
        max_length=48, blank=True, default='',
        help_text="High-impact claim category (casualties, military_attribution, election, legal_allegation, public_health, market_moving).",
    )
    # V7: Hierarchical Subjective Logic & Dempster Conflict Calculus
    belief = models.FloatField(default=0.0)
    disbelief = models.FloatField(default=0.0)
    uncertainty = models.FloatField(default=1.0)
    conflict_k = models.FloatField(default=0.0)
    effective_origins = models.FloatField(default=0.0)
    methodology_version = models.CharField(max_length=32, default='evidence-graph-v1')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-independence_group_count', 'id']
        constraints = [
            models.UniqueConstraint(
                fields=['story', 'claim_hash'],
                name='uniq_story_claim_hash',
            ),
        ]

    def __str__(self):
        return f"StoryClaim({self.story_id}: {self.claim_text[:60]})"


class ClaimEvidence(models.Model):
    """
    Traceable link from an Article to a StoryClaim with explicit stance,
    directness, evidence class, and reporting-origin independence group.
    """
    class Stance(models.TextChoices):
        SUPPORTS = 'supports', 'Supports'
        CONTRADICTS = 'contradicts', 'Contradicts'
        MENTIONS = 'mentions', 'Mentions'
        ATTRIBUTES = 'attributes', 'Attributes'
        CONTEXTUALISES = 'contextualises', 'Contextualises'
        UNCLEAR = 'unclear', 'Unclear'

    class Directness(models.TextChoices):
        DIRECT = 'direct', 'Direct'
        REPORTED = 'reported', 'Reported'
        INFERRED = 'inferred', 'Inferred'

    class EvidenceClass(models.TextChoices):
        PRIMARY = 'primary', 'Primary Document'
        FIRSTHAND = 'firsthand_reporting', 'Firsthand Reporting'
        SECONDARY = 'secondary_reporting', 'Secondary Reporting'
        WIRE_REPRINT = 'wire_reprint', 'Wire Reprint'
        OFFICIAL_STATEMENT = 'official_statement', 'Official Statement'
        EXPERT_ANALYSIS = 'expert_analysis', 'Expert Analysis'

    claim = models.ForeignKey(StoryClaim, on_delete=models.CASCADE, related_name='evidence_links')
    article = models.ForeignKey(Article, on_delete=models.CASCADE, related_name='claim_evidence_links')
    stance = models.CharField(max_length=20, choices=Stance.choices, default=Stance.SUPPORTS)
    directness = models.CharField(max_length=16, choices=Directness.choices, default=Directness.REPORTED)
    evidence_class = models.CharField(
        max_length=24, choices=EvidenceClass.choices, default=EvidenceClass.SECONDARY
    )
    independence_group_id = models.CharField(max_length=64, blank=True, default='')
    span_excerpt = models.CharField(max_length=400, blank=True, default='')
    rationale = models.CharField(max_length=260, blank=True, default='')

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=['claim', 'article'],
                name='uniq_claim_article_evidence',
            ),
        ]

    def __str__(self):
        return f"ClaimEvidence(claim={self.claim_id}, art={self.article_id}, {self.stance})"


class ClusteringDecisionLog(models.Model):
    """
    V6: Compact audit ledger of borderline clustering decisions, post-hoc
    reconciliation merges/splits, and human editorial overrides (`/admin/stories/*`).

    Editorial split/merge rows act as permanent gold feedback labels exported
    into the regression suite & pairwise logistic calibrator; automated
    borderline telemetry is retention-pruned after `RETENTION_CLUSTERING_LOG_DAYS`.
    """
    class DecisionSource(models.TextChoices):
        AUTO_BORDERLINE = 'auto_borderline', 'Automated Borderline'
        RECONCILER_MERGE = 'reconciler_merge', 'Reconciler Merge'
        RECONCILER_SPLIT = 'reconciler_split', 'Reconciler Split'
        EDITORIAL_MERGE = 'editorial_merge', 'Editorial Merge (Gold +)'
        EDITORIAL_SPLIT = 'editorial_split', 'Editorial Split (Gold -)'

    # Covered by `clusterlog_source_created_idx` on `(source, -created_at)`.
    source = models.CharField(
        max_length=24,
        choices=DecisionSource.choices,
        default=DecisionSource.AUTO_BORDERLINE,
    )
    title_a = models.CharField(max_length=500)
    title_b = models.CharField(max_length=500)
    excerpt_a = models.CharField(max_length=260, blank=True, default='')
    excerpt_b = models.CharField(max_length=260, blank=True, default='')
    raw_cosine = models.FloatField(default=0.0)
    cross_encoder_score = models.FloatField(null=True, blank=True)
    llm_verdict = models.BooleanField(null=True, blank=True)
    final_matched = models.BooleanField(default=False)
    final_score = models.FloatField(default=0.0)
    stage = models.CharField(max_length=48, blank=True, default='')
    reasons = models.JSONField(default=list, blank=True)
    story_slug_a = models.CharField(max_length=200, blank=True, default='')
    story_slug_b = models.CharField(max_length=200, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['source', '-created_at'], name='clusterlog_source_created_idx'),
        ]

    def __str__(self):
        return f"ClusteringDecisionLog({self.source}, matched={self.final_matched}, cos={self.raw_cosine:.3f})"


class StoryStatusEvent(models.Model):
    """
    V7: Immutable corroboration trajectory & Postgres-backed SSE lifecycle event.

    Records meaningful story transitions (developing, corroborated, primary
    document added, active cross-desk dispute, editorial correction/retraction,
    reconciler/editorial merges & splits) with monotonic `BigAutoField` PKs so
    `GET /api/v1/stream` honours `Last-Event-ID` across `locmem` and process
    boundaries with zero Redis dependency.
    """
    class EventType(models.TextChoices):
        CREATED = "created", "Created"
        DEVELOPING = "developing", "Developing"
        CORROBORATED = "corroborated", "Corroborated"
        PRIMARY_ADDED = "primary_added", "Primary Added"
        DISPUTE_DETECTED = "dispute_detected", "Dispute Detected"
        CORRECTION = "correction", "Correction"
        MERGED = "merged", "Merged"
        SPLIT = "split", "Split"

    story = models.ForeignKey(
        Story,
        on_delete=models.CASCADE,
        related_name="status_events",
    )
    event_type = models.CharField(
        max_length=24,
        choices=EventType.choices,
        db_index=True,
    )
    from_status = models.CharField(max_length=20, blank=True, default="")
    to_status = models.CharField(max_length=20, blank=True, default="")
    independent_count = models.PositiveSmallIntegerField(default=0)
    original_reporting_count = models.PositiveSmallIntegerField(default=0)
    belief = models.FloatField(default=0.0)
    conflict_k = models.FloatField(default=0.0)
    trigger_article = models.ForeignKey(
        Article,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="triggered_story_events",
    )
    trigger_domain = models.CharField(max_length=255, blank=True, default="")
    trigger_outlet = models.CharField(max_length=120, blank=True, default="")
    note = models.CharField(max_length=240, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["id"]
        indexes = [
            models.Index(fields=["story", "id"], name="storyevent_story_id_idx"),
            models.Index(fields=["-id"], name="storyevent_id_desc_idx"),
        ]

    def __str__(self):
        return f"StoryStatusEvent({self.story_id}: {self.event_type} #{self.id})"



