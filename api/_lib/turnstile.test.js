"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { verifyTurnstile } = require("./turnstile");

test("Turnstile accepts only the hostname configured for the public origin", async () => {
  const env = { TURNSTILE_SECRET_KEY: "test-secret", PUBLIC_ORIGIN: "https://public.example" };
  const goodFetch = async () => new Response(JSON.stringify({ success: true, hostname: "public.example" }), { status: 200 });
  const wrongHostFetch = async () => new Response(JSON.stringify({ success: true, hostname: "other.example" }), { status: 200 });
  assert.equal(await verifyTurnstile("valid-token", undefined, { env, fetch: goodFetch }), true);
  assert.equal(await verifyTurnstile("valid-token", undefined, { env, fetch: wrongHostFetch }), false);
});

test("Turnstile fails closed for invalid or non-HTTPS configured origins", async () => {
  const fetch = async () => { throw new Error("fetch must not run"); };
  assert.equal(await verifyTurnstile("valid-token", undefined, {
    env: { TURNSTILE_SECRET_KEY: "test-secret", PUBLIC_ORIGIN: "http://public.example" }, fetch
  }), false);
  assert.equal(await verifyTurnstile("valid-token", undefined, {
    env: { TURNSTILE_SECRET_KEY: "test-secret", PUBLIC_ORIGIN: "not-an-origin" }, fetch
  }), false);
});
