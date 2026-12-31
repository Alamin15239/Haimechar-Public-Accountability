# Jonosartho (জনস্বার্থ) — Public Accountability for Bangladesh

Bilingual, mobile-first civic-information website open to reports from anywhere in Bangladesh (formerly Haimechar Public Accountability, Haimchar Upazila). Independent citizen initiative; not a government body or the Anti-Corruption Commission.

## Hosting and deployment

- Public Vercel project: `haimechar-public-accountability`
- Private admin Vercel project: `haimechar-private-admin`
- Production branch: `main`
- Static site files are served from the repository root.
- Public Vercel serverless API functions live in `api/`; admin API functions live in `admin/api/`.
- Vercel is the hosting and deployment platform. Do not deploy without the required release approval.

## Database

The portal uses Neon PostgreSQL. The production project is isolated from application hosting.

Schema migrations:
- `001_initial_schema.sql`: private reports, evidence metadata, audit events and the consent/verification-gated public view.
- `002_intake_rate_limits.sql`: privacy-preserving rate-limit state.
- `003_report_upload_sessions.sql`: hashed, short-lived, report-bound upload capabilities.
- `004_runtime_least_privilege.sql`: least-privilege runtime/admin grants, command-specific row-level security and admin sign-in throttling.
- `005_evidence_rescan_claims.sql`: expiring administrator rescan claims and the minimum admin update permission needed to prevent concurrent rescans.
- `006_ai_evidence_verification.sql`: admin-only verification run, finding, evidence-analysis and source-registry tables.
- `007_report_submission_key.sql`: nullable, uniquely indexed `submission_key` so retried or double-submitted reports return the original receipt instead of creating duplicates.
- `008_admin_session_revocation.sql`: database-backed administrator session revocation.
- `009_citizen_accounts.sql`: citizen accounts, sessions, recovery codes, notifications and report ownership.
- `010_resend_email_outbox.sql`: private Resend outbox and delivery state.
- `011_citizen_email_tokens.sql`: one-time email verification and password-reset tokens.
- `012_runtime_default_privilege_hardening.sql`: removes overly broad default grants for future tables/sequences and restores explicit citizen/admin table grants.
- `013_citizen_notifications_admin_email_update.sql`: column-level UPDATE grant (email_status, email_attempts, emailed_at, last_error_code) plus a restricted UPDATE policy so the private admin dispatcher can record report-status email outcomes on citizen_notifications. The migration is in source control but has not been applied to isolated acceptance or production Neon; rehearse on the isolated acceptance branch and obtain explicit approval before applying it after migration 012.
- `014_report_geography.sql`: nullable division/district/upazila_area on reports (national scope) plus geography columns in the public view. Prepared only — apply to production only with explicit approval BEFORE deploying geography code; existing reports keep NULL geography.

**Migration 007 status:** it passed apply/rerun and permission checks on the disposable Neon rehearsal branch `rehearsal-migration-007-20261229`. After the user's explicit approval, it was applied to production Neon on 2026-12-29. The `submission_key` column and partial unique index were verified on production `main`; the runtime role has INSERT/SELECT and remains denied UPDATE/DELETE.

**Migrations 008–011 status:** a read-only production catalog check on 2026-12-30 found the administrator-session, citizen-account, citizen-session, recovery-code, notification, email-outbox and email-token tables. Table presence alone does not prove that every function, grant, provider integration or browser flow is accepted. Do not rerun these migrations blindly. Verify the exact schema and grants before any further database change.

Important tables and views:
- `reports`: private submissions, optional reporter contact details, consent, review and verification status.
- `evidence_files`: private object-storage references and file scan metadata.
- `report_upload_sessions`: hashed, short-lived, report-bound upload capabilities; only the runtime role can access this table, with SELECT/INSERT/UPDATE and no DELETE.
- `admin_login_attempts`: HMAC-fingerprinted administrator sign-in throttling state; accessible only to the admin role.
- `report_events`: internal review/audit history.
- `report_intake_rate_limits`: HMAC-SHA256 address digests, an hourly request counter and last-seen time. Raw visitor IP addresses are not stored; expired entries are pruned after 48 hours.
- `public_verified_reports`: restricted view for reports explicitly consented to, verified and approved for publication.

The public API uses the least-privilege runtime database role. The private admin API uses a separate admin role. Never expose database credentials to browser JavaScript or commit credentials.

`GET /api/health` checks database connectivity and returns only a generic connection status. It does not return credentials, table contents or personal information.

## Submission status and privacy

The report form is implemented in `index.html`, `intake-client.js`, `evidence-upload-client.js` and `script.js`, but the **public form, report API and evidence-upload endpoint remain closed** until final live acceptance is complete. `REPORT_INTAKE_PUBLIC_FORM_ENABLED` remains unset/false until those checks pass. The browser keeps the form hidden, `POST /api/reports` rejects direct requests unless this explicit launch flag is true, and `POST /api/evidence-upload` independently checks the same complete public-form configuration before touching the database or storage gateway. Server-side credentials may be preconfigured for readiness checks, but they do not open the report API or establish launch readiness.

The browser asks `GET /api/config` and reveals the form only when the server answers `formExposed: true`, which requires the intake settings and the separate launch flag. With JavaScript disabled, a failed config request or a missing launch flag, the form stays hidden.

The submission API requires:
- Explicit `REPORT_INTAKE_ENABLED=true`.
- Explicit `REPORT_INTAKE_PUBLIC_FORM_ENABLED=true`; without it, direct API requests are rejected before Turnstile, rate-limit or database work.
- `DATABASE_URL` for the least-privilege runtime role.
- Cloudflare Turnstile site and secret keys, with server-side hostname verification.
- A server-only `RATE_LIMIT_HMAC_SECRET` (at least 32 bytes).
- A valid trusted client IP supplied by the hosting platform.
- An atomic limit of 8 submission attempts per address digest per hour; the digest is HMAC-SHA256 and the raw address is never persisted or logged.
- A same-origin request from the canonical public website.
- Explicit consent before optional contact details are stored.

The rate-limit table is protected by PostgreSQL row-level security and granted only to the runtime role. The separate admin role has no access to it. A rate-limit storage failure blocks intake rather than bypassing the protection.

## Evidence upload, scanning and access

Evidence is stored in the private Cloudflare R2 bucket `haimechar-private-evidence`. Its public `r2.dev` endpoint is disabled. The authenticated Cloudflare Worker gateway is:

`https://haimechar-evidence-gateway.haimechar.workers.dev`

Only when `REPORT_INTAKE_PUBLIC_FORM_ENABLED=true`, the full public-intake configuration is valid, `EVIDENCE_UPLOAD_ENABLED=true`, and the server-side gateway settings are present can the report API issue a 15-minute capability bound to a newly inserted report. The upload endpoint rechecks the public-form gate and upload infrastructure on every request, so a closed form also blocks any still-valid capability. Only the SHA-256 token hash is stored; the raw token is returned once. Each session permits at most three uploads.

The capability-protected server-side upload proxy:
- Streams at most 10 MiB and validates file signatures.
- Reserves a report-bound upload slot before reading bytes.
- Sends files to private R2 quarantine without exposing the gateway bearer secret to the browser.
- Stores evidence metadata and an audit event.
- Attempts quarantine cleanup if metadata persistence fails, and releases the upload slot only after cleanup is confirmed.

The managed Bouncer v2 malware-scanning adapter accepts a file only when Bouncer returns an explicit `clean` verdict and the returned file size and SHA-256 match the uploaded bytes. Suspicious/malicious verdicts are rejected; timeouts, quota exhaustion and provider errors fail closed. Bouncer receives a copy of each evidence file for scanning; its published materials state uploaded file content is deleted within 24 hours while scan metadata may be retained. The public privacy notice at `/privacy.html` discloses this third-party processing.

The gateway supports authenticated quarantine promotion to `evidence/<uuid>` and serves downloads only for objects marked clean. The admin download route checks the administrator session and database scan status, records an audit event before releasing bytes, and the admin UI exposes downloads only for clean evidence.

Pending evidence can be retried from the private admin case view. The admin-only rescan endpoint takes a five-minute database claim lease, reads the private quarantine object through the authenticated Worker, verifies content signature, byte count and SHA-256 against the database, and requires a Bouncer verdict with matching size/hash. Only an explicit clean verdict permits promotion and an audited metadata transition. Suspicious or malicious results are rejected and their quarantine/clean objects are deleted. Provider, network, metadata or integrity failures leave the file unavailable; a later attempt can recover an object promoted before a failed database commit. The gateway read route accepts only authenticated quarantine keys and clean-promotion recovery; it never exposes a public URL.

## Evidence retention and deletion

Evidence objects and their database metadata are scheduled for deletion 90 days after `uploaded_at`. The daily Vercel Cron endpoint is `GET /api/evidence-retention`; it requires `CRON_SECRET`, deletes the private R2 object first, then deletes its metadata and writes an audit event. Failed storage or database operations are retried on a later run; batches are limited to 25 objects. Cloudflare R2 lifecycle rules independently expire objects under both `quarantine/` and `evidence/` after 90 days, covering orphaned objects without a database row. The gateway permits deletion of quarantine objects and promoted evidence objects only when R2 metadata confirms terminal `scanStatus=clean` or `scanStatus=rejected`; pending and unknown-status objects remain protected.

Before enabling or changing the scheduled job, verify that a random `CRON_SECRET` of at least 32 characters is configured in the public Vercel project's Production environment. Never expose or commit it. The first production retention run still requires observation and audit verification; a configured cron or a healthy endpoint alone does not prove deletion behavior.

Early evidence deletion is available from the authenticated admin case view. The administrator must confirm the action and enter a reason; the gateway deletes the object before the database removes its metadata and records the approving administrator and reason in the report audit trail. The retention period applies to evidence files; report records and audit events may be retained separately.

## Verification status and release gates

The following checks have been completed:
- Migration 007 was rehearsed on a disposable Neon branch, then applied to production after explicit approval; the production column/index and runtime role permissions were verified.
- A synthetic database workflow on that branch verified report/audit/upload-session creation, upload-slot reservation, simulated clean metadata transition, admin readback and runtime denial of review-status updates. This was a database-level simulation, not a live R2 upload or Bouncer scan.
- GitHub Actions application validation and evidence-security checks passed on the current `main` history.
- The evidence-security workflow runs local/mocked scanner, upload lifecycle, gateway policy, rescan, cleanup and administrator download tests. It no longer calls Bouncer's external usage endpoint or requires `BOUNCER_API_KEY` in CI.
- The private admin production deployment was corrected to use the canonical evidence gateway URL and reported READY. This does not prove a complete upload/download transaction.

Still outstanding before public launch:
- Perform an approved synthetic end-to-end test through the deployed upload API, private R2 quarantine, actual Bouncer scan, clean promotion, database/audit transition and authenticated admin download.
- Verify rejection and fail-closed cases without using real citizen data.
- Observe the first scheduled production retention run and verify deletion/audit behavior against eligible synthetic records.
- Verify the deployed gateway and production integration as part of that controlled acceptance.
- Review obsolete ClamAV environment variables and the old scanner project; remove them only after confirming they are unused and supported deletion controls are available.

**Safety boundaries:** repository state does not itself authorize a production deployment or public launch. Keep the public intake flag off until the remaining live acceptance gates pass and the owner separately authorizes launch. Do not expose secrets, bypass Vercel deployment protection, or treat automated findings as proof of wrongdoing. Do not announce public availability or invite submissions until the acceptance gates are completed and verified. Do not promise anonymity. Do not store raw IP addresses. Human review remains necessary: automated findings are leads, not truth or fraud verdicts.

The site is an independent citizen initiative, not a government body or official Anti-Corruption Commission intake channel. It is not an emergency or law-enforcement service. For urgent or formal complaints, use the relevant official authority's own reporting channel.

No real cases, statistics, officials, partners or endorsements are included. Public reports remain empty until independently verified and approved.

## Transactional email (Resend)

Jonosartho queues report-status notification email for citizen accounts whose email address has been verified. The public application can enqueue through the admin review workflow, but it has no email-dispatch endpoint and no Resend credential. The private admin Vercel project runs the authenticated `/api/email-dispatch` cron using its private `ADMIN_DATABASE_URL`, `RESEND_API_KEY`, and `EMAIL_FROM`. Delivery is idempotent, retries transient provider failures with backoff, and marks exhausted or permanently rejected messages as dead. Message content and recipient addresses are never written to application logs.

Citizen email verification and email-based password reset are implemented on `main`. Tokens are hashed, expiring and single-use; recovery codes remain as a backup. The production catalog contains the email-token table, but isolated Resend/browser acceptance remains required before release.

Migration `010_resend_email_outbox.sql` creates the outbox. The production catalog contains this table; verify its schema and grants rather than rerunning the migration. End-to-end Resend acceptance is still outstanding.

Configure these Vercel environment variables on the appropriate public/admin deployment environments before enabling delivery:

- `RESEND_API_KEY`, `EMAIL_FROM`, optional `EMAIL_REPLY_TO`, `ADMIN_DATABASE_URL`, and `EMAIL_CRON_SECRET`: private admin Vercel project only. Keep `EMAIL_CRON_SECRET` separate from `CRON_SECRET`, which remains dedicated to the public evidence-retention endpoint. Use `Jonosartho <noreply@nexoraedge.digital>` as the configured sender after verifying the domain in Resend.

Never place the Resend API key in browser code, commit it to Git, or send it in chat. The dispatcher fails closed when configuration or the outbox migration is missing. The Cloudflare Worker runs every minute and claims at most one message per invocation. The private Vercel function has a 10-second budget; each Neon HTTP request is capped at 1.5 seconds and each Resend request at 4.5 seconds. Verification/reset link bodies are redacted after successful delivery or terminal failure, and expired auth-link messages are discarded and redacted. These code changes do not perform a production deployment or database migration. Any production change requires separate owner authorization and an isolated rehearsal.
