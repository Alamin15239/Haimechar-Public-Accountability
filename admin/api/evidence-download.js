const { neon } = require("@neondatabase/serverless");
const crypto = require("crypto");
const { requireAdmin, config, originAllowed } = require("./_lib/auth");
const { validateGatewayUrl, parseEvidenceStorageKey } = require("./_lib/evidence-object-deletion");

const MAX_BYTES = 10 * 1024 * 1024;

async function readVerifiedBody(body, expectedSize, expectedHash) {
  if (!body || typeof expectedHash !== "string" || !/^[a-f0-9]{64}$/i.test(expectedHash)) {
    throw new Error("Evidence integrity metadata is invalid");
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
      if (total > expectedSize || total > MAX_BYTES) {
        await reader.cancel().catch(() => {});
        throw new Error("Evidence download exceeded its verified size");
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }
  if (total !== expectedSize) throw new Error("Evidence download size did not match");
  const bytes = Buffer.concat(chunks, total);
  const digest = crypto.createHash("sha256").update(bytes).digest("hex");
  if (digest !== expectedHash.toLowerCase()) throw new Error("Evidence download hash did not match");
  return bytes;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp"
]);

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Download-Options", "noopen");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (!config()) return res.status(503).json({ error: "Administrator access is not configured" });
  const actor = await requireAdmin(req, res);
  if (!actor) return;
  if (req.headers.origin && !originAllowed(req)) {
    return res.status(403).json({ error: "Origin not allowed" });
  }

  const id = String(req.query?.id || "");
  if (!UUID.test(id)) {
    return res.status(400).json({ error: "Invalid evidence reference" });
  }

  const gatewayUrl = validateGatewayUrl(process.env.R2_UPLOAD_GATEWAY_URL);
  const gatewaySecret = process.env.R2_UPLOAD_GATEWAY_SECRET;
  if (!gatewayUrl || typeof gatewaySecret !== "string" || gatewaySecret.length < 32) {
    return res.status(503).json({ error: "Private evidence access is not configured" });
  }

  let upstream;
  try {
    const sql = neon(process.env.ADMIN_DATABASE_URL);
    const rows = await sql`
      SELECT id, report_id, storage_key, original_filename, content_type, size_bytes, sha256_hex
      FROM public.evidence_files
      WHERE id = ${id} AND scan_status = 'clean'
      LIMIT 1
    `;
    if (!rows || rows.length !== 1) return res.status(404).json({ error: "Clean evidence was not found" });

    const evidence = rows[0];
    if (parseEvidenceStorageKey(evidence.storage_key)?.namespace !== "evidence") {
      return res.status(404).json({ error: "Evidence is not available for download" });
    }

    const size = Number(evidence.size_bytes);
    const contentType = String(evidence.content_type || "").toLowerCase();
    if (!Number.isSafeInteger(size) || size < 1 || size > MAX_BYTES
        || !ALLOWED_TYPES.has(contentType)) {
      return res.status(415).json({ error: "Evidence metadata is invalid" });
    }

    upstream = await fetch(gatewayUrl + "/download", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + gatewaySecret,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ objectKey: evidence.storage_key }),
      signal: AbortSignal.timeout(60000),
      cache: "no-store",
      redirect: "error"
    });

    if (upstream.status === 404) {
      if (upstream.body) await upstream.body.cancel().catch(() => {});
      return res.status(404).json({ error: "Evidence is no longer available" });
    }
    if (!upstream.ok || !upstream.body) {
      if (upstream.body) await upstream.body.cancel().catch(() => {});
      console.error("Private evidence gateway returned status", upstream.status);
      return res.status(503).json({ error: "Evidence download is temporarily unavailable" });
    }

    const upstreamType = String(upstream.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const upstreamSize = Number(upstream.headers.get("content-length") || 0);
    if (upstreamType !== contentType || upstreamSize !== size) {
      await upstream.body.cancel().catch(() => {});
      return res.status(502).json({ error: "Evidence integrity metadata did not match" });
    }

    const verifiedBytes = await readVerifiedBody(upstream.body, size, evidence.sha256_hex);

    // Audit the authorized request before any evidence bytes are released.
    await sql`
      INSERT INTO public.report_events (report_id, actor_id, event_type, note)
      VALUES (
        ${evidence.report_id},
        ${actor.email},
        'evidence_download_authorized',
        'Administrator requested a clean evidence download through the private gateway.'
      )
    `;

    const rawName = String(evidence.original_filename || "evidence-" + id);
    const filename = rawName
      .replace(/[\r\n"]/g, "_")
      .replace(/[^A-Za-z0-9._-]/g, "_")
      .slice(0, 120) || "evidence-" + id;

    res.writeHead(200, {
      "Content-Type": contentType,
      "Content-Length": String(size),
      "Content-Disposition": 'attachment; filename="' + filename + '"',
      "Cache-Control": "private, no-store, max-age=0",
      "Pragma": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "X-Download-Options": "noopen",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'"
    });

    res.end(verifiedBytes);
  } catch (error) {
    if (upstream?.body && !res.headersSent) {
      try { await upstream.body.cancel(); } catch {}
    }
    console.error("Admin evidence download failed:", error?.message || "unknown error");
    if (!res.headersSent) return res.status(503).json({ error: "Evidence download is temporarily unavailable" });
    res.destroy(error);
  }
};
