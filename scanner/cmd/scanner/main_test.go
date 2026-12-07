package main

import (
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestLoadConfigFromEnv(t *testing.T) {
	t.Setenv("PORT", "9090")
	t.Setenv("RATE_PER_MIN", "45")
	t.Setenv("RATE_BURST", "15")
	t.Setenv("MAX_CONCURRENT_SCANS", "16")
	t.Setenv("CACHE_ENTRIES", "500")
	t.Setenv("TRUSTED_PROXY", "true")
	t.Setenv("SCAN_TIMEOUT_SECONDS", "12")

	cfg := loadConfig()
	if cfg.Port != "9090" ||
		cfg.RatePerMin != 45 ||
		cfg.RateBurst != 15 ||
		cfg.MaxConcurrentScans != 16 ||
		cfg.CacheEntries != 500 ||
		!cfg.TrustedProxy ||
		cfg.ScanTimeoutSeconds != 12 {
		t.Fatalf("unexpected config: %+v", cfg)
	}
}

func TestLoadConfigInvalidEnvFallsBackToDefaults(t *testing.T) {
	t.Setenv("RATE_PER_MIN", "-5")
	t.Setenv("RATE_BURST", "not-a-number")
	t.Setenv("TRUSTED_PROXY", "maybe")

	cfg := loadConfig()
	if cfg.RatePerMin != 30 || cfg.RateBurst != 10 || cfg.TrustedProxy {
		t.Fatalf("expected defaults on invalid env, got %+v", cfg)
	}
}

func TestRunHealthcheck(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/healthz" {
			w.WriteHeader(http.StatusOK)
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srv.Close()

	port := fmt.Sprintf("%d", srv.Listener.Addr().(*net.TCPAddr).Port)
	t.Setenv("PORT", port)
	if code := runHealthcheck(); code != 0 {
		t.Fatalf("runHealthcheck() on port %s = %d, want 0", port, code)
	}
}
