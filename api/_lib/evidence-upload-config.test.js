"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { isEvidenceUploadEnabled } = require("./evidence-upload-config");

const valid = {
  EVIDENCE_UPLOAD_ENABLED: "true",
  DATABASE_URL: "postgres://runtime:secret@example.test/db",
  R2_UPLOAD_GATEWAY_URL: "https://gateway.example.test",
  R2_UPLOAD_GATEWAY_SECRET: "gateway-secret",
  EVIDENCE_SCANNER_URL: "https://scanner.example.test",
  EVIDENCE_SCANNER_SECRET: "s".repeat(48)
};

test("uploads require every server-side dependency and explicit enable flag", () => {
  assert.equal(isEvidenceUploadEnabled(valid), true);
  assert.equal(isEvidenceUploadEnabled({ ...valid, EVIDENCE_UPLOAD_ENABLED: "false" }), false);
  for (const key of Object.keys(valid)) {
    const missing = { ...valid };
    delete missing[key];
    assert.equal(isEvidenceUploadEnabled(missing), false, key);
  }
});

test("scanner and gateway endpoints must be HTTPS URLs without credentials or query strings", () => {
  assert.equal(isEvidenceUploadEnabled({ ...valid, EVIDENCE_SCANNER_URL: "http://scanner.example.test" }), false);
  assert.equal(isEvidenceUploadEnabled({ ...valid, EVIDENCE_SCANNER_URL: "https://user:pass@scanner.example.test" }), false);
  assert.equal(isEvidenceUploadEnabled({ ...valid, R2_UPLOAD_GATEWAY_URL: "https://gateway.example.test/?token=x" }), false);
});

test("scanner shared secret must be at least 32 characters", () => {
  assert.equal(isEvidenceUploadEnabled({ ...valid, EVIDENCE_SCANNER_SECRET: "short" }), false);
});
