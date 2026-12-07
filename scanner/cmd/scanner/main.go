package main

import (
	"context"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/check-pqc/check-pqc/scanner/internal/api"
	"github.com/check-pqc/check-pqc/scanner/internal/cache"
	"github.com/check-pqc/check-pqc/scanner/internal/limit"
	"github.com/check-pqc/check-pqc/scanner/pkg/scan"
)

// Version is set at build time via -ldflags "-X main.Version=...".
var Version = "0.1.0-dev"

type config struct {
	Port               string
	RatePerMin         int
	RateBurst          int
	MaxConcurrentScans int
	CacheEntries       int
	TrustedProxy       bool
	ScanTimeoutSeconds int
	MetricsLogInterval time.Duration
}

func loadConfig() config {
	return config{
		Port:               envString("PORT", "8080"),
		RatePerMin:         envInt("RATE_PER_MIN", limit.DefaultRatePerMin),
		RateBurst:          envInt("RATE_BURST", limit.DefaultBurst),
		MaxConcurrentScans: envInt("MAX_CONCURRENT_SCANS", limit.DefaultMaxConcurrent),
		CacheEntries:       envInt("CACHE_ENTRIES", cache.DefaultCapacity),
		TrustedProxy:       envBool("TRUSTED_PROXY", false),
		ScanTimeoutSeconds: envInt("SCAN_TIMEOUT_SECONDS", 10),
		MetricsLogInterval: 5 * time.Minute,
	}
}

func envString(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

func envInt(key string, def int) int {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return def
	}
	n, err := strconv.Atoi(v)
	if err != nil || n <= 0 {
		return def
	}
	return n
}

func envBool(key string, def bool) bool {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return def
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		return def
	}
	return b
}

func main() {
	// Support `-healthcheck` flag for distroless container HEALTHCHECK without needing curl/wget.
	if len(os.Args) > 1 && os.Args[1] == "-healthcheck" {
		os.Exit(runHealthcheck())
	}

	logger := log.New(os.Stdout, "check-pqc-scanner ", log.LstdFlags|log.LUTC)
	cfg := loadConfig()

	scanner := scan.New(scan.Config{
		ScanTimeout: time.Duration(cfg.ScanTimeoutSeconds) * time.Second,
	})
	lruCache := cache.New(cache.Config{
		Capacity: cfg.CacheEntries,
	})
	limiter := limit.NewLimiter(limit.LimiterConfig{
		RatePerMin: cfg.RatePerMin,
		Burst:      cfg.RateBurst,
	})
	sem := limit.NewSemaphore(cfg.MaxConcurrentScans)

	handler := api.NewServer(api.Config{
		Version:      Version,
		Scanner:      scanner,
		Cache:        lruCache,
		Limiter:      limiter,
		Semaphore:    sem,
		TrustedProxy: cfg.TrustedProxy,
	})

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      time.Duration(cfg.ScanTimeoutSeconds+5) * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    8192,
		// Discard net/http internal server logs to avoid accidental client IP logging.
		ErrorLog: log.New(io.Discard, "", 0),
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	// Periodic aggregate-only logging (no hostnames, queries, or client IPs).
	go func() {
		ticker := time.NewTicker(cfg.MetricsLogInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				logger.Printf("stats %s", handler.Metrics().Snapshot())
			case <-ctx.Done():
				return
			}
		}
	}()

	errCh := make(chan error, 1)
	go func() {
		logger.Printf("starting version=%s port=%s trusted_proxy=%t max_concurrent=%d cache_entries=%d",
			Version, cfg.Port, cfg.TrustedProxy, cfg.MaxConcurrentScans, cfg.CacheEntries)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
		close(errCh)
	}()

	select {
	case err := <-errCh:
		if err != nil {
			logger.Printf("server error: %v", err)
			os.Exit(1)
		}
	case <-ctx.Done():
		logger.Printf("shutdown signal received; %s", handler.Metrics().Snapshot())
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			logger.Printf("graceful shutdown failed: %v", err)
			os.Exit(1)
		}
		logger.Printf("shutdown complete")
	}
}

func runHealthcheck() int {
	port := envString("PORT", "8080")
	client := &http.Client{Timeout: 3 * time.Second}
	resp, err := client.Get("http://127.0.0.1:" + port + "/healthz")
	if err != nil {
		return 1
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 1
	}
	return 0
}
