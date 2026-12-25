# Haimechar Public Accountability Portal

Bilingual, mobile-first civic-information website for Haimchar Upazila, Chandpur, Bangladesh.

## Hosting and deployment

- Vercel project: `haimechar-public-accountability`
- Production branch: `main`
- Static site files are served from the repository root.
- Vercel serverless API functions live in `api/`.

## Database

The portal uses Neon PostgreSQL 17 in the Singapore region. The database is isolated in its own Neon project: `haimechar-accountability-db`.

Schema migration: `db/migrations/001_initial_schema.sql`.

Tables and views:
- `reports`: private submissions, optional reporter contact details, consent, review and verification status.
- `evidence_files`: private object-storage references and file scan metadata. Actual evidence upload is not enabled yet.
- `report_events`: internal review/audit history.
- `public_verified_reports`: restricted view for reports explicitly consented to, verified and approved for publication.

The Vercel project has a sensitive `DATABASE_URL` environment variable for server-side functions. The connection uses the least-privilege `haimechar_runtime` role; never expose it to browser JavaScript or commit credentials.

`GET /api/health` checks database connectivity and returns only a generic connection status. It does not return credentials, table contents or personal information.

## Submission status and privacy

The public submission form remains intentionally disabled. The database foundation is provisioned, but secure intake, administrator authentication, evidence storage, moderation tools, retention/deletion workflows and a published privacy notice must be implemented and tested before accepting real reports.

Do not collect allegations or personal information until restricted administrator access, access revocation, retention and deletion procedures, abuse protection and notification controls are ready. Do not promise anonymity. Do not store raw IP addresses.

The site is an independent citizen initiative, not a government body or official Anti-Corruption Commission intake channel. It is not an emergency or law-enforcement service. For urgent or formal complaints, use the relevant official authority's own reporting channel.

No real cases, statistics, officials, partners or endorsements are included. Public reports remain empty until independently verified and approved.
