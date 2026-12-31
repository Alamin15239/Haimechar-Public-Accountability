# Z.ai Implementation Handoff — Complete Jonosartho (জনস্বার্থ) Public Accountability

**Repository:** `Alamin15239/Haimechar-Public-Accountability`  
**Production branch:** `main`  
**Hosting:** Vercel (public site + private admin)  
**Database:** Neon PostgreSQL  
**Private evidence storage:** Cloudflare R2 through the existing authenticated Worker gateway  
**Malware scanning:** Existing Bouncer v2 integration  
**Purpose:** Complete and verify the existing application end-to-end. Do not redesign it or replace its architecture.

---

## 1. Your assignment

Act as the senior full-stack engineer responsible for bringing the existing Jonosartho (জনস্বার্থ) Public Accountability application to a secure, tested, launch-ready state.

Do not stop after writing a plan, listing issues, or changing the homepage. Inspect the repository, implement the missing work, run the tests, fix failures, and deliver working code with a clear completion report.

Work in small, reviewable batches. Reuse existing modules, APIs, database schema, security controls, UI patterns, and integrations. Do not create duplicate implementations.

**The app is not ready for public launch just because Vercel feature flags are enabled or a deployment says READY.** Prove every critical workflow with safe synthetic test data.

## 2. Non-negotiable project constraints

1. Keep the existing architecture: Neon + Vercel + private Cloudflare R2 gateway + integrated Bouncer scanner.
2. Do not migrate to Netlify or introduce another hosting platform.
3. Do not create a separate scanner project. The integrated Bouncer scanner is the only intended scanner.
4. Do not change Cloudflare DNS, tunnel, Worker configuration, R2 bucket policy, or production secrets without explicit authorization.
5. Do not print, copy into source, commit, or expose environment secrets, database credentials, cookies, bearer tokens, Turnstile secrets, Bouncer keys, or admin credentials.
6. Do not enable external OCR providers, external source-fetching, third-party parsing, or other paid APIs. Existing provider-neutral verification foundations may remain dormant and review-only.
7. No face recognition, identity embeddings, biometric identification, or automatic identity matching. Face-related processing, if ever implemented, may only count faces and must be separately approved.
8. Automated checks are **review leads only**. Never label a person or report as corrupt, fraudulent, fake, guilty, or truthful automatically. Human review and documented evidence are mandatory.
9. Preserve admin SSO and least-privilege access. Never weaken authentication to make tests pass.
10. Preserve privacy: do not store raw visitor IP addresses; use the existing HMAC-based rate-limit design. Do not promise anonymity.
11. Never publish a report merely because it was submitted or passed a scanner. Publication requires independent human verification, privacy/risk review, right-of-reply handling, consent where applicable, and explicit admin approval.
12. Do not fabricate reports, statistics, officials, contact details, endorsements, testimonials, partners, or case outcomes.
13. Keep public intake and uploads fail-closed whenever a required setting, provider, database, storage gateway, scanner, or security check is unavailable.
14. Respect the Vercel Hobby deployment limit of 12 Serverless Functions per deployment. Keep tests outside deployable API directories. Do not add functions casually.
15. Do not trigger Vercel deployments, merge to `main`, apply production migrations, change production feature flags/secrets, or make production infrastructure changes. Prepare code and PRs only. The repository owner will authorize production operations separately.
16. Do not announce the platform publicly or contact users, officials, organizations, or the public.

## 3. Current known state — verify before relying on it

The repository already contains substantial implementation. Read the actual current code and open pull requests first; this handoff is not a substitute for source inspection.

Known components include:
- Bilingual Bengali/English static public site in the repository root.
- Separate private admin application and admin API.
- Report intake API with Turnstile validation, same-origin checks, consent handling, HMAC rate limiting, and database persistence.
- Short-lived, report-bound upload capabilities with a maximum upload count.
- Evidence upload proxy with a 10 MiB limit, content-signature validation, private quarantine, and metadata/audit persistence.
- Bouncer v2 scanning that requires an explicit clean verdict and matching file size and SHA-256; failures must remain unavailable.
- Private R2 gateway operations for quarantine upload, clean promotion, deletion, and authenticated reads.
- Admin-only evidence downloads, rescan, early deletion, and audit events.
- Daily Vercel evidence retention route with a 90-day retention policy.
- Admin-only deterministic verification engine and database tables from migration 006. Findings are review-only; no automated truth decision.
- Admin SSO and role-separated runtime/admin database credentials.

Important recent project history to reconcile:
- PR #24 added the verification foundation and was merged.
- Neon migration 006 was applied and verified in production.
- PR #25 addressed the Vercel function-count limit and was merged.
- PR #26 corrected the evidence-gateway hostname in the health workflow and was merged.
- Production public intake and evidence feature flags were set to `true` for controlled validation, and the public project was deployed READY. This is **not proof of end-to-end functionality**.
- Public report form and client-side Turnstile submission flow were found missing/not exposed during the latest homepage review.
- PR #27, “Align public intake messaging with current validation status”, was opened to correct the homepage, privacy notice, and README wording. Check its current state and diff. Do not overwrite or lose its changes. It is not automatically approved for merge.
- Preview deployments for both Vercel projects were disabled to conserve quota. Do not re-enable them.
- Gateway health and a real upload-to-admin-download acceptance test were not yet confirmed.

The README may be stale. Verify current production settings only through authorized, non-secret metadata. Never reveal secret values.

## 4. Required implementation work

### A. Repository and architecture audit
- Read README, all root public pages/scripts/styles, all `api/` routes and `api/_lib/` helpers, all `admin/` routes/UI/auth helpers, database migrations, tests, GitHub workflows, and Vercel configuration.
- Review all open PRs and branches relevant to intake, uploads, retention, admin security, and gateway health.
- Identify duplicate, dead, or contradictory code before editing.
- Confirm which routes belong to the public project and which belong to the private admin project.
- Confirm the Vercel function count for each project remains within the 12-function limit.
- Do not remove old secrets or infrastructure merely because a code search does not find them; first prove they are unused and request owner approval for deletion.

### B. Public website — Bengali and English
Complete the existing visual design; do not redesign it without need.
- Keep Bengali as the default language and ensure the EN toggle works across every section, status, validation message, and FAQ.
- Ensure responsive behavior on narrow Android screens, tablets, and desktop.
- Check keyboard navigation, visible focus, semantic headings, labels, contrast, reduced-motion behavior, and screen-reader announcements.
- Ensure all CTA links point to real sections/routes and no dead buttons or placeholder links remain.
- Keep the non-government / non-ACC disclaimer prominent.
- Keep the public verified-report section empty unless real reports have passed the full human publication process.
- Make submission status and privacy wording truthful in both languages.
- Do not claim that the form is available until the entire intake and evidence workflow has passed acceptance tests and the owner authorizes launch.
- Do not invent a public contact email or phone number.

### C. Public report intake
Implement and test the complete user-facing form using existing backend contracts:
- Fields should collect only information necessary to assess a public-interest observation: subject/category, description, date, location, and source/context as supported by the existing API schema.
- Reporter name and contact must remain optional. Clearly explain that anonymity cannot be guaranteed.
- Provide explicit consent controls for optional contact storage and any separate publication consent. No pre-checked consent.
- Warn users not to submit national ID numbers, bank information, passwords, private addresses, medical data, threats, or another person's sensitive information.
- Use the existing Turnstile site key in the browser and validate the token server-side. Never trust client-side validation alone.
- Preserve same-origin checks, server-side hostname validation, HMAC rate limiting, trusted client-IP validation, payload size limits, schema validation, generic error responses, and fail-closed behavior.
- Do not log report bodies, personal details, tokens, or raw IP addresses.
- Add accessible loading, success, validation, retry, and unavailable states. Do not lose a report silently on network errors.
- Display a non-sensitive receipt/reference after successful submission; never expose internal IDs or private report content.
- Ensure duplicate/replayed submissions cannot bypass rate limits or create inconsistent records.
- Do not expose private reports through public GET endpoints.

### D. Evidence upload
Only expose upload controls after the report has been safely created and the API returns a valid short-lived report-bound upload capability.
- Match the backend's allowed file types, content signatures, and 10 MiB limit. Do not trust filename or browser MIME alone.
- Show per-file progress and clear outcomes without exposing storage keys or capability tokens.
- Preserve the maximum three uploads per capability and 15-minute expiry.
- Upload only through the existing same-origin proxy. Never expose the R2 Worker bearer secret or direct public bucket URLs.
- Quarantine first; Bouncer scan second; promote only after explicit clean verdict plus exact size/hash match.
- Suspicious, malicious, unknown, timeout, quota, provider, gateway, or database failures must not be promoted or downloadable.
- Ensure failed metadata writes trigger safe cleanup, and uncertain gateway outcomes do not release quota in a way that permits abuse.
- Provide an accessible explanation that upload processing may take time and that unsupported files are rejected.
- Ensure users can understand whether each file is pending, clean, rejected, or failed without exposing internal scanner details.

### E. Private admin application
- Preserve mandatory SSO/authentication and secure session handling.
- Verify authorization server-side on every API route. UI hiding is not authorization.
- Confirm session expiry, logout, CSRF/origin controls, cookie flags, no-store headers, and admin access revocation behavior.
- Provide usable report queue, case detail, filters/search, status changes, notes, evidence status, audit history, and review workflow based on existing schema.
- Show evidence download only for clean files and only to authorized admins. Re-check status and authorization on the server for every download.
- Rescan and early deletion must require authorization, safe concurrency controls, explicit confirmation, and a reason where the current contract requires one.
- Do not expose raw database errors, scanner secrets, private storage URLs, upload capabilities, or reporter contact details to unauthorized roles.
- Verification results must be visibly labeled as automated review suggestions, never conclusions. Show evidence/source context and require human disposition.
- Record meaningful administrative actions in the existing audit trail.
- Ensure no public route can access admin records or admin database credentials.

### F. Database and migrations
- Inspect the live schema/migration history using read-only checks first.
- Keep migration files ordered, repeatable where possible, and compatible with current production data.
- Preserve RLS on private tables and least-privilege grants between runtime and admin roles.
- Do not grant browser/client roles direct access to private tables.
- Use transactions/atomic SQL for multi-row state transitions, upload reservation, audit writes, and cleanup where required.
- Add indexes and constraints only when justified by query plans and tests.
- Never run a production migration from this task. Prepare and test migrations on a disposable Neon branch or local test database; document the exact migration command and rollback/recovery approach for owner approval.
- Never delete production records as part of tests.

### G. Retention, privacy, and operational controls
- Preserve the 90-day evidence retention policy, bounded batches, retries, and object-first deletion ordering.
- Verify quarantine and clean evidence cleanup, orphan handling, audit events, and early deletion.
- Do not manually invoke the production retention endpoint or create a second Cloudflare cron.
- Verify the scheduled Vercel retention workflow through safe logs/status where available; do not force a production cleanup.
- Confirm privacy policy accurately explains optional data, storage, Bouncer processing, retention, administrator access, publication, corrections, and limitations.
- Ensure no raw IPs, credentials, report bodies, or sensitive file content appear in logs.
- Provide an operational incident checklist for scanner outages, gateway outages, database outages, suspected exposure, deletion requests, and account revocation.

### H. Verification engine and source handling
- Keep all machine-generated findings review-only.
- No live OCR provider, source crawling, arbitrary URL fetch, or external AI API without explicit approval.
- Validate all uploaded media through trusted adapters; do not execute user files.
- Do not persist raw OCR text unless separately approved. Existing hash/count-only design should be preserved.
- Enforce strict limits, deterministic ordering, timeouts, and safe error handling.
- Ensure admins can mark a finding as reviewed/irrelevant/needs-follow-up using auditable human actions, without converting it into an automatic verdict.
- Test duplicate evidence, similar reports, malformed metadata, partial processing failures, concurrent runs, stale-run recovery, and authorization boundaries.

## 5. Mandatory automated and manual tests

Run all existing tests first and preserve the current test runner conventions. Add tests for missing coverage. At minimum test:

**Public and intake**
- Bengali/English toggle and all status messages.
- Required/optional field validation and consent behavior.
- Turnstile missing, invalid, wrong-host, timeout, and provider failure.
- Wrong origin, wrong method, malformed JSON, oversized payload, invalid date/location, and rate-limit exhaustion.
- Database unavailable and rate-limit persistence failure.
- Successful synthetic report submission in an isolated test environment.
- No public access to private reports or contact details.

**Evidence**
- Allowed and disallowed file signatures, spoofed MIME, oversized/chunked body, malformed filename.
- Missing/expired/revoked/exhausted upload capability.
- R2 upload timeout, malformed gateway response, wrong object key, metadata insert failure.
- Bouncer clean with matching size/hash; clean with mismatch; suspicious; malicious; unknown; timeout; quota exhaustion; provider outage.
- Promotion failure, deletion failure, and uncertain network outcome.
- Confirm only clean evidence can be downloaded by an authorized admin.

**Admin and database**
- Unauthenticated and unauthorized API access.
- Session expiry, origin/CSRF failure, and access revocation.
- Admin report review, audit event creation, evidence download, rescan, early deletion, and concurrent claims.
- RLS/grants: runtime cannot read admin-only verification tables; admin-only operations cannot be called by runtime/public role.
- Migration test on a disposable database branch.
- Retention helper tests without invoking production cleanup.

**Verification and quality**
- Deterministic findings, stable ordering, partial failure, concurrent runs, stale-run recovery, human-review-only output.
- `node --check` on changed JS files.
- Full repository test suite and all GitHub Actions workflows relevant to the changed files.
- Dependency/security audit using existing repository tooling.
- Confirm no secrets, personal data, real case data, or generated fake reports were committed.

Use synthetic fixtures only. Do not submit a real person's information or a real allegation. Do not upload a real confidential document.

## 6. End-to-end acceptance criteria

The application is not complete until all applicable checks pass in a controlled, non-public test environment:

1. A visitor can complete the Bengali and English report form with valid Turnstile verification.
2. The API creates exactly one private report, records the required audit event, applies rate limits, and returns a safe receipt.
3. Optional reporter contact is stored only when the user explicitly consents.
4. The report response issues a valid short-lived capability only when the upload gate and all required server configuration are valid.
5. A harmless synthetic file uploads through the same-origin proxy into private quarantine.
6. Bouncer returns explicit clean and matching size/hash; only then is the object promoted to the clean evidence namespace.
7. A suspicious or failed scan remains private and unavailable to download.
8. An authenticated admin can review the synthetic report, view audit history, and download only clean evidence.
9. Unauthorized users cannot access reports, evidence, private metadata, or admin APIs.
10. Deletion and retention behavior is proven in an isolated test environment; no production records or objects are deleted.
11. The public verified-report page remains empty unless an explicit human publication workflow has approved a real, independently verified report.
12. Mobile, accessibility, Bengali/English, and privacy wording checks pass.
13. All tests and CI workflows pass; Vercel function count stays within quota.
14. Production configuration and gateway health are documented without revealing secret values.

If a production-only check cannot be safely completed without owner approval, mark it **BLOCKED — OWNER ACTION REQUIRED**. Do not simulate success.

## 7. Execution process and delivery

1. Start by reporting the current branch, open PRs, test commands, route inventory, and concrete blockers.
2. Inspect each relevant module once; then make consolidated changes in logical batches.
3. Work on a new feature branch. Do not commit directly to `main`.
4. Reuse existing code and dependencies. Add a dependency only when necessary and justify it.
5. After each batch, run focused tests and fix failures before continuing.
6. Run the full test suite and security checks at the end.
7. Update README and privacy copy to reflect the real implementation and actual launch state.
8. Create one or more focused PRs with summaries, test evidence, migration notes, and any owner-only actions.
9. Do not merge PRs or deploy. Do not change production flags or secrets.
10. Finish with a concise status report using these exact categories:
   - **Completed**
   - **Tests passed**
   - **Tests failed**
   - **Blocked — owner action required**
   - **PR links**
   - **Production changes NOT performed**

### Definition of done

“Done” means working source code, passing tests, reviewed security boundaries, documented operations, and successful controlled end-to-end acceptance evidence. A plan, mockup, READY deployment, enabled feature flag, or passing unit tests alone is not completion.
