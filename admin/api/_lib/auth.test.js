"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const auth = require("./auth");

const env = {
  ADMIN_EMAIL: "admin@example.test",
  ADMIN_PASSWORD_HASH: "test-salt:" + "0".repeat(128),
  ADMIN_SESSION_SECRET: "test-session-secret-with-at-least-32-bytes",
  ADMIN_DATABASE_URL: "postgres://example.invalid/admin",
  ADMIN_ORIGIN: "https://admin.example.test"
};

function response() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}
function request(token) {
  return { headers: { cookie: "__Host-haimechar_admin=" + encodeURIComponent(token) } };
}
function sqlReturning(rows) {
  const calls = [];
  const sql = async (strings, ...values) => {
    calls.push({ query: strings.join("?"), values });
    return rows;
  };
  return { sql, calls };
}

test("database-backed session is accepted only when one active row matches its nonce hash", async () => {
  const token = auth.issue(env.ADMIN_EMAIL, env);
  const expectedHash = auth.sessionHash(auth.verify(token, env).nonce);
  const mock = sqlReturning([{ session_hash: expectedHash }]);
  const handler = auth.createRequireAdmin({ neonImpl: () => mock.sql, env, logger: { error() {} } });
  const res = response();
  const user = await handler(request(token), res);
  assert.equal(user.email, env.ADMIN_EMAIL);
  assert.equal(res.statusCode, 200);
  assert.match(mock.calls[0].query, /revoked_at IS NULL/);
  assert.match(mock.calls[0].query, /expires_at > now\(\)/);
  assert.deepEqual(mock.calls[0].values, [expectedHash]);
});

test("missing or revoked database session is rejected", async () => {
  const token = auth.issue(env.ADMIN_EMAIL, env);
  for (const rows of [[], null]) {
    const mock = sqlReturning(rows);
    const handler = auth.createRequireAdmin({ neonImpl: () => mock.sql, env, logger: { error() {} } });
    const res = response();
    assert.equal(await handler(request(token), res), null);
    assert.equal(res.statusCode, 401);
    assert.equal(res.body.error, "Administrator authentication required");
  }
});

test("database outage fails closed with 503 rather than reporting an invalid session", async () => {
  const token = auth.issue(env.ADMIN_EMAIL, env);
  const handler = auth.createRequireAdmin({
    neonImpl: () => async () => { const error = new Error("connection refused"); error.code = "ECONNREFUSED"; throw error; },
    env,
    logger: { error() {} }
  });
  const res = response();
  assert.equal(await handler(request(token), res), null);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.error, "Administrator authentication is temporarily unavailable");
});

test("session revocation updates only the matching active nonce hash", async () => {
  const calls = [];
  const sql = async (strings, ...values) => { calls.push({ query: strings.join("?"), values }); return []; };
  const revoke = auth.createRevokeSession({ neonImpl: () => sql, env });
  const nonce = "0123456789abcdef0123456789abcdef";
  await revoke(nonce);
  assert.match(calls[0].query, /UPDATE public\.admin_sessions/);
  assert.match(calls[0].query, /revoked_at = COALESCE\(revoked_at, now\(\)\)/);
  assert.match(calls[0].query, /revoked_at IS NULL/);
  assert.deepEqual(calls[0].values, [auth.sessionHash(nonce)]);
});

test("invalid nonce cannot be used to revoke a session", async () => {
  let called = false;
  const revoke = auth.createRevokeSession({
    neonImpl: () => async () => { called = true; return []; },
    env
  });
  await assert.rejects(() => revoke("not-a-session-nonce"), /Invalid administrator session nonce/);
  assert.equal(called, false);
});

test("ambiguous duplicate active session rows fail closed", async () => {
  const token = auth.issue(env.ADMIN_EMAIL, env);
  const mock = sqlReturning([{ session_hash: "first" }, { session_hash: "second" }]);
  const handler = auth.createRequireAdmin({ neonImpl: () => mock.sql, env, logger: { error() {} } });
  const res = response();
  assert.equal(await handler(request(token), res), null);
  assert.equal(res.statusCode, 401);
});

test("revocation database failure is propagated for the logout handler to fail closed", async () => {
  const revoke = auth.createRevokeSession({
    neonImpl: () => async () => { const error = new Error("database unavailable"); error.code = "ECONNREFUSED"; throw error; },
    env
  });
  await assert.rejects(
    () => revoke("0123456789abcdef0123456789abcdef"),
    /database unavailable/
  );
});
