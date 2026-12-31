# Operations runbook — Jonosartho (জনস্বার্থ)

Audience: the repository owner and authorised operators. This document never
contains secret values. Environment variable names are listed so they can be
checked in the Vercel dashboard without being copied anywhere.

## 1. Daily posture

- Public site and API: `haimechar-public-accountability` (Vercel, 7 functions).
- Private admin: `haimechar-private-admin` (Vercel, 12 functions — at the Hobby limit; do not add functions).
- Database: Neon PostgreSQL (`haimechar-accountability-db`), roles `haimechar_runtime` (public API) and `haimechar_admin` (admin API).
- Evidence storage: private Cloudflare R2 bucket through the authenticated Worker gateway.
- Malware scanning: Bouncer v2 (the only scanner).

Health checks that reveal nothing secret:

| Check | Command | Expected |
| --- | --- | --- |
| Public homepage | `curl -sI https://haimechar-public-accountability.vercel.app/` | `200`, CSP header present |
| Public API health | `curl -s https://haimechar-public-accountability.vercel.app/api/health` | `{"ok":true}`-style generic status only |
| Public form gate | `curl -s https://haimechar-public-accountability.vercel.app/api/config` | `formExposed` reflects the launch decision |
| Gateway health | `curl -s https://haimechar-evidence-gateway.haimechar.workers.dev/health` | `ok: true`, `service: haimechar-evidence-gateway`, `storage: private-r2` |

The scheduled GitHub workflow `.github/workflows/production-health.yml` runs these public checks every six hours.

## 2. Launch checklist (owner only)

Do not announce or open the public form until every item is done and recorded.

1. Confirm migration `007_report_submission_key.sql` is already present and verify its column/index; do not rerun it blindly.
2. Confirm required code changes are merged. Production deployment still requires separate owner authorization; both Vercel projects must reach READY after an approved deployment.
3. Complete the end-to-end acceptance run (section 4) with synthetic data.
4. Only after explicit owner launch approval, set `REPORT_INTAKE_PUBLIC_FORM_ENABLED=true` in the public project's Production environment and redeploy. This is the only step that makes the form visible.
5. Re-check `/api/config` shows `formExposed: true`, then complete acceptance items 1–9 again against production with synthetic data.
6. Update the privacy notice date if wording changed.

To close the form again (incident or maintenance), unset `REPORT_INTAKE_PUBLIC_FORM_ENABLED` and redeploy. The static "submissions are not open yet" notice returns immediately and `/api/reports` keeps working or failing closed according to `REPORT_INTAKE_ENABLED`.

## 3. Migrations

Migrations are plain SQL files applied as the database owner. Never run them from an automated task or against production without explicit owner authorization.

Migration 007 was applied to production on 2026-12-29 after its disposable-branch rehearsal; verify the submission_key column and index rather than rerunning it. A read-only production catalog check on 2026-12-30 found the tables introduced by migrations 008–011. This confirms table presence only; verify functions, constraints, RLS policies, role grants and live integrations before relying on those features.

**Security finding — default privileges:** the production catalog inspection found that the haimechar_owner default privileges grant haimechar_runtime SELECT/INSERT/UPDATE/DELETE on future public tables and grant haimechar_admin SELECT on future public tables. Those defaults also resulted in grants beyond the intended migration 009 matrix on citizen tables. Migration 012_runtime_default_privilege_hardening.sql removes those defaults and resets the citizen/admin table grants to the explicit least-privilege matrix.

Migration 012 is a corrective schema change, not yet accepted for production. The existing non-production branches are not valid rehearsal targets: one contains only the citizen/email tables, while the migration-007 rehearsal branch contains the core tables but has the application tables owned by the runtime role and lacks the `haimechar_owner` role. Do not apply migration 012 to either branch or copy production data into non-production.

Provision a fresh isolated non-production branch from an empty non-production database. Seed migrations 001–011 using synthetic schema/data only, with the application tables and sequences created by `haimechar_owner`. Before applying migration 012, run these read-only preflight checks as the database owner:

```sql
-- The owner and application roles must exist with production-equivalent attributes.
SELECT rolname, rolsuper, rolcreaterole, rolcreatedb, rolbypassrls, rolcanlogin
FROM pg_roles
WHERE rolname IN ('haimechar_owner','haimechar_runtime','haimechar_admin')
ORDER BY rolname;

-- Every application table and sequence must be owned by haimechar_owner.
SELECT c.relname, pg_get_userbyid(c.relowner) AS owner_name, c.relkind
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r','S')
ORDER BY c.relkind, c.relname;

-- Inspect defaults attached specifically to the intended owner role.
SELECT defaclrole::regrole AS owner_role,
       defaclnamespace::regnamespace AS schema_name,
       defaclobjtype, defaclacl
FROM pg_default_acl
WHERE defaclrole = 'haimechar_owner'::regrole
  AND defaclnamespace = 'public'::regnamespace;
```

Expected role posture: `haimechar_owner` is non-superuser and owns the schema objects; `haimechar_runtime` and `haimechar_admin` are non-superusers with `CREATEROLE`, `CREATEDB`, and `BYPASSRLS` disabled. Runtime/admin must not be members of a role that grants those elevated attributes. Stop if any owner is missing, object ownership differs, or role flags do not match. After the preflight passes, apply migration 012 on that isolated branch and verify default ACLs, table/sequence grants, RLS policies, functions and citizen/email tests. Only after a separate owner approval may migration 012 be applied to production.

Do not run migrations 008–012 again just because their files are present. Production table presence is not proof that a migration can be safely replayed, and this runbook does not authorize a production schema change.

### Rollback and recovery

If migration 012 fails inside its transaction, PostgreSQL rolls the entire change back. Do not restore the old broad default grants as a rollback. If the application reports a privilege error after a successful rehearsal, stop the affected feature, inspect the exact role/table privilege matrix, and obtain owner approval before any corrective production SQL. Preserve existing report and evidence data.

## 4. End-to-end acceptance (synthetic data only)

Use obviously synthetic text (for example "Synthetic acceptance test — not a real allegation") and a harmless generated PNG or PDF. Never submit a real person's details or a real document.

1. Open the site in a private window; confirm the "not open yet" notice, Bengali default and the EN toggle.
2. With the form launched, submit in Bengali and again in English with a valid Turnstile check. Confirm exactly one `JS-…` receipt (older reports keep `HCP-…`) appears and no personal data is echoed back.
3. Submit with contact details but without the storage consent: the form must refuse. Repeat with consent: the details are stored.
4. Check the admin queue: the synthetic report appears once; open it and confirm the audit trail shows `report_received`.
5. Upload one valid file and one renamed text file. The renamed file must be refused before upload. The valid file should end as *Received*; if it shows *Pending*, the scanner did not return an explicit clean verdict and the file stays private (this is a failed acceptance, not a pass).
6. In the admin case view confirm the clean file offers *Download securely* and the download succeeds; a pending or rejected file offers no download.
7. Confirm `/api/public-reports` still returns an empty list: nothing is public until an admin explicitly approves publication.
8. Delete the synthetic evidence with a reason, then reject the synthetic report. Record the audit events you observed.
9. Unauthenticated checks: `curl -s -o /dev/null -w "%{http_code}" https://<admin-host>/api/reports` must be `401`; the public `/api/reports` with a wrong `Origin` must be `403`.

Record the date, commit, Vercel deployment IDs and the outcomes in the owner's change log.

## 5. Incident checklist

For every incident: note the start time, do not delete evidence, record what you changed, and tell affected people if personal data may have been exposed.

### Scanner (Bouncer) outage or quota exhaustion
Symptom: uploads return *Pending*; logs show `Evidence scan deferred`.
1. Intake stays open; nothing is promoted without an explicit clean verdict. Do not change code to bypass the scan.
2. Check the Bouncer dashboard for quota or status. Never paste the API key anywhere.
3. After recovery, use *Rescan pending file* on each affected file in the admin case view. Files that are still not clean remain unavailable.
4. If the outage lasts more than 24 hours, set `EVIDENCE_UPLOAD_ENABLED=false` and redeploy so users are not offered uploads that cannot complete.

### Evidence gateway (Cloudflare Worker / R2) outage
Symptom: uploads return *Failed*; logs show `Evidence could not be stored securely` or `Evidence upload failed`.
1. Check `/health` on the gateway. Do not edit Worker, R2 or DNS configuration without explicit authorisation.
2. Failed uploads leave the capability reservation in place on purpose (an uncertain network outcome must not free quota). The 15-minute capability simply expires.
3. After recovery the reporter can upload again within the capability window or submit again and mention the receipt reference.

### Database (Neon) outage
Symptom: `/api/health` reports a connection problem; submissions return *temporarily unavailable*; admin sign-in fails.
1. Nothing is lost on the user's side: the page keeps what they typed and offers a retry.
2. Do not switch the app to another database or credentials. Wait for Neon or investigate in the Neon console.
3. After recovery, run the health checks in section 1 and confirm the admin queue loads.

### Rate-limit storage failure
The intake route fails closed (503) when the rate-limit table cannot be written. Treat it like a database outage; never disable `RATE_LIMIT_HMAC_SECRET` to "fix" it.

### Suspected exposure of personal data, tokens or secrets
1. Immediately set `REPORT_INTAKE_ENABLED=false` and `REPORT_INTAKE_PUBLIC_FORM_ENABLED` unset, then redeploy, to stop new intake.
2. Rotate, in this order and from the Vercel/Cloudflare/Neon consoles: `R2_UPLOAD_GATEWAY_SECRET`, `BOUNCER_API_KEY`, `TURNSTILE_SECRET_KEY`, `RATE_LIMIT_HMAC_SECRET`, `ADMIN_PASSWORD_HASH` (set a new password), `ADMIN_SESSION_SECRET`, and both database role passwords. Rotating is safe: every route fails closed until the new value is in place.
3. Determine what was exposed from Vercel logs. Logs must never contain report bodies, tokens, raw addresses or secret values; if they do, treat the log retention window as part of the exposure.
4. Identify affected reports by reference code in the admin queue and record them. If evidence files are involved, delete them from the admin case view with the reason "exposure response".
5. Do not announce anything publicly until the owner has reviewed the scope.

### Deletion or correction request
1. Identify the report by receipt reference in the admin queue; verify the requester's identity through a channel you trust.
2. Evidence: use *Delete evidence…* and enter the reason. This removes the object first, then the metadata, and writes an audit event.
3. Report records and audit events have no self-service deletion. The owner must delete or amend them as the database owner with a documented reason; audit events should normally be kept.
4. Evidence is in any case deleted automatically 90 days after upload by the daily retention run.

### Administrator account revocation
1. Rotate `ADMIN_PASSWORD_HASH` (new password) and `ADMIN_SESSION_SECRET`. Changing the session secret invalidates every existing admin session at once.
2. Confirm in the Vercel dashboard that no other person holds project access.
3. Record the time of rotation; audit events created before it remain attributable to the admin email.

## 6. Retention: how to verify without forcing a cleanup

- The Vercel cron `30 2 * * *` calls `/api/evidence-retention` with `CRON_SECRET`. Never call it manually in production.
- Verify in the Vercel dashboard under the project's *Cron Jobs* / deployment logs that the daily invocation returned 200.
- Read-only check of what is eligible: `SELECT count(*) FROM public.evidence_files WHERE uploaded_at < now() - interval '90 days';` as the owner. The count should fall to zero after successful runs.
- Objects without a database row (orphans) are expired by the R2 lifecycle rules after 90 days; no manual action is needed.

## 7. What must never be done

- Never enable a second scanner, an external OCR or AI provider, or URL fetching without a separate written approval.
- Never change Cloudflare DNS, Workers, R2 bucket policy, or production secrets from an automated task.
- Never publish a report because a scanner or an automated check passed. Publication is a human decision recorded in the audit trail.
- Never store raw visitor addresses or promise anonymity.
