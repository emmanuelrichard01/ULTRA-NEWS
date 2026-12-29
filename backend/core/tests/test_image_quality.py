"""
Tests for story/article image quality scoring, placeholder rejection,
multi-candidate host diversification, scraper HTML/JSON-LD extraction, and
MCP briefing `limit` support.
"""
import pytest

from core.services.image_quality import (
    is_placeholder_image_url,
    normalize_image_url,
    score_image_url,
    select_story_images,
)
from core.services.scraper import RSSScraper


class TestPlaceholderFiltering:
    @pytest.mark.parametrize(
        "url",
        [
            None,
            "",
            "data:image/png;base64,iVBORw0KGgo=",
            "https://www.japantimes.co.jp/theme_japantimes/images/no-image.png",
            "https://media.npr.org/include/images/facebook-default-wide-s1400-c85.jpg",
            "https://cassette.sphdigital.com.sg/image/straitstimes/4e77bf2f50f582021268b732c0c75bc468d09bd4549f5672fd2ca6140ad0dada?t=og",
            "https://static.toiimg.com/photo/47529300.cms",
            "https://example.com/assets/site-logo.png",
            "https://example.com/favicon.ico",
            "https://example.com/icon.svg",
            "https://example.com/pixel-1x1.png",
            "https://example.com/uploads/thumb-150x100.jpg",
        ],
    )
    def test_rejects_known_placeholders_and_invalid_urls(self, url):
        assert is_placeholder_image_url(url) is True
        assert normalize_image_url(url) is None

    @pytest.mark.parametrize(
        "url",
        [
            "https://ichef.bbci.co.uk/ace/branded_news/1200/cpsprodpb/9172/live/409a7130-035a-11f2-b101-2b2b0c7800fe.jpg",
            "https://www.aljazeera.com/wp-content/uploads/2026/12/AFP__20261229__E3KB8C3__v1__HighRes__PhilippinesUsCubaConflictAttackProtest-1798523245.jpg?resize=1920%2C1440",
            # SCMP & ABC URLs contain "generic" as a CDN style/format token — real photos, MUST NOT be rejected!
            "https://cdn.i-scmp.com/sites/default/files/styles/og_image_scmp_generic/public/d8/images/canvas/2026/12/29/16dbde55-6a08-40a0-b1dd-8dd6e25104e7_faeb0dda.jpg?itok=uu8JTX8-",
            "https://live-production.wcms.abc-cdn.net.au/10d4eab19a073ad49d1f342a691ba720?impolicy=wcms_watermark_news&cropH=1080&cropW=1920&width=862&height=485&imformat=generic",
            "https://npr.brightspotcdn.com/dims3/default/strip/false/crop/5177x2912+0+385/resize/1400/quality/85/format/webp/?url=https%3A%2F%2Fnpr-production.s3.amazonaws.com%2Fap.jpg",
        ],
    )
    def test_accepts_real_editorial_photographs(self, url):
        assert is_placeholder_image_url(url) is False
        assert normalize_image_url(url) == url

    def test_upgrades_known_http_cdn_to_https(self):
        norm = normalize_image_url("http://ichef.bbci.co.uk/news/1024/cpsprodpb/photo.jpg")
        assert norm == "https://ichef.bbci.co.uk/news/1024/cpsprodpb/photo.jpg"


class TestClusterImageSelection:
    def test_bbc_photo_beats_straitstimes_logo_slate(self):
        best_url, best_credit, candidates = select_story_images(
            [
                {
                    "image_url": "https://cassette.sphdigital.com.sg/image/straitstimes/4e77bf2f50f582021268b732c0c75bc468d09bd4549f5672fd2ca6140ad0dada?t=og",
                    "credit": "The Straits Times",
                },
                {
                    "image_url": "https://ichef.bbci.co.uk/ace/branded_news/1200/cpsprodpb/9172/live/409a7130-035a-11f2-b101-2b2b0c7800fe.jpg",
                    "credit": "BBC News",
                },
            ]
        )
        assert best_url is not None and "ichef.bbci.co.uk" in best_url
        assert best_credit == "BBC News"
        assert len(candidates) == 1

    def test_clean_photo_beats_npr_facebook_default_and_diversifies_hosts(self):
        best_url, best_credit, candidates = select_story_images(
            [
                {
                    "image_url": "https://media.npr.org/include/images/facebook-default-wide-s1400-c85.jpg",
                    "credit": "NPR News",
                },
                {
                    "image_url": "https://www.japantimes.co.jp/theme_japantimes/images/no-image.png",
                    "credit": "The Japan Times",
                },
                {
                    "image_url": "https://www.aljazeera.com/wp-content/uploads/2026/12/AFP-HighRes.jpg?resize=1920%2C1440",
                    "credit": "Al Jazeera English",
                },
                {
                    "image_url": "https://www.aljazeera.com/wp-content/uploads/2026/12/AFP-Second.jpg?resize=1920%2C1440",
                    "credit": "Al Jazeera English",
                },
                {
                    "image_url": "https://assets1.cbsnewsstatic.com/hub/i/r/2026/12/29/thumbnail/1200x630/photo.jpg",
                    "credit": "CBS News",
                },
                {
                    "image_url": "https://media.premiumtimesng.com/wp-content/files/2026/12/report.png",
                    "credit": "Premium Times",
                },
            ],
            max_candidates=3,
        )
        assert best_url is not None and "aljazeera.com" in best_url
        assert best_credit == "Al Jazeera English"
        # Candidates must diversify across hosts first so a single CDN outage never blanks the card
        hosts = [c["url"].split("/")[2] for c in candidates]
        assert len(set(hosts)) == 3
        assert "assets1.cbsnewsstatic.com" in hosts
        assert "media.premiumtimesng.com" in hosts

    def test_clean_photo_beats_hotlink_friction_host_in_same_cluster(self):
        s_bbc = score_image_url("https://ichef.bbci.co.uk/news/1200/cpsprodpb/photo.jpg")
        s_pt = score_image_url("https://media.premiumtimesng.com/wp-content/files/2026/12/photo.png")
        assert s_bbc > s_pt


class TestScraperImageExtraction:
    def test_entry_image_picks_highest_res_non_placeholder_and_html_img(self):
        entry = {
            "link": "https://example.com/news/story-1",
            "media_content": [
                {"url": "https://example.com/clip.mp4", "type": "video/mp4"},
                {"url": "https://www.japantimes.co.jp/theme_japantimes/images/no-image.png"},
                {"url": "https://static01.nyt.com/images/2026/12/small.jpg", "width": "300", "height": "200"},
                {"url": "https://static01.nyt.com/images/2026/12/lead-1200x675.jpg", "width": "1200", "height": "675"},
            ],
        }
        assert RSSScraper._entry_image(entry) == "https://static01.nyt.com/images/2026/12/lead-1200x675.jpg"

    def test_entry_image_extracts_embedded_summary_img(self):
        entry = {
            "link": "https://premiumtimesng.com/news/123",
            "summary": '<p><img src="https://media.premiumtimesng.com/wp-content/files/2026/12/lead.jpg" /></p><p>Report</p>',
        }
        assert RSSScraper._entry_image(entry) == "https://media.premiumtimesng.com/wp-content/files/2026/12/lead.jpg"

    def test_extract_og_image_uses_jsonld_when_og_is_placeholder(self):
        html_doc = """
        <html><head>
          <meta property="og:image" content="https://www.japantimes.co.jp/theme_japantimes/images/no-image.png" />
          <script type="application/ld+json">
            {"@type": "NewsArticle", "image": {"@type": "ImageObject", "url": "https://www.japantimes.co.jp/uploads/2026/12/real-1200x800.jpg"}}
          </script>
        </head><body></body></html>
        """
        img = RSSScraper._extract_og_image(html_doc, "https://www.japantimes.co.jp/article/1")
        assert img == "https://www.japantimes.co.jp/uploads/2026/12/real-1200x800.jpg"


class TestMCPBriefingLimit:
    def test_get_wire_briefing_accepts_bounded_limit_and_rejects_out_of_range(self, monkeypatch):
        from core import mcp
        from core.services import briefing

        captured = {}

        def fake_build_briefing(*, region=None, topic=None, window_hours=None, limit=None):
            captured.update(region=region, topic=topic, window_hours=window_hours, limit=limit)
            return {"items": [], "window_hours": window_hours or 24}

        monkeypatch.setattr(briefing, "build_briefing", fake_build_briefing)
        mcp._tool_get_wire_briefing({"limit": 20, "hours": 48})
        assert captured == {"region": None, "topic": None, "window_hours": 48, "limit": 20}

        with pytest.raises(mcp.MCPValidationError):
            mcp._tool_get_wire_briefing({"limit": 50})
        with pytest.raises(mcp.MCPValidationError):
            mcp._tool_get_wire_briefing({"unknown_param": 1})

