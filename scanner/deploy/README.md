# Scanner Deployment Examples

These examples cover two free-tier hosting options from `docs/11-DEPLOYMENT-AND-RELEASE.md`:

## 1. Render (Free Web Service)

`render.yaml` defines a Docker-based free web service rooted at `scanner/`.

1. Fork or connect this repository in the Render dashboard (`New +` -> `Blueprint`).
2. Render builds `scanner/Dockerfile`, exposes `/healthz`, and terminates TLS at its edge proxy (`TRUSTED_PROXY=true`).
3. **Privacy note:** Free PaaS edge proxies may record HTTP access logs containing request URLs (`?host=...`) and client IPs outside the container. Check Render's current log-retention settings and reflect them accurately in `PRIVACY_POLICY.md` before public launch.

## 2. Google Cloud Run (Scale-to-Zero)

`cloudrun.yaml` defines a Knative service template with `minScale: 0`, `maxScale: 2`, `128Mi` memory, and `TRUSTED_PROXY=true`.

```sh
# Build and push image (example using Artifact Registry)
docker build -t REGION-docker.pkg.dev/PROJECT_ID/check-pqc/scanner:0.1.0 ./scanner
docker push REGION-docker.pkg.dev/PROJECT_ID/check-pqc/scanner:0.1.0

# Deploy or replace service
sed 's|IMAGE_URI|REGION-docker.pkg.dev/PROJECT_ID/check-pqc/scanner:0.1.0|' scanner/deploy/cloudrun.yaml | gcloud run services replace - --region=REGION
gcloud run services add-iam-policy-binding check-pqc-scanner \
  --region=REGION \
  --member=allUsers \
  --role=roles/run.invoker
```

**Privacy note:** Cloud Run's Google Front End / Cloud Logging emits HTTP request logs by default unless log exclusions are configured for the service. Configure a Cloud Logging exclusion filter on `httpRequest.requestUrl` or document the retention in `PRIVACY_POLICY.md`.

## Security Checklist for Any Host

- Keep `TRUSTED_PROXY=false` unless the service sits directly behind a trusted reverse proxy that appends the real client IP to `X-Forwarded-For`.
- Run the container with a read-only root filesystem and dropped Linux capabilities where the platform supports it:
  `docker run --rm -p 8080:8080 --read-only --cap-drop=ALL check-pqc-scanner`
- Verify outbound TCP port `443` and DNS UDP/TCP `53` are allowed by platform egress rules.
