const { isHttpsUrl } = require("./evidence-upload-config");

const BATCH_SIZE = 25;

const CONCURRENCY = 5;
async function processWithConcurrency(items, worker) {
  for (let index = 0; index < items.length; index += CONCURRENCY) {
    await Promise.all(items.slice(index, index + CONCURRENCY).map(worker));
  }
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function evidenceObjectId(key) {
  const match = /^(?:quarantine|evidence)\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i
    .exec(typeof key === "string" ? key : "");
  return match ? match[1].toLowerCase() : null;
}
const CLEANUP_EVENT = "evidence_quarantine_cleanup_succeeded";

function isCleanEvidenceRecord(item) {
  return Boolean(item)
    && UUID.test(String(item.id || ""))
    && UUID.test(String(item.report_id || ""))
    && item.scan_status === "clean"
    && evidenceObjectId(item.storage_key) !== null
    && item.storage_key.startsWith("evidence/");
}

async function deleteQuarantineCopy({ sql, gatewayUrl, gatewaySecret, fetchImpl = fetch }) {
  if (typeof sql !== "function") throw new TypeError("Database client is required");
  if (!isHttpsUrl(gatewayUrl)
      || typeof gatewaySecret !== "string" || gatewaySecret.length < 32) {
    throw new Error("Private evidence gateway is not configured");
  }

  const candidates = await sql`
    WITH eligible AS (
      SELECT evidence.id, evidence.report_id, evidence.storage_key, evidence.scan_status,
        evidence.uploaded_at, attempts.last_attempt_at
      FROM public.evidence_files AS evidence
      LEFT JOIN LATERAL (
        SELECT max(event.created_at) AS last_attempt_at
        FROM public.report_events AS event
        WHERE event.report_id = evidence.report_id
          AND event.event_type = 'evidence_quarantine_cleanup_attempt_failed'
          AND event.note = 'Quarantine cleanup attempt failed for evidence ' || evidence.id::text || '.'
      ) AS attempts ON TRUE
      WHERE evidence.scan_status = 'clean'
        AND evidence.storage_key ~ '^evidence/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND NOT EXISTS (
          SELECT 1
          FROM public.report_events AS event
          WHERE event.report_id = evidence.report_id
            AND event.event_type = ${CLEANUP_EVENT}
            AND event.note = 'Quarantine copy cleanup confirmed for evidence ' || evidence.id::text || '.'
        )
    ),
    new_candidates AS (
      SELECT id, report_id, storage_key, scan_status, uploaded_at, last_attempt_at
      FROM eligible
      WHERE last_attempt_at IS NULL
      ORDER BY uploaded_at ASC, id ASC
      LIMIT ${BATCH_SIZE}
    ),
    retry_candidates AS (
      SELECT id, report_id, storage_key, scan_status, uploaded_at, last_attempt_at
      FROM eligible
      WHERE last_attempt_at IS NOT NULL
      ORDER BY last_attempt_at ASC, uploaded_at ASC, id ASC
      LIMIT 12
    )
    SELECT id, report_id, storage_key, scan_status, uploaded_at
    FROM (
      SELECT id, report_id, storage_key, scan_status, uploaded_at, last_attempt_at, 0 AS priority
      FROM retry_candidates
      UNION ALL
      SELECT id, report_id, storage_key, scan_status, uploaded_at, last_attempt_at, 1 AS priority
      FROM new_candidates
    ) AS scheduled
    ORDER BY priority ASC, last_attempt_at ASC NULLS FIRST, uploaded_at ASC, id ASC
    LIMIT ${BATCH_SIZE}
  `;

  const result = { examined: 0, cleaned: 0, skipped: 0, failed: 0 };
  const base = gatewayUrl.replace(/\/+$/, "");
  const recordFailure = async item => {
    if (!item || !UUID.test(String(item.id || "")) || !UUID.test(String(item.report_id || ""))) return;
    try {
      await sql`
        INSERT INTO public.report_events (report_id, actor_id, event_type, note)
        SELECT evidence.report_id, 'system', 'evidence_quarantine_cleanup_attempt_failed',
          'Quarantine cleanup attempt failed for evidence ' || evidence.id::text || '.'
        FROM public.evidence_files AS evidence
        WHERE evidence.id = ${item.id}
          AND evidence.report_id = ${item.report_id}
          AND evidence.scan_status = 'clean'
      `;
    } catch { /* best effort; the next scheduled pass remains retryable */ }
  };


  await processWithConcurrency(candidates || [], async item => {
    result.examined += 1;
    if (!isCleanEvidenceRecord(item)) {
      await recordFailure(item);
      result.failed += 1;
      return;
    }

    try {
      const response = await fetchImpl(base + "/delete", {
        method: "DELETE",
        headers: {
          Authorization: "Bearer " + gatewaySecret,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ objectKey: "quarantine/" + evidenceObjectId(item.storage_key) }),
        signal: AbortSignal.timeout(10000),
        cache: "no-store",
        redirect: "error"
      });
      let payload;
      try { payload = await response.json(); } catch { payload = null; }
      if (!response.ok || !payload || payload.ok !== true) {
        await recordFailure(item);
        result.failed += 1;
        return;
      }

      // The durable audit marker removes this row from subsequent retry batches.
      // If this write fails, the next scheduled run safely repeats the idempotent R2 delete.
      const marked = await sql`
        INSERT INTO public.report_events (report_id, actor_id, event_type, note)
        SELECT evidence.report_id, 'system', ${CLEANUP_EVENT},
          'Quarantine copy cleanup confirmed for evidence ' || evidence.id::text || '.'
        FROM public.evidence_files AS evidence
        WHERE evidence.id = ${item.id}
          AND evidence.report_id = ${item.report_id}
          AND evidence.storage_key = ${item.storage_key}
          AND evidence.scan_status = 'clean'
          AND NOT EXISTS (
            SELECT 1
            FROM public.report_events AS event
            WHERE event.report_id = evidence.report_id
              AND event.event_type = ${CLEANUP_EVENT}
              AND event.note = 'Quarantine copy cleanup confirmed for evidence ' || evidence.id::text || '.'
          )
        RETURNING id
      `;
      if (marked && marked.length === 1) result.cleaned += 1;
      else result.skipped += 1;
    } catch {
      await recordFailure(item);
      result.failed += 1;
    }
  });

  return result;
}

module.exports = {
  BATCH_SIZE,
  CONCURRENCY,
  CLEANUP_EVENT,
  isCleanEvidenceRecord,
  evidenceObjectId,
  deleteQuarantineCopy
};
