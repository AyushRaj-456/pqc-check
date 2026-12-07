// Package runner implements seed validation, polite rate-limited TLS scanning,
// --resume support, multi-run inconsistency detection, and CSV/JSON/SUMMARY.md output.
package runner

import (
	"context"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/check-pqc/check-pqc/scanner/pkg/guard"
	"github.com/check-pqc/check-pqc/scanner/pkg/scan"
)

const (
	MaxConcurrency   = 4
	MinDomainSpacing = 500 * time.Millisecond
	MaxGlobalPerSec  = 5
	DefaultRuns      = 3
	DefaultMinGap    = 1 * time.Hour
)

// SeedRow represents a validated row from a seed CSV.
type SeedRow struct {
	Category    string `json:"category"`
	Name        string `json:"name"`
	Hostname    string `json:"hostname"`
	SourceURL   string `json:"source_url"`
	RetrievedOn string `json:"retrieved_on"`
}

// RunRecord captures one timestamped scan outcome for a host.
type RunRecord struct {
	At         string  `json:"at"`
	Status     string  `json:"status"`
	TLSVersion *string `json:"tlsVersion,omitempty"`
	KexGroup   *string `json:"kexGroup,omitempty"`
}

// ReportRow matches docs/09-PUBLIC-SCAN-REPORT.md §4.
type ReportRow struct {
	Category    string      `json:"category"`
	Name        string      `json:"name"`
	Hostname    string      `json:"hostname"`
	Status      string      `json:"status"`
	TLSVersion  *string     `json:"tlsVersion"`
	KexGroup    *string     `json:"kexGroup"`
	Runs        []RunRecord `json:"runs"`
	SourceURL   string      `json:"source_url"`
	RetrievedOn string      `json:"retrieved_on"`
}

// ReportMeta matches docs/09-PUBLIC-SCAN-REPORT.md §4.
type ReportMeta struct {
	GeneratedAt    string `json:"generatedAt"`
	ScannerVersion string `json:"scannerVersion"`
	GoVersion      string `json:"goVersion"`
	Vantage        string `json:"vantage"`
	Runs           int    `json:"runs"`
}

// ReportOutput is the top-level results.json payload.
type ReportOutput struct {
	Meta ReportMeta  `json:"meta"`
	Rows []ReportRow `json:"rows"`
}

// HostScanner abstracts scan.Scanner for test injection.
type HostScanner interface {
	Scan(ctx context.Context, rawHost string) (scan.Result, error)
}

// Config configures a report run.
type Config struct {
	SeedFiles      []string
	OutDir         string
	DryRun         bool
	Resume         bool
	Runs           int
	MinRunGap      time.Duration
	Concurrency    int
	DomainSpacing  time.Duration
	GlobalInterval time.Duration
	Vantage        string
	ScannerVersion string
	Scanner        HostScanner
	Clock          func() time.Time
	Sleep          func(context.Context, time.Duration) error
}

// LoadAndValidateSeeds reads and validates one or more seed CSV files.
func LoadAndValidateSeeds(paths []string) ([]SeedRow, error) {
	if len(paths) == 0 {
		return nil, errors.New("no seed CSV files provided")
	}

	seenHosts := make(map[string]string)
	var rows []SeedRow

	for _, p := range paths {
		fileRows, err := parseSeedFile(p, seenHosts)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", p, err)
		}
		rows = append(rows, fileRows...)
	}

	sort.Slice(rows, func(i, j int) bool {
		if rows[i].Category != rows[j].Category {
			return rows[i].Category < rows[j].Category
		}
		if rows[i].Name != rows[j].Name {
			return rows[i].Name < rows[j].Name
		}
		return rows[i].Hostname < rows[j].Hostname
	})

	return rows, nil
}

func parseSeedFile(path string, seenHosts map[string]string) ([]SeedRow, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()

	r := csv.NewReader(f)
	r.FieldsPerRecord = -1

	header, err := r.Read()
	if err != nil {
		return nil, fmt.Errorf("read header: %w", err)
	}
	expected := []string{"category", "name", "hostname", "source_url", "retrieved_on"}
	if len(header) != len(expected) {
		return nil, fmt.Errorf("expected 5 header columns %v, got %v", expected, header)
	}
	for i, col := range expected {
		got := strings.TrimSpace(strings.TrimPrefix(header[i], "\ufeff"))
		if !strings.EqualFold(got, col) {
			return nil, fmt.Errorf("column %d: expected %q, got %q", i+1, col, got)
		}
	}

	var out []SeedRow
	line := 1
	for {
		rec, err := r.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("line %d: %w", line+1, err)
		}
		line++
		if len(rec) != 5 {
			return nil, fmt.Errorf("line %d: expected 5 fields, got %d", line, len(rec))
		}
		cat := strings.TrimSpace(rec[0])
		name := strings.TrimSpace(rec[1])
		rawHost := strings.TrimSpace(rec[2])
		srcURL := strings.TrimSpace(rec[3])
		retrieved := strings.TrimSpace(rec[4])

		if cat == "" || name == "" || rawHost == "" || srcURL == "" || retrieved == "" {
			return nil, fmt.Errorf("line %d: all fields must be non-empty", line)
		}
		cleanHost, err := guard.ValidateHost(rawHost)
		if err != nil {
			return nil, fmt.Errorf("line %d: invalid or blocked hostname %q (%v)", line, rawHost, err)
		}
		parsedURL, err := url.Parse(srcURL)
		if err != nil || (parsedURL.Scheme != "http" && parsedURL.Scheme != "https") || parsedURL.Host == "" {
			return nil, fmt.Errorf("line %d: invalid source_url %q", line, srcURL)
		}
		if _, err := time.Parse("2006-01-02", retrieved); err != nil {
			return nil, fmt.Errorf("line %d: retrieved_on must be YYYY-MM-DD, got %q", line, retrieved)
		}
		if prevFile, dup := seenHosts[cleanHost]; dup {
			return nil, fmt.Errorf("line %d: duplicate hostname %q (already seen in %s)", line, cleanHost, prevFile)
		}
		seenHosts[cleanHost] = path

		out = append(out, SeedRow{
			Category:    strings.ToLower(cat),
			Name:        name,
			Hostname:    cleanHost,
			SourceURL:   srcURL,
			RetrievedOn: retrieved,
		})
	}
	if len(out) == 0 {
		return nil, errors.New("seed file contains no data rows")
	}
	return out, nil
}

// RegistrableDomain returns an approximate eTLD+1 domain for per-domain politeness spacing.
func RegistrableDomain(host string) string {
	h := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(host)), ".")
	parts := strings.Split(h, ".")
	if len(parts) <= 2 {
		return h
	}
	lastTwo := parts[len(parts)-2] + "." + parts[len(parts)-1]
	switch lastTwo {
	case "co.in", "gov.in", "nic.in", "ac.in", "edu.in", "org.in", "net.in",
		"co.uk", "org.uk", "ac.uk", "gov.uk", "com.au", "co.jp":
		if len(parts) >= 3 {
			return parts[len(parts)-3] + "." + lastTwo
		}
	}
	return lastTwo
}

type politenessGate struct {
	mu             sync.Mutex
	clock          func() time.Time
	sleep          func(context.Context, time.Duration) error
	globalInterval time.Duration
	domainSpacing  time.Duration
	nextGlobalAt   time.Time
	nextDomainAt   map[string]time.Time
}

func newPolitenessGate(clock func() time.Time, sleep func(context.Context, time.Duration) error, globalInterval, domainSpacing time.Duration) *politenessGate {
	return &politenessGate{
		clock:          clock,
		sleep:          sleep,
		globalInterval: globalInterval,
		domainSpacing:  domainSpacing,
		nextDomainAt:   make(map[string]time.Time),
	}
}

func (g *politenessGate) Wait(ctx context.Context, host string) error {
	dom := RegistrableDomain(host)
	for {
		g.mu.Lock()
		now := g.clock()
		readyAt := now
		if g.nextGlobalAt.After(readyAt) {
			readyAt = g.nextGlobalAt
		}
		if dAt, ok := g.nextDomainAt[dom]; ok && dAt.After(readyAt) {
			readyAt = dAt
		}
		if !readyAt.After(now) {
			g.nextGlobalAt = now.Add(g.globalInterval)
			g.nextDomainAt[dom] = now.Add(g.domainSpacing)
			g.mu.Unlock()
			return nil
		}
		waitDur := readyAt.Sub(now)
		g.mu.Unlock()

		if err := g.sleep(ctx, waitDur); err != nil {
			return err
		}
	}
}

func defaultSleep(ctx context.Context, d time.Duration) error {
	if d <= 0 {
		return nil
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}

// AggregateRuns computes the aggregate status, representative TLS version, and KEX group
// across repeated runs. Mixed outcomes across runs become "inconsistent".
func AggregateRuns(runs []RunRecord) (status string, tlsVersion *string, kexGroup *string) {
	if len(runs) == 0 {
		return "error", nil, nil
	}
	distinct := make(map[string]struct{}, len(runs))
	for _, r := range runs {
		distinct[r.Status] = struct{}{}
	}
	if len(distinct) > 1 {
		// Return inconsistent whenever repeated runs yield differing outcomes.
		return "inconsistent", latestString(runs, true), latestString(runs, false)
	}
	return runs[len(runs)-1].Status, runs[len(runs)-1].TLSVersion, runs[len(runs)-1].KexGroup
}

func latestString(runs []RunRecord, wantTLS bool) *string {
	for i := len(runs) - 1; i >= 0; i-- {
		if wantTLS && runs[i].TLSVersion != nil {
			v := *runs[i].TLSVersion
			return &v
		}
		if !wantTLS && runs[i].KexGroup != nil {
			v := *runs[i].KexGroup
			return &v
		}
	}
	return nil
}

// Run validates seeds and (unless DryRun) executes polite scans, writing results.json,
// results.csv, and SUMMARY.md into cfg.OutDir.
func Run(ctx context.Context, cfg Config) (*ReportOutput, error) {
	seeds, err := LoadAndValidateSeeds(cfg.SeedFiles)
	if err != nil {
		return nil, err
	}
	if cfg.DryRun {
		return &ReportOutput{
			Meta: ReportMeta{
				GeneratedAt:    time.Now().UTC().Format(time.RFC3339),
				ScannerVersion: cfg.ScannerVersion,
				GoVersion:      runtime.Version(),
				Vantage:        cfg.Vantage,
				Runs:           cfg.Runs,
			},
			Rows: make([]ReportRow, 0, len(seeds)),
		}, nil
	}

	clk := cfg.Clock
	if clk == nil {
		clk = time.Now
	}
	sleepFn := cfg.Sleep
	if sleepFn == nil {
		sleepFn = defaultSleep
	}
	scanner := cfg.Scanner
	if scanner == nil {
		scanner = scan.New(scan.Config{})
	}
	concurrency := cfg.Concurrency
	if concurrency <= 0 || concurrency > MaxConcurrency {
		concurrency = MaxConcurrency
	}
	domainSpacing := cfg.DomainSpacing
	if domainSpacing < MinDomainSpacing {
		domainSpacing = MinDomainSpacing
	}
	minGlobal := time.Second / MaxGlobalPerSec
	globalInterval := cfg.GlobalInterval
	if globalInterval < minGlobal {
		globalInterval = minGlobal
	}
	targetRuns := cfg.Runs
	if targetRuns <= 0 {
		targetRuns = DefaultRuns
	}
	vantage := strings.TrimSpace(cfg.Vantage)
	if vantage == "" {
		vantage = "unspecified"
	}
	scannerVer := strings.TrimSpace(cfg.ScannerVersion)
	if scannerVer == "" {
		scannerVer = "0.1.0"
	}
	outDir := cfg.OutDir
	if outDir == "" {
		outDir = "report/out"
	}

	existingByHost := make(map[string]ReportRow)
	if cfg.Resume {
		prevPath := filepath.Join(outDir, "results.json")
		if raw, err := os.ReadFile(prevPath); err == nil {
			var prev ReportOutput
			if err := json.Unmarshal(raw, &prev); err == nil {
				for _, r := range prev.Rows {
					existingByHost[r.Hostname] = r
				}
			}
		}
	}

	gate := newPolitenessGate(clk, sleepFn, globalInterval, domainSpacing)
	results := make([]ReportRow, len(seeds))

	sem := make(chan struct{}, concurrency)
	var wg sync.WaitGroup
	var errMu sync.Mutex
	var firstErr error

	for idx, seed := range seeds {
		prev, hasPrev := existingByHost[seed.Hostname]
		runs := make([]RunRecord, 0, len(prev.Runs)+1)
		if hasPrev {
			runs = append(runs, prev.Runs...)
		}

		needScan := len(runs) < targetRuns
		if needScan && len(runs) > 0 && cfg.MinRunGap > 0 {
			if lastAt, parseErr := time.Parse(time.RFC3339, runs[len(runs)-1].At); parseErr == nil {
				if clk().UTC().Sub(lastAt) < cfg.MinRunGap {
					needScan = false
				}
			}
		}

		if !needScan {
			st, tlsVer, kex := AggregateRuns(runs)
			results[idx] = ReportRow{
				Category:    seed.Category,
				Name:        seed.Name,
				Hostname:    seed.Hostname,
				Status:      st,
				TLSVersion:  tlsVer,
				KexGroup:    kex,
				Runs:        runs,
				SourceURL:   seed.SourceURL,
				RetrievedOn: seed.RetrievedOn,
			}
			continue
		}

		wg.Add(1)
		go func(i int, s SeedRow, priorRuns []RunRecord) {
			defer wg.Done()
			select {
			case sem <- struct{}{}:
				defer func() { <-sem }()
			case <-ctx.Done():
				errMu.Lock()
				if firstErr == nil {
					firstErr = ctx.Err()
				}
				errMu.Unlock()
				return
			}

			if err := gate.Wait(ctx, s.Hostname); err != nil {
				errMu.Lock()
				if firstErr == nil {
					firstErr = err
				}
				errMu.Unlock()
				return
			}

			res, err := scanner.Scan(ctx, s.Hostname)
			var rec RunRecord
			if err != nil {
				rec = RunRecord{
					At:     clk().UTC().Format(time.RFC3339),
					Status: "error",
				}
			} else {
				at := res.CheckedAt
				if at == "" {
					at = clk().UTC().Format(time.RFC3339)
				}
				rec = RunRecord{
					At:         at,
					Status:     string(res.Status),
					TLSVersion: res.TLSVersion,
					KexGroup:   res.KexGroup,
				}
			}
			updatedRuns := append(priorRuns, rec)
			st, tlsVer, kex := AggregateRuns(updatedRuns)
			results[i] = ReportRow{
				Category:    s.Category,
				Name:        s.Name,
				Hostname:    s.Hostname,
				Status:      st,
				TLSVersion:  tlsVer,
				KexGroup:    kex,
				Runs:        updatedRuns,
				SourceURL:   s.SourceURL,
				RetrievedOn: s.RetrievedOn,
			}
		}(idx, seed, runs)
	}

	wg.Wait()
	if firstErr != nil {
		return nil, firstErr
	}

	output := &ReportOutput{
		Meta: ReportMeta{
			GeneratedAt:    clk().UTC().Format(time.RFC3339),
			ScannerVersion: scannerVer,
			GoVersion:      runtime.Version(),
			Vantage:        vantage,
			Runs:           targetRuns,
		},
		Rows: results,
	}

	if err := writeOutputs(outDir, output); err != nil {
		return nil, err
	}
	return output, nil
}

func writeOutputs(outDir string, out *ReportOutput) error {
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		return err
	}

	jsonBytes, err := json.MarshalIndent(out, "", "  ")
	if err != nil {
		return err
	}
	jsonBytes = append(jsonBytes, '\n')
	if err := os.WriteFile(filepath.Join(outDir, "results.json"), jsonBytes, 0o644); err != nil {
		return err
	}

	if err := writeCSV(filepath.Join(outDir, "results.csv"), out.Rows); err != nil {
		return err
	}

	summary := BuildSummaryMarkdown(out)
	return os.WriteFile(filepath.Join(outDir, "SUMMARY.md"), []byte(summary), 0o644)
}

func sanitizeCSVCell(s string) string {
	if s != "" {
		first := s[0]
		if first == '=' || first == '+' || first == '-' || first == '@' || first == '\t' || first == '\r' {
			s = "'" + s
		}
	}
	return s
}

func writeCSV(path string, rows []ReportRow) error {
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	defer f.Close()

	w := csv.NewWriter(f)
	if err := w.Write([]string{
		"category", "name", "hostname", "status", "tlsVersion", "kexGroup", "runs", "source_url", "retrieved_on",
	}); err != nil {
		return err
	}
	for _, r := range rows {
		tlsVer := ""
		if r.TLSVersion != nil {
			tlsVer = *r.TLSVersion
		}
		kex := ""
		if r.KexGroup != nil {
			kex = *r.KexGroup
		}
		if err := w.Write([]string{
			sanitizeCSVCell(r.Category),
			sanitizeCSVCell(r.Name),
			sanitizeCSVCell(r.Hostname),
			sanitizeCSVCell(r.Status),
			sanitizeCSVCell(tlsVer),
			sanitizeCSVCell(kex),
			fmt.Sprintf("%d", len(r.Runs)),
			sanitizeCSVCell(r.SourceURL),
			sanitizeCSVCell(r.RetrievedOn),
		}); err != nil {
			return err
		}
	}
	w.Flush()
	return w.Error()
}

// BuildSummaryMarkdown generates SUMMARY.md following docs/09 §6 and docs/13 wording rules.
func BuildSummaryMarkdown(out *ReportOutput) string {
	dateStr := out.Meta.GeneratedAt
	if t, err := time.Parse(time.RFC3339, out.Meta.GeneratedAt); err == nil {
		dateStr = t.UTC().Format("2006-01-02")
	}

	type catStats struct {
		total        int
		pq           int
		classical    int
		inconsistent int
		other        int
	}
	byCat := make(map[string]*catStats)
	var catNames []string
	var totalPQ, totalAll int

	for _, r := range out.Rows {
		cs, ok := byCat[r.Category]
		if !ok {
			cs = &catStats{}
			byCat[r.Category] = cs
			catNames = append(catNames, r.Category)
		}
		cs.total++
		totalAll++
		switch r.Status {
		case "pq_hybrid":
			cs.pq++
			totalPQ++
		case "classical":
			cs.classical++
		case "inconsistent":
			cs.inconsistent++
		default:
			cs.other++
		}
	}
	sort.Strings(catNames)

	var b strings.Builder
	b.WriteString("# Check PQC — Public Scan Summary\n\n")
	fmt.Fprintf(&b, "Observed from our scanner on **%s** (vantage: `%s`, Go `%s`, scanner `%s`, target runs: `%d`).\n\n",
		dateStr, out.Meta.Vantage, out.Meta.GoVersion, out.Meta.ScannerVersion, out.Meta.Runs)
	b.WriteString("This report measures whether each listed hostname's server accepts a TLS 1.3 handshake offering **X25519MLKEM768** key exchange on port 443, as observed from our scanner.\n\n")

	pct := func(num, den int) int {
		if den == 0 {
			return 0
		}
		return (num*100 + den/2) / den
	}

	fmt.Fprintf(&b, "**Overall:** %d of %d hostnames (%d%%) consistently supported X25519MLKEM768 key exchange across recorded runs.\n\n",
		totalPQ, totalAll, pct(totalPQ, totalAll))

	b.WriteString("## Breakdown by Category\n\n")
	b.WriteString("| Category | Total | Supports X25519MLKEM768 | Classical Only | Inconsistent | Other (no_tls/unreachable/error) |\n")
	b.WriteString("|---|---:|---:|---:|---:|---:|\n")
	for _, cat := range catNames {
		cs := byCat[cat]
		fmt.Fprintf(&b, "| %s | %d | %d (%d%%) | %d | %d | %d |\n",
			cat, cs.total, cs.pq, pct(cs.pq, cs.total), cs.classical, cs.inconsistent, cs.other)
	}

	b.WriteString("\n## Explicit Limitations\n\n")
	b.WriteString("- **Key exchange only:** This check measures TLS 1.3 `X25519MLKEM768` key-exchange support only. Certificates remain classical everywhere today.\n")
	b.WriteString("- **Single vantage:** Measurements reflect the scanner's network vantage on the stated date; CDN edges and geo-routing can vary.\n")
	b.WriteString("- **Not a safety verdict:** Absence of post-quantum key exchange is common today and is not a defect or vulnerability claim on its own. Check PQC shows server capability; it does not add encryption.\n\n")

	b.WriteString("## Right of Correction & For Site Owners\n\n")
	b.WriteString("- **Request a rescan or correction:** Maintainers of listed domains can contact the project maintainers (see `SECURITY.md` / repository issues) to request a rescan or source-list correction.\n")
	b.WriteString("- **For site owners:** See `extension/data/fix-guides.json` for nginx (OpenSSL 3.5+), Apache (`mod_ssl`), Caddy/Go, and CDN configuration examples, and verify directives against your server's current documentation before deploying.\n")

	return b.String()
}
