package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"os"
	"strings"
	"time"

	"github.com/emmanuelrichard01/ultra-news/go/ingestd/internal/fetcher"
	"github.com/emmanuelrichard01/ultra-news/go/ingestd/internal/store"
)

type Summary struct {
	ElapsedSeconds  float64 `json:"elapsed_seconds"`
	SourcesDue      int     `json:"sources_due"`
	SourcesOK       int     `json:"sources_ok"`
	Sources304      int     `json:"sources_304"`
	SourcesFailed   int     `json:"sources_failed"`
	ArticlesFetched int     `json:"articles_fetched"`
	ArticlesNew     int     `json:"articles_new"`
	WebSubDrained   int     `json:"websub_drained"`
}

func main() {
	concurrency := flag.Int("concurrency", 32, "Maximum concurrent HTTP/2 feed fetches")
	maxAgeDays := flag.Int("max-age-days", 14, "Discard articles older than N days")
	maxEntries := flag.Int("max-entries", 40, "Maximum newest entries considered per feed")
	forceAll := flag.Bool("force-all", false, "Ignore next_fetch_at and poll every active source")
	tier := flag.String("tier", "", "Optional fetch_tier filter: wire, newsroom, or primary")
	dryRun := flag.Bool("dry-run", false, "Fetch and parse feeds without writing to Postgres")
	jsonOut := flag.Bool("json", false, "Emit machine-readable JSON summary on stdout")
	timeoutSec := flag.Int("timeout", 180, "Global deadline in seconds")
	flag.Parse()

	dbURL := strings.TrimSpace(os.Getenv("DATABASE_URL"))
	if dbURL == "" {
		log.Fatal("DATABASE_URL environment variable is required")
	}
	storageURL := strings.TrimSpace(os.Getenv("AUDIO_STORAGE_URL"))
	uploadToken := strings.TrimSpace(os.Getenv("AUDIO_UPLOAD_TOKEN"))

	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(*timeoutSec)*time.Second)
	defer cancel()

	started := time.Now()
	st, err := store.New(ctx, dbURL)
	if err != nil {
		log.Fatalf("database init failed: %v", err)
	}
	defer st.Close()

	sources, err := st.LoadDueSources(ctx, *forceAll, *tier)
	if err != nil {
		log.Fatalf("load sources failed: %v", err)
	}

	byDomain := make(map[string]int64, len(sources))
	for _, s := range sources {
		if s.PublisherDomain != "" {
			byDomain[s.PublisherDomain] = s.ID
		}
	}

	client := fetcher.New()
	outcomes := client.FetchAll(ctx, sources, *concurrency)

	cutoff := time.Now().UTC().Add(-time.Duration(*maxAgeDays) * 24 * time.Hour)
	var allCandidates []string
	var pending []store.NewArticle
	freshBySource := make(map[int64]int, len(sources))

	summary := Summary{SourcesDue: len(sources)}
	for _, out := range outcomes {
		if out.Err != nil {
			summary.SourcesFailed++
			log.Printf("WARN fetch failed [%s]: %v", out.Source.Name, out.Err)
			continue
		}
		if out.NotModified {
			summary.Sources304++
			continue
		}
		summary.SourcesOK++

		entries := out.Entries
		if *maxEntries > 0 && len(entries) > *maxEntries {
			entries = entries[:*maxEntries]
		}
		for _, e := range entries {
			if *maxAgeDays > 0 && e.PublishedAt.Before(cutoff) {
				continue
			}
			freshBySource[out.Source.ID]++
			summary.ArticlesFetched++
			allCandidates = append(allCandidates, e.URL, e.CanonicalURL)
			pending = append(pending, store.NewArticle{SourceID: out.Source.ID, Entry: e})
		}
	}

	// Drain any real-time WebSub pushes staged by ultra-news-edge in R2.
	if !*dryRun {
		websubItems, drained := st.DrainWebSubInbox(ctx, storageURL, uploadToken, byDomain)
		summary.WebSubDrained = drained
		for _, item := range websubItems {
			allCandidates = append(allCandidates, item.Entry.URL, item.Entry.CanonicalURL)
			pending = append(pending, item)
		}
	}

	// Single round-trip URL deduplication across all fetched articles.
	known, err := st.FilterKnownURLs(ctx, allCandidates)
	if err != nil {
		log.Fatalf("dedup query failed: %v", err)
	}

	seenRun := make(map[string]struct{}, len(pending))
	toInsert := make([]store.NewArticle, 0, len(pending))
	newBySource := make(map[int64]int)
	for _, item := range pending {
		u := item.Entry.URL
		c := item.Entry.CanonicalURL
		if _, ok := known[u]; ok {
			continue
		}
		if _, ok := known[c]; ok {
			continue
		}
		if _, ok := seenRun[c]; ok {
			continue
		}
		seenRun[c] = struct{}{}
		toInsert = append(toInsert, item)
		newBySource[item.SourceID]++
	}

	if !*dryRun {
		inserted, err := st.InsertArticlesBatch(ctx, toInsert, storageURL, uploadToken)
		if err != nil {
			log.Fatalf("bulk insert failed: %v", err)
		}
		summary.ArticlesNew = inserted

		healthUpdates := make([]store.SourceHealthUpdate, 0, len(outcomes))
		for _, out := range outcomes {
			upd := store.SourceHealthUpdate{
				ID:                  out.Source.ID,
				Success:             out.Err == nil,
				NotModified:         out.NotModified,
				ETag:                out.ETag,
				LastModified:        out.LastMod,
				NewCount:            newBySource[out.Source.ID],
				FreshEntriesSeen:    freshBySource[out.Source.ID],
				PrevFailures:        out.Source.ConsecutiveFailures,
				PrevUnchangedStreak: out.Source.UnchangedStreak,
				PrevEmptyParses:     out.Source.ConsecutiveEmptyParses,
				FetchTier:           out.Source.FetchTier,
				BaseIntervalMinutes: out.Source.FetchIntervalMinutes,
			}
			if out.Err != nil {
				upd.ErrMsg = out.Err.Error()
			}
			healthUpdates = append(healthUpdates, upd)
		}
		if err := st.UpdateSourceHealthBatch(ctx, healthUpdates); err != nil {
			log.Fatalf("source health update failed: %v", err)
		}
	} else {
		summary.ArticlesNew = len(toInsert)
	}

	summary.ElapsedSeconds = float64(time.Since(started).Milliseconds()) / 1000.0
	if *jsonOut {
		enc := json.NewEncoder(os.Stdout)
		_ = enc.Encode(summary)
	} else {
		fmt.Printf(
			"ingestd complete in %.2fs — %d due sources (%d ok, %d 304, %d failed), %d new articles inserted (%d fetched, %d websub drained)\n",
			summary.ElapsedSeconds, summary.SourcesDue, summary.SourcesOK, summary.Sources304,
			summary.SourcesFailed, summary.ArticlesNew, summary.ArticlesFetched, summary.WebSubDrained,
		)
	}

	// Only fail non-zero when EVERY due source failed (mirrors run_pipeline.py alerting).
	if summary.SourcesDue > 0 && summary.SourcesFailed == summary.SourcesDue {
		os.Exit(1)
	}
}
