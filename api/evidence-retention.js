const crypto = require("crypto");
const { isHttpsUrl } = require("./_lib/evidence-upload-config");

function constantTimeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function createEvidenceRetentionHandler(dependencies = {}) {
  const env = dependencies.env || process.env;
  const neonImpl = dependencies.neon || (connectionString =>
    require("@neondatabase/serverless").neon(connectionString));
  const cleanupImpl = dependencies.deleteQuarantineCopy || require("./_lib/evidence-quarantine-cleanup").deleteQuarantineCopy;
  const retentionImpl = dependencies.deleteExpiredEvidence || require("./_lib/evidence-retention").deleteExpiredEvidence;
  const logger = dependencies.logger || console;

  return async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store, max-age=0");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");

    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      return res.status(405).json({ error: "Method not allowed" });
    }

    const secret = env.CRON_SECRET;
    const authorization = req.headers?.authorization || "";
    if (typeof secret !== "string" || secret.length < 32
        || !constantTimeEqual(authorization, "Bearer " + secret)) {
      return res.status(401).json({ error: "Scheduled task authorization required" });
    }

    if (typeof env.DATABASE_URL !== "string" || !env.DATABASE_URL
        || !isHttpsUrl(env.R2_UPLOAD_GATEWAY_URL)
        || typeof env.R2_UPLOAD_GATEWAY_SECRET !== "string"
        || env.R2_UPLOAD_GATEWAY_SECRET.length < 32) {
      return res.status(503).json({ error: "Evidence retention is not configured" });
    }

    const startedAt = Date.now();
    try {
      const sql = neonImpl(env.DATABASE_URL);
      const gateway = {
        sql,
        gatewayUrl: env.R2_UPLOAD_GATEWAY_URL,
        gatewaySecret: env.R2_UPLOAD_GATEWAY_SECRET
      };
      let quarantineCleanup = { examined: 0, cleaned: 0, skipped: 0, failed: 0 };
      try {
        quarantineCleanup = await cleanupImpl(gateway);
      } catch (cleanupError) {
        quarantineCleanup.failed = 1;
        logger.error("Evidence quarantine cleanup task failed:", cleanupError?.message || "unknown error");
      }

      const retention = await retentionImpl(gateway);
      const failed = quarantineCleanup.failed + retention.failed;
      const summary = {
        event: "evidence_retention_completed",
        policyDays: 90,
        durationMs: Math.max(0, Date.now() - startedAt),
        quarantineCleanup,
        retention,
        failed
      };
      if (typeof logger.info === "function") {
        logger.info("Evidence retention completed", JSON.stringify(summary));
      }
      return res.status(failed ? 207 : 200).json({
        ok: failed === 0,
        policyDays: 90,
        quarantineCleanup,
        retention
      });
    } catch (error) {
      logger.error("Evidence retention task failed; inspect sanitized function diagnostics.");
      return res.status(503).json({ error: "Evidence retention task could not complete" });
    }
  };
}

const handler = createEvidenceRetentionHandler();
module.exports = handler;
module.exports.createEvidenceRetentionHandler = createEvidenceRetentionHandler;
