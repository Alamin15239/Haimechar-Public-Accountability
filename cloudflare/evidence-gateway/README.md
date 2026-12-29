# Cloudflare private evidence gateway

This Worker fronts the private R2 bucket `haimechar-private-evidence`.

## Bindings

- `EVIDENCE_BUCKET`: R2 bucket binding for `haimechar-private-evidence`.
- `UPLOAD_GATEWAY_SECRET`: secret text shared only with the Vercel API/admin server functions. Never commit its value.

## Endpoints

- `GET /health`: non-sensitive service status.
- `POST /upload`: authenticated, size/type-limited upload into `quarantine/<uuid>`, marked pending.
- `POST /promote`: authenticated copy from quarantine into `evidence/<uuid>`, marked clean. The source is retained until the caller confirms the database update.
- `POST /download`: authenticated streaming read of `evidence/<uuid>` only when R2 metadata says `scanStatus=clean`.
- `DELETE /delete`: authenticated, idempotent deletion of a quarantine object or a promoted evidence object whose R2 metadata confirms a terminal `scanStatus=clean` or `scanStatus=rejected`. Pending or unknown-status evidence cannot be deleted through this route.

The Worker behavior is covered by `node --test cloudflare/evidence-gateway/worker.test.mjs` in the evidence CI workflow.

The R2 public `r2.dev` domain must remain disabled. Public users must never receive R2 keys or direct object URLs. The admin API checks the database scan status and administrator session before proxying a download.
