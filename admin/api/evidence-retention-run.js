const { neon } = require("@neondatabase/serverless");
const { requireAdmin, config, originAllowed } = require("./_lib/auth");
const { validateGatewayUrl } = require("./_lib/evidence-object-deletion");
const {
  BATCH_SIZE,
  deleteExpiredEvidence
} = require("./_lib/evidence-retention");

const MAX_BATCHES_PER_RUN = 10;

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (!config()) {
    return res.status(503).json({ error: "Administrator access is not configured" });
  }

  const actor = await requireAdmin(req, res);
  if (!actor) return;
  if (!originAllowed(req)) {
    return res.status(403).json({ error: "Origin not allowed" });
  }

  const gatewayUrl = process.env.R2_UPLOAD_GATEWAY_URL;
  const gatewaySecret = process.env.R2_UPLOAD_GATEWAY_SECRET;
  if (!validateGatewayUrl(gatewayUrl)
      || typeof gatewaySecret !== "string" || gatewaySecret.length < 32
      || typeof process.env.ADMIN_DATABASE_URL !== "string") {
    return res.status(503).json({ error: "Evidence retention is not configured" });
  }

  try {
    const sql = neon(process.env.ADMIN_DATABASE_URL);
    const total = { examined: 0, deleted: 0, failed: 0, batches: 0 };

    for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch += 1) {
      const result = await deleteExpiredEvidence({
        sql,
        gatewayUrl,
        gatewaySecret,
        actorId: actor.email
      });
      total.examined += result.examined;
      total.deleted += result.deleted;
      total.failed += result.failed;
      total.batches += 1;

      // Stop on a short batch, any failure, or no progress. This bounds
      // administrator-triggered work to at most 250 records per request.
      if (result.examined < BATCH_SIZE || result.failed > 0 || result.deleted === 0) {
        break;
      }
    }

    return res.status(total.failed > 0 ? 207 : 200).json({
      ok: total.failed === 0,
      policyDays: 90,
      triggeredBy: actor.email,
      maxBatches: MAX_BATCHES_PER_RUN,
      ...total
    });
  } catch (error) {
    console.error("Administrator retention run failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "Evidence retention could not complete" });
  }
};
