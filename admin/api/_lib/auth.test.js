"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

process.env.ADMIN_EMAIL = "admin@example.test";
process.env.ADMIN_PASSWORD_HASH = "salt:hash";
process.env.ADMIN_SESSION_SECRET = "test-session-secret-with-enough-entropy";
process.env.ADMIN_DATABASE_URL = "postgres://example.invalid/test";
process.env.ADMIN_ORIGIN = "https://admin.example.test";

const auth = require("./auth");

function signedToken(payload) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto
    .createHmac("sha256", process.env.ADMIN_SESSION_SECRET)
    .update(encoded)
    .digest("base64url");
  return encoded + "." + signature;
}

test("accepts a valid administrator session", () => {
  const token = auth.issue(process.env.ADMIN_EMAIL);
  const session = auth.verify(token);

  assert.equal(session.email, process.env.ADMIN_EMAIL);
  assert.ok(Number.isSafeInteger(session.exp));
  assert.ok(session.exp > Date.now());
});

test("rejects an expired session", () => {
  const token = signedToken({
    email: process.env.ADMIN_EMAIL,
    exp: Date.now() - 1,
    nonce: "expired"
  });

  assert.equal(auth.verify(token), null);
});

test("rejects a signed session with a missing expiry", () => {
  const token = signedToken({
    email: process.env.ADMIN_EMAIL,
    nonce: "missing-exp"
  });

  assert.equal(auth.verify(token), null);
});

test("rejects a signed session with a nonnumeric expiry", () => {
  const token = signedToken({
    email: process.env.ADMIN_EMAIL,
    exp: "never",
    nonce: "string-exp"
  });

  assert.equal(auth.verify(token), null);
});

test("rejects a signed session with an unsafe integer expiry", () => {
  const token = signedToken({
    email: process.env.ADMIN_EMAIL,
    exp: Number.MAX_SAFE_INTEGER + 1,
    nonce: "unsafe-exp"
  });

  assert.equal(auth.verify(token), null);
});

test("rejects a session for a different administrator", () => {
  const token = signedToken({
    email: "other@example.test",
    exp: Date.now() + 60_000,
    nonce: "wrong-email"
  });

  assert.equal(auth.verify(token), null);
});

test("rejects an invalid signature", () => {
  const token = auth.issue(process.env.ADMIN_EMAIL);
  const [payload] = token.split(".");

  assert.equal(auth.verify(payload + ".invalid-signature"), null);
});

test("rejects tokens with extra segments", () => {
  const token = auth.issue(process.env.ADMIN_EMAIL);

  assert.equal(auth.verify(token + ".extra"), null);
});

test("sets the required host-only secure session cookie flags", () => {
  let cookieHeader;
  auth.setCookie({ setHeader(name, value) {
    assert.equal(name, "Set-Cookie");
    cookieHeader = value;
  } }, "session-token");

  assert.match(cookieHeader, /^__Host-haimechar_admin=session-token;/);
  assert.match(cookieHeader, /; Path=\//);
  assert.match(cookieHeader, /; HttpOnly/);
  assert.match(cookieHeader, /; Secure/);
  assert.match(cookieHeader, /; SameSite=Strict/);
  assert.match(cookieHeader, /; Max-Age=7200$/);
});

test("allows only the exact configured admin Origin", () => {
  assert.equal(auth.originAllowed({
    headers: { origin: "https://admin.example.test" }
  }), true);

  assert.equal(auth.originAllowed({
    headers: { origin: "https://attacker.example.test" }
  }), false);

  assert.equal(auth.originAllowed({ headers: {} }), false);
});
