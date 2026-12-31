const { validateGatewayUrl } = require("./evidence-object-deletion");

const RETENTION_DAYS = 90;
const BATCH_SIZE = 25;

const CONCURRENCY = 5;
async function processWithConcurrency(items, worker) {
  for (let index = 0; index < items.length; index += CONCURRENCY) {
    await Promise.all(items.slice(index, index + CONCURRENCY).map(worker));
  }
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isEvidenceStorageKey(key) {
  return typeof key === "string"
    && /^(?:quarantine|evidence)\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key);
}

// The object UUID in storage_key is gateway-generated and differs from the
// evidence_files row id; derive it from the key itself.
function evidenceObjectId(key) {
  const match = /^(?:quarantine|evidence)\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i
    .exec(typeof key === "string" ? key : "");
  return match ? match[1].toLowerCase() : null;
}

function isRetentionExpired(uploadedAt, now = Date.now()) {
  const uploaded = uploadedAt instanceof Date ? uploadedAt.getTime() : Date.parse(uploadedAt);
  return Number.isFinite(uploaded)
    && Number.isFinite(now)
    && uploaded <= now - RETENTION_DAYS * 24 * 60 * 60 * 1000;
}

async function deleteStorageObject(base, objectKey, gatewaySecret, fetchImpl) {
  const response = await fetchImpl(base + "/delete", {
    method: "DELETE",
    headers: {
      Authorization: "Bearer " + gatewaySecret,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ objectKey }),
    signal: AbortSignal.timeout(10000),
    cache: "no-store",
    redirect: "error"
  });
  let payload;
  try { payload = await response.json(); } catch { payload = null; }
  return response.ok && payload && payload.ok === true;
}

async function deleteExpiredEvidence({ sql, gatewayUrl, gatewaySecret, actorId = "system", fetchImpl = fetch }) {
  if (typeof sql !== "function") throw new TypeError("Database client is required");
  if (!validateGatewayUrl(gatewayUrl)
      || typeof gatewaySecret !== "string" || gatewaySecret.length < 32
      || typeof actorId !== "string" || !actorId.trim() || actorId.length > 254) {
    throw new Error("Private evidence gateway is not configured");
  }

  const candidates = await sql`
    WITH eligible AS (
      SELECT evidence.id, evidence.report_id, evidence.storage_key, evidence.uploaded_at,
        attempts.last_attempt_at
      FROM public.evidence_files AS evidence
      LEFT JOIN LATERAL (
        SELECT max(event.created_at) AS last_attempt_at
        FROM public.report_events AS event
        WHERE event.report_id = evidence.report_id
          AND event.event_type = 'evidence_retention_attempt_failed'
          AND event.note = 'Retention deletion attempt failed for evidence ' || evidence.id::text || '.'
      ) AS attempts ON TRUE
      WHERE evidence.uploaded_at <= now() - interval '90 days'
        AND (evidence.scan_claimed_at IS NULL OR evidence.scan_claimed_at < now() - interval '5 minutes')
    ),
    new_candidates AS (
      SELECT id, report_id, storage_key, uploaded_at, last_attempt_at
      FROM eligible
      WHERE last_attempt_at IS NULL
      ORDER BY uploaded_at ASC, id ASC
      LIMIT ${BATCH_SIZE}
    ),
    retry_candidates AS (
      SELECT id, report_id, storage_key, uploaded_at, last_attempt_at
      FROM eligible
      WHERE last_attempt_at IS NOT NULL
      ORDER BY last_attempt_at ASC, uploaded_at ASC, id ASC
      LIMIT 12
    )
    SELECT id, report_id, storage_key, uploaded_at
    FROM (
      SELECT id, report_id, storage_key, uploaded_at, last_attempt_at, 0 AS priority
      FROM retry_candidates
      UNION ALL
      SELECT id, report_id, storage_key, uploaded_at, last_attempt_at, 1 AS priority
      FROM new_candidates
    ) AS scheduled
    ORDER BY priority ASC, last_attempt_at ASC NULLS FIRST, uploaded_at ASC, id ASC
    LIMIT ${BATCH_SIZE}
  `;

  const result = { examined: 0, deleted: 0, failed: 0 };
  const base = validateGatewayUrl(gatewayUrl);
  const recordFailure = async item => {
    if (!item || !UUID.test(String(item.id || "")) || !UUID.test(String(item.report_id || ""))) return;
    try {
      await sql`
        INSERT INTO public.report_events (report_id, actor_id, event_type, note)
        SELECT evidence.report_id, ${actorId}, 'evidence_retention_attempt_failed',
          'Retention deletion attempt failed for evidence ' || evidence.id::text || '.'
        FROM public.evidence_files AS evidence
        WHERE evidence.id = ${item.id} AND evidence.report_id = ${item.report_id}
      `;
    } catch { /* best effort; the next pass still retries if the audit store is unavailable */ }
  };


  await processWithConcurrency(candidates || [], async item => {
    result.examined += 1;
    if (!item || !UUID.test(String(item.id || ""))
        || !UUID.test(String(item.report_id || ""))
        || !evidenceObjectId(item.storage_key)
        || !isRetentionExpired(item.uploaded_at)) {
      await recordFailure(item);
      result.failed += 1;
      return;
    }

    let claimToken;
    try {
      // Reserve the row before touching storage so retention cannot race a rescan.
      const claims = await sql`
        UPDATE public.evidence_files
        SET scan_claim_token = gen_random_uuid(), scan_claimed_at = now()
        WHERE id = ${item.id}
          AND report_id = ${item.report_id}
          AND storage_key = ${item.storage_key}
          AND uploaded_at <= now() - interval '90 days'
          AND (scan_claimed_at IS NULL OR scan_claimed_at < now() - interval '5 minutes')
        RETURNING scan_claim_token
      `;
      if (!claims || claims.length !== 1) return;
      claimToken = claims[0].scan_claim_token;

      // Promotion copies quarantine/{objectId} to evidence/{objectId}. Delete
      // both namespaces so a partial promotion cannot leave an untracked object.
      const objectId = evidenceObjectId(item.storage_key);
      const keys = ["quarantine/" + objectId, "evidence/" + objectId];
      let storageConfirmed = true;
      for (const key of keys) {
        if (!await deleteStorageObject(base, key, gatewaySecret, fetchImpl)) {
          storageConfirmed = false;
          break;
        }
      }
      if (!storageConfirmed) {
        await sql`
          UPDATE public.evidence_files
          SET scan_claim_token = NULL, scan_claimed_at = NULL
          WHERE id = ${item.id} AND scan_claim_token = ${claimToken}
        `;
        await recordFailure(item);
        result.failed += 1;
        return;
      }

      // Do not remove metadata or its audit trail until both private objects
      // have been confirmed deleted. Missing objects are idempotent success.
      const removed = await sql`
        WITH deleted_evidence AS (
          DELETE FROM public.evidence_files
          WHERE id = ${item.id}
            AND report_id = ${item.report_id}
            AND storage_key = ${item.storage_key}
            AND uploaded_at <= now() - interval '90 days'
            AND scan_claim_token = ${claimToken}
          RETURNING report_id
        ),
        audit_event AS (
          INSERT INTO public.report_events (report_id, actor_id, event_type, note)
          SELECT report_id, ${actorId}, 'evidence_retention_deleted',
            'Evidence objects and metadata deleted under the 90-day retention schedule.'
          FROM deleted_evidence
          RETURNING report_id
        )
        SELECT report_id FROM audit_event
      `;
      if (removed && removed.length === 1) result.deleted += 1;
      else {
        await sql`
          UPDATE public.evidence_files
          SET scan_claim_token = NULL, scan_claimed_at = NULL
          WHERE id = ${item.id} AND scan_claim_token = ${claimToken}
        `;
        await recordFailure(item);
        result.failed += 1;
      }
    } catch {
      if (claimToken) {
        try {
          await sql`
            UPDATE public.evidence_files
            SET scan_claim_token = NULL, scan_claimed_at = NULL
            WHERE id = ${item.id} AND scan_claim_token = ${claimToken}
          `;
        } catch { /* stale claims expire and can be retried */ }
      }
      await recordFailure(item);
      result.failed += 1;
    }
  });
  return result;
}

module.exports = {
  RETENTION_DAYS,
  BATCH_SIZE,
  CONCURRENCY,
  isEvidenceStorageKey,
  evidenceObjectId,
  isRetentionExpired,
  deleteExpiredEvidence
};
