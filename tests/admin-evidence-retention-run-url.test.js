"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

async function invoke(gatewayUrl) {
  const originalLoad = Module._load;
  const originalEnv = {
    R2_UPLOAD_GATEWAY_URL: process.env.R2_UPLOAD_GATEWAY_URL,
    R2_UPLOAD_GATEWAY_SECRET: process.env.R2_UPLOAD_GATEWAY_SECRET,
    ADMIN_DATABASE_URL: process.env.ADMIN_DATABASE_URL
  };
  let databaseInitializations = 0;
  let retentionCalls = 0;

  process.env.R2_UPLOAD_GATEWAY_URL = gatewayUrl;
  process.env.R2_UPLOAD_GATEWAY_SECRET = "synthetic-gateway-secret-with-at-least-32-characters";
  process.env.ADMIN_DATABASE_URL = "postgres://synthetic.invalid/test";

  const stubs = {
    "@neondatabase/serverless": {
      neon: () => {
        databaseInitializations += 1;
        return async () => [];
      }
    },
    "./_lib/auth": {
      config: () => true,
      requireAdmin: () => ({ email: "admin@example.test" }),
      originAllowed: () => true
    },
    "./_lib/evidence-retention": {
      BATCH_SIZE: 25,
      deleteExpiredEvidence: async () => {
        retentionCalls += 1;
        return { examined: 0, deleted: 0, failed: 0 };
      }
    }
  };

  Module._load = function(request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request];
    return originalLoad.call(this, request, parent, isMain);
  };
  const routePath = require.resolve("../admin/api/evidence-retention-run");
  delete require.cache[routePath];
  try {
    const handler = require("../admin/api/evidence-retention-run");
    const res = {
      statusCode: 200,
      body: null,
      setHeader() {},
      status(code) { this.statusCode = code; return this; },
      json(value) { this.body = value; return this; }
    };
    await handler({
      method: "POST",
      headers: { origin: "https://admin.example.test" },
      body: {}
    }, res);
    return { status: res.statusCode, body: res.body, databaseInitializations, retentionCalls };
  } finally {
    Module._load = originalLoad;
    delete require.cache[routePath];
    for (const [name, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

test("admin retention rejects unsafe gateway URLs before database initialization", async (t) => {
  for (const gatewayUrl of [
    "http://gateway.example.test",
    "https://user:password@gateway.example.test",
    "https://gateway.example.test?bucket=production",
    "https://gateway.example.test#fragment",
    "not-a-url"
  ]) {
    await t.test(gatewayUrl, async () => {
      const result = await invoke(gatewayUrl);
      assert.equal(result.status, 503);
      assert.equal(result.databaseInitializations, 0);
      assert.equal(result.retentionCalls, 0);
    });
  }
});

test("admin retention accepts a valid HTTPS gateway URL", async () => {
  const result = await invoke("https://gateway.example.test");
  assert.equal(result.status, 200);
  assert.equal(result.databaseInitializations, 1);
  assert.equal(result.retentionCalls, 1);
});
