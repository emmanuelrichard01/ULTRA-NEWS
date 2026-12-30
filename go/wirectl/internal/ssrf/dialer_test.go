package ssrf

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"sync/atomic"
	"testing"
	"time"
)

func TestValidateAddrMatrix(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		ip      string
		allowed bool
	}{
		// Public global unicast IPs -> allowed
		{name: "cloudflare_dns_v4", ip: "1.1.1.1", allowed: true},
		{name: "google_dns_v4", ip: "8.8.8.8", allowed: true},
		{name: "public_news_v4", ip: "151.101.1.67", allowed: true},
		{name: "cloudflare_dns_v6", ip: "2606:4700:4700::1111", allowed: true},
		{name: "google_dns_v6", ip: "2001:4860:4860::8888", allowed: true},
		{name: "ipv4_mapped_public_v6", ip: "::ffff:1.1.1.1", allowed: true},

		// Loopback -> blocked
		{name: "loopback_127_0_0_1", ip: "127.0.0.1", allowed: false},
		{name: "loopback_127_255_255_254", ip: "127.255.255.254", allowed: false},
		{name: "loopback_v6", ip: "::1", allowed: false},
		{name: "ipv4_mapped_loopback", ip: "::ffff:127.0.0.1", allowed: false},

		// RFC1918 & IPv6 ULA private -> blocked
		{name: "rfc1918_10", ip: "10.0.0.1", allowed: false},
		{name: "rfc1918_10_high", ip: "10.255.255.255", allowed: false},
		{name: "rfc1918_172_low", ip: "172.16.0.1", allowed: false},
		{name: "rfc1918_172_high", ip: "172.31.255.254", allowed: false},
		{name: "public_172_15_boundary", ip: "172.15.255.254", allowed: true},
		{name: "public_172_32_boundary", ip: "172.32.0.1", allowed: true},
		{name: "rfc1918_192_168", ip: "192.168.1.1", allowed: false},
		{name: "ipv4_mapped_rfc1918", ip: "::ffff:10.24.0.5", allowed: false},
		{name: "ula_fc00", ip: "fc00::1", allowed: false},
		{name: "ula_fd12", ip: "fd12:3456:789a::1", allowed: false},

		// Link-local & cloud metadata -> blocked
		{name: "aws_gcp_azure_metadata", ip: "169.254.169.254", allowed: false},
		{name: "ecs_task_metadata", ip: "169.254.170.2", allowed: false},
		{name: "ipv4_mapped_metadata", ip: "::ffff:169.254.169.254", allowed: false},
		{name: "link_local_v6", ip: "fe80::1", allowed: false},
		{name: "link_local_v6_zone", ip: "fe80::1%eth0", allowed: false},

		// CGNAT / shared cloud metadata -> blocked
		{name: "alibaba_metadata_cgnat", ip: "100.100.100.200", allowed: false},
		{name: "tailscale_cgnat", ip: "100.64.0.1", allowed: false},

		// Multicast, unspecified, broadcast, this-network -> blocked
		{name: "unspecified_v4", ip: "0.0.0.0", allowed: false},
		{name: "this_network_linux_bypass", ip: "0.1.2.3", allowed: false},
		{name: "unspecified_v6", ip: "::", allowed: false},
		{name: "multicast_v4", ip: "224.0.0.1", allowed: false},
		{name: "multicast_ssdp_v4", ip: "239.255.255.250", allowed: false},
		{name: "multicast_v6", ip: "ff02::1", allowed: false},
		{name: "broadcast_v4", ip: "255.255.255.255", allowed: false},
		{name: "class_e_reserved", ip: "240.0.0.1", allowed: false},

		// NAT64 & documentation/deprecated -> blocked
		{name: "nat64_wrapping_metadata", ip: "64:ff9b::a9fe:a9fe", allowed: false},
		{name: "nat64_wrapping_loopback", ip: "64:ff9b::7f00:1", allowed: false},
		{name: "ipv6_doc", ip: "2001:db8::1", allowed: false},
		{name: "ipv4_test_net_1", ip: "192.0.2.1", allowed: false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			addr, err := netip.ParseAddr(tc.ip)
			if err != nil {
				t.Fatalf("netip.ParseAddr(%q) failed: %v", tc.ip, err)
			}
			gotErr := ValidateAddr(addr)
			if tc.allowed && gotErr != nil {
				t.Fatalf("expected %s to be allowed, got error: %v", tc.ip, gotErr)
			}
			if !tc.allowed {
				if gotErr == nil {
					t.Fatalf("expected %s to be blocked, got nil", tc.ip)
				}
				if !errors.Is(gotErr, ErrBlockedAddress) {
					t.Fatalf("expected errors.Is(err, ErrBlockedAddress), got: %v", gotErr)
				}
			}
		})
	}
}

func TestControlRejectsNonTCPAndPrivateAddrPort(t *testing.T) {
	t.Parallel()

	if err := Control("unix", "/var/run/docker.sock", nil); !errors.Is(err, ErrBlockedAddress) {
		t.Fatalf("expected unix domain socket to be blocked, got: %v", err)
	}
	if err := Control("tcp4", "169.254.169.254:80", nil); !errors.Is(err, ErrBlockedAddress) {
		t.Fatalf("expected metadata endpoint to be blocked, got: %v", err)
	}
	if err := Control("tcp6", "[::1]:8080", nil); !errors.Is(err, ErrBlockedAddress) {
		t.Fatalf("expected IPv6 loopback to be blocked, got: %v", err)
	}
	if err := Control("tcp4", "1.1.1.1:443", nil); err != nil {
		t.Fatalf("expected public IPv4 1.1.1.1:443 to pass Control, got: %v", err)
	}
}

func TestHTTPClientBlocksLoopbackBeforeConnect(t *testing.T) {
	t.Parallel()

	var hitCount atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hitCount.Add(1)
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("secret internal payload"))
	}))
	defer srv.Close()

	client := NewHTTPClient(2 * time.Second)
	req, err := http.NewRequestWithContext(context.Background(), http.MethodGet, srv.URL, nil)
	if err != nil {
		t.Fatalf("NewRequest: %v", err)
	}

	resp, err := client.Do(req)
	if resp != nil {
		_ = resp.Body.Close()
	}
	if err == nil {
		t.Fatal("expected SSRF client to block connection to 127.0.0.1 httptest server, got nil")
	}
	if !errors.Is(err, ErrBlockedAddress) {
		t.Fatalf("expected error wrapping ErrBlockedAddress, got: %v", err)
	}
	if got := hitCount.Load(); got != 0 {
		t.Fatalf("server handler MUST NEVER be reached (blocked before TCP connect), got %d hits", got)
	}
}
