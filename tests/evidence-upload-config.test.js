const test = require("node:test");
const assert = require("node:assert/strict");
const { isEvidenceUploadEnabled } = require("../api/_lib/evidence-upload-config");

const configured = {
  EVIDENCE_UPLOAD_ENABLED: "true",
  DATABASE_URL: "postgres://configured",
  R2_UPLOAD_GATEWAY_URL: "https://gateway.example",
  R2_UPLOAD_GATEWAY_SECRET: "secret-value",
  EVIDENCE_SCANNER_URL: "https://scanner.example",
  EVIDENCE_SCANNER_SECRET: "scanner-secret-value-that-is-long-enough-0123456789"
};

test("upload feature is disabled unless the exact explicit flag is true", () => {
  assert.equal(isEvidenceUploadEnabled({ ...configured, EVIDENCE_UPLOAD_ENABLED: "false" }), false);
  assert.equal(isEvidenceUploadEnabled({ ...configured, EVIDENCE_UPLOAD_ENABLED: "TRUE" }), false);
  assert.equal(isEvidenceUploadEnabled({ ...configured, EVIDENCE_UPLOAD_ENABLED: "1" }), false);
  assert.equal(isEvidenceUploadEnabled({ ...configured, EVIDENCE_UPLOAD_ENABLED: undefined }), false);
});

test("upload feature fails closed when any required server configuration is missing", () => {
  for (const key of Object.keys(configured)) {
    const env = { ...configured };
    delete env[key];
    assert.equal(isEvidenceUploadEnabled(env), false, key);
  }
  assert.equal(isEvidenceUploadEnabled(null), false);
  assert.equal(isEvidenceUploadEnabled({}), false);
});

test("upload feature is enabled only with the explicit flag and all server secrets", () => {
  assert.equal(isEvidenceUploadEnabled(configured), true);
});
