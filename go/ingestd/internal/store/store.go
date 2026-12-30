package store

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/emmanuelrichard01/ultra-news/go/ingestd/internal/fetcher"
	"github.com/emmanuelrichard01/ultra-news/go/ingestd/internal/parsers"
	"github.com/emmanuelrichard01/ultra-news/go/ingestd/internal/urlutil"
)

const failureThreshold = 12

// Store wraps a tiny pgx connection pool (safe for Neon free-tier connection limits).
type Store struct {
	pool *pgxpool.Pool
}

// New opens a bounded pgxpool to Postgres.
func New(ctx context.Context, databaseURL string) (*Store, error) {
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, fmt.Errorf("parse DATABASE_URL: %w", err)
	}
	cfg.MaxConns = 4
	cfg.MinConns = 1
	cfg.MaxConnIdleTime = 30 * time.Second
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("connect postgres: %w", err)
	}
	return &Store{pool: pool}, nil
}

// Close closes the connection pool.
func (s *Store) Close() {
	if s.pool != nil {
		s.pool.Close()
	}
}

// LoadDueSources returns active sources due for polling (`next_fetch_at IS NULL OR next_fetch_at <= NOW()`),
// or all active sources when `forceAll` is true. Optional `tier` filters to wire|newsroom|primary.
func (s *Store) LoadDueSources(ctx context.Context, forceAll bool, tier string) ([]fetcher.Source, error) {
	query := `
		SELECT id, name, url, COALESCE(publisher_domain, ''), COALESCE(scraper_type, 'rss'),
		       COALESCE(source_type, 'news'), COALESCE(fetch_tier, 'newsroom'),
		       COALESCE(fetch_interval_minutes, 15), COALESCE(etag, ''), COALESCE(last_modified, ''),
		       COALESCE(consecutive_failures, 0), COALESCE(unchanged_streak, 0),
		       COALESCE(consecutive_empty_parses, 0)
		  FROM core_source
		 WHERE is_active = TRUE
		   AND ($1::boolean OR next_fetch_at IS NULL OR next_fetch_at <= NOW())
		   AND ($2::text = '' OR fetch_tier = $2::text)
		 ORDER BY CASE fetch_tier WHEN 'wire' THEN 0 WHEN 'newsroom' THEN 1 ELSE 2 END,
		          COALESCE(last_fetched_at, '1970-01-01'::timestamptz) ASC
	`
	rows, err := s.pool.Query(ctx, query, forceAll, strings.TrimSpace(tier))
	if err != nil {
		return nil, fmt.Errorf("load due sources: %w", err)
	}
	defer rows.Close()

	var out []fetcher.Source
	for rows.Next() {
		var src fetcher.Source
		if err := rows.Scan(
			&src.ID, &src.Name, &src.URL, &src.PublisherDomain, &src.ScraperType,
			&src.SourceType, &src.FetchTier, &src.FetchIntervalMinutes, &src.ETag,
			&src.LastModified, &src.ConsecutiveFailures, &src.UnchangedStreak,
			&src.ConsecutiveEmptyParses,
		); err != nil {
			return nil, fmt.Errorf("scan source: %w", err)
		}
		out = append(out, src)
	}
	return out, rows.Err()
}

// FilterKnownURLs checks all candidate raw and canonical URLs in ONE database round trip.
func (s *Store) FilterKnownURLs(ctx context.Context, candidates []string) (map[string]struct{}, error) {
	found := make(map[string]struct{})
	if len(candidates) == 0 {
		return found, nil
	}
	// Deduplicate input slice to keep parameter payload lean.
	uniq := make([]string, 0, len(candidates))
	seen := make(map[string]struct{}, len(candidates))
	for _, u := range candidates {
		if u == "" {
			continue
		}
		if _, ok := seen[u]; !ok {
			seen[u] = struct{}{}
			uniq = append(uniq, u)
		}
	}
	if len(uniq) == 0 {
		return found, nil
	}

	const q = `
		SELECT url, COALESCE(canonical_url, '')
		  FROM core_article
		 WHERE url = ANY($1::text[]) OR canonical_url = ANY($1::text[])
	`
	rows, err := s.pool.Query(ctx, q, uniq)
	if err != nil {
		return nil, fmt.Errorf("filter known urls: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var rawU, canonU string
		if err := rows.Scan(&rawU, &canonU); err != nil {
			return nil, err
		}
		if rawU != "" {
			found[rawU] = struct{}{}
		}
		if canonU != "" {
			found[canonU] = struct{}{}
		}
	}
	return found, rows.Err()
}

// NewArticle pairs a fetched entry with its originating source ID.
type NewArticle struct {
	SourceID int64
	Entry    parsers.Entry
}

// InsertArticlesBatch bulk-inserts all new articles in chunked unnest SQL statements
// (ON CONFLICT DO NOTHING) and offloads any embedded primary full text to R2.
func (s *Store) InsertArticlesBatch(
	ctx context.Context,
	items []NewArticle,
	storageURL string,
	uploadToken string,
) (int, error) {
	if len(items) == 0 {
		return 0, nil
	}

	const batchSize = 200
	insertedTotal := 0
	now := time.Now().UTC()

	for start := 0; start < len(items); start += batchSize {
		end := start + batchSize
		if end > len(items) {
			end = len(items)
		}
		chunk := items[start:end]

		n := len(chunk)
		titles := make([]string, n)
		slugs := make([]string, n)
		sourceIDs := make([]int64, n)
		urls := make([]string, n)
		canonURLs := make([]string, n)
		authors := make([]string, n)
		excerpts := make([]string, n)
		hashes := make([]string, n)
		pubDates := make([]time.Time, n)
		updDates := make([]*time.Time, n)
		imgURLs := make([]*string, n)
		vidURLs := make([]*string, n)
		tagsJSON := make([]string, n)

		for i, item := range chunk {
			e := item.Entry
			titles[i] = e.Title
			slugs[i] = urlutil.Slugify(e.Title, e.URL)
			sourceIDs[i] = item.SourceID
			urls[i] = e.URL
			canonURLs[i] = e.CanonicalURL
			authors[i] = e.Author
			excerpts[i] = e.Excerpt
			hashes[i] = e.ContentHash
			pubDates[i] = e.PublishedAt
			updDates[i] = e.SourceUpdatedAt
			if e.ImageURL != "" {
				img := e.ImageURL
				imgURLs[i] = &img
			}
			if e.VideoURL != "" {
				vid := e.VideoURL
				vidURLs[i] = &vid
			}
			tags := e.FeedTags
			if tags == nil {
				tags = []string{}
			}
			b, _ := json.Marshal(tags)
			tagsJSON[i] = string(b)
		}

		const insertSQL = `
			INSERT INTO core_article (
				title, slug, source_id, url, canonical_url, author,
				image_url, video_url, feed_tags, excerpt, content, content_hash,
				published_date, source_updated_at, created_at,
				is_primary_source, is_syndicated, wire_credit, independence_group_id,
				version_count, content_kind, cascade_role
			)
			SELECT
				u.title, u.slug, u.source_id, u.url, u.canonical_url, u.author,
				u.image_url, u.video_url, u.feed_tags::jsonb, u.excerpt, '', u.content_hash,
				u.published_date, u.source_updated_at, $14::timestamptz,
				FALSE, FALSE, '', '',
				1, 'report', ''
			FROM unnest(
				$1::text[], $2::text[], $3::bigint[], $4::text[], $5::text[], $6::text[],
				$7::text[], $8::text[], $9::text[], $10::text[], $11::text[],
				$12::timestamptz[], $13::timestamptz[]
			) AS u(
				title, slug, source_id, url, canonical_url, author,
				image_url, video_url, feed_tags, excerpt, content_hash,
				published_date, source_updated_at
			)
			ON CONFLICT DO NOTHING
			RETURNING id, url, source_id
		`
		rows, err := s.pool.Query(
			ctx, insertSQL,
			titles, slugs, sourceIDs, urls, canonURLs, authors,
			imgURLs, vidURLs, tagsJSON, excerpts, hashes,
			pubDates, updDates, now,
		)
		if err != nil {
			return insertedTotal, fmt.Errorf("bulk insert articles: %w", err)
		}

		insertedByURL := make(map[string]struct {
			id       int64
			sourceID int64
		})
		for rows.Next() {
			var aid, sid int64
			var u string
			if err := rows.Scan(&aid, &u, &sid); err != nil {
				rows.Close()
				return insertedTotal, err
			}
			insertedByURL[u] = struct {
				id       int64
				sourceID int64
			}{id: aid, sourceID: sid}
			insertedTotal++
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return insertedTotal, err
		}
		rows.Close()

		// Persist embedded primary full text (e.g. WHO DON, ReliefWeb) to R2 or Postgres.
		for _, item := range chunk {
			if item.Entry.RawBody == "" {
				continue
			}
			rec, ok := insertedByURL[item.Entry.URL]
			if !ok {
				continue
			}
			r2Key := ""
			rawContent := item.Entry.RawBody
			if storageURL != "" && uploadToken != "" {
				if key, err := uploadRawTextR2(ctx, storageURL, uploadToken, item.Entry.URL, item.Entry.RawBody); err == nil && key != "" {
					r2Key = key
					rawContent = ""
				}
			}
			_, _ = s.pool.Exec(
				ctx,
				`INSERT INTO core_rawdocument (source_id, article_id, url, raw_content, r2_key, fetched_at)
				 VALUES ($1, $2, $3, $4, $5, NOW())
				 ON CONFLICT (url) DO NOTHING`,
				rec.sourceID, rec.id, item.Entry.URL, rawContent, r2Key,
			)
		}
	}

	return insertedTotal, nil
}

// SourceHealthUpdate captures adaptive schedule and circuit-breaker state for one source.
type SourceHealthUpdate struct {
	ID                     int64
	Success                bool
	NotModified            bool
	ETag                   string
	LastModified           string
	ErrMsg                 string
	NewCount               int
	FreshEntriesSeen       int
	PrevFailures           int
	PrevUnchangedStreak    int
	PrevEmptyParses        int
	FetchTier              string
	BaseIntervalMinutes    int
}

// ComputeNextFetchMinutes calculates adaptive backoff interval by tier and unchanged streak.
func ComputeNextFetchMinutes(tier string, baseMinutes, unchangedStreak int) int {
	if baseMinutes <= 0 {
		baseMinutes = 15
	}
	switch strings.ToLower(tier) {
	case "wire":
		if baseMinutes > 5 {
			baseMinutes = 5
		}
	case "primary":
		if baseMinutes < 60 {
			baseMinutes = 60
		}
	}
	mult := 1.0
	if unchangedStreak >= 6 {
		mult = 2.0
	} else if unchangedStreak >= 3 {
		mult = 1.5
	}
	mins := int(math.Round(float64(baseMinutes) * mult))
	if mins < 3 {
		return 3
	}
	if mins > 120 {
		return 120
	}
	return mins
}

// UpdateSourceHealthBatch writes all source fetch outcomes in one batched unnest UPDATE.
func (s *Store) UpdateSourceHealthBatch(ctx context.Context, updates []SourceHealthUpdate) error {
	if len(updates) == 0 {
		return nil
	}
	now := time.Now().UTC()
	n := len(updates)
	ids := make([]int64, n)
	lastSuccess := make([]*time.Time, n)
	failures := make([]int, n)
	lastErr := make([]string, n)
	etags := make([]*string, n)
	lastMods := make([]*string, n)
	streaks := make([]int, n)
	empties := make([]int, n)
	nextFetch := make([]time.Time, n)
	deactivate := make([]bool, n)
	deactReason := make([]string, n)

	for i, u := range updates {
		ids[i] = u.ID
		if u.Success {
			t := now
			lastSuccess[i] = &t
			failures[i] = 0
			lastErr[i] = ""
			if u.ETag != "" {
				v := u.ETag
				etags[i] = &v
			}
			if u.LastModified != "" {
				v := u.LastModified
				lastMods[i] = &v
			}
			if u.NewCount > 0 {
				streaks[i] = 0
			} else {
				streaks[i] = minInt(u.PrevUnchangedStreak+1, 1000)
			}
			if u.NotModified {
				empties[i] = u.PrevEmptyParses
			} else if u.FreshEntriesSeen > 0 {
				empties[i] = 0
			} else {
				empties[i] = minInt(u.PrevEmptyParses+1, 1000)
			}
			mins := ComputeNextFetchMinutes(u.FetchTier, u.BaseIntervalMinutes, streaks[i])
			nextFetch[i] = now.Add(time.Duration(mins) * time.Minute)
		} else {
			f := u.PrevFailures + 1
			failures[i] = f
			msg := u.ErrMsg
			if len(msg) > 300 {
				msg = msg[:300]
			}
			lastErr[i] = msg
			streaks[i] = u.PrevUnchangedStreak
			empties[i] = u.PrevEmptyParses
			// Exponential retry backoff on failures: 15m -> 30m -> 60m.
			retryMins := minInt(60, 15*(1<<minInt(f-1, 2)))
			nextFetch[i] = now.Add(time.Duration(retryMins) * time.Minute)
			if f >= failureThreshold {
				deactivate[i] = true
				reason := fmt.Sprintf("Auto-disabled after %d consecutive failures: %s", f, msg)
				if len(reason) > 300 {
					reason = reason[:300]
				}
				deactReason[i] = reason
			}
		}
	}

	const q = `
		UPDATE core_source AS s
		   SET last_fetched_at = $12::timestamptz,
		       last_success_at = COALESCE(u.last_success_at, s.last_success_at),
		       consecutive_failures = u.failures,
		       last_error = u.last_err,
		       etag = COALESCE(u.etag, s.etag),
		       last_modified = COALESCE(u.last_mod, s.last_modified),
		       unchanged_streak = u.streak,
		       consecutive_empty_parses = u.empties,
		       next_fetch_at = u.next_fetch,
		       is_active = CASE WHEN u.deactivate THEN FALSE ELSE s.is_active END,
		       deactivated_reason = CASE WHEN u.deactivate THEN u.deact_reason ELSE s.deactivated_reason END
		  FROM unnest(
		       $1::bigint[], $2::timestamptz[], $3::int[], $4::text[],
		       $5::text[], $6::text[], $7::int[], $8::int[],
		       $9::timestamptz[], $10::boolean[], $11::text[]
		  ) AS u(
		       id, last_success_at, failures, last_err,
		       etag, last_mod, streak, empties,
		       next_fetch, deactivate, deact_reason
		  )
		 WHERE s.id = u.id
	`
	_, err := s.pool.Exec(
		ctx, q,
		ids, lastSuccess, failures, lastErr,
		etags, lastMods, streaks, empties,
		nextFetch, deactivate, deactReason, now,
	)
	return err
}

// DrainWebSubInbox pulls any WebSub push payloads queued by ultra-news-edge in
// R2 (`websub-inbox/`), matches them to active sources by feed/domain URL,
// returns parsed entries ready for insertion, and deletes processed keys.
func (s *Store) DrainWebSubInbox(
	ctx context.Context,
	storageURL string,
	uploadToken string,
	sourcesByDomain map[string]int64,
) ([]NewArticle, int) {
	if storageURL == "" || uploadToken == "" {
		return nil, 0
	}
	base := strings.TrimRight(storageURL, "/")
	client := &http.Client{Timeout: 10 * time.Second}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/websub-inbox/", nil)
	if err != nil {
		return nil, 0
	}
	req.Header.Set("Authorization", "Bearer "+uploadToken)
	resp, err := client.Do(req)
	if err != nil || resp.StatusCode != http.StatusOK {
		if resp != nil {
			resp.Body.Close()
		}
		return nil, 0
	}
	defer resp.Body.Close()

	var listed struct {
		Objects []struct {
			Key string `json:"key"`
		} `json:"objects"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&listed); err != nil || len(listed.Objects) == 0 {
		return nil, 0
	}

	var collected []NewArticle
	drained := 0
	for _, obj := range listed.Objects {
		if !strings.HasPrefix(obj.Key, "websub-inbox/") {
			continue
		}
		getReq, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/"+obj.Key, nil)
		if err != nil {
			continue
		}
		getReq.Header.Set("Authorization", "Bearer "+uploadToken)
		getResp, err := client.Do(getReq)
		if err != nil || getResp.StatusCode != http.StatusOK {
			if getResp != nil {
				getResp.Body.Close()
			}
			continue
		}
		body, _ := io.ReadAll(io.LimitReader(getResp.Body, fetcher.MaxBodyBytes))
		getResp.Body.Close()

		entries, parseErr := parsers.ParseFeed("", body)
		if parseErr == nil {
			for _, e := range entries {
				sid := matchSourceDomain(e.URL, sourcesByDomain)
				if sid > 0 {
					collected = append(collected, NewArticle{SourceID: sid, Entry: e})
				}
			}
		}

		delReq, _ := http.NewRequestWithContext(ctx, http.MethodDelete, base+"/"+obj.Key, nil)
		if delReq != nil {
			delReq.Header.Set("Authorization", "Bearer "+uploadToken)
			if delResp, err := client.Do(delReq); err == nil {
				delResp.Body.Close()
			}
		}
		drained++
	}
	return collected, drained
}

func matchSourceDomain(articleURL string, byDomain map[string]int64) int64 {
	canon := urlutil.Canonicalize(articleURL)
	for domain, sid := range byDomain {
		if domain != "" && strings.Contains(canon, domain) {
			return sid
		}
	}
	return 0
}

func uploadRawTextR2(ctx context.Context, storageURL, token, articleURL, text string) (string, error) {
	sum := sha256.Sum256([]byte(articleURL))
	key := "raw-docs/" + hex.EncodeToString(sum[:16]) + ".txt.gz"
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	if _, err := gz.Write([]byte(text)); err != nil {
		return "", err
	}
	if err := gz.Close(); err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(
		ctx, http.MethodPut, strings.TrimRight(storageURL, "/")+"/"+key, &buf,
	)
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/gzip")
	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusCreated {
		return "", fmt.Errorf("r2 status %d", resp.StatusCode)
	}
	return key, nil
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}
