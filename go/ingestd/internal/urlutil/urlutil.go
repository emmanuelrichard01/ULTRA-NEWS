package urlutil

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"html"
	"net"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"unicode"
)

var trackingPrefixes = []string{
	"utm_", "at_", "ns_", "mc_", "ito", "cmpid", "icid", "ncid", "ga_", "hsa_", "oly_",
}

var trackingExact = map[string]struct{}{
	"fbclid": {}, "gclid": {}, "gbraid": {}, "wbraid": {}, "dclid": {},
	"msclkid": {}, "yclid": {}, "twclid": {}, "ttclid": {}, "igshid": {},
	"si": {}, "s": {}, "smid": {}, "smtyp": {}, "ocid": {}, "taid": {},
	"ref": {}, "ref_src": {}, "ref_url": {}, "referrer": {}, "source": {},
	"src": {}, "share": {}, "partner": {}, "guccounter": {}, "guce_referrer": {},
	"guce_referrer_sig": {}, "ved": {}, "usg": {}, "feature": {}, "campaign": {},
	"medium": {}, "outputtype": {}, "amp": {}, "__twitter_impression": {},
	"_hsenc": {}, "_hsmi": {}, "mkt_tok": {}, "trk": {}, "mod": {},
}

var blockedHostnames = map[string]struct{}{
	"localhost": {}, "localhost.localdomain": {}, "ip6-localhost": {},
	"ip6-loopback": {}, "metadata": {}, "metadata.google.internal": {},
	"metadata.goog": {}, "instance-data": {},
}

var blockedHostSuffixes = []string{".localhost", ".local", ".internal", ".home.arpa"}

var (
	reMultiSlash      = regexp.MustCompile(`/{2,}`)
	reHTMLTag         = regexp.MustCompile(`<[^>]*>`)
	reMultiSpace      = regexp.MustCompile(`\s+`)
	reCommerceSegment = regexp.MustCompile(`(?i)^(coupons?|promo-codes?|deals|shopping|affiliate)$`)
	reCommerceSlug    = regexp.MustCompile(`(?i)(^|-)(promo-codes?|coupon-codes?)(-|$)|^[a-z0-9]+-coupons?$`)
	reCommerceTitle   = regexp.MustCompile(`(?i)\b(promo codes?|coupon codes?|coupons?)\b.*(\b\d+% off\b|\boff\b|\bdeals?\b)|\b\d+% off\b.*\b(promo|coupon)`)
	reVideoPath       = regexp.MustCompile(`(?i)/(videos?|watch|video-news|clips?)(/|$)`)
	reNonSlug         = regexp.MustCompile(`[^a-z0-9]+`)
)

// Canonicalize strips analytics tracking parameters, fragments, default ports,
// and trailing slashes so two feeds pointing at the same article reconcile to
// one deterministic URL identity (byte-compatible with core/url_safety.py).
func Canonicalize(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	u, err := url.Parse(raw)
	if err != nil {
		return raw
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" {
		return raw
	}
	host := strings.TrimSuffix(strings.ToLower(u.Hostname()), ".")
	if host == "" {
		return raw
	}
	port := u.Port()
	if (scheme == "http" && port == "80") || (scheme == "https" && port == "443") {
		port = ""
	}
	netloc := host
	if strings.Contains(host, ":") {
		if port != "" {
			netloc = fmt.Sprintf("[%s]:%s", host, port)
		} else {
			netloc = fmt.Sprintf("[%s]", host)
		}
	} else if port != "" {
		netloc = host + ":" + port
	}

	path := u.Path
	if path == "" {
		path = "/"
	}
	path = reMultiSlash.ReplaceAllString(path, "/")
	if len(path) > 1 {
		path = strings.TrimRight(path, "/")
	}

	type kv struct{ k, v string }
	var kept []kv
	if u.RawQuery != "" {
		vals, err := url.ParseQuery(u.RawQuery)
		if err == nil {
			for k, vs := range vals {
				kl := strings.ToLower(k)
				if isTrackingParam(kl) {
					continue
				}
				for _, v := range vs {
					if v == "" {
						continue
					}
					kept = append(kept, kv{k: k, v: v})
				}
			}
		}
	}
	sort.Slice(kept, func(i, j int) bool {
		if kept[i].k != kept[j].k {
			return kept[i].k < kept[j].k
		}
		return kept[i].v < kept[j].v
	})
	var qparts []string
	for _, p := range kept {
		qparts = append(qparts, url.QueryEscape(p.k)+"="+url.QueryEscape(p.v))
	}
	out := scheme + "://" + netloc + path
	if len(qparts) > 0 {
		out += "?" + strings.Join(qparts, "&")
	}
	if len(out) > 1000 {
		return out[:1000]
	}
	return out
}

func isTrackingParam(kl string) bool {
	if _, ok := trackingExact[kl]; ok {
		return true
	}
	for _, p := range trackingPrefixes {
		if strings.HasPrefix(kl, p) {
			return true
		}
	}
	return false
}

// ValidateOutboundURL enforces SSRF rules on scheme, credentials, and host.
func ValidateOutboundURL(raw string) error {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return fmt.Errorf("invalid url: %w", err)
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" {
		return fmt.Errorf("blocked scheme %q", scheme)
	}
	if u.User != nil {
		return errors.New("credentials in URL are not allowed")
	}
	host := strings.TrimSuffix(strings.ToLower(u.Hostname()), ".")
	if host == "" {
		return errors.New("empty hostname")
	}
	if _, blocked := blockedHostnames[host]; blocked {
		return fmt.Errorf("blocked hostname %q", host)
	}
	for _, suf := range blockedHostSuffixes {
		if strings.HasSuffix(host, suf) {
			return fmt.Errorf("blocked host suffix %q", host)
		}
	}
	if ip := net.ParseIP(host); ip != nil {
		if !IsPublicIP(ip) {
			return fmt.Errorf("blocked non-public ip %s", ip)
		}
	}
	return nil
}

// IsPublicIP returns true only for globally routable unicast addresses.
func IsPublicIP(ip net.IP) bool {
	if ip == nil {
		return false
	}
	if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() ||
		ip.IsLinkLocalMulticast() || ip.IsMulticast() || ip.IsUnspecified() {
		return false
	}
	// Block CGNAT 100.64.0.0/10 and cloud metadata 169.254.169.254.
	if ip4 := ip.To4(); ip4 != nil {
		if ip4[0] == 100 && ip4[1] >= 64 && ip4[1] <= 127 {
			return false
		}
		if ip4[0] == 0 || ip4[0] >= 224 {
			return false
		}
	}
	return true
}

// SafeDialContext wraps a net.Dialer to resolve DNS and refuse connections to
// private, loopback, link-local, or metadata IPs (blocks DNS rebinding SSRF).
func SafeDialContext(dialer *net.Dialer) func(ctx context.Context, network, addr string) (net.Conn, error) {
	return func(ctx context.Context, network, addr string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(addr)
		if err != nil {
			return nil, err
		}
		ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
		if err != nil {
			return nil, err
		}
		var safeIPs []net.IP
		for _, ip := range ips {
			if IsPublicIP(ip.IP) {
				safeIPs = append(safeIPs, ip.IP)
			}
		}
		if len(safeIPs) == 0 {
			return nil, fmt.Errorf("ssrf guard blocked all resolved IPs for %s", host)
		}
		var lastErr error
		for _, ip := range safeIPs {
			conn, err := dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
			if err == nil {
				return conn, nil
			}
			lastErr = err
		}
		return nil, lastErr
	}
}

// IsCommerce returns true for affiliate coupons, promo codes, and shopping deals.
func IsCommerce(rawURL, title string) bool {
	if u, err := url.Parse(rawURL); err == nil {
		rawSegs := strings.Split(u.Path, "/")
		var segs []string
		for _, s := range rawSegs {
			if s != "" {
				segs = append(segs, s)
			}
		}
		if len(segs) > 1 {
			for _, seg := range segs[:len(segs)-1] {
				if reCommerceSegment.MatchString(seg) {
					return true
				}
			}
		}
		if len(segs) > 0 && reCommerceSlug.MatchString(segs[len(segs)-1]) {
			return true
		}
	}
	return reCommerceTitle.MatchString(title)
}

// LooksLikeVideoPage detects dedicated video URLs (/video/, /watch/, /clips/).
func LooksLikeVideoPage(rawURL string) bool {
	u, err := url.Parse(rawURL)
	if err != nil {
		return false
	}
	return reVideoPath.MatchString(u.Path)
}

// StripHTML converts markup to normalized plain text preserving word boundaries.
func StripHTML(raw string) string {
	if raw == "" {
		return ""
	}
	s := reHTMLTag.ReplaceAllString(raw, " ")
	s = html.UnescapeString(s)
	s = reHTMLTag.ReplaceAllString(s, " ")
	return strings.TrimSpace(reMultiSpace.ReplaceAllString(s, " "))
}

// Excerpt produces a clean ~40-word public excerpt from text/HTML.
func Excerpt(raw string, maxWords int) string {
	clean := StripHTML(raw)
	if clean == "" {
		return ""
	}
	words := strings.Fields(clean)
	if len(words) <= maxWords {
		return clean
	}
	return strings.Join(words[:maxWords], " ") + "…"
}

// ContentHash mirrors core.services.scraper.generate_content_hash.
func ContentHash(title, body string) string {
	norm := strings.Join(strings.Fields(strings.ToLower(title+" "+body)), " ")
	sum := sha256.Sum256([]byte(norm))
	return hex.EncodeToString(sum[:])
}

// Slugify builds an ASCII URL-safe slug with a deterministic hash suffix so
// bulk unnest inserts never collide on the unique core_article.slug index.
func Slugify(title, uniqueURL string) string {
	lower := strings.ToLower(strings.TrimSpace(title))
	var b strings.Builder
	for _, r := range lower {
		if r < 128 && (unicode.IsLetter(r) || unicode.IsDigit(r)) {
			b.WriteRune(r)
		} else {
			b.WriteByte('-')
		}
	}
	base := strings.Trim(reNonSlug.ReplaceAllString(b.String(), "-"), "-")
	if len(base) > 170 {
		base = strings.TrimRight(base[:170], "-")
	}
	sum := sha256.Sum256([]byte(uniqueURL))
	suffix := hex.EncodeToString(sum[:4]) // 8 hex chars
	if base == "" {
		return "article-" + suffix
	}
	return base + "-" + suffix
}
