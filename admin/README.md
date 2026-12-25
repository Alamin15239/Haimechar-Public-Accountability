# Haimechar Private Administration

This is a separate Vercel project rooted at `admin/`. It must remain a separate deployment and hostname.

## Required production environment variables

Set these only on the private admin Vercel project, as Sensitive variables:

- `ADMIN_ORIGIN`: exact HTTPS admin origin, e.g. the assigned `https://<project>.vercel.app` URL.
- `ADMIN_EMAIL`: one authorized administrator email (lowercase).
- `ADMIN_PASSWORD_HASH`: `<salt>:<hex-scrypt-hash>`, generated with Node's `crypto.scryptSync(password, salt, 64)`. Never store plaintext.
- `ADMIN_SESSION_SECRET`: random 32+ byte secret.
- `ADMIN_DATABASE_URL`: a dedicated least-privilege Neon role/connection string. Do not reuse the public site's database credential.
- Vercel deployment protection (team SSO) is enabled as the first access gate; the application password is the second gate.

## Security boundary

- Private endpoints exist only in this deployment.
- Signed, two-hour, HttpOnly, Secure, SameSite=Strict session cookie.
- Exact Origin checks on state-changing requests.
- No public sign-up route.
- Private queue API requires an authenticated session and uses `ADMIN_DATABASE_URL`.
- Publication requires explicit publication consent, verified status, a neutral public summary, and an eligible case status.
- Every review update creates an audit event.
- Public site continues to read only the approved public view.

## Not yet enabled

Do not treat this project as operational until a dedicated database role is provisioned with least privilege, Turnstile is configured, administrator credentials and session secret are set as sensitive environment variables, and sign-in / authorization / publication tests pass. Evidence-file access is not enabled; evidence must remain private.
