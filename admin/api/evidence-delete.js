const { neon } = require("@neondatabase/serverless");
const { requireAdmin, config, originAllowed } = require("./_lib/auth");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STORAGE_KEY = /^(?:quarantine|evidence)\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (!config()) return res.status(503).json({ error: "Administrator access is not configured" });
  const actor = requireAdmin(req, res);
  if (!actor) return;
  if (!originAllowed(req)) return res.status(403).json({ error: "Origin not allowed" });

  const body = req.body && typeof req.body === "object" ? req.body : {};
  const id = String(body.id || "");
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
  if (!UUID.test(id) || reason.length < 10) {
    return res.status(400).json({ error: "A valid evidence reference and deletion reason are required" });
  }

  const gatewayUrl = process.env.R2_UPLOAD_GATEWAY_URL;
  const gatewaySecret = process.env.R2_UPLOAD_GATEWAY_SECRET;
  if (typeof gatewayUrl !== "string" || !gatewayUrl.startsWith("https://")
      || typeof gatewaySecret !== "string" || gatewaySecret.length < 32) {
    return res.status(503).json({ error: "Private evidence deletion is not configured" });
  }

  try {
    const sql = neon(process.env.ADMIN_DATABASE_URL);
    const rows = await sql`
      SELECT id, report_id, storage_key
      FROM public.evidence_files
      WHERE id = ${id}
      LIMIT 1
    `;
    if (!rows || rows.length !== 1) return res.status(404).json({ error: "Evidence was not found" });
    const evidence = rows[0];
    if (!STORAGE_KEY.test(String(evidence.storage_key || ""))) {
      return res.status(409).json({ error: "Evidence storage reference is invalid; deletion was stopped" });
    }

    const response = await fetch(gatewayUrl.replace(/\/+$/, "") + "/delete", {
      method: "DELETE",
      headers: {
        Authorization: "Bearer " + gatewaySecret,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ objectKey: evidence.storage_key }),
      signal: AbortSignal.timeout(15000),
      cache: "no-store",
      redirect: "error"
    });
    let payload;
    try { payload = await response.json(); } catch { payload = null; }
    if (!response.ok || !payload || payload.ok !== true) {
      return res.status(503).json({ error: "Evidence object deletion was not confirmed; metadata was retained" });
    }

    const removed = await sql`
      WITH deleted_evidence AS (
        DELETE FROM public.evidence_files
        WHERE id = ${evidence.id}
          AND report_id = ${evidence.report_id}
          AND storage_key = ${evidence.storage_key}
        RETURNING report_id
      ),
      audit_event AS (
        INSERT INTO public.report_events (report_id, actor_id, event_type, note)
        SELECT report_id, ${actor.email}, 'evidence_deleted_early',
          'Evidence deleted before the 90-day retention deadline after administrator approval. Reason: ' || ${reason}
        FROM deleted_evidence
        RETURNING report_id
      )
      SELECT report_id FROM audit_event
    `;
    if (!removed || removed.length !== 1) {
      return res.status(409).json({ error: "Evidence metadata changed before deletion could be recorded" });
    }
    return res.status(200).json({ deleted: true, audited: true });
  } catch (error) {
    console.error("Admin evidence deletion failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "Evidence deletion could not be completed" });
  }
};
