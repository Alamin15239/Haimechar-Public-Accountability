"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const ENV_KEYS = [
  "ADMIN_EMAIL",
  "ADMIN_PASSWORD_HASH",
  "ADMIN_SESSION_SECRET",
  "ADMIN_DATABASE_URL",
  "ADMIN_ORIGIN"
];
const originalEnv = Object.fromEntries(ENV_KEYS.map(key => [key, process.env[key]]));

process.env.ADMIN_EMAIL = "admin@example.test";
process.env.ADMIN_PASSWORD_HASH = "salt:hash";
process.env.ADMIN_SESSION_SECRET = "test-session-secret-with-sufficient-entropy";
process.env.ADMIN_DATABASE_URL = "postgres://example.test/db";
process.env.ADMIN_ORIGIN = "https://admin.example.test";

const { issue, verify, cookie } = require("../admin/api/_lib/auth");

function signedPayload(data) {
  const payload = Buffer.from(JSON.stringify(data)).toString("base64url");
  const signature = crypto.createHmac("sha256", process.env.ADMIN_SESSION_SECRET)
    .update(payload)
    .digest("base64url");
  return payload + "." + signature;
}

test("issued administrator sessions verify with bounded claims", () => {
  const token = issue(process.env.ADMIN_EMAIL);
  const data = verify(token);
  assert.equal(data.email, process.env.ADMIN_EMAIL);
  assert.ok(data.exp > Date.now());
  assert.match(data.nonce, /^[0-9a-f]{32}$/);
});

test("matches the configured administrator email case-insensitively", () => {
  process.env.ADMIN_EMAIL = "Admin@Example.Test";
  try {
    assert.equal(verify(issue("admin@example.test")).email, "admin@example.test");
  } finally {
    process.env.ADMIN_EMAIL = "admin@example.test";
  }
});

test("rejects signed sessions with missing, invalid or expired claims", () => {
  const base = { email: process.env.ADMIN_EMAIL, exp: Date.now() + 60_000, nonce: "a".repeat(32) };
  for (const data of [
    { email: process.env.ADMIN_EMAIL, exp: base.exp },
    { ...base, nonce: "not-a-valid-nonce" },
    { ...base, exp: Date.now() - 1 },
    { ...base, exp: "9999999999999" },
    { ...base, email: "other@example.test" }
  ]) {
    assert.equal(verify(signedPayload(data)), null);
  }
});

test("rejects token structure ambiguity and oversized session tokens", () => {
  const token = issue(process.env.ADMIN_EMAIL);
  assert.equal(verify(token + ".extra"), null);
  assert.equal(verify("x".repeat(4097)), null);
  assert.equal(verify(""), null);
});

test("malformed percent-encoding in the admin cookie fails closed", () => {
  assert.equal(cookie({ headers: { cookie: "__Host-haimechar_admin=%E0%A4%A" } }), null);
});

test("restores environment variables after the test file", () => {
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});
