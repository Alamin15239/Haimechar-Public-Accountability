"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { equalSecret, MAX_BYTES, parseSignatureInfo } = require("./server");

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

test("signature metadata parser accepts current ClamAV output", () => {
  const now = Date.parse("26 Dec 2026 19:00 +0000");
  const output = [
    "File: daily.cvd",
    "Build time: 26 Dec 2026 18:45 +0000",
    "Version: 28222",
    "Signatures: 355842",
    "Functionality level: 90"
  ].join("\n");
  const info = parseSignatureInfo(output, "/var/lib/clamav/daily.cvd", now);
  assert.equal(info.version, 28222);
  assert.equal(info.signatures, 355842);
  assert.equal(info.ageHours, 0);
});

test("signature metadata parser supports legacy signature labels", () => {
  const now = Date.parse("26 Dec 2026 19:00 +0000");
  const output = [
    "Build time: 26 Dec 2026 18:45 +0000",
    "Version: 28222",
    "# of signatures: 355842"
  ].join("\n");
  assert.equal(parseSignatureInfo(output, "daily.cvd", now).signatures, 355842);
});

test("signature metadata parser rejects stale or implausibly future databases", () => {
  const now = Date.parse("26 Dec 2026 19:00 +0000");
  const stale = "Build time: 22 Dec 2026 18:00 +0000\nVersion: 1\nSignatures: 1";
  const future = "Build time: 26 Dec 2026 19:10 +0000\nVersion: 1\nSignatures: 1";
  assert.equal(parseSignatureInfo(stale, "daily.cvd", now), null);
  assert.equal(parseSignatureInfo(future, "daily.cvd", now), null);
});
