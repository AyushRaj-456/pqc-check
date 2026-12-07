package cache

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/check-pqc/check-pqc/scanner/pkg/scan"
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

func TestCacheTTLs(t *testing.T) {
	clk := &fakeClock{now: time.Date(2026, 12, 5, 10, 0, 0, 0, time.UTC)}
	c := New(Config{Capacity: 100, Cooldown: 60 * time.Second, Clock: clk.Now})

	cases := []struct {
		status scan.Status
		ttl    time.Duration
	}{
		{scan.StatusPQHybrid, 6 * time.Hour},
		{scan.StatusClassical, 1 * time.Hour},
		{scan.StatusNoTLS, 30 * time.Minute},
		{scan.StatusUnreachable, 2 * time.Minute},
		{scan.StatusError, 2 * time.Minute},
		{scan.StatusBlocked, 1 * time.Hour},
	}

	for _, tc := range cases {
		t.Run(string(tc.status), func(t *testing.T) {
			host := string(tc.status) + ".example.com"
			var scans atomic.Int32
			fn := func(_ context.Context, h string) (scan.Result, error) {
				scans.Add(1)
				return scan.Result{Host: h, Status: tc.status}, nil
			}

			res, cached, err := c.GetOrScan(context.Background(), host, fn)
			if err != nil || cached || res.Cached {
				t.Fatalf("initial scan got cached=%v res.Cached=%v err=%v", cached, res.Cached, err)
			}

			// Just before TTL expiry: must be cache hit.
			clk.Advance(tc.ttl - time.Second)
			res, cached, err = c.GetOrScan(context.Background(), host, fn)
			if err != nil || !cached || !res.Cached {
				t.Fatalf("expected cache hit before TTL, got cached=%v res.Cached=%v err=%v", cached, res.Cached, err)
			}
			if scans.Load() != 1 {
				t.Fatalf("expected 1 scan before TTL, got %d", scans.Load())
			}

			// Past TTL expiry: must trigger fresh scan.
			clk.Advance(2 * time.Second)
			res, cached, err = c.GetOrScan(context.Background(), host, fn)
			if err != nil || cached || res.Cached {
				t.Fatalf("expected cache miss after TTL, got cached=%v res.Cached=%v err=%v", cached, res.Cached, err)
			}
			if scans.Load() != 2 {
				t.Fatalf("expected 2 scans after TTL, got %d", scans.Load())
			}
		})
	}
}

func TestCacheLRUEvictionAndCooldown(t *testing.T) {
	clk := &fakeClock{now: time.Date(2026, 12, 5, 10, 0, 0, 0, time.UTC)}
	c := New(Config{Capacity: 2, Cooldown: 60 * time.Second, Clock: clk.Now})

	var callsA, callsB, callsC atomic.Int32
	mkFn := func(counter *atomic.Int32, st scan.Status) func(context.Context, string) (scan.Result, error) {
		return func(_ context.Context, h string) (scan.Result, error) {
			counter.Add(1)
			return scan.Result{Host: h, Status: st}, nil
		}
	}

	_, _, _ = c.GetOrScan(context.Background(), "a.example.com", mkFn(&callsA, scan.StatusPQHybrid))
	_, _, _ = c.GetOrScan(context.Background(), "b.example.com", mkFn(&callsB, scan.StatusPQHybrid))
	// Touch a so b becomes least recently used.
	_, cached, _ := c.GetOrScan(context.Background(), "a.example.com", mkFn(&callsA, scan.StatusPQHybrid))
	if !cached {
		t.Fatal("expected a.example.com cache hit")
	}
	// Insert c, evicting b from LRU.
	_, _, _ = c.GetOrScan(context.Background(), "c.example.com", mkFn(&callsC, scan.StatusPQHybrid))
	if _, ok := c.Get("b.example.com"); ok {
		t.Fatal("expected b.example.com to be evicted from LRU")
	}

	// Even after LRU eviction, cooldown (60s) prevents a fresh scan of b.example.com.
	clk.Advance(30 * time.Second)
	res, cached, err := c.GetOrScan(context.Background(), "b.example.com", mkFn(&callsB, scan.StatusPQHybrid))
	if err != nil || !cached || !res.Cached {
		t.Fatalf("expected cooldown hit for b.example.com, got cached=%v err=%v", cached, err)
	}
	if callsB.Load() != 1 {
		t.Fatalf("expected 1 scan during cooldown, got %d", callsB.Load())
	}

	// After 60s cooldown, since b was evicted from LRU, fresh scan runs.
	clk.Advance(31 * time.Second)
	_, cached, err = c.GetOrScan(context.Background(), "b.example.com", mkFn(&callsB, scan.StatusPQHybrid))
	if err != nil || cached {
		t.Fatalf("expected fresh scan after cooldown + eviction, got cached=%v err=%v", cached, err)
	}
	if callsB.Load() != 2 {
		t.Fatalf("expected 2 scans after cooldown, got %d", callsB.Load())
	}
}

func TestCacheSingleflight(t *testing.T) {
	c := New(Config{Capacity: 100})

	var scans atomic.Int32
	started := make(chan struct{})
	release := make(chan struct{})

	fn := func(_ context.Context, h string) (scan.Result, error) {
		if scans.Add(1) == 1 {
			close(started)
		}
		<-release
		return scan.Result{Host: h, Status: scan.StatusPQHybrid}, nil
	}

	const workers = 20
	var wg sync.WaitGroup
	wg.Add(workers)
	for i := 0; i < workers; i++ {
		go func() {
			defer wg.Done()
			res, _, err := c.GetOrScan(context.Background(), "sf.example.com", fn)
			if err != nil || res.Status != scan.StatusPQHybrid {
				t.Errorf("unexpected result: %+v err=%v", res, err)
			}
		}()
	}

	<-started
	time.Sleep(20 * time.Millisecond)
	close(release)
	wg.Wait()

	if scans.Load() != 1 {
		t.Fatalf("expected singleflight to run exactly 1 scan, got %d", scans.Load())
	}
}
