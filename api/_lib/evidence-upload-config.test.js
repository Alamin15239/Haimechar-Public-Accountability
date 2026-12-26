"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { isEvidenceUploadEnabled } = require("./evidence-upload-config");

const valid = {
  EVIDENCE_UPLOAD_ENABLED: "true",
  DATABASE_URL: "postgres://runtime:secret@example.test/db",
  R2_UPLOAD_GATEWAY_URL: "https://gateway.example.test",
  R2_UPLOAD_GATEWAY_SECRET: "g".repeat(48),
  BOUNCER_API_KEY: "bnc_live_" + "k".repeat(32)
};

test("uploads require the managed Bouncer scanner, private gateway, database, and explicit enable flag", () => {
  assert.equal(isEvidenceUploadEnabled(valid), true);
  assert.equal(isEvidenceUploadEnabled({ ...valid, EVIDENCE_UPLOAD_ENABLED: "false" }), false);
  for (const key of Object.keys(valid)) {
    const missing = { ...valid };
    delete missing[key];
    assert.equal(isEvidenceUploadEnabled(missing), false, key);
  }
});

test("Bouncer key must use the live key prefix", () => {
  assert.equal(isEvidenceUploadEnabled({ ...valid, BOUNCER_API_KEY: "test_" + "k".repeat(32) }), false);
  assert.equal(isEvidenceUploadEnabled({ ...valid, BOUNCER_API_KEY: "bnc_live_short" }), false);
});

test("gateway endpoint must be HTTPS without credentials or query strings", () => {
  assert.equal(isEvidenceUploadEnabled({ ...valid, R2_UPLOAD_GATEWAY_URL: "http://gateway.example.test" }), false);
  assert.equal(isEvidenceUploadEnabled({ ...valid, R2_UPLOAD_GATEWAY_URL: "https://user:pass@gateway.example.test" }), false);
  assert.equal(isEvidenceUploadEnabled({ ...valid, R2_UPLOAD_GATEWAY_URL: "https://gateway.example.test/?token=x" }), false);
});
