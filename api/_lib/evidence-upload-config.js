function isHttpsUrl(value) {
  if (typeof value !== "string" || !value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:"
      && !parsed.username && !parsed.password
      && !parsed.search && !parsed.hash;
  } catch {
    return false;
  }
}

function isEvidenceUploadEnabled(env = process.env) {
  return Boolean(env
    && env.EVIDENCE_UPLOAD_ENABLED === "true"
    && typeof env.DATABASE_URL === "string" && env.DATABASE_URL.length > 0
    && isHttpsUrl(env.R2_UPLOAD_GATEWAY_URL)
    && typeof env.R2_UPLOAD_GATEWAY_SECRET === "string" && env.R2_UPLOAD_GATEWAY_SECRET.length > 0
    && isHttpsUrl(env.EVIDENCE_SCANNER_URL)
    && typeof env.EVIDENCE_SCANNER_SECRET === "string" && env.EVIDENCE_SCANNER_SECRET.length >= 32);
}

module.exports = { isEvidenceUploadEnabled };
