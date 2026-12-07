# Public Scan Report Seeds

Seed CSVs define the exact hostnames measured by `report/cmd/report`. **Do not invent or guess domains.** Every row must come from a public, citable official source.

## CSV Format

```csv
category,name,hostname,source_url,retrieved_on
```

- `category`: e.g. `banks`, `government`, `universities`, `services`
- `name`: institutional or service name
- `hostname`: DNS hostname only (no scheme, port, or path)
- `source_url`: direct URL to the official directory or ranking list where the domain was sourced
- `retrieved_on`: ISO date (`YYYY-MM-DD`)

## Official Public Sources (per `docs/09-PUBLIC-SCAN-REPORT.md` §2)

- **Banks and payment providers:** Reserve Bank of India (RBI) scheduled commercial banks public directory; NPCI / major payment providers' official domains.
- **Government:** National Portal of India (`india.gov.in`) directory and state portals (`*.gov.in`, `*.nic.in`).
- **Universities:** National Institutional Ranking Framework (NIRF) public rankings and IIT/NIT/IISc/central university official portals.
- **Consumer web services (optional):** Publicly documented major services used in India.

## Sample Test Seed

`sample-test.csv` is a tiny, clearly-labelled test fixture using standards-organization/public example domains (`example.com`, `iana.org`, `cloudflare.com`) solely for `--dry-run` validation and unit/CI checks. Replace or supply real verified seed CSVs via `--seeds` when running the public measurement.
