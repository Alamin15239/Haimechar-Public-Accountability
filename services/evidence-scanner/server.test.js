"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { equalSecret, KEY_PATTERN, MAX_BYTES } = require("./server");

test("secret comparison accepts equal secrets only", () => {
  assert.equal(equalSecret("secret-value", "secret-value"), true);
  assert.equal(equalSecret("secret-value", "different"), false);
  assert.equal(equalSecret("", "secret-value"), false);
  assert.equal(equalSecret("secret-value", undefined), false);
});

test("only UUID quarantine object keys are accepted", () => {
  assert.equal(KEY_PATTERN.test("quarantine/123e4567-e89b-12d3-a456-426614174000"), true);
  assert.equal(KEY_PATTERN.test("../private/file"), false);
  assert.equal(KEY_PATTERN.test("reports/123e4567-e89b-12d3-a456-426614174000"), false);
});

test("scanner byte limit remains 10 MiB", () => {
  assert.equal(MAX_BYTES, 10 * 1024 * 1024);
});
