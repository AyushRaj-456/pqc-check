package limit

import (
	"net/http/httptest"
	"sync"
	"testing"
	"time"
)

type fakeClock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *fakeClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *fakeClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

func TestLimiterTokenBucketAndExpiry(t *testing.T) {
	clk := &fakeClock{now: time.Date(2026, 12, 5, 10, 0, 0, 0, time.UTC)}
	// 30 req/min = 0.5 tokens/sec, burst 10
	lim := NewLimiter(LimiterConfig{
		RatePerMin: 30,
		Burst:      10,
		IdleTTL:    10 * time.Minute,
		Clock:      clk.Now,
	})

	for i := 0; i < 10; i++ {
		ok, retry := lim.Allow("203.0.113.10")
		if !ok || retry != 0 {
			t.Fatalf("burst request %d failed: ok=%v retry=%d", i, ok, retry)
		}
	}

	ok, retry := lim.Allow("203.0.113.10")
	if ok || retry < 1 {
		t.Fatalf("expected 11th request rate limited with retry >= 1, got ok=%v retry=%d", ok, retry)
	}

	// Separate client IP has its own bucket.
	if ok2, _ := lim.Allow("203.0.113.11"); !ok2 {
		t.Fatal("expected distinct client IP to be allowed")
	}

	// Advance 2 seconds => +1 token for 30 req/min.
	clk.Advance(2 * time.Second)
	if ok, _ := lim.Allow("203.0.113.10"); !ok {
		t.Fatal("expected 1 token refilled after 2 seconds")
	}
	if ok, _ := lim.Allow("203.0.113.10"); ok {
		t.Fatal("expected bucket empty again after consuming refilled token")
	}

	// Advance past IdleTTL => stale buckets swept on next Allow call.
	clk.Advance(11 * time.Minute)
	_, _ = lim.Allow("203.0.113.99")
	if got := lim.ActiveBuckets(); got != 1 {
		t.Fatalf("expected stale buckets swept leaving 1 active bucket, got %d", got)
	}
}

func TestClientIP(t *testing.T) {
	req := httptest.NewRequest("GET", "/v1/scan?host=example.com", nil)
	req.RemoteAddr = "198.51.100.5:43210"
	req.Header.Set("X-Forwarded-For", "1.2.3.4, 203.0.113.7")

	if got := ClientIP(req, false); got != "198.51.100.5" {
		t.Fatalf("trustedProxy=false got %q, want RemoteAddr IP", got)
	}
	if got := ClientIP(req, true); got != "203.0.113.7" {
		t.Fatalf("trustedProxy=true got %q, want right-most XFF hop", got)
	}

	reqBadXFF := httptest.NewRequest("GET", "/v1/scan?host=example.com", nil)
	reqBadXFF.RemoteAddr = "198.51.100.5:43210"
	reqBadXFF.Header.Set("X-Forwarded-For", "not-an-ip")
	if got := ClientIP(reqBadXFF, true); got != "198.51.100.5" {
		t.Fatalf("invalid XFF should fall back to RemoteAddr, got %q", got)
	}
}

func TestSemaphore(t *testing.T) {
	sem := NewSemaphore(2)
	if !sem.TryAcquire() {
		t.Fatal("expected first acquisition to succeed")
	}
	if !sem.TryAcquire() {
		t.Fatal("expected second acquisition to succeed")
	}
	if sem.TryAcquire() {
		t.Fatal("expected third acquisition to fail without blocking")
	}
	if sem.InUse() != 2 {
		t.Fatalf("InUse = %d, want 2", sem.InUse())
	}
	sem.Release()
	if !sem.TryAcquire() {
		t.Fatal("expected acquisition after release to succeed")
	}
}
