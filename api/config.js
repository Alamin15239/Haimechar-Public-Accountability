const intakeConfigured = () => process.env.REPORT_INTAKE_ENABLED === "true"
  && Boolean(process.env.TURNSTILE_SITE_KEY && process.env.TURNSTILE_SECRET_KEY)
  && typeof process.env.RATE_LIMIT_HMAC_SECRET === "string"
  && Buffer.byteLength(process.env.RATE_LIMIT_HMAC_SECRET, "utf8") >= 32;

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const enabled = intakeConfigured();
  return res.status(200).json({
    intakeEnabled: enabled,
    turnstileSiteKey: enabled ? process.env.TURNSTILE_SITE_KEY : null
  });
};
