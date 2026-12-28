const { neon } = require("@neondatabase/serverless");
const { deleteExpiredEvidence } = require("./_lib/evidence-retention");
const { deleteQuarantineCopy } = require("./_lib/evidence-quarantine-cleanup");

function constantTimeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return require("crypto").timingSafeEqual(a, b);
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const secret = process.env.CRON_SECRET;
  const authorization = req.headers.authorization || "";
  if (typeof secret !== "string" || secret.length < 32
      || !constantTimeEqual(authorization, "Bearer " + secret)) {
    return res.status(401).json({ error: "Scheduled task authorization required" });
  }

  if (!process.env.DATABASE_URL
      || typeof process.env.R2_UPLOAD_GATEWAY_URL !== "string"
      || !process.env.R2_UPLOAD_GATEWAY_URL.startsWith("https://")
      || typeof process.env.R2_UPLOAD_GATEWAY_SECRET !== "string"
      || process.env.R2_UPLOAD_GATEWAY_SECRET.length < 32) {
    return res.status(503).json({ error: "Evidence retention is not configured" });
  }

  try {
    const sql = neon(process.env.DATABASE_URL);
    const gateway = {
      sql,
      gatewayUrl: process.env.R2_UPLOAD_GATEWAY_URL,
      gatewaySecret: process.env.R2_UPLOAD_GATEWAY_SECRET
    };
    let quarantineCleanup = { examined: 0, cleaned: 0, skipped: 0, failed: 0 };
    try {
      quarantineCleanup = await deleteQuarantineCopy(gateway);
    } catch (cleanupError) {
      quarantineCleanup.failed = 1;
      console.error("Evidence quarantine cleanup task failed:", cleanupError?.message || "unknown error");
    }

    const retention = await deleteExpiredEvidence(gateway);
    const failed = quarantineCleanup.failed + retention.failed;
    return res.status(failed ? 207 : 200).json({
      ok: failed === 0,
      policyDays: 90,
      quarantineCleanup,
      retention
    });
  } catch (error) {
    console.error("Evidence retention task failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "Evidence retention task could not complete" });
  }
};
