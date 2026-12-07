// Package api implements the HTTP endpoints, middleware, request bounds,
// security headers, and privacy-safe aggregate metrics for the scanner service.
package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"runtime"
	"strconv"
	"sync/atomic"
	"time"

	"github.com/check-pqc/check-pqc/scanner/internal/cache"
	"github.com/check-pqc/check-pqc/scanner/internal/limit"
	"github.com/check-pqc/check-pqc/scanner/pkg/guard"
	"github.com/check-pqc/check-pqc/scanner/pkg/scan"
)

const (
	maxQueryLength = 512
	maxBodyBytes   = 1024
)

// ScannerFunc executes a scan for a validated hostname.
type HostScanner interface {
	Scan(ctx context.Context, rawHost string) (scan.Result, error)
}

// Metrics holds aggregate, label-free counters (no hostnames or client IPs).
type Metrics struct {
	RequestsTotal     atomic.Uint64
	InvalidHostTotal  atomic.Uint64
	RateLimitedTotal  atomic.Uint64
	OverloadedTotal   atomic.Uint64
	CacheHitsTotal    atomic.Uint64
	CacheMissesTotal  atomic.Uint64
	StatusPQHybrid    atomic.Uint64
	StatusClassical   atomic.Uint64
	StatusNoTLS       atomic.Uint64
	StatusUnreachable atomic.Uint64
	StatusBlocked     atomic.Uint64
	StatusError       atomic.Uint64
}

func (m *Metrics) recordStatus(st scan.Status) {
	switch st {
	case scan.StatusPQHybrid:
		m.StatusPQHybrid.Add(1)
	case scan.StatusClassical:
		m.StatusClassical.Add(1)
	case scan.StatusNoTLS:
		m.StatusNoTLS.Add(1)
	case scan.StatusUnreachable:
		m.StatusUnreachable.Add(1)
	case scan.StatusBlocked:
		m.StatusBlocked.Add(1)
	case scan.StatusError:
		m.StatusError.Add(1)
	}
}

// Snapshot returns a human-readable aggregate summary line containing no hostnames or IPs.
func (m *Metrics) Snapshot() string {
	return fmt.Sprintf(
		"requests=%d invalid=%d rate_limited=%d overloaded=%d cache_hits=%d cache_misses=%d pq_hybrid=%d classical=%d no_tls=%d unreachable=%d blocked=%d error=%d",
		m.RequestsTotal.Load(),
		m.InvalidHostTotal.Load(),
		m.RateLimitedTotal.Load(),
		m.OverloadedTotal.Load(),
		m.CacheHitsTotal.Load(),
		m.CacheMissesTotal.Load(),
		m.StatusPQHybrid.Load(),
		m.StatusClassical.Load(),
		m.StatusNoTLS.Load(),
		m.StatusUnreachable.Load(),
		m.StatusBlocked.Load(),
		m.StatusError.Load(),
	)
}

// Config configures the HTTP API handler.
type Config struct {
	Version      string
	Scanner      HostScanner
	Cache        *cache.Cache
	Limiter      *limit.Limiter
	Semaphore    *limit.Semaphore
	TrustedProxy bool
	Metrics      *Metrics
}

// Server wraps the HTTP mux and dependencies.
type Server struct {
	version      string
	scanner      HostScanner
	cache        *cache.Cache
	limiter      *limit.Limiter
	semaphore    *limit.Semaphore
	trustedProxy bool
	metrics      *Metrics
	mux          *http.ServeMux
}

// NewServer constructs an API handler implementing /v1/scan, /healthz, /v1/version, and /metrics.
func NewServer(cfg Config) *Server {
	ver := cfg.Version
	if ver == "" {
		ver = "dev"
	}
	metrics := cfg.Metrics
	if metrics == nil {
		metrics = &Metrics{}
	}
	s := &Server{
		version:      ver,
		scanner:      cfg.Scanner,
		cache:        cfg.Cache,
		limiter:      cfg.Limiter,
		semaphore:    cfg.Semaphore,
		trustedProxy: cfg.TrustedProxy,
		metrics:      metrics,
		mux:          http.NewServeMux(),
	}
	s.mux.HandleFunc("/v1/scan", s.handleScan)
	s.mux.HandleFunc("/healthz", s.handleHealthz)
	s.mux.HandleFunc("/v1/version", s.handleVersion)
	s.mux.HandleFunc("/metrics", s.handleMetrics)
	return s
}

// ServeHTTP routes HTTP requests while enforcing body size limits and baseline security headers.
func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Body != nil {
		r.Body = http.MaxBytesReader(w, r.Body, maxBodyBytes)
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	s.mux.ServeHTTP(w, r)
}

// Metrics returns the aggregate counters instance.
func (s *Server) Metrics() *Metrics {
	return s.metrics
}

var errOverloaded = errors.New("scanner overloaded")

func (s *Server) handleScan(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeMethodNotAllowed(w)
		return
	}
	s.metrics.RequestsTotal.Add(1)

	if s.limiter != nil {
		clientIP := limit.ClientIP(r, s.trustedProxy)
		if allowed, retryAfter := s.limiter.Allow(clientIP); !allowed {
			s.metrics.RateLimitedTotal.Add(1)
			w.Header().Set("Retry-After", strconv.Itoa(retryAfter))
			writeJSONError(w, http.StatusTooManyRequests, "rate_limited")
			return
		}
	}

	if len(r.URL.RawQuery) > maxQueryLength {
		s.metrics.InvalidHostTotal.Add(1)
		writeJSONError(w, http.StatusBadRequest, "invalid_host")
		return
	}

	hosts := r.URL.Query()["host"]
	if len(hosts) != 1 {
		s.metrics.InvalidHostTotal.Add(1)
		writeJSONError(w, http.StatusBadRequest, "invalid_host")
		return
	}
	rawHost := hosts[0]

	cleanHost, err := guard.ValidateHost(rawHost)
	cacheKey := cleanHost
	if err != nil {
		if !errors.Is(err, guard.ErrBlockedHost) {
			s.metrics.InvalidHostTotal.Add(1)
			writeJSONError(w, http.StatusBadRequest, "invalid_host")
			return
		}
		// Blocked reserved names (e.g. localhost, *.local) are valid syntax for the
		// purpose of returning status:"blocked" and caching the blocked decision.
		cacheKey = rawHost
		if clean, normErr := normalizeBlockedKey(rawHost); normErr == nil {
			cacheKey = clean
		}
	}

	runScan := func(ctx context.Context, _ string) (scan.Result, error) {
		if s.semaphore != nil {
			if !s.semaphore.TryAcquire() {
				return scan.Result{}, errOverloaded
			}
			defer s.semaphore.Release()
		}
		return s.scanner.Scan(ctx, rawHost)
	}

	var (
		res    scan.Result
		cached bool
	)
	if s.cache != nil {
		res, cached, err = s.cache.GetOrScan(r.Context(), cacheKey, runScan)
	} else {
		res, err = runScan(r.Context(), cacheKey)
	}

	if err != nil {
		if errors.Is(err, errOverloaded) {
			s.metrics.OverloadedTotal.Add(1)
			w.Header().Set("Retry-After", "2")
			writeJSONError(w, http.StatusServiceUnavailable, "overloaded")
			return
		}
		if errors.Is(err, guard.ErrInvalidHost) {
			s.metrics.InvalidHostTotal.Add(1)
			writeJSONError(w, http.StatusBadRequest, "invalid_host")
			return
		}
		// Unexpected context cancellation or internal error; never leak raw error text.
		now := time.Now().UTC().Format(time.RFC3339)
		res = scan.Result{
			Host:      cacheKey,
			Status:    scan.StatusError,
			CheckedAt: now,
			Detail:    scan.DetailScanError,
		}
	}

	if cached {
		s.metrics.CacheHitsTotal.Add(1)
	} else {
		s.metrics.CacheMissesTotal.Add(1)
	}
	s.metrics.recordStatus(res.Status)

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "public, max-age=300")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(res)
}

func normalizeBlockedKey(raw string) (string, error) {
	// Ensure blocked cache key is lowercase without trailing dot.
	if raw == "" {
		return "", guard.ErrInvalidHost
	}
	b := make([]byte, 0, len(raw))
	for i := 0; i < len(raw); i++ {
		c := raw[i]
		if c >= 'A' && c <= 'Z' {
			c += 'a' - 'A'
		}
		b = append(b, c)
	}
	s := string(b)
	if len(s) > 1 && s[len(s)-1] == '.' {
		s = s[:len(s)-1]
	}
	return s, nil
}

func (s *Server) handleHealthz(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeMethodNotAllowed(w)
		return
	}
	writeJSON(w, http.StatusOK, "no-store", map[string]bool{"ok": true})
}

func (s *Server) handleVersion(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeMethodNotAllowed(w)
		return
	}
	writeJSON(w, http.StatusOK, "no-store", map[string]string{
		"version": s.version,
		"go":      runtime.Version(),
	})
}

func (s *Server) handleMetrics(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeMethodNotAllowed(w)
		return
	}
	w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = fmt.Fprintf(
		w,
		"# TYPE check_pqc_requests_total counter\ncheck_pqc_requests_total %d\n"+
			"# TYPE check_pqc_invalid_host_total counter\ncheck_pqc_invalid_host_total %d\n"+
			"# TYPE check_pqc_rate_limited_total counter\ncheck_pqc_rate_limited_total %d\n"+
			"# TYPE check_pqc_overloaded_total counter\ncheck_pqc_overloaded_total %d\n"+
			"# TYPE check_pqc_cache_hits_total counter\ncheck_pqc_cache_hits_total %d\n"+
			"# TYPE check_pqc_cache_misses_total counter\ncheck_pqc_cache_misses_total %d\n"+
			"# TYPE check_pqc_status_total counter\n"+
			"check_pqc_status_total{status=\"pq_hybrid\"} %d\n"+
			"check_pqc_status_total{status=\"classical\"} %d\n"+
			"check_pqc_status_total{status=\"no_tls\"} %d\n"+
			"check_pqc_status_total{status=\"unreachable\"} %d\n"+
			"check_pqc_status_total{status=\"blocked\"} %d\n"+
			"check_pqc_status_total{status=\"error\"} %d\n",
		s.metrics.RequestsTotal.Load(),
		s.metrics.InvalidHostTotal.Load(),
		s.metrics.RateLimitedTotal.Load(),
		s.metrics.OverloadedTotal.Load(),
		s.metrics.CacheHitsTotal.Load(),
		s.metrics.CacheMissesTotal.Load(),
		s.metrics.StatusPQHybrid.Load(),
		s.metrics.StatusClassical.Load(),
		s.metrics.StatusNoTLS.Load(),
		s.metrics.StatusUnreachable.Load(),
		s.metrics.StatusBlocked.Load(),
		s.metrics.StatusError.Load(),
	)
}

func writeMethodNotAllowed(w http.ResponseWriter) {
	w.Header().Set("Allow", http.MethodGet)
	writeJSONError(w, http.StatusMethodNotAllowed, "method_not_allowed")
}

func writeJSONError(w http.ResponseWriter, code int, errCode string) {
	writeJSON(w, code, "no-store", map[string]string{"error": errCode})
}

func writeJSON(w http.ResponseWriter, code int, cacheControl string, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", cacheControl)
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}
