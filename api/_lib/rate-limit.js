const crypto = require("crypto");
const { isIP } = require("net");

const WINDOW_MINUTES = 60;
const MAX_SUBMISSIONS = 8;

function clientAddress(req) {
  const value = req.headers["x-real-ip"];
  if (typeof value !== "string") return null;
  const address = value.trim();
  return isIP(address) ? address : null;
}

async function consumeSubmissionSlot(sql, req, env = process.env) {
  const secret = env.RATE_LIMIT_HMAC_SECRET;
  if (typeof secret !== "string" || Buffer.byteLength(secret, "utf8") < 32) {
    throw new Error("Submission rate-limit secret is not configured");
  }

  const address = clientAddress(req);
  if (!address) throw new Error("Trusted client address is unavailable");

  // The raw address is used only in memory and is never persisted or logged.
  const digest = crypto.createHmac("sha256", secret).update(address).digest("hex");
  const rows = await sql`
    WITH expired AS (
      DELETE FROM public.report_intake_rate_limits
      WHERE last_seen_at < now() - interval '48 hours'
        AND address_digest <> ${digest}
    ),
    consumed AS (
      INSERT INTO public.report_intake_rate_limits
        (address_digest, window_started_at, request_count, last_seen_at)
      VALUES (${digest}, now(), 1, now())
      ON CONFLICT (address_digest) DO UPDATE SET
        window_started_at = CASE
          WHEN public.report_intake_rate_limits.window_started_at <= now() - interval '1 hour'
          THEN now()
          ELSE public.report_intake_rate_limits.window_started_at
        END,
        request_count = CASE
          WHEN public.report_intake_rate_limits.window_started_at <= now() - interval '1 hour'
          THEN 1
          ELSE public.report_intake_rate_limits.request_count + 1
        END,
        last_seen_at = now()
      RETURNING request_count, window_started_at
    )
    SELECT request_count, window_started_at FROM consumed
  `;

  const row = rows[0];
  return {
    allowed: Number(row.request_count) <= MAX_SUBMISSIONS,
    remaining: Math.max(0, MAX_SUBMISSIONS - Number(row.request_count)),
    resetAt: new Date(new Date(row.window_started_at).getTime() + WINDOW_MINUTES * 60 * 1000)
  };
}

module.exports = { consumeSubmissionSlot };
