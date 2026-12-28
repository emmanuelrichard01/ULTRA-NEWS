"""
ULTRA-NEWS V3 — Source Registry

Single source of truth for all news sources.
Imported by api.py (seed_db endpoint) for database seeding.

Sources are organized into tiers based on their role in the
clustering pipeline:

  Tier 1 (Wire Services):  Highest cross-outlet overlap. AP and Reuters
                           text gets syndicated everywhere — these are
                           the seeds that make clustering work.

  Tier 2 (Major Global):   High-volume general-interest outlets that
                           cover the same breaking events as wire services.
                           These are the sources most likely to produce
                           multi-source corroborated stories.

  Tier 3 (Specialist):     Tech, business, science, and domain-specific
                           outlets. Lower cross-outlet overlap but high
                           value within their domain.

  Tier 4 (Regional):       Regional outlets. Lower clustering probability
                           but important for geographic diversity.

Each source dict includes:
  - name:         Display name
  - url:          RSS feed URL
  - scraper_type: Parser type (currently only 'rss')
  - source_type:  'news' or 'primary' (gov/corporate)
  - tier:         1-4 (wire/major/specialist/regional)
  - region:       Geographic region for diversity tracking
"""

SOURCES = [
    # =========================================================================
    # TIER 1 — Wire Services (highest clustering overlap)
    #
    # Wire services are the backbone of global news. Their copy gets
    # syndicated to hundreds of outlets, making them the ideal "seed"
    # for story clustering. When Reuters reports something, 10 other
    # outlets will publish versions within hours.
    # =========================================================================
    # Reuters retired its public RSS endpoints (reutersagency.com/feed/ now
    # 404s) and the AP feed here ran through rsshub.app, a third-party proxy
    # that returns 403. Both were dead for the entire life of the registry while
    # reporting as healthy, which meant the two sources the clustering strategy
    # leans on hardest contributed nothing.
    #
    # Deliberately NOT replaced with Google News or similar aggregators: those
    # serve every outlet from one host, so `publisher_domain` would collapse to
    # news.google.com and unrelated outlets would appear to corroborate each
    # other. Where a feed must come from a different host than the newsroom,
    # `publisher_domain` is declared explicitly below.
    {
        "name": "AP News",
        "url": "https://feedx.net/rss/ap.xml",
        "publisher_domain": "apnews.com",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 1,
        "region": "global",
    },
    {
        "name": "CBS News",
        "url": "https://www.cbsnews.com/latest/rss/world",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 1,
        "region": "americas",
    },
    {
        "name": "NBC News",
        "url": "https://feeds.nbcnews.com/nbcnews/public/world",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 1,
        "region": "americas",
    },
    {
        # Previously mislabelled "AFP (France)" — France 24 is a public
        # international broadcaster that carries AFP wire copy, not AFP itself.
        "name": "France 24",
        "url": "https://www.france24.com/en/rss",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 1,
        "region": "europe",
    },

    # =========================================================================
    # TIER 2 — Major Global Outlets
    #
    # High-volume general-interest outlets. These cover the same breaking
    # events as wire services from different editorial angles. This tier
    # is critical for producing DEVELOPING (2 sources) and CORROBORATED
    # (3+ sources) stories.
    # =========================================================================
    {
        "name": "BBC News",
        "url": "https://feeds.bbci.co.uk/news/rss.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "europe",
    },
    {
        "name": "BBC World",
        "url": "https://feeds.bbci.co.uk/news/world/rss.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "europe",
    },
    {
        "name": "The Guardian",
        "url": "https://www.theguardian.com/world/rss",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "europe",
    },
    {
        "name": "Al Jazeera English",
        "url": "https://www.aljazeera.com/xml/rss/all.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "middle-east",
    },
    {
        "name": "NPR News",
        "url": "https://feeds.npr.org/1001/rss.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "americas",
    },
    # Legacy http://rss.cnn.com/rss/edition.rss removed: CNN stopped actively
    # maintaining it and the feed repeatedly served stale 2023 404 URLs.
    {
        "name": "ABC News",
        "url": "https://abcnews.go.com/abcnews/topstories",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "americas",
    },
    {
        "name": "DW News",
        "url": "https://rss.dw.com/rdf/rss-en-all",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "europe",
    },
    {
        "name": "Sky News",
        "url": "https://feeds.skynews.com/feeds/rss/world.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "europe",
    },
    {
        "name": "NYT World",
        "url": "https://rss.nytimes.com/services/xml/rss/nyt/World.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "americas",
        "skip_deep_fetch": True,
    },
    {
        "name": "NYT Homepage",
        "url": "https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "americas",
        "skip_deep_fetch": True,
    },
    {
        "name": "Washington Post World",
        "url": "https://feeds.washingtonpost.com/rss/world",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "americas",
        "skip_deep_fetch": True,
    },
    {
        "name": "The Globe and Mail",
        "url": "https://www.theglobeandmail.com/arc/outboundfeeds/rss/category/world/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "americas",
    },
    {
        "name": "India Today",
        "url": "https://www.indiatoday.in/rss/home",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "asia",
    },
    {
        "name": "South China Morning Post",
        "url": "https://www.scmp.com/rss/91/feed",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "asia",
    },
    {
        "name": "The Japan Times",
        "url": "https://www.japantimes.co.jp/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "asia",
    },

    # =========================================================================
    # TIER 3 — Specialist (Tech, Business, Science)
    #
    # Domain-specific outlets with deep coverage in their vertical.
    # Lower cross-outlet overlap but essential for category-filtered
    # feeds (Topics → Tech, Science, etc.).
    # =========================================================================
    {
        "name": "The Verge",
        "url": "https://www.theverge.com/rss/index.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
    },
    {
        "name": "TechCrunch",
        "url": "https://techcrunch.com/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
    },
    {
        "name": "TechCrunch AI",
        "url": "https://techcrunch.com/category/artificial-intelligence/feed/",
        "publisher_domain": "techcrunch.com",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
    },
    {
        "name": "The Verge AI",
        "url": "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml",
        "publisher_domain": "theverge.com",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
    },
    {
        "name": "Ars Technica",
        "url": "https://arstechnica.com/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
    },
    {
        "name": "Ars Technica AI",
        "url": "https://arstechnica.com/ai/feed/",
        "publisher_domain": "arstechnica.com",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
    },
    {
        "name": "Wired",
        "url": "https://www.wired.com/feed/rss",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
    },
    {
        "name": "WIRED AI",
        "url": "https://www.wired.com/feed/tag/ai/latest/rss",
        "publisher_domain": "wired.com",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
    },
    {
        "name": "The Guardian AI",
        "url": "https://www.theguardian.com/technology/artificialintelligenceai/rss",
        "publisher_domain": "theguardian.com",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "europe",
    },
    {
        "name": "NYT Technology",
        "url": "https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
        "skip_deep_fetch": True,
    },
    {
        "name": "The Economist",
        "url": "https://www.economist.com/international/rss.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "europe",
        "skip_deep_fetch": True,
    },
    {
        # nature.com/nature.rss persistently returns HTTP 503 to automated
        # clients; replaced with New Scientist (verified HTTP 200).
        "name": "New Scientist",
        "url": "https://www.newscientist.com/feed/home/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "europe",
    },
    {
        "name": "MIT Technology Review",
        "url": "https://www.technologyreview.com/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
    },
    {
        "name": "Science Daily",
        "url": "https://www.sciencedaily.com/rss/all.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
    },
    {
        "name": "Phys.org",
        "url": "https://phys.org/rss-feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "global",
    },

    # =========================================================================
    # TIER 4 — Regional (African / Emerging Markets & Asia-Pacific)
    #
    # Regional outlets. Lower clustering probability with global sources
    # but important for geographic diversity and local coverage.
    # Permanently broken feeds (AllAfrica RDF, CBN RSS, SEC Nigeria)
    # have been removed.
    # =========================================================================
    {
        "name": "Premium Times",
        "url": "https://premiumtimesng.com/feed",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "africa",
    },
    {
        "name": "Punch",
        "url": "https://rss.punchng.com/v1/category/latest_news",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "africa",
    },
    {
        "name": "TechCabal",
        "url": "https://techcabal.com/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "africa",
    },
    # feeds.news24.com no longer resolves; replaced with African/Asian outlets
    # that were verified reachable via `manage.py validate_sources`.
    {
        "name": "Vanguard Nigeria",
        "url": "https://www.vanguardngr.com/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "africa",
        "skip_deep_fetch": True,
    },
    {
        "name": "Daily Trust",
        "url": "https://dailytrust.com/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "africa",
    },
    # theeastafrican.co.ke returns 403 to automated clients. Replaced with
    # verified-reachable regional outlets that widen geographic diversity.
    {
        "name": "The Straits Times",
        "url": "https://www.straitstimes.com/news/world/rss.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "asia",
    },
    {
        "name": "Times of India",
        "url": "https://timesofindia.indiatimes.com/rssfeedstopstories.cms",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "asia",
    },
    {
        "name": "ABC News (Australia)",
        "url": "https://www.abc.net.au/news/feed/51120/rss.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "oceania",
    },
    {
        "name": "Le Monde English",
        "url": "https://www.lemonde.fr/en/rss/une.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "europe",
        "skip_deep_fetch": True,
    },
    {
        "name": "Politico",
        "url": "https://rss.politico.com/politics-news.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
    },
    {
        "name": "Axios",
        "url": "https://api.axios.com/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
    },

    # =========================================================================
    # TIER 0 — Official Primary Sources (Central Banks, Regulators, Gov, IGO)
    #
    # Grounding documents from the institutions themselves, so synthesis can
    # compare press reporting against primary statements (`primary_alignment`).
    # Previously the schema supported `source_type="primary"` while 0 of 41
    # registry entries used it.
    # =========================================================================
    {
        "name": "Federal Reserve",
        "url": "https://www.federalreserve.gov/feeds/press_all.xml",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "americas",
    },
    {
        "name": "US SEC",
        "url": "https://www.sec.gov/news/pressreleases.rss",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "americas",
    },
    {
        "name": "European Central Bank",
        "url": "https://www.ecb.europa.eu/rss/press.html",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "europe",
    },
    {
        "name": "Bank of England",
        "url": "https://www.bankofengland.co.uk/rss/news",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "europe",
    },
    {
        "name": "UK Government",
        "url": "https://www.gov.uk/search/news-and-communications.atom",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "europe",
    },
    {
        # *.un.org returns HTTP 404 to GitHub Actions runner IP ranges; BIS is
        # the global central banks' institution (Tier-0 primary, verified 200 OK).
        "name": "Bank for International Settlements",
        "url": "https://www.bis.org/doclist/all_pressrels.rss",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "global",
    },
    {
        "name": "WHO News",
        "url": "https://www.who.int/rss-feeds/news-english.xml",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "global",
    },
    {
        "name": "Google DeepMind",
        "url": "https://deepmind.google/blog/rss.xml",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "global",
    },
    {
        "name": "Hugging Face Blog",
        "url": "https://huggingface.co/blog/feed.xml",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "global",
    },
    {
        "name": "OpenAI News",
        "url": "https://openai.com/news/rss.xml",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "americas",
    },
    {
        # Anthropic does not publish a native XML feed at anthropic.com/news;
        # Olshansk/rss-feeds mirrors anthropic.com/news cleanly. Declaring
        # `publisher_domain: "anthropic.com"` keeps corroboration attribution
        # on Anthropic rather than githubusercontent.com.
        "name": "Anthropic News",
        "url": "https://raw.githubusercontent.com/Olshansk/rss-feeds/main/feeds/feed_anthropic_news.xml",
        "publisher_domain": "anthropic.com",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "americas",
    },
]

# =========================================================================
# Registry Helpers
# =========================================================================

def get_sources_by_tier(tier: int) -> list:
    """Return sources filtered by tier number (0-4)."""
    return [s for s in SOURCES if s.get("tier") == tier]

def get_sources_by_region(region: str) -> list:
    """Return sources filtered by region."""
    return [s for s in SOURCES if s.get("region") == region]

TIER_LABELS = {
    0: "Primary Sources",
    1: "Wire Services",
    2: "Major Global",
    3: "Specialist",
    4: "Regional",
}

REGION_LABELS = {
    "global": "Global",
    "americas": "Americas",
    "europe": "Europe",
    "africa": "Africa",
    "asia": "Asia",
    "middle-east": "Middle East",
    "oceania": "Oceania",
}

# Verified editorial identity metadata keyed by registrable publisher domain.
# Used by `seeding.py` and `get_source_profile` so ownership, headquarters,
# language, and editorial role are explicit without duplicating strings across
# multi-feed publishers (e.g. BBC News / BBC World, NYT World / Homepage / Tech).
SOURCE_METADATA_BY_DOMAIN: dict[str, dict[str, str]] = {
    "apnews.com": {"country": "US", "language": "en", "parent_organization": "The Associated Press", "source_role": "wire_service"},
    "cbsnews.com": {"country": "US", "language": "en", "parent_organization": "Paramount Global", "source_role": "major_newsroom"},
    "nbcnews.com": {"country": "US", "language": "en", "parent_organization": "NBCUniversal", "source_role": "major_newsroom"},
    "france24.com": {"country": "FR", "language": "en", "parent_organization": "France Médias Monde", "source_role": "major_newsroom"},
    "bbci.co.uk": {"country": "GB", "language": "en", "parent_organization": "BBC", "source_role": "major_newsroom"},
    "bbc.co.uk": {"country": "GB", "language": "en", "parent_organization": "BBC", "source_role": "major_newsroom"},
    "theguardian.com": {"country": "GB", "language": "en", "parent_organization": "Guardian Media Group (Scott Trust)", "source_role": "major_newsroom"},
    "aljazeera.com": {"country": "QA", "language": "en", "parent_organization": "Al Jazeera Media Network", "source_role": "major_newsroom"},
    "npr.org": {"country": "US", "language": "en", "parent_organization": "National Public Radio", "source_role": "major_newsroom"},
    "go.com": {"country": "US", "language": "en", "parent_organization": "The Walt Disney Company (ABC News)", "source_role": "major_newsroom"},
    "dw.com": {"country": "DE", "language": "en", "parent_organization": "Deutsche Welle", "source_role": "major_newsroom"},
    "skynews.com": {"country": "GB", "language": "en", "parent_organization": "Sky Group (Comcast)", "source_role": "major_newsroom"},
    "nytimes.com": {"country": "US", "language": "en", "parent_organization": "The New York Times Company", "source_role": "major_newsroom"},
    "washingtonpost.com": {"country": "US", "language": "en", "parent_organization": "Nash Holdings", "source_role": "major_newsroom"},
    "theglobeandmail.com": {"country": "CA", "language": "en", "parent_organization": "The Woodbridge Company", "source_role": "major_newsroom"},
    "indiatoday.in": {"country": "IN", "language": "en", "parent_organization": "Living Media India", "source_role": "regional_newsroom"},
    "scmp.com": {"country": "HK", "language": "en", "parent_organization": "Alibaba Group", "source_role": "regional_newsroom"},
    "japantimes.co.jp": {"country": "JP", "language": "en", "parent_organization": "News2u Holdings", "source_role": "regional_newsroom"},
    "theverge.com": {"country": "US", "language": "en", "parent_organization": "Vox Media", "source_role": "specialist"},
    "techcrunch.com": {"country": "US", "language": "en", "parent_organization": "Regent", "source_role": "specialist"},
    "arstechnica.com": {"country": "US", "language": "en", "parent_organization": "Condé Nast", "source_role": "specialist"},
    "wired.com": {"country": "US", "language": "en", "parent_organization": "Condé Nast", "source_role": "specialist"},
    "economist.com": {"country": "GB", "language": "en", "parent_organization": "The Economist Group", "source_role": "specialist"},
    "newscientist.com": {"country": "GB", "language": "en", "parent_organization": "DMG Media", "source_role": "specialist"},
    "technologyreview.com": {"country": "US", "language": "en", "parent_organization": "Massachusetts Institute of Technology", "source_role": "specialist"},
    "sciencedaily.com": {"country": "US", "language": "en", "parent_organization": "ScienceDaily LLC", "source_role": "specialist"},
    "phys.org": {"country": "GB", "language": "en", "parent_organization": "Science X Network", "source_role": "specialist"},
    "premiumtimesng.com": {"country": "NG", "language": "en", "parent_organization": "Premium Times Services Limited", "source_role": "regional_newsroom"},
    "punchng.com": {"country": "NG", "language": "en", "parent_organization": "Punch Nigeria Limited", "source_role": "regional_newsroom"},
    "techcabal.com": {"country": "NG", "language": "en", "parent_organization": "Big Cabal Media", "source_role": "specialist"},
    "vanguardngr.com": {"country": "NG", "language": "en", "parent_organization": "Vanguard Media Limited", "source_role": "regional_newsroom"},
    "dailytrust.com": {"country": "NG", "language": "en", "parent_organization": "Media Trust Group", "source_role": "regional_newsroom"},
    "straitstimes.com": {"country": "SG", "language": "en", "parent_organization": "SPH Media Trust", "source_role": "regional_newsroom"},
    "indiatimes.com": {"country": "IN", "language": "en", "parent_organization": "The Times Group (BCCL)", "source_role": "regional_newsroom"},
    "abc.net.au": {"country": "AU", "language": "en", "parent_organization": "Australian Broadcasting Corporation", "source_role": "regional_newsroom"},
    "lemonde.fr": {"country": "FR", "language": "en", "parent_organization": "Groupe Le Monde", "source_role": "major_newsroom"},
    "politico.com": {"country": "US", "language": "en", "parent_organization": "Axel Springer SE", "source_role": "specialist"},
    "axios.com": {"country": "US", "language": "en", "parent_organization": "Cox Enterprises", "source_role": "specialist"},
    "federalreserve.gov": {"country": "US", "language": "en", "parent_organization": "Board of Governors of the Federal Reserve System", "source_role": "primary_institution"},
    "sec.gov": {"country": "US", "language": "en", "parent_organization": "U.S. Securities and Exchange Commission", "source_role": "primary_institution"},
    "europa.eu": {"country": "EU", "language": "en", "parent_organization": "European Central Bank", "source_role": "primary_institution"},
    "bankofengland.co.uk": {"country": "GB", "language": "en", "parent_organization": "Bank of England", "source_role": "primary_institution"},
    "gov.uk": {"country": "GB", "language": "en", "parent_organization": "Government of the United Kingdom", "source_role": "primary_institution"},
    "bis.org": {"country": "CH", "language": "en", "parent_organization": "Bank for International Settlements", "source_role": "primary_institution"},
    "who.int": {"country": "CH", "language": "en", "parent_organization": "World Health Organization", "source_role": "primary_institution"},
    "deepmind.google": {"country": "GB", "language": "en", "parent_organization": "Alphabet Inc. (Google DeepMind)", "source_role": "primary_institution"},
    "huggingface.co": {"country": "US", "language": "en", "parent_organization": "Hugging Face Inc.", "source_role": "primary_institution"},
    "openai.com": {"country": "US", "language": "en", "parent_organization": "OpenAI", "source_role": "primary_institution"},
    "anthropic.com": {"country": "US", "language": "en", "parent_organization": "Anthropic PBC", "source_role": "primary_institution"},
}


def get_source_metadata(publisher_domain: str, entry: dict | None = None) -> dict[str, str]:
    """Resolve region, country, language, parent_organization, and source_role."""
    domain = (publisher_domain or "").lower().strip()
    meta = dict(SOURCE_METADATA_BY_DOMAIN.get(domain, {}))
    tier = (entry or {}).get("tier")
    default_role = {
        0: "primary_institution",
        1: "wire_service",
        2: "major_newsroom",
        3: "specialist",
        4: "regional_newsroom",
    }.get(tier, "primary_institution" if (entry or {}).get("source_type") == "primary" else "major_newsroom")
    return {
        "region": (entry or {}).get("region") or meta.get("region") or "global",
        "country": (entry or {}).get("country") or meta.get("country") or "",
        "language": (entry or {}).get("language") or meta.get("language") or "en",
        "parent_organization": (entry or {}).get("parent_organization") or meta.get("parent_organization") or "",
        "source_role": (entry or {}).get("source_role") or meta.get("source_role") or default_role,
    }

