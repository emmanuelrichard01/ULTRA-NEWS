package parsers

import (
	"bytes"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"html"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/mmcdole/gofeed"

	"github.com/emmanuelrichard01/ultra-news/go/ingestd/internal/urlutil"
)

// Entry is the normalized article record emitted by every protocol parser
// (RSS/Atom, JSON Feed, Google News Sitemap, WHO OData, ReliefWeb, SEC EDGAR).
type Entry struct {
	Title           string
	URL             string
	CanonicalURL    string
	Author          string
	Excerpt         string
	RawBody         string // Only populated for primary/JSON-embedded full text
	ContentHash     string
	PublishedAt     time.Time
	SourceUpdatedAt *time.Time
	ImageURL        string
	VideoURL        string
	FeedTags        []string
}

var (
	reImgSrc = regexp.MustCompile(`(?i)<img\b[^>]*\b(?:src|data-src|data-lazy-src)=["']([^"']+)["']`)
	reBadImg = regexp.MustCompile(`(?i)(?:no-?image|placeholder|default-?thumb|facebook-default|pixel|spacer|1x1|avatar|favicon|logo\.svg|\.svg(?:\?|$))`)
)

// Parse dispatches raw bytes to the right protocol parser based on scraper_type.
func Parse(scraperType, feedURL string, body []byte) ([]Entry, error) {
	switch strings.ToLower(strings.TrimSpace(scraperType)) {
	case "sitemap", "news_sitemap":
		return ParseNewsSitemap(feedURL, body)
	case "who_odata":
		return ParseWHOOData(feedURL, body)
	case "reliefweb":
		return ParseReliefWeb(body)
	case "sec_edgar":
		return ParseSECEdgar(feedURL, body)
	case "json_api":
		if strings.Contains(strings.ToLower(feedURL), "who.int") {
			return ParseWHOOData(feedURL, body)
		}
		if strings.Contains(strings.ToLower(feedURL), "reliefweb.int") {
			return ParseReliefWeb(body)
		}
		return ParseFeed(feedURL, body)
	default:
		return ParseFeed(feedURL, body)
	}
}

// ParseFeed parses RSS 0.9/1.0/2.0, Atom 0.3/1.0, and JSON Feed 1.0/1.1 via gofeed.
func ParseFeed(feedURL string, body []byte) ([]Entry, error) {
	fp := gofeed.NewParser()
	feed, err := fp.Parse(bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("feed parse failed: %w", err)
	}
	if feed == nil || len(feed.Items) == 0 {
		return nil, fmt.Errorf("empty feed (0 items)")
	}

	now := time.Now().UTC()
	out := make([]Entry, 0, len(feed.Items))
	for _, item := range feed.Items {
		rawURL := strings.TrimSpace(item.Link)
		if rawURL == "" && len(item.Links) > 0 {
			rawURL = strings.TrimSpace(item.Links[0])
		}
		if rawURL == "" {
			continue
		}
		rawURL = resolveRelative(feedURL, rawURL)
		title := urlutil.StripHTML(item.Title)
		if title == "" {
			title = "Untitled"
		}
		if urlutil.IsCommerce(rawURL, title) {
			continue
		}

		pub := now
		if item.PublishedParsed != nil {
			pub = item.PublishedParsed.UTC()
		} else if item.UpdatedParsed != nil {
			pub = item.UpdatedParsed.UTC()
		}
		var updated *time.Time
		if item.UpdatedParsed != nil {
			u := item.UpdatedParsed.UTC()
			if absDuration(u.Sub(pub)) >= time.Minute {
				updated = &u
			}
		}

		summary := item.Description
		if summary == "" {
			summary = item.Content
		}
		author := ""
		if item.Author != nil && item.Author.Name != "" {
			author = urlutil.StripHTML(item.Author.Name)
		} else if len(item.Authors) > 0 && item.Authors[0].Name != "" {
			author = urlutil.StripHTML(item.Authors[0].Name)
		}
		if len(author) > 255 {
			author = author[:255]
		}

		tags := make([]string, 0, 8)
		seenTags := map[string]struct{}{}
		for _, cat := range item.Categories {
			t := strings.TrimSpace(cat)
			if t == "" || len(t) > 40 {
				continue
			}
			if _, dup := seenTags[t]; !dup {
				seenTags[t] = struct{}{}
				tags = append(tags, t)
				if len(tags) >= 8 {
					break
				}
			}
		}

		imgURL, vidURL := extractMedia(item, rawURL)
		if vidURL == "" && urlutil.LooksLikeVideoPage(rawURL) {
			vidURL = rawURL
		}

		excerpt := urlutil.Excerpt(summary, 40)
		canon := urlutil.Canonicalize(rawURL)
		if canon == "" {
			canon = rawURL
		}

		out = append(out, Entry{
			Title:           truncate(title, 500),
			URL:             truncate(rawURL, 1000),
			CanonicalURL:    truncate(canon, 1000),
			Author:          author,
			Excerpt:         excerpt,
			ContentHash:     urlutil.ContentHash(title, summary),
			PublishedAt:     pub,
			SourceUpdatedAt: updated,
			ImageURL:        truncate(imgURL, 1000),
			VideoURL:        truncate(vidURL, 1000),
			FeedTags:        tags,
		})
	}
	return dedupeEntries(out), nil
}

// ParseNewsSitemap parses Google News Sitemap XML (<urlset> with <news:news>).
func ParseNewsSitemap(sitemapURL string, body []byte) ([]Entry, error) {
	type newsTag struct {
		Title           string `xml:"title"`
		PublicationDate string `xml:"publication_date"`
		Keywords        string `xml:"keywords"`
	}
	type imageTag struct {
		Loc string `xml:"loc"`
	}
	type urlItem struct {
		Loc     string     `xml:"loc"`
		LastMod string     `xml:"lastmod"`
		News    []newsTag  `xml:"news"`
		Images  []imageTag `xml:"image"`
	}
	type urlSet struct {
		URLs []urlItem `xml:"url"`
	}

	var doc urlSet
	if err := xml.Unmarshal(body, &doc); err != nil {
		return nil, fmt.Errorf("sitemap xml parse failed: %w", err)
	}
	if len(doc.URLs) == 0 {
		return nil, fmt.Errorf("empty news sitemap (0 urls)")
	}

	now := time.Now().UTC()
	out := make([]Entry, 0, len(doc.URLs))
	for _, u := range doc.URLs {
		rawURL := resolveRelative(sitemapURL, strings.TrimSpace(u.Loc))
		if rawURL == "" {
			continue
		}
		title := ""
		pub := now
		var tags []string
		if len(u.News) > 0 {
			title = urlutil.StripHTML(u.News[0].Title)
			if dt, ok := parseFlexibleTime(u.News[0].PublicationDate); ok {
				pub = dt
			}
			if u.News[0].Keywords != "" {
				for _, kw := range strings.Split(u.News[0].Keywords, ",") {
					kw = strings.TrimSpace(kw)
					if kw != "" && len(kw) <= 40 && len(tags) < 8 {
						tags = append(tags, kw)
					}
				}
			}
		}
		if title == "" {
			continue
		}
		if pub.Equal(now) && u.LastMod != "" {
			if dt, ok := parseFlexibleTime(u.LastMod); ok {
				pub = dt
			}
		}
		if urlutil.IsCommerce(rawURL, title) {
			continue
		}
		imgURL := ""
		if len(u.Images) > 0 {
			cand := resolveRelative(rawURL, strings.TrimSpace(u.Images[0].Loc))
			if cand != "" && !reBadImg.MatchString(cand) {
				imgURL = cand
			}
		}
		canon := urlutil.Canonicalize(rawURL)
		out = append(out, Entry{
			Title:        truncate(title, 500),
			URL:          truncate(rawURL, 1000),
			CanonicalURL: truncate(canon, 1000),
			Excerpt:      "",
			ContentHash:  urlutil.ContentHash(title, ""),
			PublishedAt:  pub,
			ImageURL:     truncate(imgURL, 1000),
			FeedTags:     tags,
		})
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("news sitemap had 0 titled news entries")
	}
	return dedupeEntries(out), nil
}

// ParseWHOOData parses WHO News and WHO Disease Outbreak News (DON) OData JSON.
func ParseWHOOData(feedURL string, body []byte) ([]Entry, error) {
	var payload struct {
		Value []map[string]any `json:"value"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, fmt.Errorf("who odata json parse failed: %w", err)
	}
	if len(payload.Value) == 0 {
		return nil, fmt.Errorf("empty who odata payload")
	}
	isDON := strings.Contains(strings.ToLower(feedURL), "diseaseoutbreaknews")
	prefix := "https://www.who.int/news/item"
	tags := []string{"health"}
	if isDON {
		prefix = "https://www.who.int/emergencies/disease-outbreak-news/item"
		tags = []string{"health", "disease-outbreak"}
	}

	now := time.Now().UTC()
	out := make([]Entry, 0, len(payload.Value))
	for _, item := range payload.Value {
		title := urlutil.StripHTML(firstNonEmpty(strField(item, "OverrideTitle"), strField(item, "Title")))
		path := strings.TrimSpace(firstNonEmpty(strField(item, "ItemDefaultUrl"), strField(item, "UrlName")))
		if title == "" || path == "" {
			continue
		}
		itemURL := path
		if !strings.HasPrefix(path, "http://") && !strings.HasPrefix(path, "https://") {
			itemURL = prefix + "/" + strings.TrimLeft(path, "/")
		}
		rawDT := firstNonEmpty(
			strField(item, "PublicationDateAndTime"),
			strField(item, "PublicationDate"),
			strField(item, "DateCreated"),
		)
		pub := now
		if dt, ok := parseFlexibleTime(rawDT); ok {
			pub = dt
		}
		var parts []string
		for _, k := range []string{"Summary", "Overview", "Assessment", "Epidemiology", "Advice"} {
			if v := strings.TrimSpace(strField(item, k)); v != "" {
				parts = append(parts, v)
			}
		}
		fullBody := strings.Join(parts, "\n\n")
		summary := title
		if len(parts) > 0 {
			summary = parts[0]
		}
		thumb := strings.TrimSpace(strField(item, "ThumbnailUrl"))
		if thumb != "" && !strings.HasPrefix(thumb, "http://") && !strings.HasPrefix(thumb, "https://") {
			thumb = resolveRelative("https://www.who.int/", thumb)
		}
		rawBody := ""
		if len(fullBody) > 220 {
			rawBody = fullBody
		}
		canon := urlutil.Canonicalize(itemURL)
		out = append(out, Entry{
			Title:        truncate(title, 500),
			URL:          truncate(itemURL, 1000),
			CanonicalURL: truncate(canon, 1000),
			Author:       "World Health Organization",
			Excerpt:      urlutil.Excerpt(summary, 40),
			RawBody:      rawBody,
			ContentHash:  urlutil.ContentHash(title, fullBody),
			PublishedAt:  pub,
			ImageURL:     truncate(thumb, 1000),
			FeedTags:     tags,
		})
	}
	return dedupeEntries(out), nil
}

// ParseReliefWeb parses UN OCHA ReliefWeb v1/v2 JSON reports API responses.
func ParseReliefWeb(body []byte) ([]Entry, error) {
	var payload struct {
		Data []struct {
			ID     string `json:"id"`
			Fields struct {
				Title     string `json:"title"`
				URL       string `json:"url"`
				URLAlias  string `json:"url_alias"`
				Body      string `json:"body"`
				Date      struct {
					Created  string `json:"created"`
					Original string `json:"original"`
				} `json:"date"`
				PrimaryCountry struct {
					Name string `json:"name"`
				} `json:"primary_country"`
				Source []struct {
					Name string `json:"name"`
				} `json:"source"`
			} `json:"fields"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, fmt.Errorf("reliefweb json parse failed: %w", err)
	}
	if len(payload.Data) == 0 {
		return nil, fmt.Errorf("empty reliefweb payload")
	}

	now := time.Now().UTC()
	out := make([]Entry, 0, len(payload.Data))
	for _, row := range payload.Data {
		f := row.Fields
		title := urlutil.StripHTML(f.Title)
		itemURL := strings.TrimSpace(firstNonEmpty(f.URLAlias, f.URL))
		if title == "" || itemURL == "" {
			continue
		}
		pub := now
		if dt, ok := parseFlexibleTime(firstNonEmpty(f.Date.Created, f.Date.Original)); ok {
			pub = dt
		}
		author := "ReliefWeb / UN OCHA"
		if len(f.Source) > 0 && f.Source[0].Name != "" {
			author = truncate(f.Source[0].Name, 255)
		}
		tags := []string{"humanitarian"}
		if f.PrimaryCountry.Name != "" && len(f.PrimaryCountry.Name) <= 40 {
			tags = append(tags, f.PrimaryCountry.Name)
		}
		rawBody := ""
		if len(f.Body) > 220 {
			rawBody = f.Body
		}
		canon := urlutil.Canonicalize(itemURL)
		out = append(out, Entry{
			Title:        truncate(title, 500),
			URL:          truncate(itemURL, 1000),
			CanonicalURL: truncate(canon, 1000),
			Author:       author,
			Excerpt:      urlutil.Excerpt(firstNonEmpty(f.Body, title), 40),
			RawBody:      rawBody,
			ContentHash:  urlutil.ContentHash(title, f.Body),
			PublishedAt:  pub,
			FeedTags:     tags,
		})
	}
	return dedupeEntries(out), nil
}

// ParseSECEdgar parses SEC EDGAR Atom feeds (e.g. 8-K current reports) and
// normalizes terse filing titles into readable news headlines.
func ParseSECEdgar(feedURL string, body []byte) ([]Entry, error) {
	entries, err := ParseFeed(feedURL, body)
	if err != nil {
		return nil, err
	}
	for i := range entries {
		entries[i].Author = "U.S. Securities and Exchange Commission"
		if len(entries[i].FeedTags) == 0 {
			entries[i].FeedTags = []string{"markets", "sec-filing"}
		}
	}
	return entries, nil
}

func extractMedia(item *gofeed.Item, baseURL string) (imageURL string, videoURL string) {
	// 1. Standard RSS/Atom image field.
	if item.Image != nil && item.Image.URL != "" {
		cand := resolveRelative(baseURL, strings.TrimSpace(item.Image.URL))
		if cand != "" && !reBadImg.MatchString(cand) {
			imageURL = cand
		}
	}
	// 2. Enclosures.
	for _, enc := range item.Enclosures {
		u := resolveRelative(baseURL, strings.TrimSpace(enc.URL))
		if u == "" {
			continue
		}
		t := strings.ToLower(enc.Type)
		if strings.HasPrefix(t, "video/") {
			if videoURL == "" {
				videoURL = u
			}
		} else if strings.HasPrefix(t, "image/") && imageURL == "" && !reBadImg.MatchString(u) {
			imageURL = u
		}
	}
	// 3. media:content / media:thumbnail extensions.
	if mediaExt, ok := item.Extensions["media"]; ok {
		for _, mc := range mediaExt["content"] {
			u := resolveRelative(baseURL, strings.TrimSpace(mc.Attrs["url"]))
			if u == "" {
				continue
			}
			t := strings.ToLower(mc.Attrs["type"])
			med := strings.ToLower(mc.Attrs["medium"])
			if strings.HasPrefix(t, "video/") || med == "video" {
				if videoURL == "" {
					videoURL = u
				}
			} else if imageURL == "" && !reBadImg.MatchString(u) {
				imageURL = u
			}
		}
		if imageURL == "" {
			for _, mt := range mediaExt["thumbnail"] {
				u := resolveRelative(baseURL, strings.TrimSpace(mt.Attrs["url"]))
				if u != "" && !reBadImg.MatchString(u) {
					imageURL = u
					break
				}
			}
		}
	}
	// 4. Fallback <img src> inside HTML description/content.
	if imageURL == "" {
		blob := item.Content + "\n" + item.Description
		for _, m := range reImgSrc.FindAllStringSubmatch(blob, 6) {
			cand := resolveRelative(baseURL, strings.TrimSpace(html.UnescapeString(m[1])))
			if cand != "" && !reBadImg.MatchString(cand) {
				imageURL = cand
				break
			}
		}
	}
	return imageURL, videoURL
}

func dedupeEntries(in []Entry) []Entry {
	sort.SliceStable(in, func(i, j int) bool {
		return in[i].PublishedAt.After(in[j].PublishedAt)
	})
	seen := make(map[string]struct{}, len(in))
	out := make([]Entry, 0, len(in))
	for _, e := range in {
		key := e.CanonicalURL
		if key == "" {
			key = e.URL
		}
		if key == "" {
			continue
		}
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, e)
	}
	return out
}

func resolveRelative(baseStr, refStr string) string {
	refStr = strings.TrimSpace(refStr)
	if refStr == "" {
		return ""
	}
	if strings.HasPrefix(refStr, "http://") || strings.HasPrefix(refStr, "https://") {
		return refStr
	}
	base, err := url.Parse(baseStr)
	if err != nil {
		return refStr
	}
	ref, err := url.Parse(refStr)
	if err != nil {
		return refStr
	}
	return base.ResolveReference(ref).String()
}

func parseFlexibleTime(s string) (time.Time, bool) {
	s = strings.TrimSpace(s)
	if s == "" {
		return time.Time{}, false
	}
	layouts := []string{
		time.RFC3339,
		time.RFC3339Nano,
		time.RFC1123Z,
		time.RFC1123,
		"2006-01-02T15:04:05Z",
		"2006-01-02 15:04:05",
		"2006-01-02",
	}
	for _, layout := range layouts {
		if t, err := time.Parse(layout, s); err == nil {
			return t.UTC(), true
		}
	}
	return time.Time{}, false
}

func strField(m map[string]any, key string) string {
	v, ok := m[key]
	if !ok || v == nil {
		return ""
	}
	s, _ := v.(string)
	return s
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

func truncate(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max]
}

func absDuration(d time.Duration) time.Duration {
	if d < 0 {
		return -d
	}
	return d
}
