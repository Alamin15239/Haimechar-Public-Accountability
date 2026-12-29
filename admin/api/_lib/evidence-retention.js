const RETENTION_DAYS = 90;
const BATCH_SIZE = 25;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isEvidenceStorageKey(key) {
  return typeof key === "string"
    && /^(?:quarantine|evidence)\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key);
}

function isEvidenceStorageKeyForId(key, id) {
  return UUID.test(String(id || ""))
    && (key === "quarantine/" + id || key === "evidence/" + id);
}

function isRetentionExpired(uploadedAt, now = Date.now()) {
  const uploaded = uploadedAt instanceof Date ? uploadedAt.getTime() : Date.parse(uploadedAt);
  return Number.isFinite(uploaded)
    && Number.isFinite(now)
    && uploaded <= now - RETENTION_DAYS * 24 * 60 * 60 * 1000;
}

async function deleteExpiredEvidence({ sql, gatewayUrl, gatewaySecret, actorId = "system", fetchImpl = fetch }) {
  if (typeof sql !== "function") throw new TypeError("Database client is required");
  if (typeof gatewayUrl !== "string" || !gatewayUrl.startsWith("https://")
      || typeof gatewaySecret !== "string" || gatewaySecret.length < 32) {
    throw new Error("Private evidence gateway is not configured");
  }
  if (typeof actorId !== "string" || !actorId.trim() || actorId.length > 254) {
    throw new TypeError("Valid audit actor is required");
  }

  const candidates = await sql`
    SELECT id, report_id, storage_key, uploaded_at
    FROM public.evidence_files
    WHERE uploaded_at <= now() - interval '90 days'
    ORDER BY uploaded_at ASC
    LIMIT ${BATCH_SIZE}
  `;

  const result = { examined: 0, deleted: 0, failed: 0 };
  const base = gatewayUrl.replace(/\/+$/, "");

  for (const item of candidates || []) {
    result.examined += 1;
    if (!item || !UUID.test(String(item.id || ""))
        || !UUID.test(String(item.report_id || ""))
        || !isEvidenceStorageKey(item.storage_key)
        || !isEvidenceStorageKeyForId(item.storage_key, item.id)
        || !isRetentionExpired(item.uploaded_at)) {
      result.failed += 1;
      continue;
    }

    try {
      // Promotion copies quarantine/<id> to evidence/<id>. Delete both
      // namespaces before removing metadata so no orphaned private copy remains.
      let storageConfirmed = true;
      for (const objectKey of ["quarantine/" + item.id, "evidence/" + item.id]) {
        const response = await fetchImpl(base + "/delete", {
          method: "DELETE",
          headers: {
            Authorization: "Bearer " + gatewaySecret,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ objectKey }),
          signal: AbortSignal.timeout(15000),
          cache: "no-store",
          redirect: "error"
        });
        let payload;
        try { payload = await response.json(); } catch { payload = null; }
        if (!response.ok || !payload || payload.ok !== true) {
          storageConfirmed = false;
          break;
        }
      }
      if (!storageConfirmed) {
        result.failed += 1;
        continue;
      }

      const removed = await sql`
        WITH deleted_evidence AS (
          DELETE FROM public.evidence_files
          WHERE id = ${item.id}
            AND report_id = ${item.report_id}
            AND storage_key = ${item.storage_key}
            AND uploaded_at <= now() - interval '90 days'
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
    } catch {
      result.failed += 1;
    }
  }
  return result;
}

module.exports = {
  RETENTION_DAYS,
  BATCH_SIZE,
  isEvidenceStorageKey,
  isEvidenceStorageKeyForId,
  isRetentionExpired,
  deleteExpiredEvidence
};
