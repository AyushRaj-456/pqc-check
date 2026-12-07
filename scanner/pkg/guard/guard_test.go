package guard

import (
	"context"
	"errors"
	"net/netip"
	"strings"
	"testing"
)

func TestValidateHost(t *testing.T) {
	tests := []struct {
		name    string
		input   string
		want    string
		wantErr error
	}{
		// Valid hostnames
		{name: "simple", input: "example.com", want: "example.com"},
		{name: "subdomain", input: "sub.domain.example.co.uk", want: "sub.domain.example.co.uk"},
		{name: "uppercase normalized", input: "Example.COM", want: "example.com"},
		{name: "trailing dot normalized", input: "example.com.", want: "example.com"},
		{name: "uppercase trailing dot", input: "WWW.Example.ORG.", want: "www.example.org"},
		{name: "punycode valid", input: "xn--bcher-kva.example.com", want: "xn--bcher-kva.example.com"},
		{name: "hyphen inside label", input: "my-site-1.example.net", want: "my-site-1.example.net"},
		{name: "hex-like non-tld label", input: "0x1.example.com", want: "0x1.example.com"},

		// Invalid syntax / malformed / IP literals
		{name: "empty", input: "", wantErr: ErrInvalidHost},
		{name: "just dot", input: ".", wantErr: ErrInvalidHost},
		{name: "double trailing dot", input: "example.com..", wantErr: ErrInvalidHost},
		{name: "empty middle label", input: "a..b.com", wantErr: ErrInvalidHost},
		{name: "leading dot", input: ".example.com", wantErr: ErrInvalidHost},
		{name: "leading space", input: " example.com", wantErr: ErrInvalidHost},
		{name: "trailing newline", input: "example.com\n", wantErr: ErrInvalidHost},
		{name: "scheme https", input: "https://example.com", wantErr: ErrInvalidHost},
		{name: "scheme http", input: "http://example.com", wantErr: ErrInvalidHost},
		{name: "port", input: "example.com:443", wantErr: ErrInvalidHost},
		{name: "path", input: "example.com/login", wantErr: ErrInvalidHost},
		{name: "query", input: "example.com?a=1", wantErr: ErrInvalidHost},
		{name: "fragment", input: "example.com#top", wantErr: ErrInvalidHost},
		{name: "userinfo", input: "user@example.com", wantErr: ErrInvalidHost},
		{name: "single label", input: "intranet", wantErr: ErrInvalidHost},
		{name: "leading hyphen", input: "-bad.example.com", wantErr: ErrInvalidHost},
		{name: "trailing hyphen", input: "bad-.example.com", wantErr: ErrInvalidHost},
		{name: "overlong label 64", input: strings.Repeat("a", 64) + ".com", wantErr: ErrInvalidHost},
		{name: "raw unicode", input: "bücher.de", wantErr: ErrInvalidHost},
		{name: "ideographic dot", input: "example\u3002com", wantErr: ErrInvalidHost},
		{name: "ipv4 loopback", input: "127.0.0.1", wantErr: ErrInvalidHost},
		{name: "ipv4 public", input: "1.1.1.1", wantErr: ErrInvalidHost},
		{name: "ipv4 metadata", input: "169.254.169.254", wantErr: ErrInvalidHost},
		{name: "ipv6 loopback", input: "::1", wantErr: ErrInvalidHost},
		{name: "ipv6 bracketed", input: "[::1]", wantErr: ErrInvalidHost},
		{name: "ipv6 mapped", input: "::ffff:127.0.0.1", wantErr: ErrInvalidHost},
		{name: "decimal ip", input: "2130706433", wantErr: ErrInvalidHost},
		{name: "hex ip single", input: "0x7f000001", wantErr: ErrInvalidHost},
		{name: "hex ip dotted", input: "0x7f.0.0.1", wantErr: ErrInvalidHost},
		{name: "hex ip all", input: "0x7f.0x0.0x0.0x1", wantErr: ErrInvalidHost},
		{name: "octal ip", input: "0177.0.0.1", wantErr: ErrInvalidHost},
		{name: "shorthand ip 2-part", input: "127.1", wantErr: ErrInvalidHost},
		{name: "shorthand ip 3-part", input: "127.0.1", wantErr: ErrInvalidHost},
		{name: "numeric tld", input: "host.123", wantErr: ErrInvalidHost},
		{name: "hex tld", input: "host.0x7f", wantErr: ErrInvalidHost},

		// Blocked reserved names & suffixes
		{name: "localhost", input: "localhost", wantErr: ErrBlockedHost},
		{name: "localhost uppercase", input: "LOCALHOST", wantErr: ErrBlockedHost},
		{name: "localhost trailing dot", input: "localhost.", wantErr: ErrBlockedHost},
		{name: "sub localhost", input: "api.localhost", wantErr: ErrBlockedHost},
		{name: "local", input: "printer.local", wantErr: ErrBlockedHost},
		{name: "lan", input: "router.lan", wantErr: ErrBlockedHost},
		{name: "internal", input: "metadata.google.internal", wantErr: ErrBlockedHost},
		{name: "home.arpa", input: "home.arpa", wantErr: ErrBlockedHost},
		{name: "sub home.arpa", input: "nas.home.arpa", wantErr: ErrBlockedHost},
		{name: "corp", input: "sso.corp", wantErr: ErrBlockedHost},
		{name: "intranet", input: "hr.intranet", wantErr: ErrBlockedHost},
		{name: "test", input: "app.test", wantErr: ErrBlockedHost},
		{name: "invalid", input: "bad.invalid", wantErr: ErrBlockedHost},
		{name: "example tld", input: "site.example", wantErr: ErrBlockedHost},
		{name: "onion", input: "hidden.onion", wantErr: ErrBlockedHost},
	}

	// Build a valid 253-char hostname for boundary verification.
	valid253 := strings.Repeat("a", 63) + "." + strings.Repeat("b", 63) + "." + strings.Repeat("c", 63) + "." + strings.Repeat("d", 57) + ".com"
	if len(valid253) != 253 {
		t.Fatalf("expected length 253, got %d", len(valid253))
	}
	tests = append(tests,
		struct {
			name    string
			input   string
			want    string
			wantErr error
		}{name: "exact 253 chars valid", input: valid253, want: valid253},
		struct {
			name    string
			input   string
			want    string
			wantErr error
		}{name: "254 chars without trailing dot invalid", input: "x" + valid253, wantErr: ErrInvalidHost},
	)

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, err := ValidateHost(tc.input)
			if tc.wantErr != nil {
				if !errors.Is(err, tc.wantErr) {
					t.Fatalf("ValidateHost(%q) err = %v, want %v", tc.input, err, tc.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatalf("ValidateHost(%q) unexpected err = %v", tc.input, err)
			}
			if got != tc.want {
				t.Fatalf("ValidateHost(%q) = %q, want %q", tc.input, got, tc.want)
			}
		})
	}
}

func TestIsBlockedAddr(t *testing.T) {
	tests := []struct {
		addr    string
		blocked bool
	}{
		// Blocked IPv4 ranges
		{"0.0.0.0", true},
		{"0.10.20.30", true},
		{"10.0.0.1", true},
		{"10.255.255.254", true},
		{"100.64.0.1", true},
		{"100.127.255.254", true},
		{"127.0.0.1", true},
		{"127.255.255.254", true},
		{"169.254.0.1", true},
		{"169.254.169.254", true},
		{"172.16.0.1", true},
		{"172.31.255.254", true},
		{"192.0.0.1", true},
		{"192.0.2.1", true},
		{"192.168.0.1", true},
		{"192.168.255.254", true},
		{"198.18.0.1", true},
		{"198.19.255.254", true},
		{"198.51.100.1", true},
		{"203.0.113.1", true},
		{"224.0.0.1", true},
		{"239.255.255.254", true},
		{"240.0.0.1", true},
		{"255.255.255.255", true},

		// Blocked IPv6 ranges
		{"::", true},
		{"::1", true},
		{"::127.0.0.1", true},
		{"64:ff9b::1", true},
		{"64:ff9b:1::1", true},
		{"100::1", true},
		{"2001:db8::1", true},
		{"fc00::1", true},
		{"fd12:3456:789a::1", true},
		{"fe80::1", true},
		{"fe80::1%eth0", true},
		{"ff02::1", true},

		// IPv4-mapped IPv6
		{"::ffff:0.0.0.1", true},
		{"::ffff:10.0.0.1", true},
		{"::ffff:100.64.0.1", true},
		{"::ffff:127.0.0.1", true},
		{"::ffff:169.254.169.254", true},
		{"::ffff:172.16.0.1", true},
		{"::ffff:192.168.1.1", true},
		{"::ffff:224.0.0.1", true},
		{"::ffff:93.184.216.34", false}, // mapped public IPv4

		// Public IPv4 / IPv6 (allowed)
		{"1.1.1.1", false},
		{"8.8.8.8", false},
		{"93.184.216.34", false},
		{"100.63.255.254", false},
		{"100.128.0.1", false},
		{"172.15.255.254", false},
		{"172.32.0.1", false},
		{"2606:4700:4700::1111", false},
		{"2001:4860:4860::8888", false},
	}

	for _, tc := range tests {
		t.Run(tc.addr, func(t *testing.T) {
			addr, err := netip.ParseAddr(tc.addr)
			if err != nil {
				t.Fatalf("ParseAddr(%q) failed: %v", tc.addr, err)
			}
			if got := IsBlockedAddr(addr); got != tc.blocked {
				t.Fatalf("IsBlockedAddr(%s) = %v, want %v", tc.addr, got, tc.blocked)
			}
		})
	}

	if !IsBlockedAddr(netip.Addr{}) {
		t.Fatalf("expected invalid zero netip.Addr to be blocked")
	}
}

type stubResolver struct {
	calls int
	fn    func(call int, host string) ([]netip.Addr, error)
}

func (r *stubResolver) LookupNetIP(_ context.Context, _ string, host string) ([]netip.Addr, error) {
	r.calls++
	return r.fn(r.calls, host)
}

func TestResolveAndSelect(t *testing.T) {
	t.Run("prefers IPv4 over IPv6", func(t *testing.T) {
		r := &stubResolver{fn: func(_ int, _ string) ([]netip.Addr, error) {
			return []netip.Addr{
				netip.MustParseAddr("2606:4700:4700::1111"),
				netip.MustParseAddr("93.184.216.34"),
			}, nil
		}}
		target, err := ResolveAndSelect(context.Background(), "Example.COM.", r)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if target.Host != "example.com" || target.IP != netip.MustParseAddr("93.184.216.34") || target.Port != 443 {
			t.Fatalf("unexpected target: %+v", target)
		}
		if r.calls != 1 {
			t.Fatalf("expected 1 DNS call, got %d", r.calls)
		}
	})

	t.Run("falls back to public IPv6", func(t *testing.T) {
		r := &stubResolver{fn: func(_ int, _ string) ([]netip.Addr, error) {
			return []netip.Addr{netip.MustParseAddr("2606:4700:4700::1111")}, nil
		}}
		target, err := ResolveAndSelect(context.Background(), "ipv6.example.com", r)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if target.IP != netip.MustParseAddr("2606:4700:4700::1111") || target.Port != 443 {
			t.Fatalf("unexpected target: %+v", target)
		}
	})

	t.Run("rejects when any returned IP is private", func(t *testing.T) {
		r := &stubResolver{fn: func(_ int, _ string) ([]netip.Addr, error) {
			return []netip.Addr{
				netip.MustParseAddr("93.184.216.34"),
				netip.MustParseAddr("127.0.0.1"),
			}, nil
		}}
		_, err := ResolveAndSelect(context.Background(), "mixed.example.com", r)
		if !errors.Is(err, ErrBlockedHost) {
			t.Fatalf("expected ErrBlockedHost, got %v", err)
		}
	})

	t.Run("DNS rebinding simulation resolves once then rejects private flip", func(t *testing.T) {
		r := &stubResolver{fn: func(call int, _ string) ([]netip.Addr, error) {
			if call == 1 {
				return []netip.Addr{netip.MustParseAddr("93.184.216.34")}, nil
			}
			return []netip.Addr{netip.MustParseAddr("169.254.169.254")}, nil
		}}
		target, err := ResolveAndSelect(context.Background(), "rebind.example.com", r)
		if err != nil {
			t.Fatalf("first call unexpected error: %v", err)
		}
		if target.AddrPort() != "93.184.216.34:443" {
			t.Fatalf("expected pinned public IP, got %s", target.AddrPort())
		}
		_, err = ResolveAndSelect(context.Background(), "rebind.example.com", r)
		if !errors.Is(err, ErrBlockedHost) {
			t.Fatalf("second call expected ErrBlockedHost, got %v", err)
		}
	})

	t.Run("blocked host name never invokes resolver", func(t *testing.T) {
		r := &stubResolver{fn: func(_ int, _ string) ([]netip.Addr, error) {
			t.Fatal("resolver should not be called for blocked host")
			return nil, nil
		}}
		if _, err := ResolveAndSelect(context.Background(), "localhost", r); !errors.Is(err, ErrBlockedHost) {
			t.Fatalf("expected ErrBlockedHost, got %v", err)
		}
		if r.calls != 0 {
			t.Fatalf("expected 0 resolver calls, got %d", r.calls)
		}
	})
}
