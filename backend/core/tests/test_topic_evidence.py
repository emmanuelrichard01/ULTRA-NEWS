"""
Topic evidence: the publisher's filing, the text, and the story's vote.

Semantic similarity alone left 28% of live stories untagged — short headlines
score flat across topics. These tests lock in the three things that fixed it:
editorial hints read from where the publisher filed the piece, evidence that
lets either signal decide a clear case, and story topics decided by a vote
across publishers rather than a union of every article's tags.
"""
import pytest

from core.services.scraper import is_commerce
from core.topics import (
    TOPIC_EVIDENCE_MIN,
    editorial_hints,
    pick_topics,
    story_topics,
    topic_evidence,
)


class TestEditorialHints:
    def test_article_section_is_read_from_the_path(self):
        hints = editorial_hints("https://www.theguardian.com/business/2026/sep/25/fed-holds-rates")
        assert set(hints) == {"business"}

    def test_the_slug_is_prose_not_a_section(self):
        # "sport" inside the final slug is the headline talking, not a filing.
        assert editorial_hints("https://example.com/2026/09/25/why-sport-matters-to-politics") == {}

    def test_whole_segments_only(self):
        assert editorial_hints("https://example.com/passport/2026/story") == {}

    def test_feed_section_includes_the_file_name(self):
        assert "politics" in editorial_hints(feed_url="https://rss.politico.com/politics-news.xml")
        assert "tech" in editorial_hints(feed_url="https://www.bbci.co.uk/news/tech/rss.xml")

    def test_rss_categories(self):
        assert set(editorial_hints(tags=["Sports", "Headlines"])) == {"sports"}

    def test_publisher_beat_is_the_weakest_hint(self):
        beat = editorial_hints(publisher_domain="techcrunch.com")["tech"]
        section = editorial_hints("https://x.com/technology/2026/a-story")["tech"]
        assert beat < section

    def test_hints_add_across_kinds(self):
        both = editorial_hints(
            "https://www.bbc.co.uk/sport/football/articles/abc",
            feed_url="https://feeds.bbci.co.uk/sport/rss.xml",
        )
        one = editorial_hints("https://www.bbc.co.uk/sport/football/articles/abc")
        assert both["sports"] > one["sports"]


class TestPickTopics:
    def test_editorial_section_decides_alone(self):
        assert pick_topics(topic_evidence(None, {"business": 2.0})) == ["business"]

    def test_weak_evidence_decides_nothing(self):
        assert pick_topics({"tech": TOPIC_EVIDENCE_MIN - 0.1}) == []

    def test_second_topic_only_when_nearly_as_strong(self):
        assert pick_topics({"science": 2.0, "climate": 1.5}) == ["science", "climate"]
        assert pick_topics({"science": 2.0, "climate": 1.1}) == ["science"]

    def test_at_most_two(self):
        assert len(pick_topics({"a": 2.0, "b": 2.0, "c": 2.0})) == 2


class TestStoryTopics:
    def test_primary_is_the_consensus(self):
        votes = [
            ("bbc.co.uk", {"sports": 2.5}),
            ("theguardian.com", {"sports": 2.0}),
            ("aljazeera.com", {"world": 1.2}),
        ]
        assert story_topics(votes)[0] == "sports"

    def test_one_off_angle_outlet_does_not_tag_the_story(self):
        # Under the old union, the single culture take tagged the story forever.
        votes = [
            ("a.com", {"climate": 2.0}),
            ("b.com", {"climate": 2.2}),
            ("c.com", {"climate": 1.8}),
            ("d.com", {"culture": 1.2}),
        ]
        assert story_topics(votes) == ["climate"]

    def test_one_vote_per_publisher(self):
        # Six live-blog updates from one newsroom are one vote.
        votes = [("liveblog.com", {"politics": 2.0})] * 6 + [
            ("a.com", {"world": 2.0}),
            ("b.com", {"world": 2.0}),
        ]
        assert story_topics(votes)[0] == "world"

    def test_no_evidence_no_topic(self):
        assert story_topics([]) == []
        assert story_topics([("a.com", {})]) == []


@pytest.fixture(scope="module")
def embed():
    from core.clustering import get_embedding_model

    model = get_embedding_model()
    if model is None:
        pytest.skip("fastembed unavailable")
    return lambda text: [float(x) for x in list(model.embed([text]))[0]]


class TestSemanticEvidence:
    def test_flat_headline_is_rescued_by_the_filing(self, embed):
        flat = "What to expect next after Friday's announcement"
        assert pick_topics(topic_evidence(embed(flat))) == []
        hints = editorial_hints("https://www.theverge.com/ai-artificial-intelligence/1/anthropic")
        assert pick_topics(topic_evidence(embed(flat), hints))[0] == "tech"

        # Even when an ambiguous headline ("voting control ahead of IPO") pulls
        # semantic signal toward politics/business, the publisher's AI filing
        # resolves primary topic cleanly to tech.
        ambiguous = "Anthropic's founders seek voting control ahead of IPO"
        assert pick_topics(topic_evidence(embed(ambiguous), hints))[0] == "tech"

    def test_clear_text_outweighs_a_publisher_beat(self, embed):
        # The Verge is a tech outlet; a clearly sporting story is still sport.
        text = "Manchester United beat Liverpool 3-1 in the Premier League"
        chosen = pick_topics(topic_evidence(embed(text), editorial_hints(publisher_domain="theverge.com")))
        assert chosen[0] == "sports"


class TestCommerce:
    @pytest.mark.parametrize("url,title", [
        ("https://www.wired.com/story/ulta-coupon/", "Ulta Promo Codes: Up to 20% Off in September 2026"),
        ("https://www.wired.com/story/litter-robot-promo-code/", "Litter-Robot Promo Codes: Up to $150 Off"),
        ("https://example.com/coupons/hoka", "Hoka"),
        ("https://example.com/2026/09/deal", "30% off Vistaprint with this promo"),
    ])
    def test_affiliate_pages_are_commerce(self, url, title):
        assert is_commerce(url, title)

    @pytest.mark.parametrize("url,title", [
        ("https://example.com/business/2026/ftc-fake-coupons", "FTC sues retailer over fake coupons"),
        ("https://example.com/tech/qualcomm-chip", "Qualcomm's new sound chip"),
    ])
    def test_reporting_about_commerce_is_not(self, url, title):
        assert not is_commerce(url, title)


class TestBroadGeoContainers:
    @pytest.mark.parametrize("segment", [
        "world", "international", "global", "foreign", "africa", "asia",
        "asia-pacific", "europe", "americas", "latin-america", "middle-east",
        "middleeast", "world-news", "worldnews",
    ])
    def test_broad_geo_terms_carry_gentle_weights(self, segment):
        from core.topics import BROAD_GEO_TERMS

        assert segment in BROAD_GEO_TERMS
        assert editorial_hints(article_url=f"https://example.com/{segment}/2026/story") == {"world": 0.75}
        assert editorial_hints(tags=[segment.replace("-", " ").title()]) == {"world": 0.65}
        assert editorial_hints(feed_url=f"https://example.com/{segment}/rss.xml") == {"world": 0.45}

    def test_broad_geo_containers_do_not_stack_across_channels(self):
        # A domestic story filed under /world/africa/ via a /world/rss feed with
        # geographic tags must stay at the gentle container cap (0.75), not 3.2.
        hints = editorial_hints(
            article_url="https://www.theguardian.com/world/africa/2026/election-update",
            feed_url="https://www.theguardian.com/world/rss",
            tags=["World", "Africa"],
        )
        assert hints == {"world": 0.75}

    @pytest.mark.parametrize("segment", ["diplomacy", "conflict", "war", "geopolitics"])
    def test_specific_geopolitical_sections_keep_full_weights(self, segment):
        assert editorial_hints(article_url=f"https://example.com/{segment}/2026/story") == {"world": 2.0}
        assert editorial_hints(tags=[segment.title()]) == {"world": 1.5}
        assert editorial_hints(feed_url=f"https://example.com/{segment}/rss.xml") == {"world": 1.2}

    def test_geo_secondary_guard_blocks_weak_world_tag_under_subject_beat(self):
        # 1.2 / 1.6 = 0.75 >= 0.72, but world < 1.35 under a subject beat is blocked.
        assert pick_topics({"politics": 1.6, "world": 1.2}) == ["politics"]
        # Strong geopolitical evidence (>= 1.35 and >= 0.72 share) still dual-tags.
        assert pick_topics({"politics": 1.8, "world": 1.4}) == ["politics", "world"]
        # When world itself is #1, a strong subject beat still qualifies as #2.
        assert pick_topics({"world": 2.0, "politics": 1.5}) == ["world", "politics"]
        # A blocked world container at #2 does not hide a legitimate subject beat at #3.
        assert pick_topics({"politics": 1.6, "world": 1.2, "business": 1.2}) == ["politics", "business"]


class TestExpandedDomainBeats:
    @pytest.mark.parametrize("domain,expected", [
        ("openai.com", "tech"),
        ("anthropic.com", "tech"),
        ("deepmind.google", "tech"),
        ("huggingface.co", "tech"),
        ("newscientist.com", "science"),
        ("who.int", "health"),
        ("federalreserve.gov", "business"),
        ("sec.gov", "business"),
        ("europa.eu", "business"),
        ("bankofengland.co.uk", "business"),
        ("bis.org", "business"),
        ("gov.uk", "politics"),
        ("www.gov.uk", "politics"),
    ])
    def test_specialist_and_tier0_domains_map_to_expected_beat(self, domain, expected):
        assert editorial_hints(publisher_domain=domain) == {expected: 1.0}


class TestTitleHints:
    def test_empty_and_filler_titles_return_no_hints(self):
        from core.topics import title_hints

        for text in ("", "   ", "...", "Read more", "Click here to subscribe to our newsletter"):
            assert title_hints(text) == {}

    def test_cap_stays_below_topic_evidence_min(self):
        from core.topics import TITLE_HINT_CAP, title_hints

        packed = "Senate parliament congress prime minister governor election ballot coalition"
        hints = title_hints(packed)
        assert hints["politics"] == TITLE_HINT_CAP
        assert hints["politics"] < TOPIC_EVIDENCE_MIN

    def test_case_sensitive_acronyms_and_disambiguators_avoid_false_positives(self):
        from core.topics import title_hints

        # Lowercase "who" is a pronoun, not the World Health Organization.
        assert "health" not in title_hints("The striker who scored twice for Arsenal")
        assert "sports" in title_hints("The striker who scored twice for Arsenal")
        assert "health" in title_hints("WHO warns of seasonal flu surge")

        # Title-case name "Ai" should not fire the uppercase AI tech anchor.
        assert "tech" not in title_hints("Ai Weiwei opens major new museum exhibition")
        assert "culture" in title_hints("Ai Weiwei opens major new museum exhibition")
        assert "tech" in title_hints("OpenAI releases new AI reasoning model")

        # Institutional "FBI director" / "WHO Director-General" must not trigger culture.
        assert "culture" not in title_hints("FBI director testifies before Senate committee")
        assert "culture" not in title_hints("WHO Director-General briefs health ministry")
        assert "culture" in title_hints("Acclaimed director unveils new Cannes film")

        # "Euro 2028" tournament must not trigger business currency anchor.
        assert "business" not in title_hints("England qualify for Euro 2028 football finals")
        assert "business" in title_hints("Euro slides against dollar on weak inflation data")

        # Word-stem matching on archaeology/paleontology/fossils works cleanly.
        assert "science" in title_hints("Archaeologists uncover fossilized skull in Ethiopia")

    def test_topic_evidence_defaults_backward_compatible_without_title(self):
        assert topic_evidence(None, {"tech": 1.2}) == topic_evidence(None, {"tech": 1.2}, title="")


# Real-world golden accuracy suite covering all 9 beats, including the exact
# live-corpus misclassifications audited under broad /world/ feeds.
# Format: (title, excerpt, article_url, feed_url, tags, domain, expected_primary, forbidden_topics)
GOLDEN_CASES = [
    # --- Politics (wrapped in /world/ and Tier-0 gov.uk) ---
    (
        "Nigerian Senate passes electoral reform bill ahead of 2027 elections",
        "",
        "https://www.theguardian.com/world/2026/sep/nigeria-senate",
        "https://www.theguardian.com/world/rss",
        ["Africa"],
        "theguardian.com",
        "politics",
        {"world"},
    ),
    (
        "Keir Starmer reshuffles cabinet in Downing Street shake-up",
        "",
        "https://www.bbc.co.uk/news/world/europe/articles/c1",
        "https://feeds.bbci.co.uk/news/world/rss.xml",
        [],
        "bbci.co.uk",
        "politics",
        {"world"},
    ),
    (
        "PDP and APC trade blame over governorship primary ballot",
        "",
        "https://www.vanguardngr.com/world/africa/pdp-apc",
        "https://feeds.bbci.co.uk/news/world/rss.xml",
        [],
        "vanguardngr.com",
        "politics",
        {"world"},
    ),
    (
        "UK government introduces new housing legislation",
        "",
        "https://www.gov.uk/government/news/housing-bill",
        "https://www.gov.uk/search/news-and-communications.atom",
        [],
        "www.gov.uk",
        "politics",
        set(),
    ),
    (
        "FBI director testifies before Senate committee on oversight",
        "",
        "https://example.com/news/story",
        "",
        [],
        "example.com",
        "politics",
        {"culture"},
    ),
    # --- Business (wrapped in /world/ + Tier-0 central banks & regulators) ---
    (
        "India Sensex and Nifty tumble 900 points as rupee weakens against dollar",
        "",
        "https://www.theguardian.com/world/asia/sensex-tumbles",
        "https://www.theguardian.com/world/rss",
        [],
        "theguardian.com",
        "business",
        {"world"},
    ),
    (
        "Nigerian naira steadies as central bank holds interest rates amid inflation",
        "",
        "https://www.bbc.co.uk/news/world/africa/naira-rates",
        "https://feeds.bbci.co.uk/news/world/rss.xml",
        [],
        "bbci.co.uk",
        "business",
        {"world"},
    ),
    (
        "Federal Reserve leaves benchmark interest rates unchanged",
        "",
        "https://www.federalreserve.gov/newsevents/pressreleases/monetary2026.htm",
        "https://www.federalreserve.gov/feeds/press_all.xml",
        [],
        "federalreserve.gov",
        "business",
        set(),
    ),
    (
        "SEC charges crypto founder over unregistered token offering",
        "",
        "https://www.sec.gov/newsroom/press-releases/2026-42",
        "https://www.sec.gov/news/pressreleases.rss",
        [],
        "sec.gov",
        "business",
        set(),
    ),
    (
        "ECB warns eurozone inflation could linger above target",
        "",
        "https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.pr26.en.html",
        "https://www.ecb.europa.eu/rss/press.html",
        [],
        "europa.eu",
        "business",
        set(),
    ),
    (
        "Bank of England signals gradual path for rate cuts",
        "",
        "https://www.bankofengland.co.uk/news/2026/rate-path",
        "https://www.bankofengland.co.uk/rss/news",
        [],
        "bankofengland.co.uk",
        "business",
        set(),
    ),
    (
        "BIS reports rise in cross-border bank lending",
        "",
        "https://www.bis.org/press/p260910.htm",
        "https://www.bis.org/doclist/all_pressrels.rss",
        [],
        "bis.org",
        "business",
        set(),
    ),
    # --- Tech (Tier-0 AI labs + /world/ wrapped semiconductor news) ---
    (
        "OpenAI launches next-generation reasoning model for developers",
        "",
        "https://openai.com/index/next-gen-model/",
        "https://openai.com/news/rss.xml",
        [],
        "openai.com",
        "tech",
        set(),
    ),
    (
        "Anthropic publishes new safety evaluations for Claude",
        "",
        "https://www.anthropic.com/news/claude-evals",
        "https://raw.githubusercontent.com/Olshansk/rss-feeds/main/feeds/feed_anthropic_news.xml",
        [],
        "anthropic.com",
        "tech",
        set(),
    ),
    (
        "Google DeepMind unveils robotics foundation model",
        "",
        "https://deepmind.google/discover/blog/robotics-model/",
        "https://deepmind.google/blog/rss.xml",
        [],
        "deepmind.google",
        "tech",
        set(),
    ),
    (
        "Hugging Face releases open-source inference toolkit for LLMs",
        "",
        "https://huggingface.co/blog/open-inference",
        "https://huggingface.co/blog/feed.xml",
        [],
        "huggingface.co",
        "tech",
        set(),
    ),
    (
        "Taiwan investigates Chinese semiconductor firms over chip trade secrets",
        "",
        "https://www.straitstimes.com/world/asia/taiwan-chips",
        "https://www.straitstimes.com/news/world/rss.xml",
        [],
        "straitstimes.com",
        "tech",
        {"world"},
    ),
    # --- Science (Perseus cluster, fossils, nanoparticles) ---
    (
        "Astronomers spot rare binary star cluster in Perseus",
        "",
        "https://www.bbc.co.uk/news/world/articles/c99",
        "https://feeds.bbci.co.uk/news/world/rss.xml",
        [],
        "bbci.co.uk",
        "science",
        {"world"},
    ),
    (
        "Fossilized jawbone reshapes timeline of early human evolution",
        "",
        "https://www.newscientist.com/article/2441234-fossil/",
        "https://www.newscientist.com/feed/home/",
        [],
        "newscientist.com",
        "science",
        set(),
    ),
    (
        "Scientists engineer nanoparticles to repair damaged heart tissue",
        "",
        "https://www.bbc.co.uk/news/world/europe/nanoparticles",
        "https://feeds.bbci.co.uk/news/world/rss.xml",
        [],
        "bbci.co.uk",
        "science",
        {"world"},
    ),
    # --- Climate (water restrictions, Delhi AQI cloud seeding, EV overcapacity) ---
    (
        "Sydney tightens water restrictions as severe drought deepens",
        "",
        "https://www.theguardian.com/world/asia-pacific/sydney-drought",
        "https://www.theguardian.com/world/rss",
        [],
        "theguardian.com",
        "climate",
        {"world"},
    ),
    (
        "Delhi AQI plunges to severe as authorities weigh cloud seeding",
        "",
        "https://www.straitstimes.com/world/asia/delhi-aqi",
        "https://www.straitstimes.com/news/world/rss.xml",
        [],
        "straitstimes.com",
        "climate",
        set(),
    ),
    (
        "China EV transition confronts mounting battery overcapacity",
        "",
        "https://www.bbc.co.uk/news/world/asia/china-ev",
        "https://feeds.bbci.co.uk/news/world/rss.xml",
        [],
        "bbci.co.uk",
        "climate",
        {"world"},
    ),
    # --- Health (WHO, NHS heart symptoms, drug cocktail) ---
    (
        "WHO warns of rising dengue outbreaks across tropical regions",
        "",
        "https://www.who.int/news/item/dengue-update",
        "https://www.who.int/rss-feeds/news-english.xml",
        [],
        "who.int",
        "health",
        set(),
    ),
    (
        "NHS doctors warn patients not to ignore early heart attack symptoms",
        "",
        "https://www.bbc.co.uk/news/world/europe/nhs-heart",
        "https://feeds.bbci.co.uk/news/world/rss.xml",
        [],
        "bbci.co.uk",
        "health",
        {"world"},
    ),
    (
        "Festival deaths linked to lethal drug cocktail, health agency warns",
        "",
        "https://www.theguardian.com/world/europe/drug-cocktail",
        "https://www.theguardian.com/world/rss",
        [],
        "theguardian.com",
        "health",
        {"world"},
    ),
    # --- Culture (Samantha Morton The Odyssey, Demon Slayer, Booker Prize) ---
    (
        "Samantha Morton says being in The Odyssey 'has changed my life'",
        "The British actress spoke about starring in Christopher Nolan's upcoming film adaptation of Homer's epic.",
        "https://www.bbc.co.uk/news/articles/c123",
        "https://feeds.bbci.co.uk/news/rss.xml",
        [],
        "bbci.co.uk",
        "culture",
        {"science"},
    ),
    (
        "Demon Slayer anime breaks global box office records on opening weekend",
        "",
        "https://www.straitstimes.com/world/asia/demon-slayer",
        "https://www.straitstimes.com/news/world/rss.xml",
        [],
        "straitstimes.com",
        "culture",
        {"world"},
    ),
    (
        "Booker Prize 2026 shortlist highlights translated literary novels",
        "",
        "https://www.theguardian.com/world/europe/booker-shortlist",
        "https://www.theguardian.com/world/rss",
        [],
        "theguardian.com",
        "culture",
        {"world"},
    ),
    # --- Sports (MCG Test, World Rapid, trail runner, Premier League) ---
    (
        "India beat Australia by five wickets in dramatic MCG Test match",
        "",
        "https://www.bbc.co.uk/news/world/asia/mcg-test",
        "https://feeds.bbci.co.uk/news/world/rss.xml",
        [],
        "bbci.co.uk",
        "sports",
        set(),
    ),
    (
        "Magnus Carlsen claims World Rapid title in dramatic playoff",
        "",
        "https://www.theguardian.com/world/europe/world-rapid",
        "https://www.theguardian.com/world/rss",
        [],
        "theguardian.com",
        "sports",
        {"world"},
    ),
    (
        "Australian trail runner smashes 100km alpine course record",
        "",
        "https://www.abc.net.au/news/world/trail-runner",
        "https://www.abc.net.au/news/feed/51120/rss.xml",
        [],
        "abc.net.au",
        "sports",
        {"world"},
    ),
    (
        "The player who scored a Premier League hat-trick for Liverpool",
        "",
        "https://example.com/news/story",
        "",
        [],
        "example.com",
        "sports",
        {"health"},
    ),
    # --- Genuine World (conflict, UN ceasefire, diplomacy) ---
    (
        "Russian airstrikes hit Kyiv as NATO foreign ministers hold emergency talks",
        "",
        "https://www.bbc.co.uk/news/world/europe/kyiv-strikes",
        "https://feeds.bbci.co.uk/news/world/rss.xml",
        [],
        "bbci.co.uk",
        "world",
        set(),
    ),
    (
        "UN Security Council meets after cross-border ceasefire collapses",
        "",
        "https://www.theguardian.com/world/middle-east/ceasefire",
        "https://www.theguardian.com/world/rss",
        [],
        "theguardian.com",
        "world",
        set(),
    ),
    (
        "Envoys resume peace talks at foreign ministry amid sanctions dispute",
        "",
        "https://example.com/diplomacy/2026/peace-talks",
        "https://example.com/rss",
        [],
        "example.com",
        "world",
        set(),
    ),
]


class TestRealWorldGoldenAccuracy:
    @pytest.mark.parametrize(
        "title,excerpt,url,feed_url,tags,domain,expected_primary,forbidden",
        GOLDEN_CASES,
        ids=[f"{case[6]}-{i}" for i, case in enumerate(GOLDEN_CASES)],
    )
    def test_golden_real_world_case(
        self, embed, title, excerpt, url, feed_url, tags, domain, expected_primary, forbidden
    ):
        text = f"{title} {excerpt}".strip()
        hints = editorial_hints(
            article_url=url,
            feed_url=feed_url,
            tags=tags,
            publisher_domain=domain,
        )
        evidence = topic_evidence(embed(text), hints, title=title)
        picked = pick_topics(evidence)
        assert picked and picked[0] == expected_primary, (
            f"'{title}' classified as {picked} (evidence={evidence}); expected primary={expected_primary}"
        )
        assert not (set(picked) & forbidden), (
            f"'{title}' picked forbidden tag(s) {set(picked) & forbidden} in {picked} (evidence={evidence})"
        )

    def test_golden_suite_exceeds_95_percent_accuracy(self, embed):
        assert len(GOLDEN_CASES) >= 25
        exact = 0
        for title, excerpt, url, feed_url, tags, domain, expected_primary, forbidden in GOLDEN_CASES:
            text = f"{title} {excerpt}".strip()
            hints = editorial_hints(
                article_url=url,
                feed_url=feed_url,
                tags=tags,
                publisher_domain=domain,
            )
            picked = pick_topics(topic_evidence(embed(text), hints, title=title))
            if picked and picked[0] == expected_primary and not (set(picked) & forbidden):
                exact += 1
        accuracy = exact / len(GOLDEN_CASES)
        assert accuracy >= 0.95, f"golden accuracy {accuracy:.1%} ({exact}/{len(GOLDEN_CASES)}) < 95%"

