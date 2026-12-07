# Check PQC Public Scan Report Tooling

This directory will hold the offline batch scanner CLI and static report site implemented in Phase 6:

- `cmd/report/` — Go CLI reusing `scanner/pkg/scan` and `scanner/pkg/guard`
- `seeds/` — verified seed CSV lists and sourcing instructions
- `site/` — zero-dependency static summary page for GitHub Pages
- `METHODOLOGY.md` — documented measurement methodology and limitations

See `docs/09-PUBLIC-SCAN-REPORT.md` for the full specification.
