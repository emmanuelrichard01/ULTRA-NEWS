package parsers

import (
	"testing"
)

func TestParseNewsSitemap(t *testing.T) {
	xmlBody := []byte(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:news="http://www.google.com/schemas/sitemap-news/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
  <url>
    <loc>https://example.com/world/summit?utm_source=sitemap</loc>
    <news:news>
      <news:publication_date>2026-12-30T15:00:00Z</news:publication_date>
      <news:title>Leaders sign climate accord in Geneva</news:title>
      <news:keywords>climate, diplomacy</news:keywords>
    </news:news>
    <image:image>
      <image:loc>https://cdn.example.com/summit-1200.jpg</image:loc>
    </image:image>
  </url>
</urlset>`)

	entries, err := Parse("sitemap", "https://example.com/sitemap-news.xml", xmlBody)
	if err != nil {
		t.Fatalf("ParseNewsSitemap failed: %v", err)
	}
	if len(entries) != 1 {
		t.Fatalf("got %d entries, want 1", len(entries))
	}
	e := entries[0]
	if e.Title != "Leaders sign climate accord in Geneva" {
		t.Fatalf("unexpected title: %q", e.Title)
	}
	if e.CanonicalURL != "https://example.com/world/summit" {
		t.Fatalf("unexpected canonical URL: %q", e.CanonicalURL)
	}
	if e.ImageURL != "https://cdn.example.com/summit-1200.jpg" {
		t.Fatalf("unexpected image: %q", e.ImageURL)
	}
	if len(e.FeedTags) != 2 {
		t.Fatalf("unexpected tags: %v", e.FeedTags)
	}
}

func TestParseWHOOData(t *testing.T) {
	jsonBody := []byte(`{
		"value": [{
			"Title": "Middle East respiratory syndrome (MERS) - China",
			"ItemDefaultUrl": "/2026-DON638",
			"PublicationDate": "2026-12-20T16:32:44Z",
			"Summary": "Three laboratory-confirmed cases were notified to WHO with full epidemiological follow-up underway across the region and hospital surveillance heightened."
		}]
	}`)
	entries, err := Parse("who_odata", "https://www.who.int/api/emergencies/diseaseoutbreaknews?$top=10", jsonBody)
	if err != nil {
		t.Fatalf("ParseWHOOData failed: %v", err)
	}
	if len(entries) != 1 {
		t.Fatalf("got %d entries, want 1", len(entries))
	}
	if entries[0].URL != "https://www.who.int/emergencies/disease-outbreak-news/item/2026-DON638" {
		t.Fatalf("unexpected URL: %q", entries[0].URL)
	}
}

func TestParseReliefWeb(t *testing.T) {
	jsonBody := []byte(`{
		"data": [{
			"id": "401234",
			"fields": {
				"title": "Sudan Humanitarian Situation Report No. 42",
				"url_alias": "https://reliefweb.int/report/sudan/situation-report-42",
				"body": "Humanitarian agencies reached 120,000 displaced civilians with emergency food and medical aid.",
				"date": {"created": "2026-12-29T10:00:00+00:00"},
				"primary_country": {"name": "Sudan"},
				"source": [{"name": "UN OCHA"}]
			}
		}]
	}`)
	entries, err := Parse("reliefweb", "https://api.reliefweb.int/v1/reports", jsonBody)
	if err != nil {
		t.Fatalf("ParseReliefWeb failed: %v", err)
	}
	if len(entries) != 1 || entries[0].Author != "UN OCHA" {
		t.Fatalf("unexpected ReliefWeb result: %+v", entries)
	}
}

func TestParseRSSAndMedia(t *testing.T) {
	rssBody := []byte(`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <title>Test Wire</title>
    <item>
      <title>Central bank holds rates steady</title>
      <link>https://wire.example/rates?ref=rss</link>
      <description>&lt;p&gt;Policymakers voted unanimously to keep the benchmark rate unchanged.&lt;/p&gt;</description>
      <pubDate>Wed, 30 Dec 2026 14:00:00 GMT</pubDate>
      <media:content url="https://wire.example/img/bank.jpg" type="image/jpeg" />
    </item>
  </channel>
</rss>`)
	entries, err := Parse("rss", "https://wire.example/rss.xml", rssBody)
	if err != nil {
		t.Fatalf("ParseFeed failed: %v", err)
	}
	if len(entries) != 1 {
		t.Fatalf("got %d entries, want 1", len(entries))
	}
	if entries[0].ImageURL != "https://wire.example/img/bank.jpg" {
		t.Fatalf("unexpected image: %q", entries[0].ImageURL)
	}
	if entries[0].CanonicalURL != "https://wire.example/rates" {
		t.Fatalf("unexpected canonical URL: %q", entries[0].CanonicalURL)
	}
}
