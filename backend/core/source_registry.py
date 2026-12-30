"""
ULTRA-NEWS V7 — Source Registry

Single source of truth for all news and official primary sources.
Imported by `seeding.py` and `api.py` (seed_db endpoint) for database seeding.

Sources are organized into tiers based on their role in the
clustering and epistemic verification pipeline:

  Tier 0 (Primary Sources): Official institutions (central banks, regulators,
                            governments, IGOs, space agencies, AI labs).
                            Provides grounding documents so synthesis can
                            compare press reporting against primary statements
                            (`primary_alignment`).

  Tier 1 (Wire Services):   Highest cross-outlet overlap. AP, Reuters, UPI,
                            Yonhap, and Anadolu copy gets syndicated globally —
                            these are the seeds that make clustering work.

  Tier 2 (Major Global):    High-volume general-interest outlets that
                            cover the same breaking events as wire services.
                            These are the sources most likely to produce
                            multi-source corroborated stories.

  Tier 3 (Specialist):      Tech, business, science, health, climate, and
                            investigative outlets. Lower cross-outlet overlap
                            but high value within their domain.

  Tier 4 (Regional):        Regional outlets across Africa, MENA, Latin
                            America, Europe, Asia, and Oceania. Essential for
                            geographic diversity and regional corroboration.

Each source dict includes:
  - name:             Display name
  - url:              RSS/Atom feed URL
  - scraper_type:     Parser type (currently only 'rss')
  - source_type:      'news' or 'primary' (gov/IGO/corporate)
  - tier:             0-4 (primary/wire/major/specialist/regional)
  - region:           Geographic region for diversity tracking
  - category:         Primary editorial topic slug from `core.topics.TOPICS`
  - publisher_domain: Optional explicit domain when feed host != newsroom
                      or when PSL/shared-domain disambiguation is required
  - skip_deep_fetch:  Optional bool for WAF/paywall publishers where clean
                      RSS summaries should be kept without article-page fetch
"""

SOURCES = [
    # =========================================================================
    # TIER 1 — Wire Services (highest clustering overlap)
    #
    # Wire services are the backbone of global news. Their copy gets
    # syndicated to hundreds of outlets, making them the ideal "seed"
    # for story clustering. When Reuters or AP reports something, 10 other
    # outlets will publish versions within hours.
    #
    # Deliberately NOT replaced with Google News or similar aggregators: those
    # serve every outlet from one host, so `publisher_domain` would collapse to
    # news.google.com and unrelated outlets would appear to corroborate each
    # other. Where a single-publisher mirror must be used (AP News, Reuters),
    # `publisher_domain` is declared explicitly below.
    # =========================================================================
    {
        # Replaces frozen feedx.net/rss/ap.xml (stalled Sep 2026); mirror emits
        # canonical apnews.com article links.
        "name": "AP News",
        "url": "https://feed.quanwenrss.com/feed/apnews-latest.xml",
        "publisher_domain": "apnews.com",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 1,
        "region": "global",
        "category": "world",
        "skip_deep_fetch": True,
    },
    {
        # Reuters retired public reutersagency.com RSS; mirror emits canonical
        # reuters.com links and `publisher_domain` pins attribution to Reuters.
        "name": "Reuters",
        "url": "https://feed.quanwenrss.com/feed/reuters-latest.xml",
        "publisher_domain": "reuters.com",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 1,
        "region": "global",
        "category": "world",
        "skip_deep_fetch": True,
    },
    {
        "name": "UPI World News",
        "url": "https://rss.upi.com/news/tn_int.rss",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 1,
        "region": "global",
        "category": "world",
        "skip_deep_fetch": True,
    },
    {
        "name": "Yonhap News Agency",
        "url": "https://en.yna.co.kr/RSS/news.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 1,
        "region": "asia",
        "category": "world",
    },
    {
        "name": "Anadolu Agency",
        "url": "https://www.aa.com.tr/en/rss/default?cat=live",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 1,
        "region": "middle-east",
        "category": "world",
        "skip_deep_fetch": True,
    },
    {
        "name": "CBS News",
        "url": "https://www.cbsnews.com/latest/rss/world",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 1,
        "region": "americas",
        "category": "world",
    },
    {
        "name": "NBC News",
        "url": "https://feeds.nbcnews.com/nbcnews/public/world",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 1,
        "region": "americas",
        "category": "world",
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
        "category": "world",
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
        "category": "world",
    },
    {
        "name": "BBC World",
        "url": "https://feeds.bbci.co.uk/news/world/rss.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "europe",
        "category": "world",
    },
    {
        "name": "The Guardian",
        "url": "https://www.theguardian.com/world/rss",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "europe",
        "category": "world",
    },
    {
        "name": "Al Jazeera English",
        "url": "https://www.aljazeera.com/xml/rss/all.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "middle-east",
        "category": "world",
    },
    {
        "name": "NPR News",
        "url": "https://feeds.npr.org/1001/rss.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "americas",
        "category": "world",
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
        "category": "world",
    },
    {
        "name": "DW News",
        "url": "https://rss.dw.com/rdf/rss-en-all",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "europe",
        "category": "world",
    },
    {
        "name": "Sky News",
        "url": "https://feeds.skynews.com/feeds/rss/world.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "europe",
        "category": "world",
    },
    {
        "name": "NYT World",
        "url": "https://rss.nytimes.com/services/xml/rss/nyt/World.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "americas",
        "category": "world",
        "skip_deep_fetch": True,
    },
    {
        "name": "NYT Homepage",
        "url": "https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "americas",
        "category": "world",
        "skip_deep_fetch": True,
    },
    # Washington Post World (feeds.washingtonpost.com/rss/world) removed:
    # persistent ReadTimeout (>10s) burning 30s of retry budget every cycle.
    {
        "name": "The Globe and Mail",
        "url": "https://www.theglobeandmail.com/arc/outboundfeeds/rss/category/world/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "americas",
        "category": "world",
    },
    {
        "name": "India Today",
        "url": "https://www.indiatoday.in/rss/home",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "asia",
        "category": "world",
    },
    {
        "name": "South China Morning Post",
        "url": "https://www.scmp.com/rss/91/feed",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "asia",
        "category": "world",
    },
    {
        "name": "The Japan Times",
        "url": "https://www.japantimes.co.jp/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "asia",
        "category": "world",
    },
    {
        "name": "El País English",
        "url": "https://feeds.elpais.com/mrss-s/pages/ep/site/english.elpais.com/portada",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "europe",
        "category": "world",
    },
    {
        "name": "Euronews",
        "url": "https://www.euronews.com/rss",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "europe",
        "category": "world",
    },
    {
        "name": "Africanews",
        "url": "https://www.africanews.com/feed/rss",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "africa",
        "category": "world",
    },
    {
        "name": "The Hindu",
        "url": "https://www.thehindu.com/news/international/feeder/default.rss",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "asia",
        "category": "world",
    },
    {
        "name": "CNA (Singapore)",
        "url": "https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "asia",
        "category": "world",
    },
    {
        "name": "Sydney Morning Herald",
        "url": "https://www.smh.com.au/rss/world.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "oceania",
        "category": "world",
    },
    {
        "name": "Financial Times",
        "url": "https://www.ft.com/world?format=rss",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 2,
        "region": "europe",
        "category": "business",
        "skip_deep_fetch": True,
    },

    # =========================================================================
    # TIER 3 — Specialist (Tech, Business, Science, Health, Climate, Policy)
    #
    # Domain-specific outlets with deep coverage in their vertical.
    # Lower cross-outlet overlap but essential for category-filtered
    # feeds (Topics -> Tech, Science, Health, Climate, etc.).
    # =========================================================================
    {
        "name": "The Verge",
        "url": "https://www.theverge.com/rss/index.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
        "category": "tech",
    },
    {
        "name": "TechCrunch",
        "url": "https://techcrunch.com/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
        "category": "tech",
    },
    {
        "name": "TechCrunch AI",
        "url": "https://techcrunch.com/category/artificial-intelligence/feed/",
        "publisher_domain": "techcrunch.com",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
        "category": "tech",
    },
    {
        "name": "The Verge AI",
        "url": "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml",
        "publisher_domain": "theverge.com",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
        "category": "tech",
    },
    {
        "name": "Ars Technica",
        "url": "https://arstechnica.com/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
        "category": "tech",
    },
    {
        "name": "Ars Technica AI",
        "url": "https://arstechnica.com/ai/feed/",
        "publisher_domain": "arstechnica.com",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
        "category": "tech",
    },
    {
        "name": "Wired",
        "url": "https://www.wired.com/feed/rss",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
        "category": "tech",
    },
    {
        "name": "WIRED AI",
        "url": "https://www.wired.com/feed/tag/ai/latest/rss",
        "publisher_domain": "wired.com",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
        "category": "tech",
    },
    {
        "name": "The Guardian AI",
        "url": "https://www.theguardian.com/technology/artificialintelligenceai/rss",
        "publisher_domain": "theguardian.com",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "europe",
        "category": "tech",
    },
    {
        "name": "NYT Technology",
        "url": "https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
        "category": "tech",
        "skip_deep_fetch": True,
    },
    {
        "name": "The Economist",
        "url": "https://www.economist.com/international/rss.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "europe",
        "category": "business",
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
        "category": "science",
    },
    {
        "name": "MIT Technology Review",
        "url": "https://www.technologyreview.com/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
        "category": "tech",
    },
    {
        "name": "Science Daily",
        "url": "https://www.sciencedaily.com/rss/all.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
        "category": "science",
    },
    {
        "name": "Phys.org",
        "url": "https://phys.org/rss-feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "global",
        "category": "science",
    },
    {
        "name": "Le Monde English",
        "url": "https://www.lemonde.fr/en/rss/une.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "europe",
        "category": "world",
        "skip_deep_fetch": True,
    },
    {
        "name": "Politico",
        "url": "https://rss.politico.com/politics-news.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
        "category": "politics",
    },
    {
        "name": "Axios",
        "url": "https://api.axios.com/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
        "category": "politics",
    },
    {
        "name": "Nairametrics",
        "url": "https://nairametrics.com/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "africa",
        "category": "business",
    },
    {
        "name": "ProPublica",
        "url": "https://www.propublica.org/feeds/propublica/main",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
        "category": "politics",
    },
    {
        "name": "STAT News",
        "url": "https://www.statnews.com/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
        "category": "health",
    },
    {
        "name": "Rest of World",
        "url": "https://restofworld.org/feed/latest/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "global",
        "category": "tech",
    },
    {
        "name": "Semafor",
        "url": "https://www.semafor.com/rss.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "global",
        "category": "world",
    },
    {
        "name": "404 Media",
        "url": "https://www.404media.co/rss/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
        "category": "tech",
    },
    {
        "name": "Science (AAAS)",
        "url": "https://www.science.org/rss/news_current.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
        "category": "science",
        "skip_deep_fetch": True,
    },
    {
        "name": "Inside Climate News",
        "url": "https://insideclimatenews.org/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 3,
        "region": "americas",
        "category": "climate",
        "skip_deep_fetch": True,
    },

    # =========================================================================
    # TIER 4 — Regional (Africa, MENA, Latin America, Europe, Asia-Pacific)
    #
    # Regional outlets. Lower clustering probability with global sources
    # but important for geographic diversity and local corroboration.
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
        "category": "world",
    },
    {
        "name": "Punch",
        "url": "https://rss.punchng.com/v1/category/latest_news",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "africa",
        "category": "world",
    },
    {
        "name": "TechCabal",
        "url": "https://techcabal.com/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "africa",
        "category": "tech",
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
        "category": "world",
        "skip_deep_fetch": True,
    },
    {
        "name": "Daily Trust",
        "url": "https://dailytrust.com/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "africa",
        "category": "world",
    },
    {
        "name": "Daily Maverick",
        "url": "https://www.dailymaverick.co.za/dmrss/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "africa",
        "category": "world",
    },
    {
        "name": "The Africa Report",
        "url": "https://www.theafricareport.com/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "africa",
        "category": "world",
        "skip_deep_fetch": True,
    },
    {
        "name": "Channels Television",
        "url": "https://www.channelstv.com/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "africa",
        "category": "politics",
        "skip_deep_fetch": True,
    },
    {
        "name": "Capital FM Kenya",
        "url": "https://www.capitalfm.co.ke/news/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "africa",
        "category": "world",
        "skip_deep_fetch": True,
    },
    {
        "name": "Joy Online",
        "url": "https://www.myjoyonline.com/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "africa",
        "category": "world",
    },
    {
        "name": "Asharq Al-Awsat",
        "url": "https://english.aawsat.com/feed",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "middle-east",
        "category": "world",
    },
    {
        "name": "Al-Monitor",
        "url": "https://www.al-monitor.com/rss",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "middle-east",
        "category": "world",
    },
    {
        "name": "The National (UAE)",
        "url": "https://www.thenationalnews.com/arc/outboundfeeds/rss/?outputType=xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "middle-east",
        "category": "world",
    },
    {
        "name": "Middle East Eye",
        "url": "https://www.middleeasteye.net/rss",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "middle-east",
        "category": "world",
    },
    {
        "name": "The Jerusalem Post",
        "url": "https://www.jpost.com/rss/rssfeedsfrontpage.aspx",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "middle-east",
        "category": "world",
    },
    {
        "name": "MercoPress",
        "url": "https://en.mercopress.com/rss/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "americas",
        "category": "world",
    },
    {
        "name": "Buenos Aires Times",
        "url": "https://www.batimes.com.ar/feed",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "americas",
        "category": "world",
    },
    {
        "name": "The Rio Times",
        "url": "https://www.riotimesonline.com/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "americas",
        "category": "world",
    },
    {
        "name": "Euromaidan Press",
        "url": "https://euromaidanpress.com/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "europe",
        "category": "world",
        "skip_deep_fetch": True,
    },
    {
        "name": "Balkan Insight",
        "url": "https://balkaninsight.com/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "europe",
        "category": "world",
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
        "category": "world",
    },
    {
        "name": "Times of India",
        "url": "https://timesofindia.indiatimes.com/rssfeedstopstories.cms",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "asia",
        "category": "world",
    },
    {
        "name": "Dawn",
        "url": "https://www.dawn.com/feeds/home",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "asia",
        "category": "world",
        "skip_deep_fetch": True,
    },
    {
        "name": "The Philippine Star",
        "url": "https://www.philstar.com/rss/headlines",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "asia",
        "category": "world",
    },
    {
        "name": "ABC News (Australia)",
        "url": "https://www.abc.net.au/news/feed/51120/rss.xml",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "oceania",
        "category": "world",
    },
    {
        "name": "Newsroom NZ",
        "url": "https://newsroom.co.nz/feed/",
        "scraper_type": "rss",
        "source_type": "news",
        "tier": 4,
        "region": "oceania",
        "category": "world",
    },

    # =========================================================================
    # TIER 0 — Official Primary Sources (Central Banks, Regulators, Gov, IGO)
    #
    # Grounding documents from the institutions themselves, so synthesis can
    # compare press reporting against primary statements (`primary_alignment`).
    # =========================================================================
    {
        "name": "Federal Reserve",
        "url": "https://www.federalreserve.gov/feeds/press_all.xml",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "americas",
        "category": "business",
    },
    {
        "name": "US SEC",
        "url": "https://www.sec.gov/news/pressreleases.rss",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "americas",
        "category": "business",
    },
    {
        # Explicit publisher_domain prevents europa.eu collision with European Commission.
        "name": "European Central Bank",
        "url": "https://www.ecb.europa.eu/rss/press.html",
        "publisher_domain": "ecb.europa.eu",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "europe",
        "category": "business",
    },
    {
        # Explicit publisher_domain separates EC from ECB on shared europa.eu root.
        "name": "European Commission",
        "url": "https://ec.europa.eu/commission/presscorner/api/rss?language=en",
        "publisher_domain": "ec.europa.eu",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "europe",
        "category": "politics",
    },
    {
        "name": "Bank of England",
        "url": "https://www.bankofengland.co.uk/rss/news",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "europe",
        "category": "business",
    },
    {
        "name": "Bank of Japan",
        "url": "https://www.boj.or.jp/en/rss/whatsnew.xml",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "asia",
        "category": "business",
    },
    {
        # gov.uk is a Public Suffix, so tldextract yields "www.gov.uk"; pin to "gov.uk".
        "name": "UK Government",
        "url": "https://www.gov.uk/search/news-and-communications.atom",
        "publisher_domain": "gov.uk",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "europe",
        "category": "politics",
    },
    {
        "name": "Bank for International Settlements",
        "url": "https://www.bis.org/doclist/all_pressrels.rss",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "global",
        "category": "business",
    },
    {
        "name": "UN News",
        "url": "https://news.un.org/feed/subscribe/en/news/all/rss.xml",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "global",
        "category": "world",
    },
    {
        "name": "WTO News",
        "url": "https://www.wto.org/library/rss/latest_news_e.xml",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "global",
        "category": "business",
    },
    {
        "name": "IAEA News",
        "url": "https://www.iaea.org/feeds/topnews",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "global",
        "category": "world",
        "skip_deep_fetch": True,
    },
    {
        "name": "WHO News",
        "url": "https://www.who.int/api/news/newsitems?sf_culture=en&$top=25&$orderby=PublicationDateAndTime%20desc",
        "publisher_domain": "who.int",
        "scraper_type": "who_odata",
        "source_type": "primary",
        "tier": 0,
        "region": "global",
        "category": "health",
    },
    {
        "name": "WHO Disease Outbreak News",
        "url": "https://www.who.int/api/emergencies/diseaseoutbreaknews?$top=20&$orderby=PublicationDate%20desc",
        "publisher_domain": "who.int",
        "scraper_type": "who_odata",
        "source_type": "primary",
        "tier": 0,
        "region": "global",
        "category": "health",
    },
    {
        "name": "NASA Breaking News",
        "url": "https://www.nasa.gov/news-release/feed/",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "americas",
        "category": "science",
    },
    {
        "name": "European Space Agency",
        "url": "https://www.esa.int/rssfeed/TopNews",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "europe",
        "category": "science",
    },
    {
        "name": "US State Department",
        "url": "https://www.state.gov/rss-feed/press-releases/feed/",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "americas",
        "category": "world",
    },
    {
        "name": "US FDA Press Releases",
        "url": "https://www.fda.gov/about-fda/contact-fda/stay-informed/rss-feeds/press-releases/rss.xml",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "americas",
        "category": "health",
    },
    {
        "name": "Google DeepMind",
        "url": "https://deepmind.google/blog/rss.xml",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "global",
        "category": "tech",
    },
    {
        "name": "Hugging Face Blog",
        "url": "https://huggingface.co/blog/feed.xml",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "global",
        "category": "tech",
    },
    {
        "name": "OpenAI News",
        "url": "https://openai.com/news/rss.xml",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "americas",
        "category": "tech",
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
        "category": "tech",
    },
    {
        "name": "NVIDIA Technical Blog",
        "url": "https://developer.nvidia.com/blog/feed/",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "americas",
        "category": "tech",
    },
    {
        "name": "Meta Newsroom",
        "url": "https://about.fb.com/news/feed/",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "americas",
        "category": "tech",
    },
    {
        "name": "Cloudflare Blog",
        "url": "https://blog.cloudflare.com/rss/",
        "scraper_type": "rss",
        "source_type": "primary",
        "tier": 0,
        "region": "global",
        "category": "tech",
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
# Shared parent groups (e.g. Comcast Corporation, Condé Nast, Euronews SA) use
# exact normalized names so ownership-correlated corroboration discounting works.
SOURCE_METADATA_BY_DOMAIN: dict[str, dict[str, str]] = {
    # Wire services
    "apnews.com": {"country": "US", "language": "en", "parent_organization": "The Associated Press", "source_role": "wire_service"},
    "reuters.com": {"country": "GB", "language": "en", "parent_organization": "Thomson Reuters", "source_role": "wire_service"},
    "upi.com": {"country": "US", "language": "en", "parent_organization": "News World Communications", "source_role": "wire_service"},
    "yna.co.kr": {"country": "KR", "language": "en", "parent_organization": "Yonhap News Agency", "source_role": "wire_service"},
    "aa.com.tr": {"country": "TR", "language": "en", "parent_organization": "Anadolu Agency", "source_role": "wire_service"},
    # Major global newsrooms
    "cbsnews.com": {"country": "US", "language": "en", "parent_organization": "Paramount Global", "source_role": "major_newsroom"},
    "nbcnews.com": {"country": "US", "language": "en", "parent_organization": "Comcast Corporation", "source_role": "major_newsroom"},
    "france24.com": {"country": "FR", "language": "en", "parent_organization": "France Médias Monde", "source_role": "major_newsroom"},
    "bbci.co.uk": {"country": "GB", "language": "en", "parent_organization": "BBC", "source_role": "major_newsroom"},
    "bbc.co.uk": {"country": "GB", "language": "en", "parent_organization": "BBC", "source_role": "major_newsroom"},
    "theguardian.com": {"country": "GB", "language": "en", "parent_organization": "Guardian Media Group (Scott Trust)", "source_role": "major_newsroom"},
    "aljazeera.com": {"country": "QA", "language": "en", "parent_organization": "Al Jazeera Media Network", "source_role": "major_newsroom"},
    "npr.org": {"country": "US", "language": "en", "parent_organization": "National Public Radio", "source_role": "major_newsroom"},
    "go.com": {"country": "US", "language": "en", "parent_organization": "The Walt Disney Company (ABC News)", "source_role": "major_newsroom"},
    "dw.com": {"country": "DE", "language": "en", "parent_organization": "Deutsche Welle", "source_role": "major_newsroom"},
    "skynews.com": {"country": "GB", "language": "en", "parent_organization": "Comcast Corporation", "source_role": "major_newsroom"},
    "nytimes.com": {"country": "US", "language": "en", "parent_organization": "The New York Times Company", "source_role": "major_newsroom"},
    "washingtonpost.com": {"country": "US", "language": "en", "parent_organization": "Nash Holdings", "source_role": "major_newsroom"},
    "theglobeandmail.com": {"country": "CA", "language": "en", "parent_organization": "The Woodbridge Company", "source_role": "major_newsroom"},
    "lemonde.fr": {"country": "FR", "language": "en", "parent_organization": "Groupe Le Monde", "source_role": "major_newsroom"},
    "elpais.com": {"country": "ES", "language": "en", "parent_organization": "PRISA", "source_role": "major_newsroom"},
    "euronews.com": {"country": "FR", "language": "en", "parent_organization": "Euronews SA", "source_role": "major_newsroom"},
    "thehindu.com": {"country": "IN", "language": "en", "parent_organization": "The Hindu Group", "source_role": "major_newsroom"},
    "channelnewsasia.com": {"country": "SG", "language": "en", "parent_organization": "Mediacorp", "source_role": "major_newsroom"},
    "smh.com.au": {"country": "AU", "language": "en", "parent_organization": "Nine Entertainment", "source_role": "major_newsroom"},
    "ft.com": {"country": "GB", "language": "en", "parent_organization": "Nikkei Inc.", "source_role": "major_newsroom"},
    # Specialist outlets
    "theverge.com": {"country": "US", "language": "en", "parent_organization": "Vox Media", "source_role": "specialist"},
    "techcrunch.com": {"country": "US", "language": "en", "parent_organization": "Regent", "source_role": "specialist"},
    "arstechnica.com": {"country": "US", "language": "en", "parent_organization": "Condé Nast", "source_role": "specialist"},
    "wired.com": {"country": "US", "language": "en", "parent_organization": "Condé Nast", "source_role": "specialist"},
    "economist.com": {"country": "GB", "language": "en", "parent_organization": "The Economist Group", "source_role": "specialist"},
    "newscientist.com": {"country": "GB", "language": "en", "parent_organization": "DMG Media", "source_role": "specialist"},
    "technologyreview.com": {"country": "US", "language": "en", "parent_organization": "Massachusetts Institute of Technology", "source_role": "specialist"},
    "sciencedaily.com": {"country": "US", "language": "en", "parent_organization": "ScienceDaily LLC", "source_role": "specialist"},
    "phys.org": {"country": "GB", "language": "en", "parent_organization": "Science X Network", "source_role": "specialist"},
    "techcabal.com": {"country": "NG", "language": "en", "parent_organization": "Big Cabal Media", "source_role": "specialist"},
    "politico.com": {"country": "US", "language": "en", "parent_organization": "Axel Springer SE", "source_role": "specialist"},
    "axios.com": {"country": "US", "language": "en", "parent_organization": "Cox Enterprises", "source_role": "specialist"},
    "nairametrics.com": {"country": "NG", "language": "en", "parent_organization": "Nairametrics Financial Advocates", "source_role": "specialist"},
    "propublica.org": {"country": "US", "language": "en", "parent_organization": "Pro Publica Inc.", "source_role": "specialist"},
    "statnews.com": {"country": "US", "language": "en", "parent_organization": "Boston Globe Media Partners", "source_role": "specialist"},
    "restofworld.org": {"country": "US", "language": "en", "parent_organization": "Rest of World", "source_role": "specialist"},
    "semafor.com": {"country": "US", "language": "en", "parent_organization": "Semafor Inc.", "source_role": "specialist"},
    "404media.co": {"country": "US", "language": "en", "parent_organization": "404 Media", "source_role": "specialist"},
    "science.org": {"country": "US", "language": "en", "parent_organization": "American Association for the Advancement of Science", "source_role": "specialist"},
    "insideclimatenews.org": {"country": "US", "language": "en", "parent_organization": "Inside Climate News", "source_role": "specialist"},
    # Regional newsrooms
    "indiatoday.in": {"country": "IN", "language": "en", "parent_organization": "Living Media India", "source_role": "regional_newsroom"},
    "scmp.com": {"country": "HK", "language": "en", "parent_organization": "Alibaba Group", "source_role": "regional_newsroom"},
    "japantimes.co.jp": {"country": "JP", "language": "en", "parent_organization": "News2u Holdings", "source_role": "regional_newsroom"},
    "premiumtimesng.com": {"country": "NG", "language": "en", "parent_organization": "Premium Times Services Limited", "source_role": "regional_newsroom"},
    "punchng.com": {"country": "NG", "language": "en", "parent_organization": "Punch Nigeria Limited", "source_role": "regional_newsroom"},
    "vanguardngr.com": {"country": "NG", "language": "en", "parent_organization": "Vanguard Media Limited", "source_role": "regional_newsroom"},
    "dailytrust.com": {"country": "NG", "language": "en", "parent_organization": "Media Trust Group", "source_role": "regional_newsroom"},
    "dailymaverick.co.za": {"country": "ZA", "language": "en", "parent_organization": "Daily Maverick", "source_role": "regional_newsroom"},
    "africanews.com": {"country": "CG", "language": "en", "parent_organization": "Euronews SA", "source_role": "regional_newsroom"},
    "theafricareport.com": {"country": "FR", "language": "en", "parent_organization": "Jeune Afrique Media Group", "source_role": "regional_newsroom"},
    "channelstv.com": {"country": "NG", "language": "en", "parent_organization": "Channels Incorporated Limited", "source_role": "regional_newsroom"},
    "capitalfm.co.ke": {"country": "KE", "language": "en", "parent_organization": "Capital Group Limited", "source_role": "regional_newsroom"},
    "myjoyonline.com": {"country": "GH", "language": "en", "parent_organization": "Multimedia Group Limited", "source_role": "regional_newsroom"},
    "arabnews.com": {"country": "SA", "language": "en", "parent_organization": "Saudi Research and Media Group", "source_role": "regional_newsroom"},
    "aawsat.com": {"country": "SA", "language": "en", "parent_organization": "Saudi Research and Media Group", "source_role": "regional_newsroom"},
    "al-monitor.com": {"country": "US", "language": "en", "parent_organization": "Al-Monitor LLC", "source_role": "regional_newsroom"},
    "thenationalnews.com": {"country": "AE", "language": "en", "parent_organization": "International Media Investments", "source_role": "regional_newsroom"},
    "middleeasteye.net": {"country": "GB", "language": "en", "parent_organization": "Middle East Eye Ltd", "source_role": "regional_newsroom"},
    "jpost.com": {"country": "IL", "language": "en", "parent_organization": "The Jerusalem Post Group", "source_role": "regional_newsroom"},
    "mercopress.com": {"country": "UY", "language": "en", "parent_organization": "MercoPress", "source_role": "regional_newsroom"},
    "batimes.com.ar": {"country": "AR", "language": "en", "parent_organization": "Editorial Perfil", "source_role": "regional_newsroom"},
    "riotimesonline.com": {"country": "BR", "language": "en", "parent_organization": "The Rio Times", "source_role": "regional_newsroom"},
    "euromaidanpress.com": {"country": "UA", "language": "en", "parent_organization": "Euromaidan Press", "source_role": "regional_newsroom"},
    "balkaninsight.com": {"country": "RS", "language": "en", "parent_organization": "Balkan Investigative Reporting Network", "source_role": "regional_newsroom"},
    "straitstimes.com": {"country": "SG", "language": "en", "parent_organization": "SPH Media Trust", "source_role": "regional_newsroom"},
    "indiatimes.com": {"country": "IN", "language": "en", "parent_organization": "The Times Group (BCCL)", "source_role": "regional_newsroom"},
    "dawn.com": {"country": "PK", "language": "en", "parent_organization": "Dawn Media Group", "source_role": "regional_newsroom"},
    "rappler.com": {"country": "PH", "language": "en", "parent_organization": "Rappler Holdings Corporation", "source_role": "regional_newsroom"},
    "philstar.com": {"country": "PH", "language": "en", "parent_organization": "Philstar Global Corp.", "source_role": "regional_newsroom"},
    "abc.net.au": {"country": "AU", "language": "en", "parent_organization": "Australian Broadcasting Corporation", "source_role": "regional_newsroom"},
    "newsroom.co.nz": {"country": "NZ", "language": "en", "parent_organization": "Newsroom NZ Ltd", "source_role": "regional_newsroom"},
    # Official Tier-0 primary institutions
    "federalreserve.gov": {"country": "US", "language": "en", "parent_organization": "Board of Governors of the Federal Reserve System", "source_role": "primary_institution"},
    "sec.gov": {"country": "US", "language": "en", "parent_organization": "U.S. Securities and Exchange Commission", "source_role": "primary_institution"},
    "ecb.europa.eu": {"country": "EU", "language": "en", "parent_organization": "European Central Bank", "source_role": "primary_institution"},
    "ec.europa.eu": {"country": "EU", "language": "en", "parent_organization": "European Commission", "source_role": "primary_institution"},
    "europa.eu": {"country": "EU", "language": "en", "parent_organization": "European Central Bank", "source_role": "primary_institution"},
    "bankofengland.co.uk": {"country": "GB", "language": "en", "parent_organization": "Bank of England", "source_role": "primary_institution"},
    "boj.or.jp": {"country": "JP", "language": "en", "parent_organization": "Bank of Japan", "source_role": "primary_institution"},
    "gov.uk": {"country": "GB", "language": "en", "parent_organization": "Government of the United Kingdom", "source_role": "primary_institution"},
    "bis.org": {"country": "CH", "language": "en", "parent_organization": "Bank for International Settlements", "source_role": "primary_institution"},
    "un.org": {"country": "UN", "language": "en", "parent_organization": "United Nations", "source_role": "primary_institution"},
    "wto.org": {"country": "CH", "language": "en", "parent_organization": "World Trade Organization", "source_role": "primary_institution"},
    "iaea.org": {"country": "AT", "language": "en", "parent_organization": "International Atomic Energy Agency", "source_role": "primary_institution"},
    "who.int": {"country": "CH", "language": "en", "parent_organization": "World Health Organization", "source_role": "primary_institution"},
    "nasa.gov": {"country": "US", "language": "en", "parent_organization": "National Aeronautics and Space Administration", "source_role": "primary_institution"},
    "esa.int": {"country": "FR", "language": "en", "parent_organization": "European Space Agency", "source_role": "primary_institution"},
    "state.gov": {"country": "US", "language": "en", "parent_organization": "U.S. Department of State", "source_role": "primary_institution"},
    "fda.gov": {"country": "US", "language": "en", "parent_organization": "U.S. Food and Drug Administration", "source_role": "primary_institution"},
    "deepmind.google": {"country": "GB", "language": "en", "parent_organization": "Alphabet Inc. (Google DeepMind)", "source_role": "primary_institution"},
    "huggingface.co": {"country": "US", "language": "en", "parent_organization": "Hugging Face Inc.", "source_role": "primary_institution"},
    "openai.com": {"country": "US", "language": "en", "parent_organization": "OpenAI", "source_role": "primary_institution"},
    "anthropic.com": {"country": "US", "language": "en", "parent_organization": "Anthropic PBC", "source_role": "primary_institution"},
    "nvidia.com": {"country": "US", "language": "en", "parent_organization": "NVIDIA Corporation", "source_role": "primary_institution"},
    "fb.com": {"country": "US", "language": "en", "parent_organization": "Meta Platforms, Inc.", "source_role": "primary_institution"},
    "cloudflare.com": {"country": "US", "language": "en", "parent_organization": "Cloudflare, Inc.", "source_role": "primary_institution"},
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
