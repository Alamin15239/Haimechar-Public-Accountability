"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { equalSecret, MAX_BYTES } = require("./server");

test("secret comparison accepts equal secrets only", () => {
  assert.equal(equalSecret("secret-value", "secret-value"), true);
  assert.equal(equalSecret("secret-value", "different"), false);
  assert.equal(equalSecret("", "secret-value"), false);
  assert.equal(equalSecret("secret-value", undefined), false);
});

test("scanner byte limit remains 10 MiB", () => {
  assert.equal(MAX_BYTES, 10 * 1024 * 1024);
});

test("secret comparison handles UTF-8 byte lengths", () => {
  assert.equal(equalSecret("🔐scanner", "🔐scanner"), true);
  assert.equal(equalSecret("🔐scanner", "🔒scanner"), false);
});

test("secret comparison rejects non-string inputs", () => {
  assert.equal(equalSecret(null, "secret-value"), false);
  assert.equal(equalSecret("secret-value", 42), false);
});
