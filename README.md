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

Do not enable `REPORT_INTAKE_ENABLED` until the public privacy notice and consent wording are reviewed, private evidence storage and malware scanning are ready if uploads are offered, and end-to-end tests have passed. Cloudflare R2 is not enabled on the account yet, so no evidence bucket or upload endpoint has been created. File uploads remain disabled. No public intake is currently available.

Do not promise anonymity. Do not store raw IP addresses. Do not collect allegations or personal information until restricted administrator access, access revocation, retention and deletion procedures, abuse protection and notification controls are ready.

The site is an independent citizen initiative, not a government body or official Anti-Corruption Commission intake channel. It is not an emergency or law-enforcement service. For urgent or formal complaints, use the relevant official authority's own reporting channel.

No real cases, statistics, officials, partners or endorsements are included. Public reports remain empty until independently verified and approved.
