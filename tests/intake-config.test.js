"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { intakeConfigured, publicFormEnabled } = require("../api/_lib/intake-config");
const configHandler = require("../api/config");

const BASE = {
  REPORT_INTAKE_ENABLED: "true",
  DATABASE_URL: "postgres://runtime:synthetic@example.test/db",
  TURNSTILE_SITE_KEY: "synthetic-site-key",
  TURNSTILE_SECRET_KEY: "synthetic-secret-key",
  RATE_LIMIT_HMAC_SECRET: "h".repeat(48)
};

function makeContext() {
  return {
    statusCode: 200, headers: {}, body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; }
  };
}

test("intake is configured only when every required setting is present", () => {
  assert.equal(intakeConfigured(BASE), true);
  for (const key of Object.keys(BASE)) {
    assert.equal(intakeConfigured({ ...BASE, [key]: "" }), false, key);
    assert.equal(intakeConfigured({ ...BASE, [key]: undefined }), false, key);
  }
  assert.equal(intakeConfigured({ ...BASE, REPORT_INTAKE_ENABLED: "false" }), false);
  assert.equal(intakeConfigured({ ...BASE, RATE_LIMIT_HMAC_SECRET: "short" }), false);
  assert.equal(intakeConfigured({ ...BASE, RATE_LIMIT_HMAC_SECRET: "x".repeat(31) }), false);
  assert.equal(intakeConfigured(null), false);
});

test("the public form requires the explicit launch flag on top of intake configuration", () => {
  assert.equal(publicFormEnabled({ ...BASE, REPORT_INTAKE_PUBLIC_FORM_ENABLED: "true" }), true);
  assert.equal(publicFormEnabled(BASE), false, "intake alone must not expose the form");
  assert.equal(publicFormEnabled({ ...BASE, REPORT_INTAKE_PUBLIC_FORM_ENABLED: "TRUE" }), false);
  assert.equal(publicFormEnabled({ ...BASE, REPORT_INTAKE_PUBLIC_FORM_ENABLED: "1" }), false);
  assert.equal(publicFormEnabled({ ...BASE, REPORT_INTAKE_PUBLIC_FORM_ENABLED: "true", DATABASE_URL: "" }), false);
});

test("config endpoint exposes the Turnstile site key only when the public form is launched", async () => {
  const saved = { ...process.env };
  try {
    Object.keys(process.env).forEach((key) => { delete process.env[key]; });
    Object.assign(process.env, BASE);
    const closed = await configHandler({ method: "GET" }, makeContext());
    assert.equal(closed.statusCode, 200);
    assert.deepEqual(closed.body, { intakeEnabled: true, formExposed: false, turnstileSiteKey: null });
    assert.equal(closed.headers["Cache-Control"], "no-store, max-age=0");

    process.env.REPORT_INTAKE_PUBLIC_FORM_ENABLED = "true";
    const open = await configHandler({ method: "GET" }, makeContext());
    assert.deepEqual(open.body, { intakeEnabled: true, formExposed: true, turnstileSiteKey: "synthetic-site-key" });

    delete process.env.REPORT_INTAKE_ENABLED;
    const off = await configHandler({ method: "GET" }, makeContext());
    assert.deepEqual(off.body, { intakeEnabled: false, formExposed: false, turnstileSiteKey: null });
  } finally {
    process.env = saved;
  }
});

test("config endpoint rejects non-GET methods and never returns secrets", async () => {
  const saved = { ...process.env };
  try {
    Object.assign(process.env, BASE, { REPORT_INTAKE_PUBLIC_FORM_ENABLED: "true" });
    const post = await configHandler({ method: "POST" }, makeContext());
    assert.equal(post.statusCode, 405);
    assert.equal(post.headers.Allow, "GET");
    const get = await configHandler({ method: "GET" }, makeContext());
    const serialized = JSON.stringify(get.body);
    for (const secret of [BASE.DATABASE_URL, BASE.TURNSTILE_SECRET_KEY, BASE.RATE_LIMIT_HMAC_SECRET]) {
      assert.equal(serialized.includes(secret), false);
    }
  } finally {
    process.env = saved;
  }
});
