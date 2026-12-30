package urlutil

import (
	"net"
	"testing"
)

func TestCanonicalizeStripsTrackersAndNormalizes(t *testing.T) {
	got := Canonicalize("HTTPS://Example.COM:443/news//world/?utm_source=twitter&id=42&fbclid=abc#section")
	want := "https://example.com/news/world?id=42"
	if got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
}

func TestValidateOutboundURLBlocksSSRF(t *testing.T) {
	bad := []string{
		"http://127.0.0.1/admin",
		"http://169.254.169.254/latest/meta-data",
		"http://localhost:8000/rss",
		"http://10.0.0.5/internal",
		"ftp://example.com/feed.xml",
		"https://user:pass@example.com/feed.xml",
		"http://service.internal/feed",
	}
	for _, u := range bad {
		if err := ValidateOutboundURL(u); err == nil {
			t.Errorf("expected SSRF block for %q", u)
		}
	}
	if err := ValidateOutboundURL("https://feeds.bbci.co.uk/news/world/rss.xml"); err != nil {
		t.Errorf("unexpected error for valid public URL: %v", err)
	}
	if IsPublicIP(net.ParseIP("100.64.0.1")) {
		t.Error("expected CGNAT IP to be rejected")
	}
}

func TestIsCommerceAndSlugify(t *testing.T) {
	if !IsCommerce("https://www.wired.com/coupons/nike-promo-code", "Nike Promo Codes 20% Off") {
		t.Error("expected coupon page to be flagged as commerce")
	}
	if IsCommerce("https://www.reuters.com/world/ftc-sues-fake-coupons", "FTC sues company over fake coupons") {
		t.Error("news story about coupons should not be flagged as commerce")
	}
	s := Slugify("Central Bank Raises Rates 25bps!", "https://example.com/a/1")
	if len(s) == 0 || s[:24] != "central-bank-raises-rate" {
		t.Fatalf("unexpected slug %q", s)
	}
}
