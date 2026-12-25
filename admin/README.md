# Haimechar Private Administration

This is a separate Vercel project rooted at `admin/`. It must remain a separate deployment and hostname.

## Required production environment variables

Set these only on the private admin Vercel project, as Sensitive variables:

- `ADMIN_ORIGIN`: exact HTTPS admin origin, e.g. the assigned `https://<project>.vercel.app` URL.
- `ADMIN_EMAIL`: one authorized administrator email (lowercase).
- `ADMIN_PASSWORD_HASH`: `<salt>:<hex-pbkdf2-hash>`, generated with PBKDF2-HMAC-SHA512 (310,000 iterations, 64-byte output). Never store plaintext.
- `ADMIN_SESSION_SECRET`: random 32+ byte secret.
- `ADMIN_DATABASE_URL`: a dedicated least-privilege Neon role/connection string. Do not reuse the public site's database credential.
- Vercel deployment protection (team SSO) is enabled as the first access gate; the application password is the second gate.
- Login attempts are throttled in Neon: eight attempts per 15 minutes for the single administrator account; old attempt fingerprints are pruned after 24 hours. The stored fingerprint is HMAC-derived, not a raw email or IP.

## Security boundary

- Private endpoints exist only in this deployment.
- Signed, two-hour, HttpOnly, Secure, SameSite=Strict session cookie.
- Exact Origin checks on state-changing requests.
- No public sign-up route.
- Private queue API requires an authenticated session and uses `ADMIN_DATABASE_URL`.
- Evidence metadata is readable only through explicitly granted columns; `storage_key` is not readable by the admin runtime role. No file download route exists yet.
- Case activity and internal reviewer notes are stored in `report_events`; those notes are not part of the public verified-reports view.
- Publication requires explicit publication consent, verified status, a neutral public summary, and an eligible case status.
- Every review update creates an audit event.
- Public site continues to read only the approved public view.

## Not yet enabled

Do not treat this project as operational until the administrator completes an authenticated end-to-end sign-in, authorization, review and publication test. Evidence-file download and upload are not enabled; only safe attachment metadata can be reviewed. Evidence objects must remain private. Evidence-file access is not enabled; evidence must remain private.
