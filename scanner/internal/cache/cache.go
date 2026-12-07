// Package cache provides an in-memory LRU+TTL cache with singleflight
// deduplication and per-host fresh-scan cooldown for scanner results.
package cache

import (
	"container/list"
	"context"
	"sync"
	"time"

	"github.com/check-pqc/check-pqc/scanner/pkg/scan"
)

// Default settings per docs/04-SCANNER-SPEC.md §5.
const (
	DefaultCapacity = 10000
	DefaultCooldown = 60 * time.Second
)

// TTLForStatus returns the cache TTL for a given scan status per docs/04-SCANNER-SPEC.md §5.
func TTLForStatus(status scan.Status) time.Duration {
	switch status {
	case scan.StatusPQHybrid:
		return 6 * time.Hour
	case scan.StatusClassical:
		return 1 * time.Hour
	case scan.StatusNoTLS:
		return 30 * time.Minute
	case scan.StatusUnreachable, scan.StatusError:
		return 2 * time.Minute
	case scan.StatusBlocked:
		return 1 * time.Hour
	default:
		return 2 * time.Minute
	}
}

type cacheEntry struct {
	host      string
	result    scan.Result
	expiresAt time.Time
}

type cooldownEntry struct {
	lastScanAt time.Time
	result     scan.Result
}

type inflightCall struct {
	done   chan struct{}
	result scan.Result
	err    error
}

// Config configures a Cache instance.
type Config struct {
	Capacity int
	Cooldown time.Duration
	Clock    func() time.Time
}

// Cache is a thread-safe in-memory LRU+TTL cache with per-host singleflight
// deduplication and a per-host minimum interval between fresh scans.
type Cache struct {
	mu       sync.Mutex
	capacity int
	cooldown time.Duration
	clock    func() time.Time

	lru        *list.List
	entries    map[string]*list.Element
	cooldowns  map[string]cooldownEntry
	inflight   map[string]*inflightCall
	maxCoolCap int
}

// New creates a Cache with the given configuration.
func New(cfg Config) *Cache {
	capVal := cfg.Capacity
	if capVal <= 0 {
		capVal = DefaultCapacity
	}
	cool := cfg.Cooldown
	if cool <= 0 {
		cool = DefaultCooldown
	}
	clk := cfg.Clock
	if clk == nil {
		clk = time.Now
	}
	maxCoolCap := capVal
	if maxCoolCap < 1024 {
		maxCoolCap = 1024
	}
	return &Cache{
		capacity:   capVal,
		cooldown:   cool,
		clock:      clk,
		lru:        list.New(),
		entries:    make(map[string]*list.Element, capVal),
		cooldowns:  make(map[string]cooldownEntry),
		inflight:   make(map[string]*inflightCall),
		maxCoolCap: maxCoolCap,
	}
}

// Get returns a non-expired cached result for host, if present.
func (c *Cache) Get(host string) (scan.Result, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()

	now := c.clock()
	res, ok := c.getLocked(host, now)
	return res, ok
}

func (c *Cache) getLocked(host string, now time.Time) (scan.Result, bool) {
	elem, ok := c.entries[host]
	if !ok {
		return scan.Result{}, false
	}
	ent := elem.Value.(*cacheEntry)
	if !now.Before(ent.expiresAt) {
		c.lru.Remove(elem)
		delete(c.entries, host)
		return scan.Result{}, false
	}
	c.lru.MoveToFront(elem)
	res := ent.result
	res.Cached = true
	return res, true
}

func (c *Cache) putLocked(host string, res scan.Result, now time.Time) {
	ttl := TTLForStatus(res.Status)
	expires := now.Add(ttl)

	if elem, ok := c.entries[host]; ok {
		ent := elem.Value.(*cacheEntry)
		ent.result = res
		ent.expiresAt = expires
		c.lru.MoveToFront(elem)
	} else {
		if c.lru.Len() >= c.capacity {
			oldest := c.lru.Back()
			if oldest != nil {
				c.lru.Remove(oldest)
				delete(c.entries, oldest.Value.(*cacheEntry).host)
			}
		}
		ent := &cacheEntry{
			host:      host,
			result:    res,
			expiresAt: expires,
		}
		elem = c.lru.PushFront(ent)
		c.entries[host] = elem
	}

	c.recordCooldownLocked(host, res, now)
}

func (c *Cache) recordCooldownLocked(host string, res scan.Result, now time.Time) {
	if len(c.cooldowns) >= c.maxCoolCap {
		for k, v := range c.cooldowns {
			if now.Sub(v.lastScanAt) >= c.cooldown {
				delete(c.cooldowns, k)
			}
		}
		// If still at cap, evict an arbitrary entry to keep memory bounded.
		if len(c.cooldowns) >= c.maxCoolCap {
			for k := range c.cooldowns {
				delete(c.cooldowns, k)
				break
			}
		}
	}
	c.cooldowns[host] = cooldownEntry{
		lastScanAt: now,
		result:     res,
	}
}

// GetOrScan returns a cached result if fresh or within the per-host cooldown window,
// otherwise deduplicates concurrent scans via singleflight and caches the result.
// The boolean return value is true when the result was served from cache/cooldown.
func (c *Cache) GetOrScan(ctx context.Context, host string, scanFn func(context.Context, string) (scan.Result, error)) (scan.Result, bool, error) {
	c.mu.Lock()
	now := c.clock()

	if res, ok := c.getLocked(host, now); ok {
		c.mu.Unlock()
		return res, true, nil
	}

	// Enforce per-host cooldown: at most one fresh scan per host per cooldown window.
	if cd, ok := c.cooldowns[host]; ok && now.Sub(cd.lastScanAt) < c.cooldown {
		res := cd.result
		res.Cached = true
		c.mu.Unlock()
		return res, true, nil
	}

	if call, ok := c.inflight[host]; ok {
		c.mu.Unlock()
		select {
		case <-call.done:
			if call.err != nil {
				return scan.Result{}, false, call.err
			}
			res := call.result
			res.Cached = false
			return res, false, nil
		case <-ctx.Done():
			return scan.Result{}, false, ctx.Err()
		}
	}

	call := &inflightCall{done: make(chan struct{})}
	c.inflight[host] = call
	c.mu.Unlock()

	// Run the scan on a context detached from caller cancellation so one caller
	// disconnecting does not abort other singleflight waiters, while still bounded
	// by scanFn's own deadline.
	scanCtx := context.WithoutCancel(ctx)
	go func() {
		res, err := scanFn(scanCtx, host)

		c.mu.Lock()
		if err == nil {
			res.Cached = false
			c.putLocked(host, res, c.clock())
		}
		call.result = res
		call.err = err
		delete(c.inflight, host)
		close(call.done)
		c.mu.Unlock()
	}()

	select {
	case <-call.done:
		if call.err != nil {
			return scan.Result{}, false, call.err
		}
		res := call.result
		res.Cached = false
		return res, false, nil
	case <-ctx.Done():
		return scan.Result{}, false, ctx.Err()
	}
}
