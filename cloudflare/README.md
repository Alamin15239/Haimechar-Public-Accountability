# Haimchar Cloudflare migration foundation

This is a parallel, non-production migration. It does not change DNS, Vercel projects, production data, or the existing evidence gateway. Keep Vercel available as the live service and rollback target until the Cloudflare acceptance checklist is complete.

## Layout and isolation

- `cloudflare/public`: public Workers entry point, static-asset build allowlist, and Wrangler config.
- `cloudflare/admin`: separate private-admin Worker, static-asset build allowlist, Access JWT verification, and Wrangler config.
- `cloudflare/evidence-gateway`: existing private R2 gateway; it is reused, not replaced.
- Neon PostgreSQL remains the system of record. The current `@neondatabase/serverless` driver is retained for compatibility in this first migration slice; evaluate Hyperdrive/region placement only after runtime and latency tests.
- The public static bundle is assembled from an explicit root-file allowlist. It does not copy `admin/`, API handlers, database migrations, tests, or build scripts.
- The admin static bundle is assembled from a separate allowlist. It does not copy server-side handlers or secrets.

## Build locally

From the repository root:

```sh
node cloudflare/public/build.js
node cloudflare/admin/build.js
node --test cloudflare/public/build.test.js cloudflare/admin/build.test.js
```

The output directories are `dist/cloudflare-public` and `dist/cloudflare-admin`. They are generated artifacts and must not be committed.

## Runtime configuration

The Workers use Node.js compatibility because the existing API handlers depend on Node built-ins and `process.env`. The configured compatibility date enables Cloudflare's environment-variable population behavior. Keep secret values in Worker secrets, never in TOML or Git.

### Public Worker

Set these as Worker variables/secrets only after reviewing the target environment:

- `DATABASE_URL` — least-privilege public/runtime Neon connection string (secret).
- `RATE_LIMIT_HMAC_SECRET` — random value, at least 32 bytes (secret).
- `TURNSTILE_SITE_KEY` — public site key (variable).
- `TURNSTILE_SECRET_KEY` — Turnstile secret (secret).
- `BOUNCER_API_KEY` — malware scanner key (secret; needed only when evidence uploads are later enabled).
- `R2_UPLOAD_GATEWAY_URL` — existing private evidence gateway URL (variable).
- `R2_UPLOAD_GATEWAY_SECRET` — existing gateway bearer secret (secret).
- `PUBLIC_ORIGIN` — exact public HTTPS origin used for same-origin write checks and Turnstile hostname validation.\n- `CLOUDFLARE_PUBLIC_CANONICAL_URL` — build-time HTTPS origin; when set, the public build rewrites the existing Vercel canonical/sitemap origin. Leave unset for the temporary workers.dev verification build, then set it to the approved public hostname before cutover.

The checked-in config keeps `REPORT_INTAKE_ENABLED=false` and `EVIDENCE_UPLOAD_ENABLED=false`. Do not enable either as part of this migration foundation.

### Private admin Worker

Before making this Worker available, create a Cloudflare Access self-hosted application covering its exact hostname and configure an allow policy for the authorized administrator identity. Obtain the Access application's audience tag and set:

- `CF_ACCESS_TEAM_DOMAIN` — the Access team hostname, such as `team-name.cloudflareaccess.com` (variable).
- `CF_ACCESS_AUD` — the Access application audience tag (variable).

The Worker validates the signed `Cf-Access-Jwt-Assertion` (issuer, audience, expiry, key ID, and RS256 signature) and fails closed if the Access configuration or assertion is missing/invalid. Access is an outer gate; the existing administrator email/password login and signed session cookie remain required for private API operations.

Also configure:

- `ADMIN_ORIGIN` — exact HTTPS admin origin (variable).
- `ADMIN_EMAIL` — authorized administrator email (variable).
- `ADMIN_PASSWORD_HASH` — existing salt:hex PBKDF2-HMAC-SHA512 hash (secret).
- `ADMIN_SESSION_SECRET` — random secret of at least 32 bytes (secret).
- `ADMIN_DATABASE_URL` — dedicated least-privilege Neon admin connection string (secret).
- `R2_UPLOAD_GATEWAY_URL` — existing gateway URL (variable).
- `R2_UPLOAD_GATEWAY_SECRET` — existing gateway secret (secret).
- `BOUNCER_API_KEY` — scanner key (secret; needed for rescan operations).

Do not deploy or attach a public custom domain to the admin Worker until the Access application and policy have been configured and verified. Missing Access settings intentionally return HTTP 403.

## Deployment sequence (not yet performed)

1. Build both isolated static bundles.
2. Configure Worker secrets and variables in the intended Cloudflare environment; never copy secrets into Wrangler TOML.
3. Deploy the public Worker to its temporary `workers.dev` hostname and verify static pages, security headers, health, public reports, and that report intake/upload remain disabled.
4. Configure Cloudflare Access for the admin Worker hostname before deploying the admin application. Verify that an unauthenticated request is blocked at Access and that a request without a valid Access JWT is rejected by the Worker.
5. Test the admin password/session flow, private queue, review audit, evidence metadata, clean-evidence download, rescan, and controlled deletion against a non-production test dataset. Do not use production destructive actions for acceptance.
6. Verify scheduled retention behavior in a non-production environment. Do not add a Cloudflare Cron Trigger while the Vercel retention schedule is active; two active schedules could run the same 90-day deletion policy.
7. Only after complete acceptance, explicitly approve the DNS/custom-domain cutover. Keep Vercel intact for rollback.

No Cloudflare deployment, secret mutation, custom-domain attachment, DNS change, cron activation, production data write, or public launch is performed by this PR.
