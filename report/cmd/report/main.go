package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/check-pqc/check-pqc/report/internal/runner"
)

var Version = "0.1.0"

func main() {
	var (
		seedsFlag   string
		outDir      string
		dryRun      bool
		resume      bool
		runs        int
		minGap      time.Duration
		concurrency int
		domainGap   time.Duration
		vantage     string
	)

	flag.StringVar(&seedsFlag, "seeds", "report/seeds/sample-test.csv", "Comma-separated seed CSV paths")
	flag.StringVar(&outDir, "out", "report/out", "Output directory for results.json, results.csv, SUMMARY.md")
	flag.BoolVar(&dryRun, "dry-run", false, "Validate seed CSV files without scanning")
	flag.BoolVar(&resume, "resume", false, "Resume from existing results.json in --out")
	flag.IntVar(&runs, "runs", runner.DefaultRuns, "Target number of runs per hostname")
	flag.DurationVar(&minGap, "min-run-gap", runner.DefaultMinGap, "Minimum interval between repeated runs for the same host")
	flag.IntVar(&concurrency, "concurrency", runner.MaxConcurrency, "Maximum concurrent scans (capped at 4)")
	flag.DurationVar(&domainGap, "domain-spacing", runner.MinDomainSpacing, "Minimum spacing per registrable domain (>= 500ms)")
	flag.StringVar(&vantage, "vantage", "unspecified", "Human-readable network vantage description (country/ISP type)")
	flag.Parse()

	var seedFiles []string
	for _, part := range strings.Split(seedsFlag, ",") {
		p := strings.TrimSpace(part)
		if p != "" {
			seedFiles = append(seedFiles, p)
		}
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	out, err := runner.Run(ctx, runner.Config{
		SeedFiles:      seedFiles,
		OutDir:         outDir,
		DryRun:         dryRun,
		Resume:         resume,
		Runs:           runs,
		MinRunGap:      minGap,
		Concurrency:    concurrency,
		DomainSpacing:  domainGap,
		Vantage:        vantage,
		ScannerVersion: Version,
	})
	if err != nil {
		fmt.Fprintf(os.Stderr, "report error: %v\n", err)
		os.Exit(1)
	}

	if dryRun {
		seeds, _ := runner.LoadAndValidateSeeds(seedFiles)
		fmt.Printf("dry-run ok: validated %d seed row(s) across %d file(s)\n", len(seeds), len(seedFiles))
		return
	}
	fmt.Printf("wrote %d row(s) to %s\n", len(out.Rows), outDir)
}
