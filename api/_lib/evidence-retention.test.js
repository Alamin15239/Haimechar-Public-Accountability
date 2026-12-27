const test = require("node:test");
const assert = require("node:assert/strict");
const {
  RETENTION_DAYS,
  BATCH_SIZE,
  isEvidenceStorageKey,
  isRetentionExpired
} = require("./evidence-retention");

const NOW = Date.parse("2026-12-27T00:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

test("retention policy is fixed at 90 days with bounded batches", () => {
  assert.equal(RETENTION_DAYS, 90);
  assert.equal(BATCH_SIZE, 25);
});

test("evidence expires at or before 90 days from upload", () => {
  assert.equal(isRetentionExpired(new Date(NOW - 90 * DAY), NOW), true);
  assert.equal(isRetentionExpired(new Date(NOW - 90 * DAY + 1), NOW), false);
  assert.equal(isRetentionExpired(new Date(NOW - 91 * DAY), NOW), true);
});

test("invalid timestamps are never treated as expired", () => {
  assert.equal(isRetentionExpired("not-a-date", NOW), false);
  assert.equal(isRetentionExpired(null, NOW), false);
});

test("only UUID-backed quarantine and clean evidence keys are accepted", () => {
  const id = "6d9a8f7e-6b5c-4d3e-8f2a-1b0c9d8e7f6a";
  assert.equal(isEvidenceStorageKey("quarantine/" + id), true);
  assert.equal(isEvidenceStorageKey("evidence/" + id), true);
  assert.equal(isEvidenceStorageKey("evidence/../../secret"), false);
  assert.equal(isEvidenceStorageKey("other/" + id), false);
  assert.equal(isEvidenceStorageKey("evidence/" + id + "/extra"), false);
});
