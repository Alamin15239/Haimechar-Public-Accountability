function isEvidenceUploadEnabled(env = process.env) {
  return Boolean(env
    && env.EVIDENCE_UPLOAD_ENABLED === "true"
    && typeof env.DATABASE_URL === "string" && env.DATABASE_URL.length > 0
    && typeof env.R2_UPLOAD_GATEWAY_URL === "string" && env.R2_UPLOAD_GATEWAY_URL.length > 0
    && typeof env.R2_UPLOAD_GATEWAY_SECRET === "string" && env.R2_UPLOAD_GATEWAY_SECRET.length > 0
    && typeof env.EVIDENCE_SCANNER_URL === "string" && env.EVIDENCE_SCANNER_URL.length > 0
    && typeof env.EVIDENCE_SCANNER_SECRET === "string" && env.EVIDENCE_SCANNER_SECRET.length >= 32);
}

module.exports = { isEvidenceUploadEnabled };
