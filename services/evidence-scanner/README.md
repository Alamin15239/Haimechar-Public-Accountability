# Haimechar Evidence Scanner

Private ClamAV scanning service for evidence files uploaded to the civic accountability portal.

## Runtime

This project is deployed independently on Vercel using `Dockerfile`. The container runs an HTTP server on `$PORT` (default 3000), installs ClamAV, refreshes virus signatures at startup, and refuses health checks when the signature database is older than 72 hours.

## Routes

- `GET /health`: returns healthy only when the scanner secret is configured and a recent ClamAV daily signature database is available.
- `POST /scan`: requires `Authorization: Bearer <SCANNER_SHARED_SECRET>`, accepts only `application/octet-stream`, and scans at most 10 MiB. It returns `{ "ok": true, "status": "clean" | "infected" }`.

The scanner accepts bytes from the authenticated API only. It does not accept object keys, URLs, filesystem paths, or arbitrary remote fetch requests. Each scan uses a unique mode-0600 temporary file that is removed after the scan.

## Environment

Configure `SCANNER_SHARED_SECRET` as an encrypted Vercel environment variable. Configure the same value as `EVIDENCE_SCANNER_SECRET` in the public API project. The secret must be at least 32 characters.

The container runs as a dedicated `scanner` user with read-only access to the ClamAV signature group. CI verifies that the runtime user can inspect the downloaded signature database, checks the standard 68-byte EICAR test fixture, and bounds HTTP scan-test durations.\n\nThe public API must also set `EVIDENCE_SCANNER_URL` to the deployed scanner HTTPS URL. Evidence uploads remain disabled unless the explicit upload feature flag, database, gateway credentials, scanner URL, and scanner secret are all configured.

## Failure behavior

A scanner timeout, missing signature database, unavailable scanner, or unexpected scanner response leaves evidence in private quarantine with `scan_status='pending'`. Only a verified clean result changes the database status to `clean`. An infected result changes it to `rejected` and triggers best-effort object deletion.

Do not enable public report intake or evidence uploads until the container is deployed, the scanner health check passes, and end-to-end security tests have passed.
