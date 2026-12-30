import test from "node:test";
import assert from "node:assert/strict";
import { dispatcherUrl, invokeEmailDispatcher, WORKER_REQUEST_TIMEOUT_MS } from "../src/index.mjs";

const secret = "test-cron-secret-".padEnd(48, "x");
const bypass = "test-vercel-bypass-secret";

test("uses a bounded Worker request deadline after the admin function budget", () => {
  assert.equal(WORKER_REQUEST_TIMEOUT_MS, 12000);
});

test("builds the private dispatcher URL from an exact HTTPS origin", () => {
  assert.equal(dispatcherUrl("https://admin.example.test").toString(),
    "https://admin.example.test/api/email-dispatch");
});

test("rejects non-HTTPS, path, query, fragment, and credential-bearing origins", () => {
  for (const value of [
    "http://admin.example.test", "https://admin.example.test/path",
    "https://admin.example.test/?token=x", "https://admin.example.test/#fragment",
    "https://user:pass@admin.example.test"
  ]) assert.throws(() => dispatcherUrl(value), /ADMIN_ORIGIN/);
});

test("fails closed when EMAIL_CRON_SECRET or Vercel protection credentials are missing or too short", async () => {
  const base = { ADMIN_ORIGIN: "https://admin.example.test" };
  await assert.rejects(invokeEmailDispatcher(base, async () => {
    throw new Error("network must not be called");
  }), /EMAIL_CRON_SECRET/);
  await assert.rejects(invokeEmailDispatcher({
    ...base, EMAIL_CRON_SECRET: secret
  }, async () => { throw new Error("network must not be called"); }), /VERCEL_PROTECTION_BYPASS/);
  await assert.rejects(invokeEmailDispatcher({
    ...base, EMAIL_CRON_SECRET: "short", VERCEL_PROTECTION_BYPASS: bypass
  }, async () => { throw new Error("network must not be called"); }), /EMAIL_CRON_SECRET/);
  await assert.rejects(invokeEmailDispatcher({
    ...base, EMAIL_CRON_SECRET: secret, VERCEL_PROTECTION_BYPASS: "short"
  }, async () => { throw new Error("network must not be called"); }), /VERCEL_PROTECTION_BYPASS/);
});

test("legacy CRON_SECRET is not accepted for the private email dispatch route", async () => {
  const base = {
    ADMIN_ORIGIN: "https://admin.example.test",
    CRON_SECRET: secret,
    VERCEL_PROTECTION_BYPASS: bypass
  };
  await assert.rejects(invokeEmailDispatcher(base, async () => {
    throw new Error("network must not be called");
  }), /EMAIL_CRON_SECRET/);
});

test("calls only the private GET endpoint with both credentials and redirect protection", async () => {
  let captured;
  const result = await invokeEmailDispatcher({
    ADMIN_ORIGIN: "https://admin.example.test",
    EMAIL_CRON_SECRET: secret,
    VERCEL_PROTECTION_BYPASS: bypass
  }, async (url, options) => { captured = { url, options }; return { status: 200 }; });
  assert.deepEqual(result, { status: 200 });
  assert.equal(captured.url, "https://admin.example.test/api/email-dispatch");
  assert.equal(captured.options.method, "GET");
  assert.equal(captured.options.headers.Authorization, "Bearer " + secret);
  assert.equal(captured.options.headers["x-vercel-protection-bypass"], bypass);
  assert.equal(captured.options.headers.Accept, "application/json");
  assert.equal(captured.options.redirect, "manual");
  assert.equal(captured.options.cache, "no-store");
  assert.ok(captured.options.signal);
});

test("treats redirects and non-200 responses as failures without reading their bodies", async () => {
  let bodyRead = false;
  for (const status of [301, 302, 401, 403, 500]) {
    await assert.rejects(invokeEmailDispatcher({
      ADMIN_ORIGIN: "https://admin.example.test",
      EMAIL_CRON_SECRET: secret,
      VERCEL_PROTECTION_BYPASS: bypass
    }, async () => ({
      status, async text() { bodyRead = true; return "sensitive response"; }
    })), new RegExp("HTTP " + status));
  }
  assert.equal(bodyRead, false);
});

test("rejects when the fetch implementation is unavailable", async () => {
  await assert.rejects(invokeEmailDispatcher({
    ADMIN_ORIGIN: "https://admin.example.test",
    EMAIL_CRON_SECRET: secret,
    VERCEL_PROTECTION_BYPASS: bypass
  }, null), /Fetch is unavailable/);
});
