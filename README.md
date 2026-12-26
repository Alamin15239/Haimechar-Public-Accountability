# Haimechar Public Accountability Portal

Bilingual, mobile-first civic-information website for Haimchar Upazila, Chandpur, Bangladesh.

## Hosting and deployment

- Vercel project: `haimechar-public-accountability`
- Production branch: `main`
- Static site files are served from the repository root.
- Vercel serverless API functions live in `api/`.

## Database

The portal uses Neon PostgreSQL 17 in the Singapore region. The database is isolated in its own Neon project: `haimechar-accountability-db`.

Schema migrations:
- `db/migrations/001_initial_schema.sql`: private reports, evidence metadata, audit events and the consent/verification-gated public view.
- `db/migrations/002_intake_rate_limits.sql`: privacy-preserving rate-limit state.
- `db/migrations/003_report_upload_sessions.sql`: short-lived report-bound upload capabilities; apply before enabling any upload endpoint.

Tables and views:
- `reports`: private submissions, optional reporter contact details, consent, review and verification status.
- `evidence_files`: private object-storage references and file scan metadata. Actual evidence upload is not enabled.
- `report_events`: internal review/audit history.
- `report_intake_rate_limits`: HMAC-SHA256 address digests, an hourly request counter and last-seen time. Raw visitor IP addresses are not stored; expired entries are pruned after 48 hours.
- `public_verified_reports`: restricted view for reports explicitly consented to, verified and approved for publication.

The Vercel project has a sensitive `DATABASE_URL` environment variable for server-side functions. The connection uses the least-privilege `haimechar_runtime` role; never expose it to browser JavaScript or commit credentials.

`GET /api/health` checks database connectivity and returns only a generic connection status. It does not return credentials, table contents or personal information.

## Submission status and privacy

The public submission form remains intentionally disabled. The submission API now requires all of the following before it can accept a report:
- Explicit `REPORT_INTAKE_ENABLED=true`.
- Cloudflare Turnstile site and secret keys, with server-side hostname verification. A managed Turnstile widget is configured for the canonical production hostname; the secret is stored only as a sensitive Vercel environment variable.
- A server-only `RATE_LIMIT_HMAC_SECRET` (at least 32 bytes).
- A valid trusted client IP supplied by the hosting platform.
- An atomic limit of 8 submission attempts per address digest per hour; the digest is HMAC-SHA256 and the raw address is never persisted or logged.
- A same-origin request from the canonical public website.
- Explicit consent before optional contact details are stored.

The rate-limit table is protected by PostgreSQL row-level security and granted only to the runtime role. The separate admin role has no access to it. A rate-limit storage failure blocks intake rather than bypassing the protection.

Do not enable `REPORT_INTAKE_ENABLED` until the public privacy notice and consent wording are reviewed, private evidence storage and malware scanning are ready if uploads are offered, and end-to-end tests have passed. A private Cloudflare R2 bucket (`haimechar-private-evidence`) and a Worker upload gateway have been provisioned. The bucket's public `r2.dev` endpoint is disabled. The gateway's shared bearer secret and private R2 binding are configured. A report-bound upload-session helper now issues 15-minute capabilities by default (maximum one hour), stores only SHA-256 token hashes, atomically reserves one of at most three upload slots, and supports releasing a failed reservation or revoking a session. These are database helper operations only; no public or admin route issues or consumes capabilities yet. A capability-protected server-side upload proxy is now implemented behind the explicit EVIDENCE_UPLOAD_ENABLED=true gate (not enabled in production). It streams at most 10 MiB, checks file signatures, reserves a report-bound upload slot before reading bytes, sends the file to the private R2 quarantine Worker without exposing its bearer secret, and atomically stores evidence metadata plus an audit event. If metadata persistence fails, it requests quarantine-object deletion and releases the slot only after successful cleanup. The Worker has a secret-protected quarantine deletion endpoint for this cleanup path. The gateway health endpoint has not yet been independently verified. A server-side evidence-validation helper now checks PDF/JPEG/PNG/WebP magic bytes, enforces a 10 MiB limit, computes SHA-256 and sanitizes filenames; it is a tested building block, not yet connected to an upload route. Malware scanning, upload-session issuance/consumption, evidence metadata persistence, authenticated retrieval and end-to-end upload tests are not complete. File uploads and public intake remain disabled.

Do not promise anonymity. Do not store raw IP addresses. Do not collect allegations or personal information until restricted administrator access, access revocation, retention and deletion procedures, abuse protection and notification controls are ready.

The site is an independent citizen initiative, not a government body or official Anti-Corruption Commission intake channel. It is not an emergency or law-enforcement service. For urgent or formal complaints, use the relevant official authority's own reporting channel.

No real cases, statistics, officials, partners or endorsements are included. Public reports remain empty until independently verified and approved.
