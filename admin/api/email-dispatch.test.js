"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const emailDispatch = require("./email-dispatch");

function response() {
  return {
    headers: {},
    statusCode: 200,
    body: null,
    setHeader(name, value) { this.headers[name] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; }
  };
}

async function withEnv(values, fn) {
  const previous = {};
  for (const key of Object.keys(values)) {
    previous[key] = process.env[key];
    if (values[key] === undefined) delete process.env[key];
    else process.env[key] = values[key];
  }
  try { return await fn(); }
  finally {
    for (const key of Object.keys(values)) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

test("dispatcher rejects non-GET requests before checking credentials", async () => {
  await withEnv({ EMAIL_CRON_SECRET: "a".repeat(40), ADMIN_DATABASE_URL: undefined }, async () => {
    const res = response();
    await emailDispatch({ method: "POST", headers: {} }, res);
    assert.equal(res.statusCode, 405);
    assert.deepEqual(res.body, { error: "Method not allowed" });
    assert.equal(res.headers.Allow, "GET");
    assert.equal(res.headers["Cache-Control"], "no-store");
    assert.equal(res.headers["Referrer-Policy"], "no-referrer");
  });
});

test("dispatcher rejects missing, short, and incorrect cron credentials", async () => {
  await withEnv({ EMAIL_CRON_SECRET: "a".repeat(40), ADMIN_DATABASE_URL: undefined }, async () => {
    for (const authorization of [undefined, "Bearer wrong", "Basic " + "a".repeat(40)]) {
      const res = response();
      await emailDispatch({ method: "GET", headers: { authorization } }, res);
      assert.equal(res.statusCode, 401);
      assert.deepEqual(res.body, { error: "Unauthorized" });
      assert.equal(res.headers["X-Content-Type-Options"], "nosniff");
    }
    process.env.EMAIL_CRON_SECRET = "short";
    const shortSecretResponse = response();
    await emailDispatch({ method: "GET", headers: { authorization: "Bearer short" } }, shortSecretResponse);
    assert.equal(shortSecretResponse.statusCode, 401);
    assert.deepEqual(shortSecretResponse.body, { error: "Unauthorized" });
  });
});

test("legacy CRON_SECRET does not authenticate the email dispatcher", async () => {
  const secret = "legacy-cron-secret-".padEnd(48, "x");
  await withEnv({ EMAIL_CRON_SECRET: undefined, CRON_SECRET: secret, ADMIN_DATABASE_URL: undefined }, async () => {
    const res = response();
    await emailDispatch({ method: "GET", headers: { authorization: "Bearer " + secret } }, res);
    assert.equal(res.statusCode, 401);
    assert.deepEqual(res.body, { error: "Unauthorized" });
  });
});

test("dispatcher requires a configured private database after valid cron authentication", async () => {
  const secret = "b".repeat(48);
  await withEnv({ EMAIL_CRON_SECRET: secret, ADMIN_DATABASE_URL: undefined }, async () => {
    const res = response();
    await emailDispatch({ method: "GET", headers: { authorization: "Bearer " + secret } }, res);
    assert.equal(res.statusCode, 503);
    assert.deepEqual(res.body, { error: "Email dispatch is not configured" });
  });
});


test("dispatcher fails closed with a sanitized error when Resend is not configured", async () => {
  const secret = "c".repeat(48);
  await withEnv({
    EMAIL_CRON_SECRET: secret,
    ADMIN_DATABASE_URL: "postgresql://isolated.invalid/test",
    RESEND_API_KEY: undefined,
    EMAIL_FROM: undefined
  }, async () => {
    const originalError = console.error;
    const logged = [];
    console.error = (...args) => logged.push(args);
    try {
      const res = response();
      await emailDispatch({ method: "GET", headers: { authorization: "Bearer " + secret } }, res);
      assert.equal(res.statusCode, 503);
      assert.deepEqual(res.body, {
        error: "Email dispatch is temporarily unavailable.",
        code: "email_not_configured"
      });
      assert.deepEqual(logged, [["Private email dispatch unavailable:", "email_not_configured"]]);
    } finally {
      console.error = originalError;
    }
  });
});
