"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { validateMetadata, analyzeMetadata } = require("../admin/api/_lib/metadata-analysis");

test("validates and normalizes basic metadata", () => {
  const result = validateMetadata({
    declaredMime: "IMAGE/JPEG",
    detectedMime: "image/jpeg",
    width: 1920,
    height: 1080,
    gpsPresent: false
  });
  assert.equal(result.declaredMime, "image/jpeg");
  assert.equal(result.width, 1920);
});

test("flags MIME mismatch without claiming tampering", () => {
  const result = analyzeMetadata({ declaredMime: "image/jpeg", detectedMime: "image/png" });
  assert.equal(result.findingCount, 1);
  assert.equal(result.findings[0].finding_type, "metadata_mime_mismatch");
  assert.equal(result.findings[0].reviewOnly, true);
  assert.match(result.findings[0].details, /conversion/);
});

test("flags reversed timestamps and extreme dimensions", () => {
  const result = analyzeMetadata({
    createdAt: "2026-05-02T00:00:00Z",
    modifiedAt: "2026-05-01T00:00:00Z",
    width: 32000,
    height: 1200
  });
  assert.deepEqual(
    result.findings.map(item => item.finding_type),
    ["metadata_timestamp_order", "metadata_dimensions"]
  );
});

test("reports GPS presence as a privacy observation", () => {
  const result = analyzeMetadata({ gpsPresent: true });
  assert.equal(result.findings[0].severity, "info");
  assert.match(result.findings[0].title, /Location metadata/);
});

test("rejects malformed MIME types, dimensions, timestamps, and partial dimensions", () => {
  assert.throws(() => validateMetadata({ declaredMime: "not-a-mime" }), /valid MIME/);
  assert.throws(() => validateMetadata({ width: 1920 }), /supplied together/);
  assert.throws(() => validateMetadata({ width: 0, height: 100 }), /width/);
  assert.throws(() => validateMetadata({ createdAt: "not-a-date" }), /valid date/);
  assert.throws(() => validateMetadata({ gpsPresent: "yes" }), /boolean/);
});

test("returns no findings for ordinary metadata and never emits an authenticity verdict", () => {
  const result = analyzeMetadata({
    declaredMime: "image/jpeg",
    detectedMime: "image/jpeg",
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-02T00:00:00Z",
    width: 1600,
    height: 900,
    gpsPresent: false
  });
  assert.equal(result.findingCount, 0);
  assert.equal(result.reviewOnly, true);
  assert.equal("authentic" in result, false);
  assert.equal("verdict" in result, false);
});
