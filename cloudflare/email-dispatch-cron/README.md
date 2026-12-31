# Jonosartho email dispatch Cron Worker

This standalone Cloudflare Worker replaces the unsupported five-minute Vercel Hobby Cron. It calls the existing private admin endpoint; it does not connect to Neon or Resend directly.

## Runtime contract

- Runs every minute using a Cloudflare Cron Trigger; each invocation claims at most one message so the private function stays within its execution budget.
- Sends one GET request to /api/email-dispatch on the exact HTTPS ADMIN_ORIGIN.
- Sends the private admin project's EMAIL_CRON_SECRET as a bearer token. This is distinct from CRON_SECRET, which remains reserved for the public evidence-retention endpoint.
- Sends the Vercel Protection Bypass for Automation token in x-vercel-protection-bypass so the request can pass the private project's SSO deployment-protection gate without disabling that gate.
- Refuses origins with non-HTTPS schemes, credentials, paths, query strings, or fragments.
- Does not follow redirects, cache responses, read response bodies, or log secrets or response content.
- Treats any response other than HTTP 200 as a failed scheduled invocation.
- The private admin function remains responsible for database access, outbox claiming, Resend delivery, retries, and idempotency. Each run is bounded to one message, a 4.5-second Resend request timeout, 1.5-second database request timeouts, and a 10-second Vercel function budget.

## Configure and deploy

Run these commands from this directory after isolated email acceptance is complete:

```sh
npx wrangler secret put ADMIN_ORIGIN
npx wrangler secret put EMAIL_CRON_SECRET
npx wrangler secret put VERCEL_PROTECTION_BYPASS
npx wrangler deploy
```

For ADMIN_ORIGIN, enter the exact HTTPS origin configured as ADMIN_ORIGIN in the private admin Vercel project (for example, https://<private-admin-host>, without a path).

For EMAIL_CRON_SECRET, enter the same random value configured as the private admin Vercel project's EMAIL_CRON_SECRET. If rotating it, update both services together.

For VERCEL_PROTECTION_BYPASS, create or use a Vercel Protection Bypass for Automation token for the private admin project, then store it only as this Cloudflare Worker secret. Keep Vercel team SSO protection enabled. Never commit or paste any of these values into source control.

The Worker requires no Neon, Resend, R2, or Bouncer credentials. Keep ADMIN_DATABASE_URL and RESEND_API_KEY only in the private admin Vercel project.

## Local tests

From the repository root:

```sh
node --test cloudflare/email-dispatch-cron/tests/*.test.mjs
```

Do not deploy this Worker or enable live email dispatch until isolated end-to-end email acceptance has passed and the owner authorizes activation.
