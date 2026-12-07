// Package limit provides a salted in-memory per-client token-bucket rate limiter
// and a global concurrency semaphore for the scanner service.
package limit

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"math"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"
)

// Default limiter values per docs/04-SCANNER-SPEC.md §6 and §8.
const (
	DefaultRatePerMin      = 30
	DefaultBurst           = 10
	DefaultMaxConcurrent   = 32
	DefaultBucketIdleTTL   = 15 * time.Minute
	maxTrackedClientBuckets = 50000
)

type bucket struct {
	tokens   float64
	lastSeen time.Time
}

// Limiter enforces per-client token-bucket rate limits using salted HMAC-SHA256
// hashes of client IP addresses (never storing raw client IPs long-term).
type Limiter struct {
	mu          sync.Mutex
	ratePerSec  float64
	burst       float64
	idleTTL     time.Duration
	clock       func() time.Time
	salt        [32]byte
	buckets     map[[32]byte]*bucket
	lastSweepAt time.Time
}

// LimiterConfig configures a Limiter.
type LimiterConfig struct {
	RatePerMin int
	Burst      int
	IdleTTL    time.Duration
	Clock      func() time.Time
}

// NewLimiter creates a token-bucket rate limiter with a random per-process salt.
func NewLimiter(cfg LimiterConfig) *Limiter {
	rpm := cfg.RatePerMin
	if rpm <= 0 {
		rpm = DefaultRatePerMin
	}
	burst := cfg.Burst
	if burst <= 0 {
		burst = DefaultBurst
	}
	idleTTL := cfg.IdleTTL
	if idleTTL <= 0 {
		idleTTL = DefaultBucketIdleTTL
	}
	clk := cfg.Clock
	if clk == nil {
		clk = time.Now
	}

	var salt [32]byte
	if _, err := rand.Read(salt[:]); err != nil {
		// Fallback should practically never happen on modern OSes; mix clock nanos.
		now := clk().UnixNano()
		for i := range salt {
			salt[i] = byte(now >> (uint(i%8) * 8))
		}
	}

	return &Limiter{
		ratePerSec:  float64(rpm) / 60.0,
		burst:       float64(burst),
		idleTTL:     idleTTL,
		clock:       clk,
		salt:        salt,
		buckets:     make(map[[32]byte]*bucket),
		lastSweepAt: clk(),
	}
}

func (l *Limiter) hashKey(clientIP string) [32]byte {
	mac := hmac.New(sha256.New, l.salt[:])
	_, _ = mac.Write([]byte(clientIP))
	var sum [32]byte
	copy(sum[:], mac.Sum(nil))
	return sum
}

// Allow checks whether clientIP has at least one token available.
// If rejected, retryAfterSeconds returns a positive integer Retry-After delay.
func (l *Limiter) Allow(clientIP string) (allowed bool, retryAfterSeconds int) {
	key := l.hashKey(clientIP)

	l.mu.Lock()
	defer l.mu.Unlock()

	now := l.clock()
	if now.Sub(l.lastSweepAt) >= l.idleTTL || len(l.buckets) >= maxTrackedClientBuckets {
		l.sweepLocked(now)
	}

	b, ok := l.buckets[key]
	if !ok {
		if len(l.buckets) >= maxTrackedClientBuckets {
			// Evict oldest seen entries if still full after idle sweep.
			l.evictOldestLocked(maxTrackedClientBuckets / 10)
		}
		b = &bucket{
			tokens:   l.burst,
			lastSeen: now,
		}
		l.buckets[key] = b
	} else {
		elapsed := now.Sub(b.lastSeen).Seconds()
		if elapsed > 0 {
			b.tokens = math.Min(l.burst, b.tokens+elapsed*l.ratePerSec)
		}
		b.lastSeen = now
	}

	if b.tokens >= 1.0 {
		b.tokens -= 1.0
		return true, 0
	}

	needed := (1.0 - b.tokens) / l.ratePerSec
	secs := int(math.Ceil(needed))
	if secs < 1 {
		secs = 1
	}
	return false, secs
}

// ActiveBuckets returns the current number of tracked client buckets (for tests/metrics).
func (l *Limiter) ActiveBuckets() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return len(l.buckets)
}

func (l *Limiter) sweepLocked(now time.Time) {
	for k, b := range l.buckets {
		if now.Sub(b.lastSeen) >= l.idleTTL {
			delete(l.buckets, k)
		}
	}
	l.lastSweepAt = now
}

func (l *Limiter) evictOldestLocked(count int) {
	for count > 0 && len(l.buckets) > 0 {
		var oldestKey [32]byte
		var oldestTime time.Time
		first := true
		for k, b := range l.buckets {
			if first || b.lastSeen.Before(oldestTime) {
				oldestKey = k
				oldestTime = b.lastSeen
				first = false
			}
		}
		delete(l.buckets, oldestKey)
		count--
	}
}

// ClientIP extracts the client IP from r. When trustedProxy is true, it inspects
// X-Forwarded-For from right to left and returns the right-most valid IP hop;
// otherwise it ignores X-Forwarded-For and uses r.RemoteAddr.
func ClientIP(r *http.Request, trustedProxy bool) string {
	if trustedProxy {
		if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
			parts := strings.Split(xff, ",")
			for i := len(parts) - 1; i >= 0; i-- {
				candidate := strings.TrimSpace(parts[i])
				if addr, err := netip.ParseAddr(candidate); err == nil {
					return addr.Unmap().String()
				}
			}
		}
	}
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err != nil {
		host = strings.TrimSpace(r.RemoteAddr)
	}
	if addr, err := netip.ParseAddr(host); err == nil {
		return addr.Unmap().String()
	}
	return host
}

// Semaphore bounds global concurrent operations without blocking excess callers.
type Semaphore struct {
	ch chan struct{}
}

// NewSemaphore creates a non-blocking concurrency semaphore with the given capacity.
func NewSemaphore(maxConcurrent int) *Semaphore {
	if maxConcurrent <= 0 {
		maxConcurrent = DefaultMaxConcurrent
	}
	return &Semaphore{
		ch: make(chan struct{}, maxConcurrent),
	}
}

// TryAcquire attempts to claim a concurrency slot immediately without waiting.
func (s *Semaphore) TryAcquire() bool {
	select {
	case s.ch <- struct{}{}:
		return true
	default:
		return false
	}
}

// Release frees a previously acquired concurrency slot.
func (s *Semaphore) Release() {
	select {
	case <-s.ch:
	default:
	}
}

// InUse returns the number of currently acquired slots.
func (s *Semaphore) InUse() int {
	return len(s.ch)
}
