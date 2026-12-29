// Public, non-secret configuration consumed by the browser. This endpoint is the
// single fail-closed switch for the public report form: the form is only
// exposed when every server-side intake requirement is configured AND the owner
// has explicitly opened the public form with REPORT_INTAKE_PUBLIC_FORM_ENABLED=true.
const { intakeConfigured, publicFormEnabled } = require("./_lib/intake-config");

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const enabled = intakeConfigured();
  const exposed = publicFormEnabled();
  return res.status(200).json({
    intakeEnabled: enabled,
    formExposed: exposed,
    turnstileSiteKey: exposed ? process.env.TURNSTILE_SITE_KEY : null
  });
};

module.exports.intakeConfigured = intakeConfigured;
module.exports.publicFormEnabled = publicFormEnabled;
