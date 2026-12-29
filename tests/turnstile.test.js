"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createTurnstileVerifier, DEFAULT_HOSTNAME } = require("../api/_lib/turnstile");

const HOST = DEFAULT_HOSTNAME;
const TOKEN = "synthetic-turnstile-token";

function makeVerifier(responder, overrides = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return responder(init);
  };
  const verify = createTurnstileVerifier({ fetch: fetchImpl, secret: "synthetic-secret", hostname: HOST, ...overrides });
  return { verify, calls };
}

test("accepts only an explicit success for the configured hostname", async () => {
  const { verify } = makeVerifier(() => Response.json({ success: true, hostname: HOST }));
  assert.equal(await verify(TOKEN), true);
});

test("rejects a wrong-host success, a failure verdict and a malformed provider body", async () => {
  for (const body of [
    { success: true, hostname: "evil.example.test" },
    { success: false, "error-codes": ["invalid-input-response"] },
    { hostname: HOST },
    {}
  ]) {
    const { verify } = makeVerifier(() => Response.json(body));
    assert.equal(await verify(TOKEN), false, JSON.stringify(body));
  }
  const { verify } = makeVerifier(() => new Response("not json", { status: 200 }));
  assert.equal(await verify(TOKEN), false);
});

test("missing, empty, non-string or oversized tokens never reach the provider", async () => {
  const { verify, calls } = makeVerifier(() => Response.json({ success: true, hostname: HOST }));
  for (const token of [undefined, null, "", 42, "x".repeat(2049)]) {
    assert.equal(await verify(token), false);
  }
  assert.equal(calls.length, 0);
});

test("a missing server secret fails closed without a network call", async () => {
  const { verify, calls } = makeVerifier(() => Response.json({ success: true, hostname: HOST }), { secret: undefined });
  assert.equal(await verify(TOKEN), false);
  assert.equal(calls.length, 0);
});

test("provider network failure and timeout fail closed as unavailable", async () => {
  const { verify } = makeVerifier(() => { throw new Error("socket hang up"); });
  await assert.rejects(() => verify(TOKEN), error => error.code === "TURNSTILE_UNAVAILABLE");
  const { verify: slow } = makeVerifier((init) => new Promise((resolve, reject) => {
    // Keep the event loop alive: AbortSignal.timeout() uses an unref'd timer.
    setTimeout(() => {
      if (init.signal.aborted) reject(new Error("aborted"));
      else resolve(Response.json({ success: true, hostname: HOST }));
    }, 20);
  }), { timeoutMs: 5 });
  await assert.rejects(() => slow(TOKEN), error => error.code === "TURNSTILE_UNAVAILABLE");
});

test("a provider outage is reported as unavailable, not as a visitor failure", async () => {
  for (const status of [429, 500, 502, 503]) {
    const { verify } = makeVerifier(() => new Response("upstream error", { status }));
    await assert.rejects(() => verify(TOKEN), (error) => error.code === "TURNSTILE_UNAVAILABLE" && error.status === status);
  }
});

test("the visitor IP is never read, sent or persisted", async () => {
  const { verify, calls } = makeVerifier(() => Response.json({ success: true, hostname: HOST }));
  await verify(TOKEN);
  const body = calls[0].init.body;
  assert.ok(body instanceof URLSearchParams);
  assert.deepEqual([...body.keys()].sort(), ["response", "secret"]);
  assert.equal(body.get("response"), TOKEN);
  assert.equal(calls[0].url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
});
