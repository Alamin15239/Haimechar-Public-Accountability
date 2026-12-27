"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const { MAX_EVIDENCE_BYTES, inspectEvidence } = require("./evidence-validation");

test("accepts a PDF with a matching signature and returns its SHA-256", () => {
  const bytes = Buffer.from("%PDF-1.7\nprivate test");
  const result = inspectEvidence(bytes, "application/pdf", "case.pdf");
  assert.equal(result.contentType, "application/pdf");
  assert.equal(result.sizeBytes, bytes.length);
  assert.equal(result.sha256Hex, crypto.createHash("sha256").update(bytes).digest("hex"));
  assert.equal(result.originalFilename, "case.pdf");
});

test("rejects content whose signature does not match the declared MIME type", () => {
  assert.throws(() => inspectEvidence(Buffer.from("not a PDF"), "application/pdf", "case.pdf"), /does not match/);
});

test("rejects evidence above the 10 MiB upload limit", () => {
  assert.throws(() => inspectEvidence(Buffer.alloc(MAX_EVIDENCE_BYTES + 1, 0x41), "application/pdf", "large.pdf"), /size is outside/);
});

test("sanitizes path components from the original filename", () => {
  const result = inspectEvidence(Buffer.from("%PDF-1.7"), "application/pdf", "../../private.pdf");
  assert.equal(result.originalFilename, "private.pdf");
});
