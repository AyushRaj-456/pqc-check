package runner

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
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

type stubScanner struct {
	mu       sync.Mutex
	inFlight int
	maxSeen  int
	fn       func(host string) (scan.Result, error)
}

func (s *stubScanner) Scan(_ context.Context, host string) (scan.Result, error) {
	s.mu.Lock()
	s.inFlight++
	if s.inFlight > s.maxSeen {
		s.maxSeen = s.inFlight
	}
	s.mu.Unlock()

	defer func() {
		s.mu.Lock()
		s.inFlight--
		s.mu.Unlock()
	}()

	return s.fn(host)
}

func TestLoadAndValidateSeeds(t *testing.T) {
	dir := t.TempDir()

	validPath := filepath.Join(dir, "valid.csv")
	err := os.WriteFile(validPath, []byte(strings.Join([]string{
		"category,name,hostname,source_url,retrieved_on",
		"universities,Univ B,b.example.org,https://www.nirfindia.org/,2026-12-01",
		"banks,Bank A,a.example.com,https://www.rbi.org.in/,2026-12-01",
	}, "\n")), 0o644)
	if err != nil {
		t.Fatal(err)
	}

	seeds, err := LoadAndValidateSeeds([]string{validPath})
	if err != nil {
		t.Fatalf("LoadAndValidateSeeds failed: %v", err)
	}
	if len(seeds) != 2 {
		t.Fatalf("len = %d, want 2", len(seeds))
	}
	// Deterministic ordering: category "banks" before "universities"
	if seeds[0].Hostname != "a.example.com" || seeds[1].Hostname != "b.example.org" {
		t.Fatalf("unexpected order: %+v", seeds)
	}

	badCases := []struct {
		name string
		csv  string
	}{
		{"bad header", "cat,name,host,url,date\nbanks,A,a.com,https://rbi.org.in/,2026-12-01\n"},
		{"blocked host localhost", "category,name,hostname,source_url,retrieved_on\nbanks,A,localhost,https://rbi.org.in/,2026-12-01\n"},
		{"ip literal", "category,name,hostname,source_url,retrieved_on\nbanks,A,127.0.0.1,https://rbi.org.in/,2026-12-01\n"},
		{"bad date", "category,name,hostname,source_url,retrieved_on\nbanks,A,a.example.com,https://rbi.org.in/,12/01/2026\n"},
		{"bad source url", "category,name,hostname,source_url,retrieved_on\nbanks,A,a.example.com,ftp://rbi.org.in/,2026-12-01\n"},
		{"duplicate host", "category,name,hostname,source_url,retrieved_on\nbanks,A,a.example.com,https://rbi.org.in/,2026-12-01\nbanks,B,A.EXAMPLE.COM,https://rbi.org.in/,2026-12-01\n"},
	}

	for _, tc := range badCases {
		t.Run(tc.name, func(t *testing.T) {
			p := filepath.Join(dir, strings.ReplaceAll(tc.name, " ", "_")+".csv")
			if err := os.WriteFile(p, []byte(tc.csv), 0o644); err != nil {
				t.Fatal(err)
			}
			if _, err := LoadAndValidateSeeds([]string{p}); err == nil {
				t.Fatalf("expected validation error for %s", tc.name)
			}
		})
	}
}

func TestPolitenessLimitsWithFakeClock(t *testing.T) {
	dir := t.TempDir()
	seedPath := filepath.Join(dir, "seeds.csv")
	err := os.WriteFile(seedPath, []byte(strings.Join([]string{
		"category,name,hostname,source_url,retrieved_on",
		"banks,Sub 1,one.bank.example.com,https://rbi.org.in/,2026-12-01",
		"banks,Sub 2,two.bank.example.com,https://rbi.org.in/,2026-12-01",
		"gov,Gov 1,portal.gov.example.org,https://india.gov.in/,2026-12-01",
	}, "\n")), 0o644)
	if err != nil {
		t.Fatal(err)
	}

	clk := &fakeClock{now: time.Date(2026, 12, 5, 10, 0, 0, 0, time.UTC)}
	var sleptTotal time.Duration
	var sleepMu sync.Mutex
	var recordedSleeps []time.Duration

	fakeSleep := func(_ context.Context, d time.Duration) error {
		sleepMu.Lock()
		sleptTotal += d
		recordedSleeps = append(recordedSleeps, d)
		sleepMu.Unlock()
		clk.Advance(d)
		return nil
	}

	var scanTimes []time.Time
	var scanMu sync.Mutex
	stub := &stubScanner{
		fn: func(host string) (scan.Result, error) {
			scanMu.Lock()
			scanTimes = append(scanTimes, clk.Now())
			scanMu.Unlock()
			ver := "TLS1.3"
			grp := "X25519MLKEM768"
			pq := true
			return scan.Result{
				Host:       host,
				Status:     scan.StatusPQHybrid,
				TLSVersion: &ver,
				KexGroup:   &grp,
				PQ:         &pq,
				CheckedAt:  clk.Now().UTC().Format(time.RFC3339),
			}, nil
		},
	}

	outDir := filepath.Join(dir, "out")
	_, err = Run(context.Background(), Config{
		SeedFiles:     []string{seedPath},
		OutDir:        outDir,
		Runs:          1,
		Concurrency:   10, // should clamp to MaxConcurrency (4)
		DomainSpacing: 10 * time.Millisecond, // should clamp to 500ms
		Vantage:       "test-vantage",
		Scanner:       stub,
		Clock:         clk.Now,
		Sleep:         fakeSleep,
	})
	if err != nil {
		t.Fatalf("Run failed: %v", err)
	}

	if stub.maxSeen > MaxConcurrency {
		t.Fatalf("max concurrent scans = %d, exceeded %d", stub.maxSeen, MaxConcurrency)
	}
	// Two hosts share registrable domain bank.example.com => at least 500ms total spacing enforced.
	if sleptTotal < MinDomainSpacing {
		t.Fatalf("expected >= %v domain/rate sleep, got %v (sleeps=%v)", MinDomainSpacing, sleptTotal, recordedSleeps)
	}
}

func TestResumeAndInconsistentRunsAndOutputs(t *testing.T) {
	dir := t.TempDir()
	seedPath := filepath.Join(dir, "seeds.csv")
	err := os.WriteFile(seedPath, []byte(strings.Join([]string{
		"category,name,hostname,source_url,retrieved_on",
		"banks,=FormulaBank,bank.example.com,https://rbi.org.in/,2026-12-01",
		"gov,Gov Portal,portal.example.org,https://india.gov.in/,2026-12-01",
	}, "\n")), 0o644)
	if err != nil {
		t.Fatal(err)
	}

	clk := &fakeClock{now: time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)}
	var day atomic.Int32
	day.Store(1)

	stub := &stubScanner{
		fn: func(host string) (scan.Result, error) {
			ver := "TLS1.3"
			// bank.example.com flips from pq_hybrid on day 1 to classical on day 2 => inconsistent!
			if host == "bank.example.com" && day.Load() >= 2 {
				grp := "X25519"
				pq := false
				return scan.Result{
					Host:       host,
					Status:     scan.StatusClassical,
					TLSVersion: &ver,
					KexGroup:   &grp,
					PQ:         &pq,
					CheckedAt:  clk.Now().UTC().Format(time.RFC3339),
				}, nil
			}
			grp := "X25519MLKEM768"
			pq := true
			return scan.Result{
				Host:       host,
				Status:     scan.StatusPQHybrid,
				TLSVersion: &ver,
				KexGroup:   &grp,
				PQ:         &pq,
				CheckedAt:  clk.Now().UTC().Format(time.RFC3339),
			}, nil
		},
	}

	outDir := filepath.Join(dir, "out")
	noSleep := func(_ context.Context, d time.Duration) error {
		clk.Advance(d)
		return nil
	}

	// Day 1 run
	out1, err := Run(context.Background(), Config{
		SeedFiles: []string{seedPath},
		OutDir:    outDir,
		Runs:      3,
		MinRunGap: 1 * time.Hour,
		Vantage:   "IN-test",
		Scanner:   stub,
		Clock:     clk.Now,
		Sleep:     noSleep,
	})
	if err != nil {
		t.Fatalf("day 1 run: %v", err)
	}
	if out1.Rows[0].Status != "pq_hybrid" {
		t.Fatalf("day 1 bank status = %s, want pq_hybrid", out1.Rows[0].Status)
	}

	// Resume within MinRunGap => should NOT add a second run yet
	outTooSoon, err := Run(context.Background(), Config{
		SeedFiles: []string{seedPath},
		OutDir:    outDir,
		Resume:    true,
		Runs:      3,
		MinRunGap: 1 * time.Hour,
		Vantage:   "IN-test",
		Scanner:   stub,
		Clock:     clk.Now,
		Sleep:     noSleep,
	})
	if err != nil {
		t.Fatalf("too-soon resume: %v", err)
	}
	if len(outTooSoon.Rows[0].Runs) != 1 {
		t.Fatalf("expected 1 run before MinRunGap elapsed, got %d", len(outTooSoon.Rows[0].Runs))
	}

	// Day 2 resume (24h later): bank flips to classical => inconsistent; gov remains pq_hybrid
	day.Store(2)
	clk.Advance(24 * time.Hour)
	out2, err := Run(context.Background(), Config{
		SeedFiles: []string{seedPath},
		OutDir:    outDir,
		Resume:    true,
		Runs:      3,
		MinRunGap: 1 * time.Hour,
		Vantage:   "IN-test",
		Scanner:   stub,
		Clock:     clk.Now,
		Sleep:     noSleep,
	})
	if err != nil {
		t.Fatalf("day 2 resume: %v", err)
	}
	if len(out2.Rows[0].Runs) != 2 || out2.Rows[0].Status != "inconsistent" {
		t.Fatalf("expected bank status inconsistent across 2 runs, got %+v", out2.Rows[0])
	}
	if len(out2.Rows[1].Runs) != 2 || out2.Rows[1].Status != "pq_hybrid" {
		t.Fatalf("expected gov status pq_hybrid across 2 runs, got %+v", out2.Rows[1])
	}

	// Verify outputs exist, JSON parses, CSV neutralises =FormulaBank, SUMMARY.md matches rules
	rawJSON, err := os.ReadFile(filepath.Join(outDir, "results.json"))
	if err != nil {
		t.Fatal(err)
	}
	var parsed ReportOutput
	if err := json.Unmarshal(rawJSON, &parsed); err != nil {
		t.Fatalf("invalid results.json: %v", err)
	}
	if parsed.Meta.Vantage != "IN-test" || len(parsed.Rows) != 2 {
		t.Fatalf("unexpected results.json meta/rows: %+v", parsed)
	}

	rawCSV, err := os.ReadFile(filepath.Join(outDir, "results.csv"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(rawCSV), "'=FormulaBank") {
		t.Fatalf("expected CSV formula neutralisation for =FormulaBank:\n%s", string(rawCSV))
	}

	rawSummary, err := os.ReadFile(filepath.Join(outDir, "SUMMARY.md"))
	if err != nil {
		t.Fatal(err)
	}
	summaryStr := string(rawSummary)
	if !strings.Contains(summaryStr, "Supports X25519MLKEM768") || !strings.Contains(summaryStr, "Explicit Limitations") {
		t.Fatalf("SUMMARY.md missing required sections:\n%s", summaryStr)
	}
	for _, forbidden := range []string{"quantum-safe", "quantum-proof", "quantum-secure", "unhackable", "secure site", "insecure site"} {
		if strings.Contains(strings.ToLower(summaryStr), forbidden) {
			t.Fatalf("SUMMARY.md contains forbidden phrase %q", forbidden)
		}
	}
}
