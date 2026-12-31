# Jonosartho Private Administration

This is a separate Vercel project rooted at admin/. It must remain a separate deployment and hostname.

## Required production environment variables

Set these only on the private admin Vercel project, as Sensitive variables:

- ADMIN_ORIGIN: exact HTTPS admin origin, e.g. the assigned https://<project>.vercel.app URL.
- ADMIN_EMAIL: one authorized administrator email (lowercase).
- ADMIN_PASSWORD_HASH: <salt>:<hex-pbkdf2-hash>, generated with PBKDF2-HMAC-SHA512 (310,000 iterations, 64-byte output). Never store plaintext.
- ADMIN_SESSION_SECRET: random 32+ byte secret.
- ADMIN_DATABASE_URL: a dedicated least-privilege Neon role/connection string. Do not reuse the public site's database credential.
- RESEND_API_KEY: a server-side Resend API key with sending permission for nexoraedge.digital.
- EMAIL_FROM: Jonosartho <noreply@nexoraedge.digital>.
- EMAIL_REPLY_TO: optional monitored reply address.
- EMAIL_CRON_SECRET: a random secret of at least 32 characters. The separate Cloudflare email-dispatch Cron Worker sends it as Authorization: Bearer <EMAIL_CRON_SECRET> to the private /api/email-dispatch route. The Cloudflare Worker must use the same value. Keep it distinct from CRON_SECRET, which remains dedicated to the public project's evidence-retention endpoint.
- Vercel deployment protection (team SSO) is enabled as the first access gate; the application password is the second gate.
- Login attempts are throttled in Neon: eight attempts per 15 minutes for the single administrator account; old attempt fingerprints are pruned after 24 hours. The stored fingerprint is HMAC-derived, not a raw email or IP.

## Security boundary

- Private endpoints exist only in this deployment.
- Signed, two-hour, HttpOnly, Secure, SameSite=Strict session cookie.
- Exact Origin checks on state-changing requests.
- No public sign-up route.
- Admin review APIs require an authenticated session and use ADMIN_DATABASE_URL.
- The Resend dispatcher exists only in this private project, requires the dedicated EMAIL_CRON_SECRET, and is invoked every minute by the separate Cloudflare Worker; each run claims at most one message to stay within the private function's 10-second execution budget. Never configure Resend credentials or ADMIN_DATABASE_URL in the public project.
- The private admin API implements authenticated evidence download, deletion and rescan routes. It reads storage keys server-side only; storage keys and evidence bytes are never returned to browser JavaScript. Downloads require a clean scan state and matching size/SHA-256 integrity checks.
- Case activity and internal reviewer notes are stored in report_events; those notes are not part of the public verified-reports view.
- Publication requires explicit publication consent, verified status, a neutral public summary, and an eligible case status.
- Every review update creates an audit event.
- Public site continues to read only the approved public view.

## Email release gate

- Citizen email verification and email-based password reset are implemented on main. The production catalog contains the email-outbox and email-token tables, but isolated Resend/browser acceptance remains outstanding. Verify the schema and grants before any migration action; do not rerun migrations 010 or 011 blindly.
- The one-minute schedule is defined in cloudflare/email-dispatch-cron/wrangler.toml, not in Vercel. The private function has a 10-second maxDuration, Neon HTTP queries time out after 1.5 seconds, and Resend requests time out after 4.5 seconds. The Worker calls the existing private dispatcher; database access and Resend delivery stay in the private admin deployment.
- The Worker also requires a Vercel Protection Bypass for Automation token, stored only as the VERCEL_PROTECTION_BYPASS Worker secret, because private admin SSO protection remains enabled.
- Keep EMAIL_CRON_SECRET, ADMIN_DATABASE_URL, and Resend credentials unconfigured until isolated acceptance passes. The dispatcher must fail closed when required configuration is absent.

## Not yet enabled

Do not treat this project as operational until the administrator completes authenticated end-to-end sign-in, authorization, review, evidence-access and publication tests. Admin download/delete/rescan route handlers are implemented, but their live Vercel + Neon + R2 + Bouncer acceptance is still outstanding. Evidence upload belongs to the public report-intake flow and remains disabled while the public intake flags are off. Evidence objects must remain private; only clean, integrity-verified files may be downloaded by an authenticated administrator.

## Simple admin (Approve / Delete) and password reset

Each case card and the case detail show two big actions: **অনুমোদন · Approve**
(guided publish: editable public summary + attestation; all publication gates
still enforced server-side, consent required) and **মুছুন · Delete** (type the
reference to confirm; evidence objects are deleted from private storage first,
then the report via `public.delete_admin_report`). Status, verification,
notes, findings and Unpublish live under **More options**. A plain review save
no longer unpublishes a published case.

Password help: **Forgot password** on the sign-in card emails a single-use
30-minute reset link to `ADMIN_EMAIL`; **Settings** (signed in) offers Change
password and sending a citizen the standard reset email. A reset/change stores
a DB hash override (`admin_credentials`) that replaces `ADMIN_PASSWORD_HASH`
until the row is removed; Vercel SSO (the first gate) still resets via Vercel.

Ship sequence: apply `db/migrations/015_admin_simple.sql` first (backup branch,
AL approval), then merge/deploy. Before 015, sign-in keeps using the env hash
and Approve works, but Delete/reset/change fail closed with plain messages.
