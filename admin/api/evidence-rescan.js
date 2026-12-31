"use strict";

const crypto = require("crypto");
const { neon } = require("@neondatabase/serverless");
const { requireAdmin, config, originAllowed } = require("./_lib/auth");
const { scanWithBouncer } = require("./_lib/bouncer-scanner");
const { inspectEvidence, MAX_EVIDENCE_BYTES } = require("./_lib/evidence-validation");
const { validateGatewayUrl, parseEvidenceStorageKey } = require("./_lib/evidence-object-deletion");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STORAGE_KEY = /^quarantine\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_TYPES = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);
const GATEWAY_TIMEOUT_MS = 20000;

async function readLimitedGatewayBody(body, expectedSize) {
  if (!body || !Number.isSafeInteger(expectedSize)
      || expectedSize < 1 || expectedSize > MAX_EVIDENCE_BYTES) {
    throw new Error("Private evidence response size is invalid");
  }
  const reader = body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      total += chunk.length;
      if (total > expectedSize || total > MAX_EVIDENCE_BYTES) {
        await reader.cancel().catch(() => {});
        throw new Error("Private evidence response exceeded its verified size");
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }
  if (total !== expectedSize) throw new Error("Private evidence response size did not match metadata");
  return Buffer.concat(chunks, total);
}

function gatewayConfig() {
  return Boolean(validateGatewayUrl(process.env.R2_UPLOAD_GATEWAY_URL))
    && typeof process.env.R2_UPLOAD_GATEWAY_SECRET === "string"
    && process.env.R2_UPLOAD_GATEWAY_SECRET.length >= 32
    && typeof process.env.BOUNCER_API_KEY === "string"
    && process.env.BOUNCER_API_KEY.startsWith("bnc_live_");
}

async function gatewayRequest(path, options) {
  return fetch(process.env.R2_UPLOAD_GATEWAY_URL.replace(/\/+$/, "") + path, {
    ...options,
    signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    cache: "no-store",
    redirect: "error"
  });
}

async function deleteObject(objectKey) {
  const response = await gatewayRequest("/delete", {
    method: "DELETE",
    headers: {
      Authorization: "Bearer " + process.env.R2_UPLOAD_GATEWAY_SECRET,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ objectKey })
  });
  let payload;
  try { payload = await response.json(); } catch { payload = null; }
  if (!response.ok || !payload || payload.ok !== true) {
    throw new Error("Private object deletion was not confirmed");
  }
}

async function releaseClaim(sql, id, token) {
  await sql`
    UPDATE public.evidence_files
    SET scan_claim_token = NULL, scan_claimed_at = NULL
    WHERE id = ${id} AND scan_claim_token = ${token} AND scan_status = 'pending'
  `;
}

async function recordDeferred(sql, reportId, actorEmail) {
  await sql`
    INSERT INTO public.report_events (report_id, actor_id, event_type, note)
    VALUES (
      ${reportId}, ${actorEmail}, 'evidence_rescan_deferred',
      'Administrator rescan could not complete; evidence remains private and unavailable pending a successful integrity check and malware scan.'
    )
  `;
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (!config()) return res.status(503).json({ error: "Administrator access is not configured" });
  const actor = await requireAdmin(req, res);
  if (!actor) return;
  if (!originAllowed(req)) return res.status(403).json({ error: "Origin not allowed" });

  const body = req.body && typeof req.body === "object" ? req.body : {};
  const id = String(body.id || "");
  if (!UUID.test(id)) return res.status(400).json({ error: "A valid evidence reference is required" });
  if (!gatewayConfig()) return res.status(503).json({ error: "Secure evidence scanning is not configured" });

  let sql;
  let claimed;
  try {
    sql = neon(process.env.ADMIN_DATABASE_URL);
    const rows = await sql`
      UPDATE public.evidence_files
      SET scan_claim_token = gen_random_uuid(), scan_claimed_at = now()
      WHERE id = ${id}
        AND scan_status = 'pending'
        AND (scan_claimed_at IS NULL OR scan_claimed_at < now() - interval '5 minutes')
      RETURNING id, report_id, storage_key, original_filename, content_type, size_bytes, sha256_hex, scan_claim_token
    `;
    if (!rows || rows.length !== 1) {
      return res.status(409).json({ error: "Evidence is not pending, was not found, or is already being rescanned" });
    }
    claimed = rows[0];

    if (!STORAGE_KEY.test(String(claimed.storage_key || ""))
        || !UUID.test(String(claimed.id || ""))
        || !Number.isSafeInteger(Number(claimed.size_bytes))
        || Number(claimed.size_bytes) < 1
        || Number(claimed.size_bytes) > MAX_EVIDENCE_BYTES
        || !/^[a-f0-9]{64}$/i.test(String(claimed.sha256_hex || ""))
        || !ALLOWED_TYPES.has(String(claimed.content_type || ""))) {
      throw new Error("Stored evidence metadata failed validation");
    }

    const readResponse = await gatewayRequest("/read-quarantine", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + process.env.R2_UPLOAD_GATEWAY_SECRET,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ objectKey: claimed.storage_key })
    });
    if (!readResponse.ok) throw new Error("Private quarantine object could not be retrieved");
    const responseType = String(readResponse.headers.get("X-Evidence-Content-Type") || "");
    const responseSize = Number(readResponse.headers.get("X-Evidence-Size") || 0);
    if (responseSize !== Number(claimed.size_bytes) || responseType !== claimed.content_type) {
      if (readResponse.body) await readResponse.body.cancel().catch(() => {});
      throw new Error("Stored evidence size or content type did not match its metadata");
    }
    const bytes = await readLimitedGatewayBody(readResponse.body, Number(claimed.size_bytes));

    const inspected = inspectEvidence(bytes, responseType, claimed.original_filename);
    const actualHash = crypto.createHash("sha256").update(inspected.bytes).digest("hex");
    if (actualHash.toLowerCase() !== String(claimed.sha256_hex).toLowerCase()) {
      throw new Error("Stored evidence SHA-256 did not match its metadata");
    }

    const verdict = await scanWithBouncer({
      bytes: inspected.bytes,
      fileName: inspected.originalFilename,
      mimeType: inspected.contentType,
      sha256: actualHash,
      apiKey: process.env.BOUNCER_API_KEY
    });
    if (verdict !== "clean" && verdict !== "infected") {
      throw new Error("Bouncer returned an unsupported malware verdict");
    }

    if (verdict === "clean") {
      const promoteResponse = await gatewayRequest("/promote", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + process.env.R2_UPLOAD_GATEWAY_SECRET,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ objectKey: claimed.storage_key })
      });
      let promoted;
      try { promoted = await promoteResponse.json(); } catch { promoted = null; }
      const expectedKey = "evidence/" + parseEvidenceStorageKey(claimed.storage_key).objectId;
      if (!promoteResponse.ok || !promoted || promoted.ok !== true
          || promoted.objectKey !== expectedKey
          || promoted.sizeBytes !== Number(claimed.size_bytes)
          || promoted.contentType !== claimed.content_type) {
        throw new Error("Clean evidence promotion could not be verified");
      }

      const completed = await sql`
        WITH evidence_updated AS (
          UPDATE public.evidence_files
          SET storage_key = ${expectedKey}, scan_status = 'clean', scanned_at = now(),
              scan_claim_token = NULL, scan_claimed_at = NULL
          WHERE id = ${claimed.id} AND scan_status = 'pending'
            AND scan_claim_token = ${claimed.scan_claim_token}
          RETURNING report_id
        ), audit_event AS (
          INSERT INTO public.report_events (report_id, actor_id, event_type, note)
          SELECT report_id, ${actor.email}, 'evidence_rescan_clean',
            'Administrator-triggered Bouncer rescan completed with a matching SHA-256 and file size; evidence was promoted to private clean storage.'
          FROM evidence_updated
          RETURNING report_id
        )
        SELECT report_id FROM audit_event
      `;
      if (!completed || completed.length !== 1) {
        throw new Error("Clean evidence metadata and audit event were not committed");
      }
      try { await deleteObject(claimed.storage_key); }
      catch (cleanupError) {
        console.error("Rescanned evidence quarantine cleanup failed:", cleanupError?.message || "unknown error");
      }
      return res.status(200).json({ rescanned: true, scanStatus: "clean", audited: true });
    }

    const rejected = await sql`
      WITH evidence_updated AS (
        UPDATE public.evidence_files
        SET scan_status = 'rejected', scanned_at = now(),
            scan_claim_token = NULL, scan_claimed_at = NULL
        WHERE id = ${claimed.id} AND scan_status = 'pending'
          AND scan_claim_token = ${claimed.scan_claim_token}
        RETURNING report_id
      ), audit_event AS (
        INSERT INTO public.report_events (report_id, actor_id, event_type, note)
        SELECT report_id, ${actor.email}, 'evidence_rescan_rejected',
          'Administrator-triggered Bouncer rescan returned a suspicious or malicious verdict; evidence was rejected.'
        FROM evidence_updated
        RETURNING report_id
      )
      SELECT report_id FROM audit_event
    `;
    if (!rejected || rejected.length !== 1) {
      throw new Error("Rejected evidence metadata and audit event were not committed");
    }
    for (const key of [claimed.storage_key, "evidence/" + parseEvidenceStorageKey(claimed.storage_key).objectId]) {
      try { await deleteObject(key); }
      catch (cleanupError) {
        console.error("Rejected evidence object cleanup failed:", cleanupError?.message || "unknown error");
      }
    }
    return res.status(200).json({ rescanned: true, scanStatus: "rejected", audited: true });
  } catch (error) {
    console.error("Administrator evidence rescan failed:", error?.message || "unknown error");
    if (sql && claimed) {
      try {
        await releaseClaim(sql, claimed.id, claimed.scan_claim_token);
      } catch (releaseError) {
        console.error("Evidence rescan claim release failed:", releaseError?.message || "unknown error");
      }
      try {
        await recordDeferred(sql, claimed.report_id, actor.email);
      } catch (auditError) {
        console.error("Evidence rescan deferred audit failed:", auditError?.message || "unknown error");
      }
    }
    return res.status(503).json({
      error: "Evidence rescan could not be verified; the file remains unavailable until a successful scan"
    });
  }
};

module.exports.readLimitedGatewayBody = readLimitedGatewayBody;
