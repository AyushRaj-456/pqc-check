package scan

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"errors"
	"io"
	"math/big"
	"net"
	"net/netip"
	"testing"
	"time"

	"github.com/check-pqc/check-pqc/scanner/pkg/guard"
)

func generateTestCert(t *testing.T, host string) tls.Certificate {
	t.Helper()
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("generate key: %v", err)
	}
	notBefore := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	notAfter := time.Date(2028, 1, 1, 0, 0, 0, 0, time.UTC)
	tmpl := x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject:      pkix.Name{CommonName: host},
		DNSNames:     []string{host},
		NotBefore:    notBefore,
		NotAfter:     notAfter,
		KeyUsage:     x509.KeyUsageDigitalSignature | x509.KeyUsageKeyEncipherment,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
	}
	der, err := x509.CreateCertificate(rand.Reader, &tmpl, &tmpl, &priv.PublicKey, priv)
	if err != nil {
		t.Fatalf("create cert: %v", err)
	}
	return tls.Certificate{
		Certificate: [][]byte{der},
		PrivateKey:  priv,
	}
}

type fakeResolver struct {
	calls int
	fn    func(call int, host string) ([]netip.Addr, error)
}

func (r *fakeResolver) LookupNetIP(_ context.Context, _ string, host string) ([]netip.Addr, error) {
	r.calls++
	return r.fn(r.calls, host)
}

type fakeDialer struct {
	dialedAddrs []string
	fn          func(ctx context.Context, network, address string) (net.Conn, error)
}

func (d *fakeDialer) DialContext(ctx context.Context, network, address string) (net.Conn, error) {
	d.dialedAddrs = append(d.dialedAddrs, address)
	return d.fn(ctx, network, address)
}

func startTLSServer(t *testing.T, tlsCfg *tls.Config) string {
	t.Helper()
	ln, err := tls.Listen("tcp", "127.0.0.1:0", tlsCfg)
	if err != nil {
		t.Fatalf("tls.Listen: %v", err)
	}
	t.Cleanup(func() { _ = ln.Close() })

	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			go func(c net.Conn) {
				defer c.Close()
				if tc, ok := c.(*tls.Conn); ok {
					_ = tc.Handshake()
				}
			}(conn)
		}
	}()
	return ln.Addr().String()
}

func startTCPServer(t *testing.T, handler func(net.Conn)) string {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("net.Listen: %v", err)
	}
	t.Cleanup(func() { _ = ln.Close() })

	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			go func(c net.Conn) {
				defer c.Close()
				handler(c)
			}(conn)
		}
	}()
	return ln.Addr().String()
}

func TestScannerProbes(t *testing.T) {
	fixedTime := time.Date(2026, 12, 5, 10, 0, 0, 0, time.UTC)
	fixedClock := func() time.Time { return fixedTime }
	cert := generateTestCert(t, "test.example.com")
	pinnedPublicIP := "93.184.216.34"

	newPinnedDialer := func(localAddr string) *fakeDialer {
		return &fakeDialer{
			fn: func(ctx context.Context, network, address string) (net.Conn, error) {
				if address != pinnedPublicIP+":443" {
					t.Fatalf("expected pinned dial to %s:443, got %s", pinnedPublicIP, address)
				}
				return (&net.Dialer{}).DialContext(ctx, network, localAddr)
			},
		}
	}

	publicResolver := func() *fakeResolver {
		return &fakeResolver{fn: func(_ int, _ string) ([]netip.Addr, error) {
			return []netip.Addr{netip.MustParseAddr(pinnedPublicIP)}, nil
		}}
	}

	t.Run("PQ-capable TLS 1.3 server returns pq_hybrid", func(t *testing.T) {
		addr := startTLSServer(t, &tls.Config{
			Certificates: []tls.Certificate{cert},
			MinVersion:   tls.VersionTLS13,
		})
		res := publicResolver()
		dialer := newPinnedDialer(addr)
		s := New(Config{Resolver: res, Dialer: dialer, Clock: fixedClock})

		got, err := s.Scan(context.Background(), "test.example.com")
		if err != nil {
			t.Fatalf("Scan error: %v", err)
		}
		if got.Status != StatusPQHybrid {
			t.Fatalf("Status = %s, want %s (detail=%s)", got.Status, StatusPQHybrid, got.Detail)
		}
		if got.TLSVersion == nil || *got.TLSVersion != "TLS1.3" {
			t.Fatalf("TLSVersion = %v, want TLS1.3", got.TLSVersion)
		}
		if got.KexGroup == nil || *got.KexGroup != "X25519MLKEM768" {
			t.Fatalf("KexGroup = %v, want X25519MLKEM768", got.KexGroup)
		}
		if got.PQ == nil || !*got.PQ {
			t.Fatalf("PQ = %v, want true", got.PQ)
		}
		if got.Certificate == nil || got.Certificate.KeyType != "ECDSA" {
			t.Fatalf("unexpected Certificate: %+v", got.Certificate)
		}
		if len(dialer.dialedAddrs) != 1 {
			t.Fatalf("expected 1 dial (Probe A only), got %d", len(dialer.dialedAddrs))
		}
	})

	t.Run("classical-only TLS 1.3 server returns classical", func(t *testing.T) {
		addr := startTLSServer(t, &tls.Config{
			Certificates:     []tls.Certificate{cert},
			MinVersion:       tls.VersionTLS13,
			CurvePreferences: []tls.CurveID{tls.X25519},
		})
		s := New(Config{Resolver: publicResolver(), Dialer: newPinnedDialer(addr), Clock: fixedClock})

		got, err := s.Scan(context.Background(), "test.example.com")
		if err != nil {
			t.Fatalf("Scan error: %v", err)
		}
		if got.Status != StatusClassical {
			t.Fatalf("Status = %s, want %s (detail=%s)", got.Status, StatusClassical, got.Detail)
		}
		if got.TLSVersion == nil || *got.TLSVersion != "TLS1.3" {
			t.Fatalf("TLSVersion = %v, want TLS1.3", got.TLSVersion)
		}
		if got.KexGroup == nil || *got.KexGroup != "X25519" {
			t.Fatalf("KexGroup = %v, want X25519", got.KexGroup)
		}
		if got.PQ == nil || *got.PQ {
			t.Fatalf("PQ = %v, want false", got.PQ)
		}
	})

	t.Run("TLS 1.2 only server returns classical with TLS1.2", func(t *testing.T) {
		addr := startTLSServer(t, &tls.Config{
			Certificates:     []tls.Certificate{cert},
			MinVersion:       tls.VersionTLS12,
			MaxVersion:       tls.VersionTLS12,
			CurvePreferences: []tls.CurveID{tls.X25519},
		})
		s := New(Config{Resolver: publicResolver(), Dialer: newPinnedDialer(addr), Clock: fixedClock})

		got, err := s.Scan(context.Background(), "test.example.com")
		if err != nil {
			t.Fatalf("Scan error: %v", err)
		}
		if got.Status != StatusClassical {
			t.Fatalf("Status = %s, want %s", got.Status, StatusClassical)
		}
		if got.TLSVersion == nil || *got.TLSVersion != "TLS1.2" {
			t.Fatalf("TLSVersion = %v, want TLS1.2", got.TLSVersion)
		}
		if got.PQ == nil || *got.PQ {
			t.Fatalf("PQ = %v, want false", got.PQ)
		}
	})

	t.Run("plain TCP echo server returns no_tls", func(t *testing.T) {
		addr := startTCPServer(t, func(c net.Conn) {
			_, _ = io.Copy(c, c)
		})
		s := New(Config{Resolver: publicResolver(), Dialer: newPinnedDialer(addr), Clock: fixedClock})

		got, err := s.Scan(context.Background(), "test.example.com")
		if err != nil {
			t.Fatalf("Scan error: %v", err)
		}
		if got.Status != StatusNoTLS || got.Detail != DetailNotTLS {
			t.Fatalf("got status=%s detail=%s, want no_tls/not_tls", got.Status, got.Detail)
		}
		if got.PQ == nil || *got.PQ {
			t.Fatalf("PQ = %v, want false", got.PQ)
		}
	})

	t.Run("plain TCP HTTP banner server returns no_tls", func(t *testing.T) {
		addr := startTCPServer(t, func(c net.Conn) {
			buf := make([]byte, 512)
			_, _ = c.Read(buf)
			_, _ = c.Write([]byte("HTTP/1.1 400 Bad Request\r\n\r\n"))
		})
		s := New(Config{Resolver: publicResolver(), Dialer: newPinnedDialer(addr), Clock: fixedClock})

		got, err := s.Scan(context.Background(), "test.example.com")
		if err != nil {
			t.Fatalf("Scan error: %v", err)
		}
		if got.Status != StatusNoTLS || got.Detail != DetailNotTLS {
			t.Fatalf("got status=%s detail=%s, want no_tls/not_tls", got.Status, got.Detail)
		}
	})

	t.Run("closed port returns unreachable", func(t *testing.T) {
		ln, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		closedAddr := ln.Addr().String()
		_ = ln.Close()

		s := New(Config{Resolver: publicResolver(), Dialer: newPinnedDialer(closedAddr), Clock: fixedClock})
		got, err := s.Scan(context.Background(), "test.example.com")
		if err != nil {
			t.Fatalf("Scan error: %v", err)
		}
		if got.Status != StatusUnreachable {
			t.Fatalf("Status = %s, want unreachable", got.Status)
		}
	})

	t.Run("blackhole timeout returns unreachable with connect_timeout", func(t *testing.T) {
		dialer := &fakeDialer{
			fn: func(ctx context.Context, _, _ string) (net.Conn, error) {
				<-ctx.Done()
				return nil, ctx.Err()
			},
		}
		s := New(Config{
			Resolver:         publicResolver(),
			Dialer:           dialer,
			Clock:            fixedClock,
			DialTimeout:      40 * time.Millisecond,
			HandshakeTimeout: 40 * time.Millisecond,
			ScanTimeout:      200 * time.Millisecond,
		})
		got, err := s.Scan(context.Background(), "test.example.com")
		if err != nil {
			t.Fatalf("Scan error: %v", err)
		}
		if got.Status != StatusUnreachable || got.Detail != DetailConnectTimeout {
			t.Fatalf("got status=%s detail=%s, want unreachable/connect_timeout", got.Status, got.Detail)
		}
	})

	t.Run("server sending TLS alert returns error tls_alert", func(t *testing.T) {
		addr := startTCPServer(t, func(c net.Conn) {
			buf := make([]byte, 1024)
			_, _ = c.Read(buf)
			// TLS record: ContentType=21 (Alert), Version=TLS 1.2 (0x0303), Length=2, Level=2 (fatal), Desc=40 (handshake_failure)
			_, _ = c.Write([]byte{0x15, 0x03, 0x03, 0x00, 0x02, 0x02, 40})
		})
		s := New(Config{Resolver: publicResolver(), Dialer: newPinnedDialer(addr), Clock: fixedClock})

		got, err := s.Scan(context.Background(), "test.example.com")
		if err != nil {
			t.Fatalf("Scan error: %v", err)
		}
		if got.Status != StatusError || got.Detail != DetailTLSAlert {
			t.Fatalf("got status=%s detail=%s, want error/tls_alert", got.Status, got.Detail)
		}
		if got.PQ != nil {
			t.Fatalf("expected PQ to be nil on error, got %v", *got.PQ)
		}
	})
}

func TestScannerSSRFAndRebinding(t *testing.T) {
	t.Run("blocked and invalid hosts never produce outbound dial", func(t *testing.T) {
		dialer := &fakeDialer{
			fn: func(_ context.Context, _, address string) (net.Conn, error) {
				t.Fatalf("unexpected outbound dial to %s", address)
				return nil, errors.New("must not dial")
			},
		}
		resolver := &fakeResolver{
			fn: func(_ int, host string) ([]netip.Addr, error) {
				// Even if a DNS name resolves to metadata/private IP, must not dial.
				return []netip.Addr{netip.MustParseAddr("169.254.169.254")}, nil
			},
		}
		s := New(Config{Resolver: resolver, Dialer: dialer})

		invalidInputs := []string{
			"127.0.0.1",
			"169.254.169.254",
			"[::1]",
			"https://example.com",
			"example.com:8443",
			"example.com/admin",
		}
		for _, in := range invalidInputs {
			if _, err := s.Scan(context.Background(), in); !errors.Is(err, guard.ErrInvalidHost) {
				t.Fatalf("Scan(%q) err = %v, want ErrInvalidHost", in, err)
			}
		}

		blockedInputs := []string{
			"localhost",
			"sub.localhost",
			"printer.local",
			"metadata.google.internal",
			"rebind-to-metadata.com",
		}
		for _, in := range blockedInputs {
			res, err := s.Scan(context.Background(), in)
			if err != nil {
				t.Fatalf("Scan(%q) unexpected err: %v", in, err)
			}
			if res.Status != StatusBlocked || res.Detail != DetailGuardRejected {
				t.Fatalf("Scan(%q) = %+v, want blocked/guard_rejected", in, res)
			}
		}

		if len(dialer.dialedAddrs) != 0 {
			t.Fatalf("expected 0 outbound dials, got %v", dialer.dialedAddrs)
		}
	})

	t.Run("rebinding resolver pins first lookup and blocks second private lookup", func(t *testing.T) {
		cert := generateTestCert(t, "rebind.example.com")
		addr := startTLSServer(t, &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS13})

		res := &fakeResolver{
			fn: func(call int, _ string) ([]netip.Addr, error) {
				if call == 1 {
					return []netip.Addr{netip.MustParseAddr("93.184.216.34")}, nil
				}
				return []netip.Addr{netip.MustParseAddr("127.0.0.1")}, nil
			},
		}
		dialer := &fakeDialer{
			fn: func(ctx context.Context, network, address string) (net.Conn, error) {
				if address != "93.184.216.34:443" {
					t.Fatalf("dialer must receive pinned public IP, got %s", address)
				}
				return (&net.Dialer{}).DialContext(ctx, network, addr)
			},
		}
		s := New(Config{Resolver: res, Dialer: dialer})

		first, err := s.Scan(context.Background(), "rebind.example.com")
		if err != nil {
			t.Fatalf("first scan error: %v", err)
		}
		if first.Status != StatusPQHybrid {
			t.Fatalf("first scan status = %s, want pq_hybrid", first.Status)
		}
		if res.calls != 1 {
			t.Fatalf("expected exactly 1 DNS lookup during first scan, got %d", res.calls)
		}

		second, err := s.Scan(context.Background(), "rebind.example.com")
		if err != nil {
			t.Fatalf("second scan error: %v", err)
		}
		if second.Status != StatusBlocked || second.Detail != DetailGuardRejected {
			t.Fatalf("second scan = %+v, want blocked", second)
		}
		if len(dialer.dialedAddrs) != 1 {
			t.Fatalf("second scan must not dial; total dials = %d", len(dialer.dialedAddrs))
		}
	})
}
