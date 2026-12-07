// Package guard implements SSRF defences for the Check PQC scanner:
// strict DNS hostname validation, non-public IP/CIDR filtering (including
// IPv4-mapped IPv6), single-shot DNS resolution, and IP pinning to port 443.
package guard

import (
	"context"
	"errors"
	"net/netip"
	"strconv"
	"strings"
	"time"
)

const (
	// FixedPort is the only destination port the scanner is ever permitted to dial.
	FixedPort = 443

	// DefaultDNSTimeout bounds how long DNS resolution may take.
	DefaultDNSTimeout = 3 * time.Second
)

var (
	// ErrInvalidHost indicates the host string is malformed or violates hostname syntax
	// (e.g. scheme, port, path, userinfo, IP literal, whitespace, overlong label).
	ErrInvalidHost = errors.New("invalid host")

	// ErrBlockedHost indicates the host or one of its resolved addresses is disallowed
	// by SSRF policy (localhost, reserved local/internal names, or non-public IP ranges).
	ErrBlockedHost = errors.New("blocked host")

	// ErrDNSFailed indicates DNS resolution failed or returned no usable addresses.
	ErrDNSFailed = errors.New("dns resolution failed")
)

// Resolver abstracts DNS lookups for dependency injection in tests.
type Resolver interface {
	LookupNetIP(ctx context.Context, network, host string) ([]netip.Addr, error)
}

// ResolvedTarget represents a validated hostname pinned to a single verified public IP on port 443.
type ResolvedTarget struct {
	Host string
	IP   netip.Addr
	Port uint16
}

// AddrPort returns the pinned ip:443 address string suitable for direct dialing.
func (t ResolvedTarget) AddrPort() string {
	return netip.AddrPortFrom(t.IP, t.Port).String()
}

var blockedSuffixes = []string{
	"localhost",
	"local",
	"lan",
	"internal",
	"home.arpa",
	"corp",
	"intranet",
	"test",
	"invalid",
	"example",
	"onion",
}

var blockedPrefixes = mustParsePrefixes([]string{
	// IPv4 non-public / reserved ranges (docs/04-SCANNER-SPEC.md §4)
	"0.0.0.0/8",       // "this" network
	"10.0.0.0/8",      // RFC 1918
	"100.64.0.0/10",   // RFC 6598 CGNAT
	"127.0.0.0/8",     // loopback
	"169.254.0.0/16",  // link-local & cloud metadata (169.254.169.254)
	"172.16.0.0/12",   // RFC 1918
	"192.0.0.0/24",    // IETF protocol assignments
	"192.0.2.0/24",    // TEST-NET-1
	"192.168.0.0/16",  // RFC 1918
	"198.18.0.0/15",   // benchmarking
	"198.51.100.0/24", // TEST-NET-2
	"203.0.113.0/24",  // TEST-NET-3
	"224.0.0.0/4",     // multicast
	"240.0.0.0/4",     // reserved / broadcast

	// IPv6 non-public / reserved ranges
	"::/128",        // unspecified
	"::1/128",       // loopback
	"::/96",         // deprecated IPv4-compatible IPv6
	"64:ff9b::/96",  // NAT64 well-known prefix
	"64:ff9b:1::/48", // NAT64 local-use prefix
	"100::/64",      // discard-only
	"2001:db8::/32", // documentation
	"fc00::/7",      // unique local address (ULA)
	"fe80::/10",     // link-local unicast
	"ff00::/8",      // multicast
})

func mustParsePrefixes(raw []string) []netip.Prefix {
	out := make([]netip.Prefix, 0, len(raw))
	for _, s := range raw {
		out = append(out, netip.MustParsePrefix(s))
	}
	return out
}

// ValidateHost validates and normalizes a DNS hostname according to docs/04-SCANNER-SPEC.md §4.
// It rejects schemes, ports, paths, userinfo, whitespace, raw non-ASCII Unicode, IP literals
// (including IPv6 and decimal/octal/hex IPv4 forms), single-label names, and reserved suffixes.
func ValidateHost(raw string) (string, error) {
	if raw == "" || len(raw) > 254 {
		return "", ErrInvalidHost
	}
	for i := 0; i < len(raw); i++ {
		c := raw[i]
		// Reject whitespace, control chars, non-ASCII, and URI delimiters.
		if c <= 0x20 || c >= 0x7f {
			return "", ErrInvalidHost
		}
		switch c {
		case '/', '\\', ':', '?', '#', '@', '[', ']', '%', ' ', '\t', '\r', '\n':
			return "", ErrInvalidHost
		}
	}

	h := strings.ToLower(raw)
	// Allow at most a single trailing dot (FQDN form), normalizing it away.
	h = strings.TrimSuffix(h, ".")
	if h == "" || len(h) > 253 || strings.HasSuffix(h, ".") {
		return "", ErrInvalidHost
	}

	// Reject standard IPv4/IPv6 literals immediately.
	if _, err := netip.ParseAddr(h); err == nil {
		return "", ErrInvalidHost
	}

	labels := strings.Split(h, ".")
	if len(labels) == 1 {
		if h == "localhost" {
			return "", ErrBlockedHost
		}
		return "", ErrInvalidHost
	}

	for _, lbl := range labels {
		if !isValidLabel(lbl) {
			return "", ErrInvalidHost
		}
	}

	// Reject non-standard dotted IPv4 forms (decimal/octal/hex like 0x7f.0.0.1, 0177.0.0.1, 127.1)
	// and all-numeric or hex TLDs (RFC 3696 §2).
	tld := labels[len(labels)-1]
	if isNumericOrHexLabel(tld) || allNumericOrHexLabels(labels) {
		return "", ErrInvalidHost
	}

	for _, suffix := range blockedSuffixes {
		if h == suffix || strings.HasSuffix(h, "."+suffix) {
			return "", ErrBlockedHost
		}
	}

	return h, nil
}

func isValidLabel(lbl string) bool {
	n := len(lbl)
	if n < 1 || n > 63 {
		return false
	}
	if lbl[0] == '-' || lbl[n-1] == '-' {
		return false
	}
	for i := 0; i < n; i++ {
		c := lbl[i]
		isAlpha := c >= 'a' && c <= 'z'
		isDigit := c >= '0' && c <= '9'
		if !isAlpha && !isDigit && c != '-' {
			return false
		}
	}
	return true
}

func isNumericOrHexLabel(lbl string) bool {
	if lbl == "" {
		return false
	}
	if strings.HasPrefix(lbl, "0x") && len(lbl) > 2 {
		_, err := strconv.ParseUint(lbl[2:], 16, 64)
		return err == nil
	}
	for i := 0; i < len(lbl); i++ {
		if lbl[i] < '0' || lbl[i] > '9' {
			return false
		}
	}
	return true
}

func allNumericOrHexLabels(labels []string) bool {
	if len(labels) == 0 || len(labels) > 4 {
		return false
	}
	for _, lbl := range labels {
		if !isNumericOrHexLabel(lbl) {
			return false
		}
	}
	return true
}

// IsBlockedAddr returns true if addr is invalid, scoped with a zone, or belongs to any
// non-public, loopback, private, link-local, multicast, or reserved CIDR range.
// IPv4-mapped IPv6 addresses (::ffff:0:0/96) are unmapped and evaluated as IPv4.
func IsBlockedAddr(addr netip.Addr) bool {
	if !addr.IsValid() || addr.Zone() != "" {
		return true
	}
	if addr.Is4In6() {
		addr = addr.Unmap()
	}
	if addr.IsLoopback() ||
		addr.IsPrivate() ||
		addr.IsLinkLocalUnicast() ||
		addr.IsLinkLocalMulticast() ||
		addr.IsMulticast() ||
		addr.IsInterfaceLocalMulticast() ||
		addr.IsUnspecified() ||
		!addr.IsGlobalUnicast() {
		return true
	}
	for _, prefix := range blockedPrefixes {
		if prefix.Contains(addr) {
			return true
		}
	}
	return false
}

// ResolveAndSelect validates host, performs a single DNS lookup bounded by DefaultDNSTimeout,
// rejects the entire request if ANY returned address is non-public, and selects one public IP
// (preferring IPv4, falling back to IPv6) pinned to port 443.
func ResolveAndSelect(ctx context.Context, host string, resolver Resolver) (ResolvedTarget, error) {
	cleanHost, err := ValidateHost(host)
	if err != nil {
		return ResolvedTarget{}, err
	}
	if resolver == nil {
		return ResolvedTarget{}, ErrDNSFailed
	}

	dnsCtx, cancel := context.WithTimeout(ctx, DefaultDNSTimeout)
	defer cancel()

	addrs, err := resolver.LookupNetIP(dnsCtx, "ip", cleanHost)
	if err != nil || len(addrs) == 0 {
		return ResolvedTarget{}, ErrDNSFailed
	}

	var firstV4 netip.Addr
	var firstV6 netip.Addr
	for _, rawAddr := range addrs {
		// Check raw address and unmapped form; reject if any resolved address is blocked.
		if IsBlockedAddr(rawAddr) {
			return ResolvedTarget{}, ErrBlockedHost
		}
		addr := rawAddr.Unmap()
		if addr.Is4() {
			if !firstV4.IsValid() {
				firstV4 = addr
			}
		} else if addr.Is6() {
			if !firstV6.IsValid() {
				firstV6 = addr
			}
		}
	}

	if firstV4.IsValid() {
		return ResolvedTarget{Host: cleanHost, IP: firstV4, Port: FixedPort}, nil
	}
	if firstV6.IsValid() {
		return ResolvedTarget{Host: cleanHost, IP: firstV6, Port: FixedPort}, nil
	}
	return ResolvedTarget{}, ErrBlockedHost
}
