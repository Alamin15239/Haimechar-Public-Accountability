# Private admin Netlify migration

This is a staged, non-production migration slice. It is not ready to publish.

## Netlify site configuration

- Set the site's **Base directory** to `admin`.
- Use the committed `netlify.toml` in this directory.
- The build publishes only `dist/netlify-admin`, created from the explicit allowlist in `scripts/build-netlify-admin.js`.
- Functions are sourced from `netlify/functions`; they are not copied into the static publish directory.
- Keep Netlify team SSO required for every deploy.

## Required runtime environment variables

Configure only in the private admin site's production environment after review:

- `ADMIN_ORIGIN`: exact HTTPS origin of the private admin site.
- `ADMIN_EMAIL`: lowercase authorized administrator email.
- `ADMIN_PASSWORD_HASH`: existing salt:hex PBKDF2-HMAC-SHA512 hash (310,000 iterations, 64-byte output).
- `ADMIN_SESSION_SECRET`: random secret of at least 32 bytes.
- `ADMIN_DATABASE_URL`: dedicated least-privilege Neon administrator connection string.

Never copy the public database URL into `ADMIN_DATABASE_URL`. Do not place secrets in Git, build logs, chat, or preview environments.

## Function scope in this slice

The existing login, session, logout, private report-list, report-detail metadata, and report-review update handlers are adapted. Report detail exposes evidence metadata and audit events only; it does not expose file bytes. Review updates require an authenticated session and exact Origin match and write an audit event.

No Netlify routes are added for evidence download, evidence deletion, malware rescan, or retention cleanup. The Netlify-only UI hides those unsupported actions. Do not deploy this slice as a usable admin application until authenticated end-to-end tests pass.

## Required acceptance before release

1. Verify the site's Base directory is `admin` and the deploy publish directory is `dist/netlify-admin`.
2. Verify static output contains only `index.html`, `admin.css`, `admin.js`, and the generated `netlify-admin-mode.js` capability flag.
3. Verify Netlify SSO and the separate password gate both work.
4. Verify unauthenticated access to every private function returns 401 or a generic unavailable response.
5. Verify Origin enforcement, cookie flags, login throttling, and session expiry on the deployed origin.
6. Verify the admin DB role is least-privileged and cannot alter evidence storage objects.
7. Keep report intake and evidence uploads disabled. Do not invoke retention or perform production data writes during acceptance.
