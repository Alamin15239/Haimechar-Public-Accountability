"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const auth = require("./auth");

const KEYS = [
  "ADMIN_EMAIL",
  "ADMIN_PASSWORD_HASH",
  "ADMIN_SESSION_SECRET",
  "ADMIN_DATABASE_URL",
  "ADMIN_ORIGIN"
];

function configure(t, overrides = {}) {
  const previous = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  for (const key of KEYS) delete process.env[key];
  Object.assign(process.env, {
    ADMIN_EMAIL: "admin@example.test",
    ADMIN_PASSWORD_HASH: "test-salt:" + "0".repeat(128),
    ADMIN_SESSION_SECRET: "test-session-secret-with-at-least-32-bytes",
    ADMIN_DATABASE_URL: "postgres://example.invalid/admin",
    ADMIN_ORIGIN: "https://admin.example.test",
    ...overrides
  });
  t.after(() => {
    for (const key of KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
}

test("configuration requires every private administrator setting", (t) => {
  configure(t);
  assert.equal(auth.config(), true);
  for (const key of KEYS) {
    const value = process.env[key];
    delete process.env[key];
    assert.equal(auth.config(), false, key + " must be required");
    process.env[key] = value;
  }
});

test("session token verifies only for the configured administrator", (t) => {
  configure(t);
  const token = auth.issue("admin@example.test");
  assert.equal(auth.verify(token).email, "admin@example.test");
  assert.equal(auth.verify(token + "tampered"), null);
  process.env.ADMIN_EMAIL = "other@example.test";
  assert.equal(auth.verify(token), null);
});

test("session token expires after its two-hour lifetime", (t) => {
  configure(t);
  const issuedAt = Date.now();
  const token = auth.issue("admin@example.test");
  const originalNow = Date.now;
  Date.now = () => issuedAt + (2 * 60 * 60 * 1000) + 1;
  try {
    assert.equal(auth.verify(token), null);
  } finally {
    Date.now = originalNow;
  }
});

test("cookie parsing reads only the host-scoped session cookie", (t) => {
  configure(t);
  const token = auth.issue("admin@example.test");
  const req = {
    headers: {
      cookie: "other=value; __Host-haimechar_admin=" + encodeURIComponent(token)
    }
  };
  assert.equal(auth.cookie(req), token);
  assert.equal(auth.cookie({ headers: { cookie: "other=value" } }), null);
});

test("malformed percent-encoding in a session cookie is rejected safely", (t) => {
  configure(t);
  const req = { headers: { cookie: "__Host-haimechar_admin=%E0%A4%A" } };
  assert.equal(auth.cookie(req), null);
});

test("session cookie is secure, host-scoped and strict same-site", (t) => {
  configure(t);
  let cookieHeader = "";
  auth.setCookie(
    { setHeader(name, value) { if (name === "Set-Cookie") cookieHeader = value; } },
    "signed-token"
  );
  assert.match(cookieHeader, /^__Host-haimechar_admin=/);
  assert.match(cookieHeader, /Path=\//);
  assert.match(cookieHeader, /HttpOnly/);
  assert.match(cookieHeader, /Secure/);
  assert.match(cookieHeader, /SameSite=Strict/);
  assert.match(cookieHeader, /Max-Age=7200/);
});

test("clearing a session cookie expires it immediately", (t) => {
  configure(t);
  let cookieHeader = "";
  auth.clearCookie({
    setHeader(name, value) { if (name === "Set-Cookie") cookieHeader = value; }
  });
  assert.match(cookieHeader, /Max-Age=0/);
  assert.match(cookieHeader, /HttpOnly/);
});

test("state-changing request origin must match the configured origin exactly", (t) => {
  configure(t);
  assert.equal(
    auth.originAllowed({ headers: { origin: "https://admin.example.test" } }),
    true
  );
  assert.equal(
    auth.originAllowed({ headers: { origin: "https://admin.example.test.evil.invalid" } }),
    false
  );
  assert.equal(auth.originAllowed({ headers: {} }), false);
});

test("password verification uses the configured PBKDF2-HMAC-SHA512 hash", (t) => {
  const password = "a-long-test-password";
  const salt = "fixed-test-salt";
  const hash = crypto.pbkdf2Sync(password, salt, 310000, 64, "sha512").toString("hex");
  configure(t, { ADMIN_PASSWORD_HASH: salt + ":" + hash });
  assert.equal(auth.passwordMatches(password), true);
  assert.equal(auth.passwordMatches("wrong-password"), false);
  assert.equal(auth.passwordMatches(""), false);
});
