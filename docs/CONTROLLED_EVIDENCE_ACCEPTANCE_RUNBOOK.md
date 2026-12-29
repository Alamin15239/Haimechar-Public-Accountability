# Controlled Evidence Acceptance Runbook

Status: preparation only. This document does not authorize a production test, public launch, secret change, or deployment.

## Safety conditions

- Keep `REPORT_INTAKE_ENABLED` and `REPORT_INTAKE_PUBLIC_FORM_ENABLED` disabled in production until the owner explicitly approves a controlled acceptance window.
- Do not use real citizen reports, personal documents, or real reporter contact details.
- Do not expose or paste credentials, bearer tokens, upload capabilities, Turnstile tokens, or evidence bytes into logs or tickets.
- Do not use production credentials in a preview, local test, or disposable database.
- Do not trigger a Vercel deployment as part of this runbook without separate deployment approval.
- A passing mocked test suite is not proof of a live R2 or Bouncer transaction.

## 1. Read-only production preflight

Record timestamps and HTTP status only; do not record secret environment values.

1. Request `GET /api/health`. Expected: HTTP 200 with `status=ok` and `database=connected`. This verifies only a database connection.
2. Request `GET /api/config`. While intake is closed, expected: `formExposed=false`; `turnstileSiteKey=null`. If intake configuration is also disabled, `intakeEnabled=false`.
3. Confirm the production public form is not exposed in the browser.
4. Confirm `POST /api/reports` with a deliberately minimal, non-sensitive test body is rejected with HTTP 503 and `code=intake_disabled` while the public launch flag is off. Do not enable the flag to perform this check.
5. Confirm the admin site still requires its configured SSO/session protections. Do not weaken authentication to facilitate testing.
6. Verify the production Cron schedule is configured, but do not manually invoke retention against production merely to prove the endpoint responds.
7. Verify the deployed Vercel function duration limit for `api/evidence-upload.js` is compatible with the Bouncer adapter's up-to-120-second polling window plus upload and gateway work. The repository's `vercel.json` does not declare a per-function duration override; confirm the effective project setting or redesign the scan as an asynchronous job before live acceptance. Do not assume the code's timeout is the platform's execution allowance.

A healthy API response, configured cron, or passing CI job is not evidence that uploads, scanning, promotion, downloads, or retention have completed successfully.

## 2. Isolated end-to-end acceptance environment

Run the full workflow only after a separate test environment has been provisioned and reviewed. It must have:

- A disposable Neon branch with the production schema and least-privilege runtime/admin roles.
- A separate private R2 test bucket and gateway configuration; no production bucket binding.
- A dedicated Bouncer test credential with sufficient quota; do not reuse or disclose the production key.
- An access-protected test deployment or equivalent private execution environment. Do not make the public form available to unauthenticated visitors.
- Synthetic fixtures created solely for this test, with no real names, contact details, allegations, or personal documents.
- A cleanup plan for test reports, evidence objects in both `quarantine/` and `evidence/`, upload sessions, and audit records.

If these isolation controls are unavailable, stop. Do not temporarily open the production form as a substitute.

## 3. Synthetic workflow test cases

Use a generated harmless PDF or image fixture and record only test IDs, statuses, sizes, hashes, timestamps, and audit event types.

1. **Report creation:** submit one synthetic report; verify one report row, one `report_received` audit event, and one short-lived upload session. Verify only the hash of the upload capability is stored.
2. **Idempotency:** repeat the same submission key; verify the original receipt is returned and no second report or new upload capability is created.
3. **Upload limits:** upload a valid fixture; verify the 10 MiB limit, file-signature validation, report-bound session, and maximum-three-upload rule.
4. **Private quarantine:** verify the object is in the private quarantine namespace and is not publicly readable. Confirm the gateway bearer secret is never returned to the browser.
5. **Bouncer clean path:** use a clean synthetic fixture; verify Bouncer returns an explicit clean verdict and matching byte size and SHA-256, then verify promotion to `evidence/<uuid>`, clean database state, and audit event.
6. **Quarantine cleanup:** verify the quarantine copy is removed after clean promotion. Also test recovery when cleanup fails, ensuring the remaining copy is private and can be retried.
7. **Rejected path:** use an approved harmless test fixture that the scanner identifies as suspicious/malicious, if the provider supplies a safe test fixture. Verify rejected state, no download access, and cleanup of both namespaces. Never upload actual malware.
8. **Fail-closed paths:** simulate Bouncer timeout/provider error, unknown verdict, mismatched hash/size, gateway failure, database failure, and promotion failure. Verify evidence remains unavailable and no unverified file becomes downloadable.
9. **Admin download:** authenticate through normal SSO; verify only clean evidence is downloadable, audit is written before bytes are released, and response metadata matches the stored file.
10. **Early deletion:** verify the admin action requires a reason and deletes both possible object namespaces before deleting metadata. Verify a failed deletion retains metadata for retry.
11. **Retention:** create an explicitly expired synthetic evidence record in the disposable database; run the retention handler in that isolated environment; verify both namespaces are deleted before metadata and audit updates. Test retry after gateway/database failures.

## 4. Acceptance evidence to retain

- Commit SHA and CI run URLs.
- Test-environment identifiers (not credentials).
- Request path, HTTP status, and response code only; redact tokens and personal data.
- Synthetic report/evidence UUIDs, object namespace outcomes, file size/hash, scan verdict, and audit event types.
- Confirmation that unauthenticated access to quarantine and clean objects is denied.
- Confirmation that cleanup removed test objects and no test credentials or production resources were changed.

## 5. Production launch decision

Production acceptance remains blocked until the isolated end-to-end workflow passes and the owner reviews the evidence. A production smoke test must be separately planned with explicit approval, a bounded maintenance window, a non-public way to submit the synthetic fixture, and verified cleanup. Do not turn on the public launch flag simply to test the upload pipeline.

After all gates pass, the owner must explicitly authorize the public launch. Until then, keep public intake closed and do not invite submissions.


## 6. Verified preflight snapshot — 2026-12-29

Read-only checks performed against the current production configuration:

- Public Vercel project reports `functionDefaultTimeout=300` seconds. This exceeds the Bouncer adapter's 120-second maximum polling window; still confirm the deployed function's effective setting after each relevant release.
- Production `REPORT_INTAKE_ENABLED=false`; the separate `REPORT_INTAKE_PUBLIC_FORM_ENABLED` variable is not configured. The public intake therefore remains closed.
- Production `EVIDENCE_UPLOAD_ENABLED=true`, but the upload API requires a previously issued bearer capability. A read-only production database aggregate query found zero unexpired, unrevoked upload capabilities.
- The same aggregate query found zero reports, zero evidence records, and zero report events at the time checked.
- Both public and private-admin Vercel production deployments report `READY` for commit `4de0dc9e76995cff455fb85926fd603dea411ca3`. GitHub Actions push validation runs #310 and #311 for that commit completed successfully.
- The private-admin Vercel project reports SSO protection enabled for all deployment environments.
- Runtime log search over the latest 50 minutes found no evidence-retention function log entries. This is not proof that the daily retention job has never run; its schedule is 02:30 UTC and the available runtime-log window is limited.

These observations are a point-in-time snapshot, not a launch approval. Do not infer a successful R2 upload, Bouncer scan, promotion, admin download, or retention deletion from these checks.


## 7. Retention schedule and operational observability — 2026-12-29

- Repository configuration declares the Vercel Cron route `/api/evidence-retention` at `30 2 * * *` (02:30 UTC daily).
- The route requires an exact Bearer `CRON_SECRET`, uses no-store response headers, runs quarantine-copy cleanup before 90-day retention, and reports partial failures with HTTP 207.
- Each completed invocation emits a structured, credential-free summary containing policy days, duration, examined/cleaned/deleted/skipped/failed counts. Function logs must be checked after the scheduled window to establish actual execution; repository configuration alone does not prove Vercel ran the job.
- Failed attempts are represented by per-evidence audit events and prioritized on later runs. Retry execution is bounded to 12 retry candidates plus new candidates, with five concurrent workers.
- A successful CI run validates handler behavior only. It does not prove the production Cron trigger, CRON_SECRET configuration, R2 cleanup, or Neon audit writes.
