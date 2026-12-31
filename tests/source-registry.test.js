"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { validateVerificationSource } = require("../admin/api/_lib/source-registry");

const base = {
  name: "Chandpur Municipality",
  baseUrl: "https://www.haimchar.gov.bd/notices/",
  sourceType: "government",
  jurisdiction: "Chandpur, Chattogram"
};

test("normalizes a valid HTTPS public source and disables it by default", () => {
  assert.deepEqual(validateVerificationSource(base), {
    name: "Chandpur Municipality",
    baseUrl: "https://www.haimchar.gov.bd/notices",
    sourceType: "government",
    jurisdiction: "Chandpur, Chattogram",
    enabled: false
  });
});

test("allows explicit enablement without fetching the source", () => {
  assert.equal(validateVerificationSource({ ...base, enabled: true }).enabled, true);
});

test("rejects HTTP, credentials, nonstandard ports, and query strings", () => {
  for (const baseUrl of [
    "http://example.gov",
    "https://user:pass@example.gov",
    "https://example.gov:8443",
    "https://example.gov/notices?token=x",
    "https://example.gov/notices#latest"
  ]) {
    assert.throws(() => validateVerificationSource({ ...base, baseUrl }));
  }
});

test("rejects IP literals and local or non-public host suffixes", () => {
  for (const baseUrl of [
    "https://127.0.0.1",
    "https://[::1]",
    "https://service.local",
    "https://host.internal",
    "https://hidden.onion",
    "https://localhost"
  ]) {
    assert.throws(() => validateVerificationSource({ ...base, baseUrl }));
  }
});

test("rejects invalid source types and oversized fields", () => {
  assert.throws(() => validateVerificationSource({ ...base, sourceType: "untrusted" }), /sourceType/);
  assert.throws(() => validateVerificationSource({ ...base, name: "x" }), /source name/);
  assert.throws(() => validateVerificationSource({ ...base, jurisdiction: "x".repeat(121) }), /jurisdiction/);
});

test("rejects malformed source records", () => {
  assert.throws(() => validateVerificationSource(null), /object/);
  assert.throws(() => validateVerificationSource({ ...base, baseUrl: "not a URL" }), /valid absolute URL/);
});
