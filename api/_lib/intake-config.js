// Shared fail-closed configuration checks for public report intake.
// Every required server-side setting must be present before intake or the
// public form is considered available. No secret values are ever returned.

function intakeConfigured(env = process.env) {
  return Boolean(env)
    && env.REPORT_INTAKE_ENABLED === "true"
    && typeof env.DATABASE_URL === "string" && env.DATABASE_URL.length > 0
    && Boolean(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY)
    && typeof env.RATE_LIMIT_HMAC_SECRET === "string"
    && Buffer.byteLength(env.RATE_LIMIT_HMAC_SECRET, "utf8") >= 32;
}

// The browser-visible form additionally requires an explicit owner launch
// decision, separate from the API gate, so the server workflow can be validated
// privately before the public is invited to submit anything.
function publicFormEnabled(env = process.env) {
  return intakeConfigured(env) && env.REPORT_INTAKE_PUBLIC_FORM_ENABLED === "true";
}

module.exports = { intakeConfigured, publicFormEnabled };
