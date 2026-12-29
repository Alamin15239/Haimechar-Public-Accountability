# Haimechar Public Accountability Portal

Bilingual, mobile-first civic-information website for Haimchar Upazila, Chandpur, Bangladesh.

## Hosting and deployment

- Public Vercel project: `haimechar-public-accountability`
- Private admin Vercel project: `haimechar-private-admin`
- Production branch: `main`
- Static site files are served from the repository root.
- Public Vercel serverless API functions live in `api/`; admin API functions live in `admin/api/`.

## Database

The portal uses Neon PostgreSQL 17 in the Singapore region. The database is isolated in its own Neon project: `haimechar-accountability-db`.

Schema migrations:
- `db/migrations/001_initial_schema.sql`: private reports, evidence metadata, audit events and the consent/verification-gated public view.
- `db/migrations/002_intake_rate_limits.sql`: privacy-preserving rate-limit state.
- `db/migrations/003_report_upload_sessions.sql`: hashed, short-lived, report-bound upload capabilities.
- `db/migrations/004_runtime_least_privilege.sql`: converges existing and fresh databases on least-privilege runtime/admin grants and command-specific row-level security policies; also creates the admin sign-in throttle table.
- `db/migrations/005_evidence_rescan_claims.sql`: adds expiring administrator rescan claims and the minimum admin update permission needed to prevent concurrent rescans.
- `db/migrations/006_ai_evidence_verification.sql`: adds admin-only verification run, finding, evidence-analysis and source-registry tables with row-level security.
- `db/migrations/007_report_submission_key.sql`: adds a nullable, uniquely indexed `submission_key` so a retried or double-submitted report returns the original receipt instead of creating a duplicate. Apply it before deploying code that writes the column; intake fails closed if the column is absent.

Tables and views:
- `reports`: private submissions, optional reporter contact details, consent, review and verification status.
- `evidence_files`: private object-storage references and file scan metadata. Evidence upload remains disabled in production.
- `report_upload_sessions`: hashed, short-lived, report-bound upload capabilities; only the runtime role can access this table, with SELECT/INSERT/UPDATE and no DELETE.
- `admin_login_attempts`: HMAC-fingerprinted administrator sign-in throttling state; accessible only to the admin role.
- `report_events`: internal review/audit history.
- `report_intake_rate_limits`: HMAC-SHA256 address digests, an hourly request counter and last-seen time. Raw visitor IP addresses are not stored; expired entries are pruned after 48 hours.

Browser-side behaviour: the form validates in Bengali and English before sending, never pre-selects a consent box, stores contact details only when the reporter explicitly agrees, and warns against submitting national ID numbers, bank details, passwords, private addresses or medical data. Turnstile is loaded from `challenges.cloudflare.com` only after the server confirms the form is launched; the public Content-Security-Policy admits that host for scripts, frames and connections. The browser checks file signatures itself before uploading, shows per-file progress and a plain-language outcome (received, pending, rejected or failed), never places the upload capability or storage keys in the page, and never saves report text to browser storage. Every API failure carries a stable `code` so the page can distinguish a failed security check, a validation problem, rate limiting (`Retry-After`) and a temporary outage without losing what the user typed. A random `submission_key` generated in the browser makes a retried request return the original receipt instead of a second report.
- `public_verified_reports`: restricted view for reports explicitly consented to, verified and approved for publication.

The Vercel projects use sensitive server-side database environment variables. The public API connection uses the least-privilege `haimechar_runtime` role (reports/events SELECT+INSERT; upload sessions SELECT+INSERT+UPDATE; evidence operations required for upload and retention; public view SELECT only). The private admin API uses `haimechar_admin` for report review, audit events, evidence metadata deletion and controlled pending-evidence rescan updates, and login throttling. Never expose database credentials to browser JavaScript or commit credentials.

`GET /api/health` checks database connectivity and returns only a generic connection status. It does not return credentials, table contents or personal information.

## Submission status and privacy

The report form is implemented in `index.html`, `intake-client.js`, `evidence-upload-client.js` and `script.js`, but it is **not exposed to the public** until the owner launches it. The static page shows a "submissions are not open yet" notice. The browser asks `GET /api/config` and reveals the form only when the server answers `formExposed: true`, which requires both the intake settings below and the separate launch flag `REPORT_INTAKE_PUBLIC_FORM_ENABLED=true`. Keeping that flag apart from `REPORT_INTAKE_ENABLED` lets the server workflow be validated privately before the public is invited to submit anything. With JavaScript disabled, a failed config request or a missing flag, the form stays hidden.

The submission API requires all of the following before it can accept a report:
- Explicit `REPORT_INTAKE_ENABLED=true`.
- `DATABASE_URL` for the least-privilege runtime role.
- Cloudflare Turnstile site and secret keys, with server-side hostname verification.
- A server-only `RATE_LIMIT_HMAC_SECRET` (at least 32 bytes).
- A valid trusted client IP supplied by the hosting platform.
- An atomic limit of 8 submission attempts per address digest per hour; the digest is HMAC-SHA256 and the raw address is never persisted or logged.
- A same-origin request from the canonical public website.
- Explicit consent before optional contact details are stored.

The rate-limit table is protected by PostgreSQL row-level security and granted only to the runtime role. The separate admin role has no access to it. A rate-limit storage failure blocks intake rather than bypassing the protection.

A private Cloudflare R2 bucket (`haimechar-private-evidence`) and a Worker upload gateway have been provisioned. The bucket's public `r2.dev` endpoint is disabled. The gateway's shared bearer secret and private R2 binding are configured. The report API has a capability-issuance path: when (and only when) `EVIDENCE_UPLOAD_ENABLED=true` and all server-side gateway settings are present, it creates a 15-minute capability bound to the newly inserted report in the same SQL statement as the report and initial audit event. Only the SHA-256 token hash is stored; the raw token is returned once in the successful report response. Each session permits at most three uploads. The capability is not issued when the upload gate is off.

The capability-protected server-side upload proxy is implemented behind the explicit `EVIDENCE_UPLOAD_ENABLED=true` gate (currently false in production). It streams at most 10 MiB, checks file signatures, reserves a report-bound upload slot before reading bytes, sends the file to the private R2 quarantine Worker without exposing its bearer secret, and stores evidence metadata plus an audit event. If metadata persistence fails, it requests quarantine-object deletion and releases the slot only after successful cleanup.

The managed Bouncer v2 malware-scanning adapter is implemented. It accepts a file only when Bouncer returns an explicit `clean` verdict and the returned file size and SHA-256 match the uploaded bytes. Suspicious and malicious verdicts are rejected; timeouts, quota exhaustion and provider errors fail closed. Bouncer receives a copy of each evidence file for scanning; its published materials state uploaded file content is deleted within 24 hours while scan metadata may be retained. The public privacy notice at `/privacy.html` discloses this third-party processing.

The Cloudflare gateway Worker supports authenticated quarantine promotion to `evidence/<uuid>` and streams downloads only for objects marked clean. The admin API download route checks the administrator session and database scan status, records an audit event, and the admin UI exposes downloads only for clean evidence.

Pending evidence can be retried from the private admin case view. The admin-only rescan endpoint takes a five-minute database claim lease, reads the private quarantine object through the authenticated Worker, verifies content signature, byte count and SHA-256 against the database, and requires a Bouncer v2 verdict with matching size/hash. Only an explicit clean verdict permits promotion and an audited metadata transition. Suspicious or malicious results are rejected and their quarantine/clean objects are deleted. Provider, network, metadata or integrity failures release the claim and leave the file unavailable; a later attempt can recover an object that was promoted before a failed database commit. The gateway read route accepts only authenticated quarantine keys and clean-promotion recovery; it never exposes a public URL.

## Evidence retention

Evidence objects and their database metadata are scheduled for deletion 90 days after `uploaded_at`. A daily Vercel Cron job calls `GET /api/evidence-retention`; the endpoint requires the Vercel `CRON_SECRET`, deletes the private R2 object first, then deletes its metadata and writes an audit event in one database statement. Failed storage or database operations are retried on a later daily run; batches are limited to 25 objects. Cloudflare R2 lifecycle rules independently expire objects under both `quarantine/` and `evidence/` after 90 days, covering orphaned objects without a database row. The gateway permits deletion of quarantine objects and only clean objects in the evidence namespace. Rejected and pending files are included in the 90-day schedule.

Before deploying the scheduled job, add a random `CRON_SECRET` of at least 32 characters to the public Vercel project's Production environment and redeploy. Vercel sends this value as a Bearer token to the cron endpoint. Never expose or commit it.

Early evidence deletion is available from the authenticated admin case view. The administrator must confirm the action and enter a reason; the gateway deletes the object before the database removes its metadata and records the approving administrator and reason in the report audit trail. Use this when a report is withdrawn or a deletion request is approved. The retention period applies to evidence files; report records and audit events may be retained separately.

## Current verification and outstanding gates

The latest recorded production commit at this documentation revision is `e243dbb53a0bba958699765042734ee93eeec60d`. Both public and admin Vercel production deployments for that commit were reported READY. GitHub Actions security checks passed, including Bouncer API-key and usage verification; application validation also passed. These checks do not constitute a live end-to-end evidence-flow test.

The public Vercel project has a production `BOUNCER_API_KEY`; the key is stored as a sensitive environment variable and must never be printed or committed. The production intake and evidence feature flags have been enabled for controlled validation. This does not mean the public submission and upload workflow has passed end-to-end testing.

Outstanding before public launch:
- Observe the first scheduled retention run and verify its deletion/audit behavior against eligible records; the cron deployment and production secret are configured.
- Complete a safe end-to-end test from upload through Bouncer, private quarantine, clean promotion and authenticated admin download.
- Independently verify the deployed gateway health and production integration.
- Review and remove obsolete ClamAV environment variables and the old scanner project only after confirming they are unused and supported deletion controls are available.

Do not announce public availability or invite submissions until these gates are completed and verified. Do not promise anonymity. Do not store raw IP addresses. Do not collect allegations or personal information until restricted administrator access, access revocation, retention and deletion procedures, abuse protection and notification controls are ready.

The site is an independent citizen initiative, not a government body or official Anti-Corruption Commission intake channel. It is not an emergency or law-enforcement service. For urgent or formal complaints, use the relevant official authority's own reporting channel.

No real cases, statistics, officials, partners or endorsements are included. Public reports remain empty until independently verified and approved.
