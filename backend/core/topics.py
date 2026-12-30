"""
Topic classification by semantic similarity.

Replaces keyword matching, which on a 619-article corpus left 47% of articles
with no topic at all, put 2 articles in "art", and filed "Hong Kong can look to
San Francisco" under Technology. The failure is structural rather than a matter
of tuning the word lists:

  - Keywords match tokens, not meaning. A politics story mentioning Google once
    scores as Technology; a technology story that happens to avoid the listed
    vocabulary scores as nothing.
  - It ran over `title + content`, where content is the full article body, so a
    single passing mention anywhere in the text was enough to assign a topic.
  - Requiring two keyword hits meant short headlines — most of them — matched
    nothing, which is where the 47% came from.

Every article already has a 384-dimensional embedding computed for clustering.
Comparing it against embedded topic prototypes costs one dot product per topic,
needs no new dependency and no API call, gives a confidence score, and degrades
gracefully on vocabulary it has never seen.

Prototypes are written as natural-language descriptions of what belongs in the
topic, because that is what the embedding model was trained to compare against —
not as bags of keywords.

Two signals, then a vote
------------------------
Semantic similarity alone stalls on short headlines. bge-small puts them in a
narrow band, so "Anthropic's founders seek voting control ahead of IPO" scores
tech 0.545, business 0.540, politics 0.538: flat, correctly gated out, and
untagged. Measured on the live front page, 28% of stories carried no topic.

The missing signal was already in every article: the publisher filed it. An
editor put the piece under /business/ or /sport/, the feed it came from is
/news/tech/rss.xml, the RSS item carries <category>Business</category>, and
TechCrunch covers technology whatever the headline says. Those are
human-assigned labels, free and unaffected by headline length.
`editorial_hints` reads them; `topic_evidence` adds them to the semantic
signal, so either one can decide a clear case and both must agree on a close
one.

Stories are then topiced by consensus, not union. Unioning every article's
tags meant a story's topics only ever grew: one outlet's off-angle take added
a tag for good, and the "primary" topic shown on cards was whichever the
database returned first. `story_topics` sums the evidence one vote per
publisher, names a primary, and keeps a second topic only when it is nearly as
strong.
"""
import logging
import re
from dataclasses import dataclass, field
from urllib.parse import urlparse

logger = logging.getLogger(__name__)

# Assign at most this many topics. Stories are about something; a piece tagged
# five ways is a piece the classifier is unsure about.
MAX_TOPICS_PER_ARTICLE = 2

# Classification is argmax gated on DISTINCTIVENESS, not on absolute similarity.
#
# The absolute cosine score is worthless as a gate here. Measured against these
# prototypes:
#
#     real headlines   top-1 = 0.474 – 0.735
#     noise/boilerplate top-1 = 0.584 – 0.688   ("Read more", "...", gibberish)
#
# Those ranges overlap almost entirely — "..." scores 0.688, higher than a real
# story about strikes in Kyiv at 0.474. bge-small maps short text into a narrow
# band, so "how similar is this to Technology" cannot tell content from filler.
# An earlier version of this file gated on absolute score and duly classified
# gibberish as Technology.
#
# What does separate them is how much the best topic stands out from the rest.
# Text genuinely about something peaks on one topic; filler scores flat across
# all nine:
#
#     real headlines    top-1 minus mean(rest) = 0.059 – 0.157
#     noise/boilerplate top-1 minus mean(rest) = 0.020 – 0.057
#
# A clean gap. The gate sits inside it, leaning toward recall — a missing topic
# is recoverable, and dropping real coverage is the failure that made the
# keyword matcher useless.
TOPIC_DISTINCTIVENESS_MIN = 0.043

# Absolute-score floor, kept only as a coarse sanity bound. The distinctiveness
# gate above is what actually does the work.
TOPIC_SCORE_FLOOR = 0.40
TOPIC_MATCH_THRESHOLD = TOPIC_SCORE_FLOOR

# A second topic is added only when it is nearly as strong as the best one,
# which dual-tags genuinely cross-cutting stories without smearing every article
# across the taxonomy.
SECONDARY_TOPIC_MARGIN = 0.012


@dataclass(frozen=True)
class Topic:
    slug: str
    name: str
    description: str
    #: Sentences describing what this topic covers. Embedded and averaged into a
    #: prototype vector. Several angles per topic beat one long sentence — it
    #: widens the region of embedding space the topic occupies.
    prototypes: tuple[str, ...] = field(default_factory=tuple)


TOPICS: tuple[Topic, ...] = (
    Topic(
        slug="world",
        name="World",
        description="Diplomacy, conflict, and international affairs.",
        prototypes=(
            "International diplomacy, treaties and relations between countries.",
            "Armed conflict, war, military action and peace negotiations.",
            "Humanitarian crises, refugees and international aid efforts.",
            "United Nations, foreign ministries and cross-border disputes.",
        ),
    ),
    Topic(
        slug="politics",
        name="Politics",
        description="Elections, government, policy and power.",
        prototypes=(
            "Elections, electoral campaigns, ballot voting and party politics.",
            "Government legislation, policy decisions and parliamentary debate.",
            "Presidents, prime ministers, cabinets and political appointments.",
            "Supreme court constitutional rulings, election law, impeachment and legislative oversight.",
        ),
    ),
    Topic(
        slug="business",
        name="Business",
        description="Markets, companies, and the economy.",
        prototypes=(
            "Stock markets, share prices, investors and trading.",
            "Company earnings, mergers, acquisitions and corporate strategy.",
            "Inflation, interest rates, central banks and economic growth.",
            "Employment, wages, trade and industry regulation.",
        ),
    ),
    Topic(
        slug="tech",
        name="Technology",
        description="Software, hardware, AI and the digital world.",
        prototypes=(
            "Artificial intelligence, machine learning models and AI research.",
            "Software, apps, operating systems and programming.",
            "Consumer electronics, smartphones, chips and hardware launches.",
            "Cybersecurity, hacking, data breaches and online privacy.",
            "Social media platforms, internet regulation and big tech companies.",
        ),
    ),
    Topic(
        slug="science",
        name="Science",
        description="Research, discovery and the natural world.",
        prototypes=(
            "Scientific research, peer-reviewed studies and laboratory discoveries.",
            "Astronomy, telescopes, exoplanets, spacecraft and planetary science.",
            "Physics, chemistry, molecular biology and scientific experiments.",
            "Fossils, archaeology, paleontology, genomes and evolutionary biology.",
        ),
    ),
    Topic(
        slug="climate",
        name="Climate",
        description="Environment, energy and the changing planet.",
        prototypes=(
            "Climate change, global warming and carbon emissions.",
            "Extreme weather, floods, wildfires, droughts and heatwaves.",
            "Renewable energy, fossil fuels and the energy transition.",
            "Conservation, biodiversity, air quality, pollution and ecosystems.",
        ),
    ),
    Topic(
        slug="health",
        name="Health",
        description="Medicine, public health and wellbeing.",
        prototypes=(
            "Diseases, outbreaks, epidemics and public health measures.",
            "Medical research, clinical trials, drugs and vaccines.",
            "Hospitals, doctors, healthcare systems and patient care.",
            "Mental health, nutrition, fitness and wellbeing.",
        ),
    ),
    Topic(
        slug="culture",
        name="Culture",
        description="Film, music, art and the cultural conversation.",
        prototypes=(
            "Film adaptations, cinema, television, streaming series and box office.",
            "Actors, actresses, film directors, celebrity interviews and starring roles.",
            "Music, albums, artists, concerts and the recording industry.",
            "Books, novels, literary awards, publishing and authors.",
            "Visual art, museums, exhibitions, theatre, awards ceremonies and popular culture.",
        ),
    ),
    Topic(
        slug="sports",
        name="Sports",
        description="Competition, athletes and the global arena.",
        prototypes=(
            "Football, soccer matches, leagues, clubs and transfers.",
            "Olympics, athletics, championships and international competition.",
            "Cricket, tennis, basketball, rugby and motorsport.",
            "Athletes, coaches, injuries, results and league standings.",
        ),
    ),
)

TOPICS_BY_SLUG = {t.slug: t for t in TOPICS}

# Cached prototype matrix: (n_topics, dim), L2-normalised so cosine similarity
# against a normalised article vector is a single matrix-vector product.
_prototype_matrix = None
_prototype_slugs: list[str] = []


def _build_prototypes():
    """Embed every topic prototype once and average per topic."""
    global _prototype_matrix, _prototype_slugs

    import numpy as np

    from core.clustering import get_embedding_model

    model = get_embedding_model()
    if model is None:
        return None, []

    embed_fn = model.embed_query if hasattr(type(model), "embed_query") else model.embed
    slugs, vectors = [], []
    for topic in TOPICS:
        if not topic.prototypes:
            continue
        embedded = np.array(list(embed_fn(list(topic.prototypes))), dtype=float)
        centroid = embedded.mean(axis=0)
        norm = np.linalg.norm(centroid)
        if norm == 0:
            continue
        slugs.append(topic.slug)
        vectors.append(centroid / norm)

    _prototype_matrix = np.vstack(vectors) if vectors else None
    _prototype_slugs = slugs
    logger.info("Built topic prototypes for %d topics.", len(slugs))
    return _prototype_matrix, _prototype_slugs


def get_prototypes():
    global _prototype_matrix
    if _prototype_matrix is None:
        return _build_prototypes()
    return _prototype_matrix, _prototype_slugs


def score_topics(embedding) -> list[tuple[str, float]]:
    """
    Score an article embedding against every topic prototype.

    Returns (slug, similarity) sorted best-first. Empty when embeddings are
    unavailable.
    """
    if embedding is None:
        return []

    import numpy as np

    matrix, slugs = get_prototypes()
    if matrix is None:
        return []

    vector = np.asarray(embedding, dtype=float)
    norm = np.linalg.norm(vector)
    if norm == 0:
        return []

    from core.embeddings import calibrate_cosine

    similarities = matrix @ (vector / norm)
    ranked = sorted(
        ((slug, calibrate_cosine(float(score))) for slug, score in zip(slugs, similarities, strict=True)),
        key=lambda pair: -pair[1],
    )
    return ranked


def distinctiveness(ranked: list[tuple[str, float]]) -> float:
    """
    How far the best topic stands out from the rest.

    This, not the raw similarity, is what distinguishes text about a subject
    from filler — see the measurements above TOPIC_DISTINCTIVENESS_MIN.
    """
    if len(ranked) < 2:
        return 0.0
    rest = [score for _slug, score in ranked[1:]]
    return ranked[0][1] - (sum(rest) / len(rest))


def classify(
    embedding,
    threshold: float = TOPIC_SCORE_FLOOR,
    min_distinctiveness: float = TOPIC_DISTINCTIVENESS_MIN,
) -> list[tuple[str, float]]:
    """
    Pick the topics for an article.

    Takes the best-scoring topic when it is distinctive enough to mean anything,
    then adds a second only when it is within SECONDARY_TOPIC_MARGIN of the
    first — genuinely cross-cutting stories get two tags, everything else gets
    one, and filler gets none.
    """
    ranked = score_topics(embedding)
    if not ranked or ranked[0][1] < threshold:
        return []
    if distinctiveness(ranked) < min_distinctiveness:
        return []

    chosen = [ranked[0]]
    for slug, score in ranked[1:MAX_TOPICS_PER_ARTICLE]:
        if (ranked[0][1] - score) <= SECONDARY_TOPIC_MARGIN:
            chosen.append((slug, score))
    return chosen


# ---------------------------------------------------------------------------
# Editorial signal
# ---------------------------------------------------------------------------

#: Broad geographic containers used by newsrooms to file non-domestic coverage.
#: An election in Nigeria or a stock drop in Tokyo often arrives under /world/
#: or /africa/ — these name *where* a story happened, not its subject beat, so
#: they carry gentle container weights instead of crushing semantic evidence.
BROAD_GEO_TERMS: frozenset[str] = frozenset({
    "world", "international", "global", "foreign", "africa", "asia",
    "asia-pacific", "europe", "americas", "latin-america", "middle-east",
    "middleeast", "world-news", "worldnews",
})

#: Specific geopolitical section terms that genuinely name the World beat
#: (diplomacy, armed conflict, foreign policy) and keep full editorial weights.
SPECIFIC_WORLD_TERMS: frozenset[str] = frozenset({
    "diplomacy", "conflict", "war", "geopolitics",
})

#: Section names publishers use, mapped to our topics. Matched as whole URL
#: path segments or whole tags, never as substrings: "/sport/" is a section,
#: "passport" is not. Deliberately absent: "news", "us-news", "uk-news", "local"
#: (domestic buckets, not beats), "security" (cyber or defence?), "life".
SECTION_TERMS: dict[str, str] = {
    **dict.fromkeys((*BROAD_GEO_TERMS, *SPECIFIC_WORLD_TERMS), "world"),
    **dict.fromkeys((
        "politics", "political", "election", "elections", "government",
        "policy", "congress", "parliament", "white-house", "us-politics",
        "uk-politics", "politics-news", "campaign",
    ), "politics"),
    **dict.fromkeys((
        "business", "economy", "economics", "markets", "market", "finance",
        "money", "companies", "company", "industry", "banking", "investing",
        "personal-finance", "trade", "retail", "real-estate", "property",
        "business-news", "wealth", "startups", "work", "careers", "jobs",
    ), "business"),
    **dict.fromkeys((
        "technology", "tech", "ai", "artificial-intelligence", "gadgets",
        "cybersecurity", "internet", "digital", "apps", "software", "gaming",
        "games", "innovation", "tech-news", "mobile", "computing",
    ), "tech"),
    **dict.fromkeys((
        "science", "space", "research", "astronomy", "physics", "biology",
        "archaeology", "science-news",
    ), "science"),
    **dict.fromkeys((
        "climate", "environment", "climate-crisis", "climate-change", "energy",
        "weather", "sustainability", "green", "planet",
    ), "climate"),
    **dict.fromkeys((
        "health", "wellness", "medicine", "medical", "healthcare",
        "coronavirus", "covid", "wellbeing", "well-being", "mental-health",
        "nutrition", "fitness", "health-news",
    ), "health"),
    **dict.fromkeys((
        "culture", "entertainment", "arts", "art", "music", "film", "films",
        "movies", "tv", "television", "books", "lifestyle", "celebrity",
        "style", "fashion", "showbiz", "nollywood", "bollywood", "theatre",
        "food", "travel", "arts-and-culture", "tv-and-radio",
    ), "culture"),
    **dict.fromkeys((
        "sport", "sports", "football", "soccer", "cricket", "tennis", "nba",
        "nfl", "f1", "formula1", "formula-1", "rugby", "rugby-union", "golf",
        "boxing", "athletics", "olympics", "premier-league", "basketball",
        "baseball", "cycling", "motorsport", "mma", "sport-news",
    ), "sports"),
}

#: Single-beat publishers and Tier-0 primary institutions, by publisher_domain.
#: A prior, not a verdict: weaker than a specific section or strong text signal,
#: so The Verge's film review or sports item still lands in its true beat.
DOMAIN_BEATS: dict[str, str] = {
    # Tech & AI specialists / primary research labs
    "techcrunch.com": "tech",
    "theverge.com": "tech",
    "wired.com": "tech",
    "arstechnica.com": "tech",
    "technologyreview.com": "tech",
    "techcabal.com": "tech",
    "restofworld.org": "tech",
    "404media.co": "tech",
    "openai.com": "tech",
    "anthropic.com": "tech",
    "deepmind.google": "tech",
    "huggingface.co": "tech",
    "nvidia.com": "tech",
    "fb.com": "tech",
    "cloudflare.com": "tech",
    # Science specialists & space agencies
    "nature.com": "science",
    "newscientist.com": "science",
    "phys.org": "science",
    "sciencedaily.com": "science",
    "science.org": "science",
    "nasa.gov": "science",
    "esa.int": "science",
    # Climate specialists
    "insideclimatenews.org": "climate",
    # Health primary institutions & specialists
    "who.int": "health",
    "fda.gov": "health",
    "statnews.com": "health",
    # Central banks, financial regulators & markets
    "federalreserve.gov": "business",
    "sec.gov": "business",
    "ecb.europa.eu": "business",
    # Legacy fallback for pre-v7 ECB rows stored before explicit ecb.europa.eu split
    "europa.eu": "business",
    "bankofengland.co.uk": "business",
    "boj.or.jp": "business",
    "bis.org": "business",
    "wto.org": "business",
    "ft.com": "business",
    "nairametrics.com": "business",
    # Politics, investigative & government
    "politico.com": "politics",
    "propublica.org": "politics",
    "gov.uk": "politics",
    "ec.europa.eu": "politics",
}

# Evidence weights. Semantic evidence is scaled so 1.0 is the old
# distinctiveness gate, capped at SEMANTIC_EVIDENCE_CAP so a strong text match
# cleanly outvotes a broad /world/ wrapper (0.45–0.75) while a specific URL
# section (/sport/, /business/ = 2.0) remains a strong editorial anchor.
HINT_WEIGHTS = {
    "article_section": 2.0,
    "tag": 1.5,
    "feed_section": 1.2,
    "beat": 1.0,
}
BROAD_GEO_WEIGHTS = {
    "article_section": 0.75,
    "tag": 0.65,
    "feed_section": 0.45,
}
SEMANTIC_EVIDENCE_CAP = 2.1
TITLE_HINT_WEIGHT = 0.55
TITLE_HINT_CAP = 0.85

TOPIC_EVIDENCE_MIN = 1.0
#: A second topic is kept when it reaches this share of the first.
SECONDARY_TOPIC_SHARE = 0.72
#: Minimum score for "world" to appear as a secondary tag beneath a subject beat.
WORLD_SECONDARY_MIN = 1.35
SUBJECT_BEATS: frozenset[str] = frozenset({
    "politics", "business", "tech", "science", "climate", "health", "culture", "sports",
})

_SEGMENT_SPLIT = re.compile(r"[-_]")
_FEED_SUFFIX = re.compile(r"\.(xml|rss|cms|atom|php|html?)$", re.IGNORECASE)

# Bounded headline-only precision anchors. Never run over full body text and
# capped at +0.85 (< TOPIC_EVIDENCE_MIN) so lexical cues disambiguate close
# cases and outvote broad /world/ wrappers without ever tagging filler alone.
# Short/ambiguous acronyms (WHO, AI, ESA, MP/MPs, PDP, APC) are matched
# case-sensitively so ordinary English words like "who" never misfire.
TITLE_HINT_PATTERNS: dict[str, tuple[re.Pattern[str], ...]] = {
    "politics": (
        re.compile(
            r"\b(election|elections|electoral|senate|senators?|senatorial|parliament|"
            r"congress|congressional|prime ministers?|president|governors?|cabinet|"
            r"bipartisan|ballots?|referendums?|labour party|conservative party|"
            r"democrats?|republicans?|legislation|parliamentary|impeach(?:ment|ed)?|"
            r"coalition|white house|downing street|opposition party|party primary|"
            r"by-election)\b",
            re.IGNORECASE,
        ),
        re.compile(r"\b(MPs?|PDP|APC)\b"),
    ),
    "world": (
        re.compile(
            r"\b(ceasefire|airstrikes?|missiles?|nato|un security council|"
            r"united nations|foreign ministry|diplomacy|diplomatic|envoys?|"
            r"ambassadors?|sanctions|refugees?|humanitarian aid|peace talks|"
            r"cross-border|territorial|warships?|troops|military strikes?|"
            r"invasion|sovereignty|g7|g20)\b",
            re.IGNORECASE,
        ),
    ),
    "business": (
        re.compile(
            r"\b(stock market|stocks?|sensex|nifty|nasdaq|dow jones|s&p 500|ftse|"
            r"wall street|central bank|federal reserve|ecb|interest rates?|inflation|"
            r"recession|gdp|ipos?|earnings|quarterly results|mergers?|acquisitions?|"
            r"shareholders?|tariffs?|oil prices?|crypto|bitcoin|rupee|naira|dollar|"
            r"euro(?!\s*20\d\d)|bank of england|sec charges|stock picks?|revenue|"
            r"profits?|valuation)\b",
            re.IGNORECASE,
        ),
    ),
    "tech": (
        re.compile(
            r"\b(artificial intelligence|llms?|openai|anthropic|claude|chatgpt|"
            r"deepmind|nvidia|semiconductors?|microchips?|chips?|5g|6g|"
            r"cybersecurity|cyberattacks?|data leaks?|data breaches?|ransomware|"
            r"software|smartphones?|iphones?|android|robotics?|robots?|startups?|"
            r"silicon valley|cloud computing|quantum computing|spacex|starlink)\b",
            re.IGNORECASE,
        ),
        re.compile(r"\b(?:AI|A\.I\.)\b"),
    ),
    "science": (
        re.compile(
            r"\b(astronomers?|exoplanets?|telescopes?|nasa|spacecraft|"
            r"galax(?:y|ies)|black holes?|nanoparticles?|peer-reviewed|"
            r"laborator(?:y|ies)|fossils?|fossil(?:ized|ised)|archaeolog\w*|"
            r"palaeontolog\w*|paleontolog\w*|dna|genomes?|quantum physics|"
            r"particle physics|species discovered|asteroids?|mars rover|"
            r"binary star|cluster in perseus)\b",
            re.IGNORECASE,
        ),
        re.compile(r"\bESA\b"),
    ),
    "climate": (
        re.compile(
            r"\b(climate change|global warming|carbon emissions?|net zero|"
            r"renewable energy|solar power|wind power|heatwaves?|wildfires?|"
            r"floods?|flooding|droughts?|water restrictions?|cloud seeding|aqi|"
            r"air quality|deforestation|biodiversity|conservation|glaciers?|"
            r"sea level|extreme weather|fossil fuels?|ev transition|"
            r"battery overcapacity)\b",
            re.IGNORECASE,
        ),
    ),
    "health": (
        re.compile(
            r"\b(hospitals?|nhs|fda|cdc|vaccines?|clinical trials?|heart attacks?|"
            r"cardiac arrest|cancer|diabetes|pandemic|epidemic|outbreaks?|"
            r"virus(?:es)?|mental health|doctors?|surgeons?|patients?|"
            r"public health|medical|pharmaceuticals?|overdoses?|drug cocktail|"
            r"symptoms|health agency|health ministry)\b",
            re.IGNORECASE,
        ),
        re.compile(r"\bWHO\b"),
    ),
    "culture": (
        re.compile(
            r"\b(films?|movies?|cinema|box office|netflix|disney|hollywood|"
            r"bollywood|nollywood|actors?|actress(?:es)?|albums?|concerts?|"
            r"grammys?|oscars?|emmys?|awards? 20\d\d|books?|novels?|literary|"
            r"publishing|museums?|exhibitions?|theatre|theater|anime|demon slayer|"
            r"tv series|streaming series|soundtracks?)\b",
            re.IGNORECASE,
        ),
        re.compile(
            r"(?<!fbi\s)(?<!cia\s)(?<!managing\s)(?<!executive\s)(?<!board of\s)"
            r"(?<!chief\s)(?<!agency\s)(?<!bank\s)(?<!finance\s)(?<!health\s)"
            r"(?<!policy\s)(?<!communications\s)"
            r"\bdirectors?\b(?!-general\b|\s+general\b)",
            re.IGNORECASE,
        ),
    ),
    "sports": (
        re.compile(
            r"\b(premier league|champions league|fifa|uefa|nba|nfl|ipl|test match|"
            r"cricket|wickets?|football|soccer|tennis|wimbledon|olympics|"
            r"asian games|world cup|formula 1|f1|rugby|golf|boxing|mma|wwe|"
            r"arsenal|man utd|manchester united|liverpool|chelsea|strikers?|"
            r"goalkeepers?|transfer window|hat-trick|grand slam|world rapid|"
            r"trail runner|medallists?|medalists?|mcg test)\b",
            re.IGNORECASE,
        ),
    ),
}


def title_hints(title: str) -> dict[str, float]:
    """
    Bounded headline-only lexical disambiguator returning {topic: weight}.

    Matches high-precision beat anchors over the article title only (never full
    body text), capped at +0.85 per topic so lexical hits reinforce real beats
    without ever crossing TOPIC_EVIDENCE_MIN on their own.
    """
    if not title or not title.strip():
        return {}
    hints: dict[str, float] = {}
    for slug, patterns in TITLE_HINT_PATTERNS.items():
        matched: set[str] = set()
        for pattern in patterns:
            for match in pattern.finditer(title):
                matched.add(match.group(0).lower())
        if matched:
            hints[slug] = round(min(TITLE_HINT_CAP, TITLE_HINT_WEIGHT * len(matched)), 3)
    return hints


def _term_matches(segment: str, allow_parts: bool) -> list[tuple[str, bool]]:
    """(topic_slug, is_broad_geo) pairs named by one path segment or tag."""
    token = segment.strip().lower().replace(" ", "-").replace("&", "and")
    if not token or token.isdigit():
        return []
    if token in SECTION_TERMS:
        return [(SECTION_TERMS[token], token in BROAD_GEO_TERMS)]
    if not allow_parts:
        return []
    parts = [p for p in _SEGMENT_SPLIT.split(token) if p]
    # A long hyphenated segment is a slug, and slugs are prose.
    if len(parts) > 3:
        return []
    return [
        (SECTION_TERMS[p], p in BROAD_GEO_TERMS)
        for p in parts
        if p in SECTION_TERMS
    ]


def _path_matches(url: str, include_last: bool) -> list[tuple[str, bool]]:
    try:
        path = urlparse(url or "").path
    except ValueError:
        return []
    segments = [s for s in path.split("/") if s]
    if not include_last:
        # The last segment of an article URL is its slug: prose, not a section.
        segments = segments[:-1]
    found: list[tuple[str, bool]] = []
    for segment in segments[:4]:
        found.extend(_term_matches(_FEED_SUFFIX.sub("", segment), allow_parts=True))
    return found


def editorial_hints(
    article_url: str = "",
    feed_url: str = "",
    tags=(),
    publisher_domain: str = "",
) -> dict[str, float]:
    """
    Where the publisher filed this piece, as {topic: weight}.

    Strongest first: the article's own URL section (an editor's choice for
    this piece), its RSS categories, the section of the feed it arrived in,
    then the publisher's beat. Specific beat weights add across kinds, while
    broad geographic containers (/world/, /africa/, /world/rss) take their
    strongest container weight (0.45–0.75) rather than stacking to crush
    subject-beat semantic evidence.
    """
    hints: dict[str, float] = {}
    broad_geo_best = 0.0

    def add_matches(matches: list[tuple[str, bool]], kind: str) -> None:
        nonlocal broad_geo_best
        specific_slugs: set[str] = set()
        saw_broad_geo = False
        for slug, is_broad_geo in matches:
            if is_broad_geo:
                saw_broad_geo = True
            else:
                specific_slugs.add(slug)
        for slug in specific_slugs:
            hints[slug] = hints.get(slug, 0.0) + HINT_WEIGHTS[kind]
        if saw_broad_geo and "world" not in specific_slugs:
            broad_geo_best = max(broad_geo_best, BROAD_GEO_WEIGHTS[kind])

    add_matches(_path_matches(article_url, include_last=False), "article_section")
    tag_matches: list[tuple[str, bool]] = []
    for tag in list(tags or ())[:8]:
        if isinstance(tag, str) and len(tag) <= 40:
            tag_matches.extend(_term_matches(tag, allow_parts=len(tag.split()) <= 3))
    add_matches(tag_matches, "tag")
    add_matches(_path_matches(feed_url, include_last=True), "feed_section")
    if broad_geo_best > 0.0:
        hints["world"] = hints.get("world", 0.0) + broad_geo_best
    beat = DOMAIN_BEATS.get((publisher_domain or "").lower().removeprefix("www."))
    if beat:
        hints[beat] = hints.get(beat, 0.0) + HINT_WEIGHTS["beat"]
    return {slug: round(weight, 4) for slug, weight in hints.items()}


def topic_evidence(
    embedding,
    hints: dict[str, float] | None = None,
    title: str = "",
) -> dict[str, float]:
    """
    Combined evidence per topic: semantic lean, editorial hints, and optional
    bounded headline disambiguation.

    Semantic evidence for a topic is how far it stands above the mean across
    all topics, scaled so the old distinctiveness gate is 1.0, and capped at
    SEMANTIC_EVIDENCE_CAP (2.1) so a strong semantic match cleanly outvotes a
    broad /world/ wrapper (0.45–0.75) while a specific article URL section
    (/sport/, /business/ = 2.0) remains a strong anchor. Filler, flat across
    every topic, contributes nothing.
    """
    evidence: dict[str, float] = {}
    ranked = score_topics(embedding) if embedding is not None else []
    if ranked and ranked[0][1] >= TOPIC_SCORE_FLOOR:
        mean = sum(score for _slug, score in ranked) / len(ranked)
        # top - mean(all) = (n-1)/n × (top - mean(rest)), so this divisor puts
        # the old gate (distinctiveness 0.055) at exactly 1.0.
        scale = TOPIC_DISTINCTIVENESS_MIN * (len(ranked) - 1) / len(ranked)
        for slug, score in ranked:
            value = (score - mean) / scale
            if value > 0:
                evidence[slug] = min(SEMANTIC_EVIDENCE_CAP, value)
    for slug, weight in (hints or {}).items():
        evidence[slug] = evidence.get(slug, 0.0) + weight
    if title:
        for slug, weight in title_hints(title).items():
            evidence[slug] = evidence.get(slug, 0.0) + weight
    return {slug: round(value, 3) for slug, value in evidence.items() if value >= 0.05}


def pick_topics(evidence: dict[str, float], minimum: float = TOPIC_EVIDENCE_MIN) -> list[str]:
    """
    Primary topic, plus a second only when it is nearly as strong.

    Applies a geo-secondary guard: when a specific subject beat is #1, "world"
    is only allowed as #2 if it meets both SECONDARY_TOPIC_SHARE and
    WORLD_SECONDARY_MIN (1.35), keeping broad /world/ or /africa/ wrappers from
    dual-tagging purely domestic beat stories.
    """
    ranked = sorted(evidence.items(), key=lambda kv: (-kv[1], kv[0]))
    if not ranked or ranked[0][1] < minimum:
        return []
    primary_slug, primary_value = ranked[0]
    chosen = [primary_slug]
    for slug, value in ranked[1:]:
        if len(chosen) >= MAX_TOPICS_PER_ARTICLE:
            break
        if value < minimum or value < primary_value * SECONDARY_TOPIC_SHARE:
            continue
        if primary_slug in SUBJECT_BEATS and slug == "world" and value < WORLD_SECONDARY_MIN:
            continue
        chosen.append(slug)
    return chosen


def story_topics(votes) -> list[str]:
    """
    A story's topics by consensus, one vote per publisher.

    `votes` is (publisher, evidence) per article. Each publisher contributes
    its strongest evidence per topic however many articles it filed, so a
    newsroom running six live-blog updates doesn't outvote five newsrooms
    with one piece each. The mean across publishers is then judged like a
    single article: primary first, a second only if nearly as strong.
    """
    per_publisher: dict[str, dict[str, float]] = {}
    for publisher, evidence in votes:
        best = per_publisher.setdefault(publisher, {})
        for slug, value in (evidence or {}).items():
            best[slug] = max(best.get(slug, 0.0), float(value))
    if not per_publisher:
        return []
    totals: dict[str, float] = {}
    for evidence in per_publisher.values():
        for slug, value in evidence.items():
            totals[slug] = totals.get(slug, 0.0) + value
    n = len(per_publisher)
    return pick_topics({slug: value / n for slug, value in totals.items()})


def topic_slugs(story) -> list[str]:
    """
    A story's topic slugs, primary first.

    Uses the prefetched `categories` when present. Many-to-many rows carry no
    order, so before primary_category existed the "main" topic a card showed
    was whichever row the database happened to return first.
    """
    cats = list(story.categories.all())
    primary = getattr(story, "primary_category_id", None)
    cats.sort(key=lambda c: (c.pk != primary, c.slug))
    return [c.slug for c in cats]
