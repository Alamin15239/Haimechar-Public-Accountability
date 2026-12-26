const { neon } = require("@neondatabase/serverless");
const { reserveUploadSlot, releaseUploadSlot } = require("./_lib/upload-sessions");
const { inspectEvidence, MAX_EVIDENCE_BYTES } = require("./_lib/evidence-validation");
const { readLimitedBody } = require("./_lib/read-limited-body");
const { isEvidenceUploadEnabled } = require("./_lib/evidence-upload-config");

const PUBLIC_ORIGIN = "https://haimechar-public-accountability.vercel.app";
const GATEWAY_TIMEOUT_MS = 15000;
const SCANNER_TIMEOUT_MS = 45000;

function gatewayConfig() {
  return isEvidenceUploadEnabled(process.env);
}

function bearerToken(req) {
  const header = req.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return null;
  return header.slice(7);
}

async function gatewayRequest(path, options) {
  const base = process.env.R2_UPLOAD_GATEWAY_URL.replace(/\/+$/, "");
  return fetch(base + path, {
    ...options,
    signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS)
  });
}

async function scanEvidence(bytes) {
  const base = process.env.EVIDENCE_SCANNER_URL.replace(/\/+$/, "");
  const response = await fetch(base + "/scan", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + process.env.EVIDENCE_SCANNER_SECRET,
      "Content-Type": "application/octet-stream"
    },
    body: bytes,
    signal: AbortSignal.timeout(SCANNER_TIMEOUT_MS),
    cache: "no-store",
    redirect: "error"
  });
  let result;
  try { result = await response.json(); } catch { result = null; }
  if (!response.ok || !result || result.ok !== true
      || !["clean", "infected"].includes(result.status)) {
    throw new Error("Evidence scanner did not return a verified result");
  }
  return result.status;
}


async function promoteEvidence(objectKey, sizeBytes, contentType) {
  const response = await gatewayRequest("/promote", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + process.env.R2_UPLOAD_GATEWAY_SECRET,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ objectKey })
  });
  let result;
  try { result = await response.json(); } catch { result = null; }
  if (!response.ok || !result || result.ok !== true
      || typeof result.objectKey !== "string"
      || !/^evidence\/[0-9a-f-]{36}$/i.test(result.objectKey)
      || result.sizeBytes !== sizeBytes
      || result.contentType !== contentType) {
    throw new Error("Private evidence promotion did not return a verified result");
  }
  return result.objectKey;
}

async function deleteQuarantineEvidence(objectKey) {
  const response = await gatewayRequest("/delete", {
    method: "DELETE",
    headers: {
      Authorization: "Bearer " + process.env.R2_UPLOAD_GATEWAY_SECRET,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ objectKey })
  });
  if (!response.ok) throw new Error("Quarantine cleanup was not confirmed");
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  res.setHeader("Vary", "Origin");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (req.headers.origin !== PUBLIC_ORIGIN) {
    return res.status(403).json({ error: "Request origin not allowed" });
  }
  if (!gatewayConfig()) {
    return res.status(503).json({ error: "Evidence upload is not configured" });
  }
  const token = bearerToken(req);
  if (!token) return res.status(401).json({ error: "Upload permission required" });

  let sql;
  let reservation;
  try {
    sql = neon(process.env.DATABASE_URL);
    reservation = await reserveUploadSlot(sql, token);
    if (!reservation) return res.status(403).json({ error: "Upload permission is expired, revoked or exhausted" });
  } catch (error) {
    console.error("Evidence capability check failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "Evidence upload is temporarily unavailable" });
  }

  const contentType = req.headers["content-type"];
  if (typeof contentType !== "string") {
    await releaseUploadSlot(sql, reservation.id).catch(() => false);
    return res.status(415).json({ error: "Unsupported evidence type" });
  }
  const declaredLength = Number(req.headers["content-length"] || 0);
  if (declaredLength > MAX_EVIDENCE_BYTES) {
    await releaseUploadSlot(sql, reservation.id).catch(() => false);
    return res.status(413).json({ error: "Evidence exceeds the 10 MiB limit" });
  }

  let inspected;
  try {
    const bytes = await readLimitedBody(req, MAX_EVIDENCE_BYTES);
    inspected = inspectEvidence(bytes, contentType, req.headers["x-evidence-filename"]);
  } catch (error) {
    await releaseUploadSlot(sql, reservation.id).catch(() => false);
    const status = error instanceof RangeError ? 413 : 415;
    return res.status(status).json({ error: status === 413 ? "Evidence size is invalid" : "Evidence content is not an allowed file type" });
  }

  let uploadedObjectKey = null;
  try {
    const gatewayResponse = await gatewayRequest("/upload", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + process.env.R2_UPLOAD_GATEWAY_SECRET,
        "Content-Type": inspected.contentType,
        "Content-Length": String(inspected.sizeBytes)
      },
      body: inspected.bytes
    });

    let gatewayResult;
    try { gatewayResult = await gatewayResponse.json(); } catch { gatewayResult = null; }
    if (!gatewayResponse.ok || gatewayResponse.status !== 201
        || !gatewayResult || gatewayResult.ok !== true
        || typeof gatewayResult.objectKey !== "string"
        || !/^quarantine\/[0-9a-f-]{36}$/i.test(gatewayResult.objectKey)
        || gatewayResult.sizeBytes !== inspected.sizeBytes
        || gatewayResult.contentType !== inspected.contentType) {
      if (gatewayResponse.status >= 400 && gatewayResponse.status < 500) {
        await releaseUploadSlot(sql, reservation.id).catch(() => false);
      }
      return res.status(503).json({ error: "Evidence could not be stored securely" });
    }
    uploadedObjectKey = gatewayResult.objectKey;

    const inserted = await sql`
      WITH evidence_inserted AS (
        INSERT INTO public.evidence_files
          (report_id, storage_key, original_filename, content_type, size_bytes, sha256_hex, scan_status)
        VALUES
          (${reservation.report_id}, ${uploadedObjectKey}, ${inspected.originalFilename},
           ${inspected.contentType}, ${inspected.sizeBytes}, ${inspected.sha256Hex}, 'pending')
        RETURNING id, report_id, uploaded_at, scan_status
      ),
      event_inserted AS (
        INSERT INTO public.report_events (report_id, actor_id, event_type, note)
        SELECT report_id, 'system', 'evidence_uploaded',
          'Evidence stored in private quarantine; malware scan pending.'
        FROM evidence_inserted
        RETURNING report_id
      )
      SELECT evidence_inserted.id, evidence_inserted.uploaded_at, evidence_inserted.scan_status
      FROM evidence_inserted
      INNER JOIN event_inserted ON event_inserted.report_id = evidence_inserted.report_id
    `;
    if (!inserted || inserted.length !== 1) throw new Error("Evidence metadata was not saved");

    let scanStatus = "pending";
    try {
      const result = await scanEvidence(inspected.bytes);
      if (result === "clean") {
        const promotedObjectKey = await promoteEvidence(
          uploadedObjectKey, inspected.sizeBytes, inspected.contentType
        );
        const updated = await sql`
          WITH evidence_updated AS (
            UPDATE public.evidence_files
            SET storage_key = ${promotedObjectKey}, scan_status = 'clean', scanned_at = now()
            WHERE id = ${inserted[0].id} AND scan_status = 'pending'
            RETURNING report_id
          ),
          event_inserted AS (
            INSERT INTO public.report_events (report_id, actor_id, event_type, note)
            SELECT report_id, 'system', 'evidence_scan_clean',
              'ClamAV malware scan completed; evidence promoted to private clean storage.'
            FROM evidence_updated
            RETURNING report_id
          )
          SELECT report_id FROM event_inserted
        `;
        if (!updated || updated.length !== 1) {
          throw new Error("Clean evidence metadata could not be committed");
        }
        scanStatus = "clean";
        try {
          await deleteQuarantineEvidence(uploadedObjectKey);
        } catch (cleanupError) {
          console.error("Promoted evidence quarantine cleanup failed:", cleanupError?.message || "unknown error");
        }
      } else {
        await sql`
          WITH evidence_updated AS (
            UPDATE public.evidence_files
            SET scan_status = 'rejected', scanned_at = now()
            WHERE id = ${inserted[0].id} AND scan_status = 'pending'
            RETURNING report_id
          )
          INSERT INTO public.report_events (report_id, actor_id, event_type, note)
          SELECT report_id, 'system', 'evidence_scan_rejected',
            'ClamAV detected malware; evidence was rejected.'
          FROM evidence_updated
        `;
        scanStatus = "rejected";
        try {
          await gatewayRequest("/delete", {
            method: "DELETE",
            headers: {
              Authorization: "Bearer " + process.env.R2_UPLOAD_GATEWAY_SECRET,
              "Content-Type": "application/json"
            },
            body: JSON.stringify({ objectKey: uploadedObjectKey })
          });
        } catch (cleanupError) {
          console.error("Rejected evidence cleanup failed:", cleanupError?.message || "unknown error");
        }
      }
    } catch (scanError) {
      // Fail closed: the evidence remains private and pending until a verified scan can complete.
      console.error("Evidence scan deferred:", scanError?.message || "unknown error");
    }

    return res.status(201).json({
      accepted: true,
      evidenceId: inserted[0].id,
      uploadedAt: inserted[0].uploaded_at,
      scanStatus
    });
  } catch (error) {
    console.error("Evidence upload failed:", error?.message || "unknown error");
    if (uploadedObjectKey) {
      try {
        const cleanup = await gatewayRequest("/delete", {
          method: "DELETE",
          headers: {
            Authorization: "Bearer " + process.env.R2_UPLOAD_GATEWAY_SECRET,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ objectKey: uploadedObjectKey })
        });
        if (cleanup.ok) await releaseUploadSlot(sql, reservation.id).catch(() => false);
      } catch (cleanupError) {
        console.error("Evidence quarantine cleanup failed:", cleanupError?.message || "unknown error");
      }
    } else {
      // A network failure can have an unknown outcome; retain the reservation to prevent quota bypass.
    }
    return res.status(503).json({ error: "Evidence upload could not be completed" });
  }
};

module.exports.config = { api: { bodyParser: false } };
