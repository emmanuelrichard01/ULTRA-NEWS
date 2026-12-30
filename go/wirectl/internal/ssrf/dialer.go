// Package ssrf provides a TCP-socket-level SSRF and DNS-rebinding guard.
//
// Pre-validating URLs with net.LookupIP before calling net/http is vulnerable
// to TOCTOU DNS-rebinding (TTL=0 flip from a public IP to 169.254.169.254 or
// 127.0.0.1 between validation and connect) as well as open HTTP 30x redirects
// to internal endpoints. Hooking net.Dialer.Control inspects the kernel-target
// resolved netip.Addr after DNS resolution and immediately before connect(2)
// on every TCP connection and redirect hop.
package ssrf

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"syscall"
	"time"
)

// ErrBlockedAddress is returned (wrapped with the specific reason and IP)
// whenever a connection attempt targets a non-public or disallowed address.
var ErrBlockedAddress = errors.New("ssrf: blocked non-public IP address")

// Pre-parsed special CIDR blocks beyond netip.Addr's built-in classifiers.
var (
	// RFC 1122 "this host on this network" — on Linux, connect(0.x.y.z) routes to loopback.
	ipv4ThisNetwork = netip.MustParsePrefix("0.0.0.0/8")
	// RFC 6598 Carrier-Grade NAT / shared address space (also Alibaba Cloud metadata 100.100.100.200).
	ipv4SharedCGNAT = netip.MustParsePrefix("100.64.0.0/10")
	// RFC 6890 / IETF protocol assignments (192.0.0.0/24).
	ipv4IETFProtocol = netip.MustParsePrefix("192.0.0.0/24")
	// RFC 5737 TEST-NET-1, TEST-NET-2, TEST-NET-3 documentation blocks.
	ipv4DocTestNet1 = netip.MustParsePrefix("192.0.2.0/24")
	ipv4DocTestNet2 = netip.MustParsePrefix("198.51.100.0/24")
	ipv4DocTestNet3 = netip.MustParsePrefix("203.0.113.0/24")
	// RFC 2544 benchmarking (198.18.0.0/15).
	ipv4Benchmark = netip.MustParsePrefix("198.18.0.0/15")
	// Class E reserved + limited broadcast (240.0.0.0/4, includes 255.255.255.255).
	ipv4Reserved = netip.MustParsePrefix("240.0.0.0/4")

	// IPv4-compatible IPv6 (deprecated ::/96), NAT64 well-known prefix (64:ff9b::/96),
	// discard-only (100::/64), and IPv6 documentation (2001:db8::/32).
	ipv6CompatDeprecated = netip.MustParsePrefix("::/96")
	ipv6NAT64WellKnown   = netip.MustParsePrefix("64:ff9b::/96")
	ipv6NAT64Local       = netip.MustParsePrefix("64:ff9b:1::/48")
	ipv6Discard          = netip.MustParsePrefix("100::/64")
	ipv6Documentation    = netip.MustParsePrefix("2001:db8::/32")
)

// ValidateAddr checks whether addr is safe for outbound public network egress.
// IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1 or ::ffff:169.254.169.254)
// are unmapped to their underlying IPv4 representation before classification so
// dual-stack sockets cannot bypass IPv4 blocklists.
func ValidateAddr(addr netip.Addr) error {
	if !addr.IsValid() {
		return fmt.Errorf("%w: invalid IP address", ErrBlockedAddress)
	}

	// Strip interface zone (e.g. %eth0) and unwrap ::ffff:a.b.c.d -> a.b.c.d.
	clean := addr.WithZone("").Unmap()

	if clean.IsUnspecified() {
		return fmt.Errorf("%w: unspecified address %s", ErrBlockedAddress, addr)
	}
	if clean.IsLoopback() {
		return fmt.Errorf("%w: loopback address %s", ErrBlockedAddress, addr)
	}
	if clean.IsPrivate() {
		return fmt.Errorf("%w: private RFC1918/ULA address %s", ErrBlockedAddress, addr)
	}
	if clean.IsLinkLocalUnicast() || clean.IsLinkLocalMulticast() {
		return fmt.Errorf("%w: link-local/metadata address %s", ErrBlockedAddress, addr)
	}
	if clean.IsMulticast() {
		return fmt.Errorf("%w: multicast address %s", ErrBlockedAddress, addr)
	}

	if clean.Is4() {
		switch {
		case ipv4ThisNetwork.Contains(clean):
			return fmt.Errorf("%w: RFC1122 this-network address %s", ErrBlockedAddress, addr)
		case ipv4SharedCGNAT.Contains(clean):
			return fmt.Errorf("%w: RFC6598 shared/CGNAT address %s", ErrBlockedAddress, addr)
		case ipv4IETFProtocol.Contains(clean):
			return fmt.Errorf("%w: reserved IETF protocol address %s", ErrBlockedAddress, addr)
		case ipv4DocTestNet1.Contains(clean) || ipv4DocTestNet2.Contains(clean) || ipv4DocTestNet3.Contains(clean):
			return fmt.Errorf("%w: RFC5737 documentation address %s", ErrBlockedAddress, addr)
		case ipv4Benchmark.Contains(clean):
			return fmt.Errorf("%w: RFC2544 benchmark address %s", ErrBlockedAddress, addr)
		case ipv4Reserved.Contains(clean):
			return fmt.Errorf("%w: reserved/broadcast address %s", ErrBlockedAddress, addr)
		}
		return nil
	}

	// Pure IPv6 checks (including embedded IPv4 inside NAT64 or deprecated ::a.b.c.d).
	if ipv6NAT64WellKnown.Contains(clean) || ipv6NAT64Local.Contains(clean) {
		raw := clean.As16()
		embedded := netip.AddrFrom4([4]byte{raw[12], raw[13], raw[14], raw[15]})
		if err := ValidateAddr(embedded); err != nil {
			return fmt.Errorf("%w: NAT64-embedded non-public target %s", ErrBlockedAddress, addr)
		}
	}
	if ipv6CompatDeprecated.Contains(clean) {
		return fmt.Errorf("%w: deprecated IPv4-compatible IPv6 address %s", ErrBlockedAddress, addr)
	}
	if ipv6Discard.Contains(clean) {
		return fmt.Errorf("%w: RFC6666 discard address %s", ErrBlockedAddress, addr)
	}
	if ipv6Documentation.Contains(clean) {
		return fmt.Errorf("%w: RFC3849 documentation address %s", ErrBlockedAddress, addr)
	}
	if !clean.IsGlobalUnicast() {
		return fmt.Errorf("%w: non-global-unicast IPv6 address %s", ErrBlockedAddress, addr)
	}

	return nil
}

// Control implements net.Dialer.Control. Go invokes Control after resolving DNS
// to a concrete ip:port and opening the socket descriptor, but before issuing
// the connect(2) syscall.
func Control(network, address string, _ syscall.RawConn) error {
	switch network {
	case "tcp", "tcp4", "tcp6":
	default:
		return fmt.Errorf("%w: disallowed network %q", ErrBlockedAddress, network)
	}

	addrPort, err := netip.ParseAddrPort(address)
	if err != nil {
		host, _, splitErr := net.SplitHostPort(address)
		if splitErr != nil {
			return fmt.Errorf("%w: malformed target address %q: %v", ErrBlockedAddress, address, err)
		}
		parsed, parseErr := netip.ParseAddr(host)
		if parseErr != nil {
			return fmt.Errorf("%w: unparseable target IP %q: %v", ErrBlockedAddress, host, parseErr)
		}
		return ValidateAddr(parsed)
	}

	return ValidateAddr(addrPort.Addr())
}

// NewDialer constructs a net.Dialer armed with the socket-level SSRF Control
// callback and bounded connect/keepalive timers.
func NewDialer(connectTimeout, keepAlive time.Duration) *net.Dialer {
	if connectTimeout <= 0 {
		connectTimeout = 5 * time.Second
	}
	if keepAlive <= 0 {
		keepAlive = 30 * time.Second
	}
	return &net.Dialer{
		Timeout:   connectTimeout,
		KeepAlive: keepAlive,
		Control:   Control,
	}
}

// TransportOptions tunes connection pooling and phase timeouts for NewTransport.
type TransportOptions struct {
	ConnectTimeout        time.Duration
	TLSHandshakeTimeout   time.Duration
	ResponseHeaderTimeout time.Duration
	IdleConnTimeout       time.Duration
	MaxIdleConns          int
	MaxIdleConnsPerHost   int
}

// NewTransport builds a production-hardened *http.Transport whose DialContext
// enforces socket-level SSRF protection across initial connections and all HTTP
// redirect hops. Note that Proxy is intentionally nil (never http.ProxyFromEnvironment)
// so ambient HTTP_PROXY variables cannot route traffic around Control.
func NewTransport(opts TransportOptions) *http.Transport {
	connectTimeout := opts.ConnectTimeout
	if connectTimeout <= 0 {
		connectTimeout = 5 * time.Second
	}
	tlsTimeout := opts.TLSHandshakeTimeout
	if tlsTimeout <= 0 {
		tlsTimeout = 5 * time.Second
	}
	headerTimeout := opts.ResponseHeaderTimeout
	if headerTimeout <= 0 {
		headerTimeout = 8 * time.Second
	}
	idleTimeout := opts.IdleConnTimeout
	if idleTimeout <= 0 {
		idleTimeout = 60 * time.Second
	}
	maxIdle := opts.MaxIdleConns
	if maxIdle <= 0 {
		maxIdle = 64
	}
	maxIdlePerHost := opts.MaxIdleConnsPerHost
	if maxIdlePerHost <= 0 {
		maxIdlePerHost = 4
	}

	dialer := NewDialer(connectTimeout, 30*time.Second)
	return &http.Transport{
		Proxy: nil,
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			return dialer.DialContext(ctx, network, addr)
		},
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          maxIdle,
		MaxIdleConnsPerHost:   maxIdlePerHost,
		IdleConnTimeout:       idleTimeout,
		TLSHandshakeTimeout:   tlsTimeout,
		ResponseHeaderTimeout: headerTimeout,
		ExpectContinueTimeout: 1 * time.Second,
	}
}

// NewHTTPClient returns an *http.Client backed by NewTransport with a bounded
// end-to-end timeout and a redirect cap of 5 hops (rejecting non-http/https schemes).
func NewHTTPClient(totalTimeout time.Duration) *http.Client {
	if totalTimeout <= 0 {
		totalTimeout = 8 * time.Second
	}
	phaseTimeout := totalTimeout
	if phaseTimeout > 5*time.Second {
		phaseTimeout = 5 * time.Second
	}
	transport := NewTransport(TransportOptions{
		ConnectTimeout:        phaseTimeout,
		TLSHandshakeTimeout:   phaseTimeout,
		ResponseHeaderTimeout: totalTimeout,
	})
	return &http.Client{
		Transport: transport,
		Timeout:   totalTimeout,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return errors.New("ssrf: stopped after 5 redirects")
			}
			scheme := req.URL.Scheme
			if scheme != "http" && scheme != "https" {
				return fmt.Errorf("%w: disallowed redirect scheme %q", ErrBlockedAddress, scheme)
			}
			return nil
		},
	}
}
