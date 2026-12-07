package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/check-pqc/check-pqc/scanner/internal/cache"
	"github.com/check-pqc/check-pqc/scanner/internal/limit"
	"github.com/check-pqc/check-pqc/scanner/pkg/guard"
	"github.com/check-pqc/check-pqc/scanner/pkg/scan"
)

type stubScanner struct {
	fn func(ctx context.Context, rawHost string) (scan.Result, error)
}

func (s *stubScanner) Scan(ctx context.Context, rawHost string) (scan.Result, error) {
	return s.fn(ctx, rawHost)
}

func TestHealthzAndVersion(t *testing.T) {
	srv := NewServer(Config{Version: "1.2.3", Scanner: &stubScanner{}})

	t.Run("healthz", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/healthz", nil)
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if rec.Header().Get("X-Content-Type-Options") != "nosniff" {
			t.Fatal("missing nosniff header")
		}
		if rec.Header().Get("Access-Control-Allow-Origin") != "" {
			t.Fatal("unexpected CORS header")
		}
		var body map[string]bool
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || !body["ok"] {
			t.Fatalf("unexpected body: %s", rec.Body.String())
		}
	})

	t.Run("version", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/v1/version", nil)
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		var body map[string]string
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("invalid JSON: %v", err)
		}
		if body["version"] != "1.2.3" || !strings.HasPrefix(body["go"], "go") {
			t.Fatalf("unexpected version payload: %+v", body)
		}
	})
}

func TestScanEndpointPathsAndHeaders(t *testing.T) {
	ver := "TLS1.3"
	grp := "X25519MLKEM768"
	pq := true
	scanner := &stubScanner{
		fn: func(_ context.Context, rawHost string) (scan.Result, error) {
			clean, err := guard.ValidateHost(rawHost)
			if err != nil {
				if errors.Is(err, guard.ErrBlockedHost) {
					return scan.Result{
						Host:      strings.ToLower(strings.TrimSuffix(rawHost, ".")),
						Status:    scan.StatusBlocked,
						CheckedAt: "2026-12-05T10:00:00Z",
						Detail:    scan.DetailGuardRejected,
					}, nil
				}
				return scan.Result{}, err
			}
			return scan.Result{
				Host:       clean,
				Status:     scan.StatusPQHybrid,
				TLSVersion: &ver,
				KexGroup:   &grp,
				PQ:         &pq,
				Certificate: &scan.CertificateInfo{
					KeyType:  "ECDSA",
					SigAlg:   "ECDSA-SHA256",
					NotAfter: "2027-01-01T00:00:00Z",
				},
				CheckedAt: "2026-12-05T10:00:00Z",
			}, nil
		},
	}

	srv := NewServer(Config{
		Version:   "0.1.0",
		Scanner:   scanner,
		Cache:     cache.New(cache.Config{Capacity: 100}),
		Limiter:   limit.NewLimiter(limit.LimiterConfig{RatePerMin: 60, Burst: 20}),
		Semaphore: limit.NewSemaphore(8),
	})

	t.Run("valid scan response JSON and headers", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/v1/scan?host=Example.COM", nil)
		req.RemoteAddr = "198.51.100.10:1234"
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if got := rec.Header().Get("Content-Type"); !strings.HasPrefix(got, "application/json") {
			t.Fatalf("Content-Type = %q", got)
		}
		if got := rec.Header().Get("Cache-Control"); got != "public, max-age=300" {
			t.Fatalf("Cache-Control = %q", got)
		}
		if got := rec.Header().Get("X-Content-Type-Options"); got != "nosniff" {
			t.Fatalf("X-Content-Type-Options = %q", got)
		}
		if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "" {
			t.Fatalf("unexpected CORS header: %q", got)
		}

		var res scan.Result
		if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if res.Host != "example.com" || res.Status != scan.StatusPQHybrid || res.Cached {
			t.Fatalf("unexpected result: %+v", res)
		}

		// Second call hits cache.
		rec2 := httptest.NewRecorder()
		srv.ServeHTTP(rec2, req)
		var res2 scan.Result
		_ = json.Unmarshal(rec2.Body.Bytes(), &res2)
		if !res2.Cached {
			t.Fatal("expected second request to be served from cache")
		}
	})

	t.Run("400 invalid host never reflects input", func(t *testing.T) {
		badHosts := []string{
			"",
			"127.0.0.1",
			"169.254.169.254",
			"[::1]",
			"https://example.com",
			"example.com:443",
			"example.com/evil",
		}
		for _, h := range badHosts {
			url := "/v1/scan"
			if h != "" {
				url += "?host=" + h
			}
			req := httptest.NewRequest(http.MethodGet, url, nil)
			req.RemoteAddr = "198.51.100.11:1234"
			rec := httptest.NewRecorder()
			srv.ServeHTTP(rec, req)

			if rec.Code != http.StatusBadRequest {
				t.Fatalf("host=%q status=%d, want 400", h, rec.Code)
			}
			body := rec.Body.String()
			if !strings.Contains(body, `"invalid_host"`) {
				t.Fatalf("host=%q unexpected body: %s", h, body)
			}
			if h != "" && strings.Contains(body, h) {
				t.Fatalf("host=%q reflected in error body: %s", h, body)
			}
		}
	})

	t.Run("blocked reserved host returns 200 blocked", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/v1/scan?host=localhost", nil)
		req.RemoteAddr = "198.51.100.12:1234"
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		var res scan.Result
		if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil {
			t.Fatal(err)
		}
		if res.Status != scan.StatusBlocked || res.Detail != scan.DetailGuardRejected {
			t.Fatalf("unexpected blocked result: %+v", res)
		}
	})

	t.Run("405 method not allowed", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodPost, "/v1/scan?host=example.com", nil)
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		if rec.Code != http.StatusMethodNotAllowed {
			t.Fatalf("status = %d, want 405", rec.Code)
		}
		if rec.Header().Get("Allow") != http.MethodGet {
			t.Fatalf("Allow = %q, want GET", rec.Header().Get("Allow"))
		}
	})
}

func TestRateLimitAndConcurrencyResponses(t *testing.T) {
	now := time.Date(2026, 12, 5, 10, 0, 0, 0, time.UTC)
	lim := limit.NewLimiter(limit.LimiterConfig{
		RatePerMin: 30,
		Burst:      2,
		Clock:      func() time.Time { return now },
	})

	started := make(chan struct{})
	release := make(chan struct{})
	scanner := &stubScanner{
		fn: func(ctx context.Context, rawHost string) (scan.Result, error) {
			if rawHost == "slow1.example.com" {
				close(started)
				<-release
			}
			return scan.Result{Host: rawHost, Status: scan.StatusClassical, CheckedAt: now.Format(time.RFC3339)}, nil
		},
	}

	srv := NewServer(Config{
		Scanner:   scanner,
		Cache:     cache.New(cache.Config{Capacity: 100}),
		Limiter:   lim,
		Semaphore: limit.NewSemaphore(1),
	})

	t.Run("429 with Retry-After", func(t *testing.T) {
		for i := 0; i < 2; i++ {
			req := httptest.NewRequest(http.MethodGet, "/v1/scan?host=a.example.com", nil)
			req.RemoteAddr = "203.0.113.50:1111"
			rec := httptest.NewRecorder()
			srv.ServeHTTP(rec, req)
			if rec.Code != http.StatusOK {
				t.Fatalf("req %d status=%d, want 200", i, rec.Code)
			}
		}
		req := httptest.NewRequest(http.MethodGet, "/v1/scan?host=a.example.com", nil)
		req.RemoteAddr = "203.0.113.50:1111"
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		if rec.Code != http.StatusTooManyRequests {
			t.Fatalf("status=%d, want 429", rec.Code)
		}
		if rec.Header().Get("Retry-After") == "" {
			t.Fatal("expected Retry-After header on 429")
		}
	})

	t.Run("503 when global concurrency cap reached", func(t *testing.T) {
		var wg sync.WaitGroup
		wg.Add(1)
		go func() {
			defer wg.Done()
			req := httptest.NewRequest(http.MethodGet, "/v1/scan?host=slow1.example.com", nil)
			req.RemoteAddr = "203.0.113.51:1111"
			rec := httptest.NewRecorder()
			srv.ServeHTTP(rec, req)
			if rec.Code != http.StatusOK {
				t.Errorf("first concurrent req status=%d, want 200", rec.Code)
			}
		}()

		<-started
		req2 := httptest.NewRequest(http.MethodGet, "/v1/scan?host=slow2.example.com", nil)
		req2.RemoteAddr = "203.0.113.52:1111"
		rec2 := httptest.NewRecorder()
		srv.ServeHTTP(rec2, req2)
		if rec2.Code != http.StatusServiceUnavailable {
			t.Fatalf("second concurrent req status=%d, want 503", rec2.Code)
		}

		close(release)
		wg.Wait()
	})
}

func TestPrivacyNoHostnamesOrIPsInLogsOrMetrics(t *testing.T) {
	const secretHost = "super-sensitive-banking-portal.example.com"
	const clientIP1 = "198.51.100.77"
	const clientIP2 = "203.0.113.42"

	scanner := &stubScanner{
		fn: func(_ context.Context, rawHost string) (scan.Result, error) {
			return scan.Result{
				Host:      rawHost,
				Status:    scan.StatusClassical,
				CheckedAt: "2026-12-05T10:00:00Z",
			}, nil
		},
	}

	srv := NewServer(Config{
		Version:      "0.1.0",
		Scanner:      scanner,
		Cache:        cache.New(cache.Config{Capacity: 100}),
		Limiter:      limit.NewLimiter(limit.LimiterConfig{RatePerMin: 30, Burst: 10}),
		Semaphore:    limit.NewSemaphore(8),
		TrustedProxy: true,
	})

	var logBuf bytes.Buffer
	logger := log.New(&logBuf, "scanner ", 0)

	req1 := httptest.NewRequest(http.MethodGet, "/v1/scan?host="+secretHost, nil)
	req1.RemoteAddr = clientIP1 + ":50001"
	req1.Header.Set("X-Forwarded-For", clientIP2)
	rec1 := httptest.NewRecorder()
	srv.ServeHTTP(rec1, req1)

	logger.Printf("stats %s", srv.Metrics().Snapshot())

	metricsReq := httptest.NewRequest(http.MethodGet, "/metrics", nil)
	metricsRec := httptest.NewRecorder()
	srv.ServeHTTP(metricsRec, metricsReq)

	combined := logBuf.String() + "\n" + metricsRec.Body.String()
	for _, forbidden := range []string{secretHost, clientIP1, clientIP2} {
		if strings.Contains(combined, forbidden) {
			t.Fatalf("privacy violation: logs/metrics contained %q:\n%s", forbidden, combined)
		}
	}
}
