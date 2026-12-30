"""
Syndication and wire-copy detection — separating original reporting from reprints.

Domain counting (`Story.independent_count`) prevents one newsroom from
corroborating itself across multiple RSS feeds, but it leaves a structural blind
spot: ten distinct newspapers reprinting identical AP, Reuters, AFP or NAN wire
copy still read as "10 independent outlets corroborating."

This module splits coverage inside a cluster into:
  - **Original reporting** — distinct publishers contributing independent copy
    (plus the single earliest carrier of a wire story, which counts once).
  - **Syndicated / wire reprints** — subsequent publishers carrying the same
    explicit wire credit or verbatim shingled prose from an earlier report in
    the cluster.

Pure Python, zero LLM calls, zero network calls.
"""
from __future__ import annotations

import html
import re
from dataclasses import dataclass
from typing import Iterable

# Minimum containment overlap of word k-grams to classify a later publisher's
# article as a near-duplicate / wire reprint of an earlier one in the cluster.
# Containment (|A & B| / min(|A|, |B|)) rather than Jaccard: outlets routinely
# trim a 500-word wire story to its first 3 paragraphs, which dilutes Jaccard
# while keeping near-100% containment over the shared prefix.
SYNDICATION_SHINGLE_THRESHOLD = 0.45

# Floor on matching k-grams so short boilerplate overlap ("said in a statement
# on Tuesday") never triggers a false syndication flag.
MIN_SHARED_SHINGLES = 6

# Explicit wire-service dateline / byline markers. Deliberately strict so an
# original piece citing a competitor ("first reported by Reuters", "mentioned
# by AP") is NOT misclassified as syndicated wire copy.
_BY = r"(?:^|\n|[—–\-|]\s*)By\s+"
_WIRE_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("AP", re.compile(
        rf"\(\s*AP\s*\)|\bAssociated Press\b\s*[—–\-:]|{_BY}(?:The\s+)?Associated Press\b|\bAP\s+Photo\b",
        re.IGNORECASE,
    )),
    ("Reuters", re.compile(
        rf"\(\s*Reuters\s*\)|{_BY}Reuters\b|\bReuters\s*[—–\-]\s|Reporting by .{{3,60}};\s*Editing by",
        re.IGNORECASE,
    )),
    ("AFP", re.compile(
        rf"\(\s*AFP\s*\)|\bAgence France-Presse\b|{_BY}AFP\b|\bAFP\s*[—–\-]\s",
        re.IGNORECASE,
    )),
    ("UPI", re.compile(
        rf"\(\s*UPI\s*\)|\bUnited Press International\b|{_BY}UPI\b|\bUPI\s*[—–\-]\s",
        re.IGNORECASE,
    )),
    ("Yonhap", re.compile(
        rf"\(\s*Yonhap\s*\)|{_BY}Yonhap\b|\bYonhap\s*[—–\-]\s",
        re.IGNORECASE,
    )),
    ("NAN", re.compile(
        rf"\(\s*NAN\s*\)|\bNews Agency of Nigeria\b|{_BY}NAN\b",
        re.IGNORECASE,
    )),
    ("Bloomberg", re.compile(
        rf"\(\s*Bloomberg\s*\)|{_BY}Bloomberg(?:\s+News)?\b",
        re.IGNORECASE,
    )),
    ("PA Media", re.compile(
        rf"\(\s*PA(?:\s+Media)?\s*\)|{_BY}PA\s+Media\b",
        re.IGNORECASE,
    )),
    ("dpa", re.compile(
        rf"\(\s*dpa\s*\)|{_BY}dpa\b|\bdpa\s*[—–\-]\s",
        re.IGNORECASE,
    )),
    ("EFE", re.compile(
        rf"\(\s*EFE\s*\)|{_BY}EFE\b|\bAgencia\s+EFE\b|\bEFE\s*[—–\-]\s",
        re.IGNORECASE,
    )),
    ("Xinhua", re.compile(
        rf"\(\s*Xinhua\s*\)|{_BY}Xinhua\b",
        re.IGNORECASE,
    )),
    ("Anadolu", re.compile(
        rf"\(\s*AA\s*\)|\bAnadolu Agency\b|{_BY}Anadolu\b",
        re.IGNORECASE,
    )),
)

# Publisher domains that ARE the upstream wire itself (never a "reprint" of
# their own wire credit).
_WIRE_ORIGIN_DOMAINS: dict[str, set[str]] = {
    "AP": {"apnews.com"},
    "Reuters": {"reuters.com"},
    "AFP": {"afp.com"},
    "UPI": {"upi.com"},
    "Yonhap": {"yna.co.kr"},
    "Anadolu": {"aa.com.tr"},
    "PA Media": {"pa.media"},
    "dpa": {"dpa.com"},
    "EFE": {"efe.com"},
    "Bloomberg": {"bloomberg.com"},
    "NAN": {"nannews.ng"},
    "Xinhua": {"xinhuanet.com", "news.cn"},
}

_TAG_RE = re.compile(r"<[^>]*>")
_WORD_RE = re.compile(r"[a-z0-9]+")


def _plain_words(text: str) -> list[str]:
    if not text:
        return []
    cleaned = html.unescape(_TAG_RE.sub(" ", text)).lower()
    return _WORD_RE.findall(cleaned)


def build_shingles(text: str, k: int | None = None) -> set[tuple[str, ...]]:
    """Build a set of word k-grams for near-duplicate syndication matching."""
    words = _plain_words(text)
    if len(words) < 10:
        return set()
    width = k if k is not None else (5 if len(words) >= 25 else 4)
    if len(words) < width:
        return set()
    return {tuple(words[i:i + width]) for i in range(len(words) - width + 1)}


def shingle_containment(text_a: str, text_b: str) -> tuple[float, int]:
    """
    Return `(containment, shared_count)` between two article texts.

    Uses a consistent shingle width derived from the shorter text so an excerpt
    and a full body are compared in the same k-gram space.
    """
    words_a = _plain_words(text_a)
    words_b = _plain_words(text_b)
    min_len = min(len(words_a), len(words_b))
    if min_len < 12:
        return 0.0, 0
    width = 5 if min_len >= 25 else 4
    sa = {tuple(words_a[i:i + width]) for i in range(len(words_a) - width + 1)}
    sb = {tuple(words_b[i:i + width]) for i in range(len(words_b) - width + 1)}
    if not sa or not sb:
        return 0.0, 0
    shared = len(sa & sb)
    containment = shared / min(len(sa), len(sb))
    return containment, shared


def detect_wire_credit(title: str = "", excerpt: str = "", content: str = "") -> str:
    """
    Detect an explicit upstream wire agency attribution, or return "".

    Checks title, excerpt, and the opening/closing slice of content (where
    datelines and credit lines appear).
    """
    body = _TAG_RE.sub(" ", content or "")
    # Datelines sit at the top; "Reporting by ...; Editing by ..." / "(NAN)"
    # often sit at the tail.
    sample = f"{title or ''}\n{excerpt or ''}\n{body[:800]}\n{body[-400:]}"
    for agency, pattern in _WIRE_PATTERNS:
        if pattern.search(sample):
            return agency
    return ""


@dataclass(frozen=True)
class ArticleSyndicationResult:
    article_id: int
    is_syndicated: bool
    wire_credit: str
    independence_group_id: str = ""
    lineage_reason: str = "original_reporting"


def _group_id(prefix: str, key: str) -> str:
    import hashlib

    slug = re.sub(r"[^a-z0-9]+", "-", (key or "").lower()).strip("-")[:28]
    digest = hashlib.blake2s(f"{prefix}:{key}".encode("utf-8"), digest_size=4).hexdigest()
    return f"{prefix}:{slug or 'src'}:{digest}"


def analyze_cluster_syndication(articles: Iterable) -> tuple[list[ArticleSyndicationResult], int]:
    """
    Classify every article in a Story cluster, assign reporting-origin
    `independence_group_id`s, and compute `original_reporting_count`.

    `articles` should be ordered chronologically (`published_date`, `id`).

    Rules:
      1. The earliest publisher to carry a wire-credited piece establishes the
         wire origin group for that agency inside the cluster (counts once).
         Subsequent publishers carrying the same wire credit inherit that
         `independence_group_id` and are marked `is_syndicated=True`.
      2. Regardless of explicit credit, if a later publisher's prose has
         `shingle_containment >= SYNDICATION_SHINGLE_THRESHOLD` (with at least
         `MIN_SHARED_SHINGLES` matching k-grams) against an earlier distinct
         publisher in the cluster, it inherits that earlier publisher's
         `independence_group_id` and is marked `is_syndicated=True`.
      3. Multiple feeds from the same publisher (`publisher_domain`) always
         share one `independence_group_id` so one newsroom never corroborates
         itself.
      4. An outlet matching its own wire origin domain (e.g. `apnews.com` with
         credit `AP`) is never marked syndicated against itself.
      5. `original_reporting_count` is the number of distinct independence
         groups represented in the cluster (floored at 1 when non-empty).
    """
    ordered = list(articles)
    if not ordered:
        return [], 0

    results: list[ArticleSyndicationResult] = []
    # Earlier originals: (publisher_key, text, wire_credit, group_id)
    prior_originals: list[tuple[str, str, str, str]] = []
    seen_wire_groups: dict[str, tuple[str, str]] = {}  # agency -> (first_publisher, group_id)
    publisher_groups: dict[str, str] = {}
    original_groups: set[str] = set()
    all_publishers: set[str] = set()

    for art in ordered:
        source = getattr(art, "source", None)
        publisher = (
            getattr(source, "independence_key", "")
            or getattr(source, "publisher_domain", "")
            or getattr(source, "url", "")
            or str(getattr(art, "source_id", art.pk))
        )
        all_publishers.add(publisher)
        source_type = getattr(source, "source_type", "news")

        # Prefer full text from prefetched/attached RawDocument; never trigger a
        # lazy SQL SELECT on a deferred Article.content column.
        from core.services.raw_storage import read_raw_document

        raw_body = ""
        if hasattr(art, "_state"):
            cached_raw = art._state.fields_cache.get("raw_document")
            if cached_raw is not None:
                raw_body = read_raw_document(cached_raw)
            deferred = art.get_deferred_fields()
            art_content = "" if "content" in deferred else (getattr(art, "content", "") or "")
        else:
            raw_doc = getattr(art, "raw_document", None)
            raw_body = read_raw_document(raw_doc) if raw_doc is not None else ""
            art_content = getattr(art, "content", "") or ""

        body = raw_body or art_content or getattr(art, "excerpt", "") or ""
        full_text = f"{art.title or ''} {body}".strip()
        credit = detect_wire_credit(art.title or "", getattr(art, "excerpt", "") or "", body)

        is_syndicated = False
        lineage_reason = "primary_source_document" if source_type == "primary" else "original_reporting"
        group_id = publisher_groups.get(publisher) or _group_id(
            "primary" if source_type == "primary" else "newsroom", publisher
        )
        is_wire_origin = bool(credit and publisher in _WIRE_ORIGIN_DOMAINS.get(credit, set()))

        if credit and not is_wire_origin:
            first_wire = seen_wire_groups.get(credit)
            if first_wire is not None and first_wire[0] != publisher:
                is_syndicated = True
                group_id = first_wire[1]
                lineage_reason = f"wire_credit:{credit}"
            elif first_wire is None:
                group_id = _group_id("wire", credit)
                lineage_reason = f"wire_origin:{credit}"

        if not is_syndicated and not is_wire_origin:
            for prior_pub, prior_text, prior_credit, prior_gid in prior_originals:
                if prior_pub == publisher:
                    continue
                overlap, shared = shingle_containment(full_text, prior_text)
                if overlap >= SYNDICATION_SHINGLE_THRESHOLD and shared >= MIN_SHARED_SHINGLES:
                    is_syndicated = True
                    group_id = prior_gid
                    if not credit and prior_credit:
                        credit = prior_credit
                    lineage_reason = (
                        f"shingle_match:{overlap:.2f}"
                        if not credit
                        else f"wire_reprint:{credit}"
                    )
                    break

        if credit and credit not in seen_wire_groups:
            seen_wire_groups[credit] = (publisher, group_id)

        if not is_syndicated:
            publisher_groups.setdefault(publisher, group_id)
            original_groups.add(group_id)
            prior_originals.append((publisher, full_text, credit, group_id))

        results.append(ArticleSyndicationResult(
            article_id=art.pk,
            is_syndicated=is_syndicated,
            wire_credit=credit,
            independence_group_id=group_id,
            lineage_reason=lineage_reason,
        ))

    original_count = max(len(original_groups), 1)
    # Never exceed distinct publishers in the cluster.
    original_count = min(original_count, max(len(all_publishers), 1))
    return results, original_count


def refresh_cluster_syndication(story) -> int:
    """
    Recompute syndication flags, independence groups, and the V7 directed
    information cascade DAG (`core.cascade.build_story_cascade`) for a Story,
    returning exact `original_reporting_count` (independent origins excluding
    syndicated wire copies, secondary citations, and retracted articles).

    Defers heavy `Article.content`, `Article.embedding`, and `Article.search_vector`
    columns, persists only modified `Article` rows via a single minimal
    `bulk_update`, and stores `Story.cascade_dag` when `len(articles) >= 2`.
    """
    from core.cascade import build_story_cascade
    from core.models import Article, Story

    articles = list(
        story.articles
        .select_related("source", "raw_document")
        .defer("content", "embedding", "search_vector")
        .order_by("published_date", "id")
    )
    if not articles:
        return 0

    # Snapshot persisted values before mutating in-memory fields for DAG pass.
    before_state: dict[int, tuple[bool, str, str, str, int | None]] = {
        a.pk: (
            bool(a.is_syndicated),
            a.wire_credit or "",
            a.independence_group_id or "",
            a.cascade_role or "",
            a.cascade_parent_id,
        )
        for a in articles
    }
    retracted_ids = {a.pk for a in articles if (a.cascade_role or "") == "retracted"}

    results, _ = analyze_cluster_syndication(articles)
    by_id = {a.pk: a for a in articles}

    for res in results:
        art = by_id[res.article_id]
        art.is_syndicated = res.is_syndicated
        art.wire_credit = res.wire_credit
        art.independence_group_id = res.independence_group_id

    from core.services.raw_storage import read_raw_document

    raw_bodies: dict[int, str] = {}
    for art in articles:
        cached_raw = art._state.fields_cache.get("raw_document")
        body = read_raw_document(cached_raw)
        if body:
            raw_bodies[art.pk] = body

    dag = build_story_cascade(story, articles=articles, raw_bodies=raw_bodies)

    for node in dag.get("nodes", []):
        art = by_id.get(node.get("article_id"))
        if art is None:
            continue
        if art.pk in retracted_ids:
            new_role = "retracted"
        else:
            new_role = str(node.get("cascade_role") or "")[:28]

        raw_parent = node.get("parent_article_id")
        new_parent_id = (
            raw_parent
            if isinstance(raw_parent, int) and raw_parent in by_id and raw_parent != art.pk
            else None
        )
        art.cascade_role = new_role
        art.cascade_parent_id = new_parent_id

        # Collapse secondary citations into their cited origin's independence
        # group so paraphrased pickups never inflate claim/story corroboration.
        if new_role == "secondary_citation":
            if new_parent_id is not None and by_id[new_parent_id].independence_group_id:
                art.independence_group_id = by_id[new_parent_id].independence_group_id[:64]
            elif node.get("external_parent_id"):
                art.independence_group_id = str(node["external_parent_id"])[:64]

    dirty: list[Article] = []
    for art in articles:
        after = (
            bool(art.is_syndicated),
            art.wire_credit or "",
            art.independence_group_id or "",
            art.cascade_role or "",
            art.cascade_parent_id,
        )
        if after != before_state[art.pk]:
            dirty.append(art)

    if dirty:
        Article.objects.bulk_update(
            dirty,
            [
                "is_syndicated",
                "wire_credit",
                "independence_group_id",
                "cascade_role",
                "cascade_parent_id",
            ],
            batch_size=100,
        )

    # Persist compact cascade DAG on multi-article clusters while RawDocument is hot.
    if len(articles) >= 2:
        story.cascade_dag = dag
        Story.objects.filter(pk=story.pk).update(cascade_dag=dag)
    elif getattr(story, "cascade_dag", None) is not None:
        story.cascade_dag = None
        Story.objects.filter(pk=story.pk).update(cascade_dag=None)

    # Exact independent original-reporting origin count (excluding syndicated wire
    # copies, secondary citations, and retracted reports).
    origin_domains = {
        (node.get("domain") or str(node.get("article_id")))
        for node in dag.get("nodes", [])
        if node.get("article_id") not in retracted_ids
        and node.get("cascade_role") in (
            "primary_origin",
            "true_origin",
            "independent_corroborator",
        )
    }
    non_retracted_count = len(articles) - len(retracted_ids)
    if origin_domains:
        original_count = len(origin_domains)
    elif non_retracted_count <= 0:
        original_count = 0
    elif dag.get("external_origins"):
        original_count = len(dag["external_origins"])
    else:
        original_count = 1

    return original_count

