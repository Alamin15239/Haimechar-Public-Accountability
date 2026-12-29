"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const Module = require("node:module");

const EVIDENCE_ID = "6d9a8f7e-6b5c-4d3e-8f2a-1b0c9d8e7f6a";
const REPORT_ID = "7d9a8f7e-6b5c-4d3e-8f2a-1b0c9d8e7f6b";
const CLAIM_TOKEN = "8d9a8f7e-6b5c-4d3e-8f2a-1b0c9d8e7f6c";
const BYTES = Buffer.from("%PDF-1.7\nsynthetic-only-evidence");
const HASH = crypto.createHash("sha256").update(BYTES).digest("hex");

function response(status, payload, headers = {}) {
  return new Response(payload, { status, headers });
}

async function invokeRescan({
  verdict = "clean",
  readBytes = BYTES,
  claimMode = "claimed",
  readStatus = 200,
  promoteStatus = 200,
  scannerError = null,
  failCompletion = false,
  failClaimRelease = false,
  failDeferredAudit = false,
  authMode = "admin",
  originAllowed = true,
  gatewayUrl = "https://gateway.example.test"
} = {}) {
  const originalFetch = global.fetch;
  const originalLoad = Module._load;
  const envNames = [
    "ADMIN_DATABASE_URL", "R2_UPLOAD_GATEWAY_URL",
    "R2_UPLOAD_GATEWAY_SECRET", "BOUNCER_API_KEY"
  ];
  const previousEnv = Object.fromEntries(envNames.map((name) => [name, process.env[name]]));
  const sqlCalls = [];
  const gatewayCalls = [];
  let scannerCalls = 0;

  const claimedRow = {
    id: EVIDENCE_ID,
    report_id: REPORT_ID,
    storage_key: "quarantine/" + EVIDENCE_ID,
    original_filename: "synthetic-case.pdf",
    content_type: "application/pdf",
    size_bytes: BYTES.length,
    sha256_hex: HASH,
    scan_claim_token: CLAIM_TOKEN
  };

  const sql = async (strings, ...values) => {
    const statement = strings.join("?");
    sqlCalls.push({ statement, values });
    if (statement.includes("SET scan_claim_token = NULL") && failClaimRelease) {
      throw new Error("synthetic claim release failure");
    }
    if (statement.includes("evidence_rescan_deferred") && failDeferredAudit) {
      throw new Error("synthetic deferred audit failure");
    }
    if ((statement.includes("evidence_rescan_clean") || statement.includes("evidence_rescan_rejected"))
        && failCompletion) {
      throw new Error("synthetic completion transaction failure");
    }
    if (statement.includes("RETURNING id, report_id, storage_key")) {
      return claimMode === "claimed" ? [claimedRow] : [];
    }
    if (statement.includes("evidence_updated")) return [{ report_id: REPORT_ID }];
    return [];
  };

  const stubs = {
    "@neondatabase/serverless": { neon: () => sql },
    "./_lib/auth": {
      config: () => true,
      requireAdmin: (_req, res) => {
        if (authMode === "unauthenticated") {
          res.status(401).json({ error: "Administrator authentication required" });
          return null;
        }
        return { email: "admin@example.test" };
      },
      originAllowed: () => originAllowed
    },
    "./_lib/bouncer-scanner": {
      scanWithBouncer: async () => {
        scannerCalls += 1;
        if (scannerError) throw scannerError;
        return verdict;
      }
    }
  };

  for (const [name, value] of Object.entries({
    ADMIN_DATABASE_URL: "postgres://synthetic.invalid/test",
    R2_UPLOAD_GATEWAY_URL: gatewayUrl,
    R2_UPLOAD_GATEWAY_SECRET: "synthetic-gateway-secret-with-at-least-32-characters",
    BOUNCER_API_KEY: "bnc_live_synthetic_test_key_123456789"
  })) process.env[name] = value;

  global.fetch = async (url, options = {}) => {
    const path = new URL(String(url)).pathname;
    gatewayCalls.push({ path, method: options.method || "GET" });
    if (path === "/read-quarantine") {
      return response(readStatus, readBytes, {
        "X-Evidence-Content-Type": "application/pdf",
        "X-Evidence-Size": String(BYTES.length)
      });
    }
    if (path === "/promote") {
      return response(promoteStatus, JSON.stringify({
        ok: promoteStatus >= 200 && promoteStatus < 300,
        objectKey: "evidence/" + EVIDENCE_ID,
        sizeBytes: BYTES.length,
        contentType: "application/pdf"
      }), { "Content-Type": "application/json" });
    }
    if (path === "/delete") {
      return response(200, JSON.stringify({ ok: true }), {
        "Content-Type": "application/json"
      });
    }
    throw new Error("Unexpected synthetic gateway request: " + path);
  };

  Module._load = function(request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request];
    return originalLoad.call(this, request, parent, isMain);
  };

  const routePath = require.resolve("../admin/api/evidence-rescan");
  delete require.cache[routePath];

  try {
    const handler = require("../admin/api/evidence-rescan");
    const headers = {};
    const res = {
      statusCode: 200,
      body: null,
      setHeader(name, value) { headers[name.toLowerCase()] = value; },
      status(code) { this.statusCode = code; return this; },
      json(value) { this.body = value; return this; }
    };
    await handler({
      method: "POST",
      body: { id: EVIDENCE_ID },
      headers: { origin: "https://admin.example.test" }
    }, res);
    return { status: res.statusCode, body: res.body, headers, sqlCalls, gatewayCalls, scannerCalls };
  } finally {
    Module._load = originalLoad;
    global.fetch = originalFetch;
    for (const name of envNames) {
      if (previousEnv[name] === undefined) delete process.env[name];
      else process.env[name] = previousEnv[name];
    }
    delete require.cache[routePath];
  }
}

test("clean synthetic evidence completes scan, private promotion, metadata update and audit", async () => {
  const result = await invokeRescan();
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { rescanned: true, scanStatus: "clean", audited: true });
  assert.equal(result.scannerCalls, 1);
  assert.deepEqual(result.gatewayCalls.map((call) => call.path), [
    "/read-quarantine", "/promote", "/delete"
  ]);
  assert.ok(result.sqlCalls.some((call) => call.statement.includes("evidence_updated")));
  assert.ok(result.sqlCalls.some((call) => call.statement.includes("evidence_rescan_clean")));
});

test("suspicious or malicious synthetic evidence is rejected and both object namespaces are cleaned", async () => {
  const result = await invokeRescan({ verdict: "infected" });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { rescanned: true, scanStatus: "rejected", audited: true });
  assert.equal(result.gatewayCalls.some((call) => call.path === "/promote"), false);
  assert.equal(result.gatewayCalls.filter((call) => call.path === "/delete").length, 2);
  assert.ok(result.sqlCalls.some((call) => call.statement.includes("evidence_rescan_rejected")));
});

test("integrity mismatch fails closed, releases claim and records deferred audit", async () => {
  const altered = Buffer.from("%PDF-1.7\naltered-synthetic-bytes");
  const result = await invokeRescan({ readBytes: altered });
  assert.equal(result.status, 503);
  assert.equal(result.body.rescanned, undefined);
  assert.equal(result.scannerCalls, 0);
  assert.equal(result.gatewayCalls.some((call) => call.path === "/promote"), false);
  assert.ok(result.sqlCalls.some((call) => call.statement.includes("SET scan_claim_token = NULL")));
  assert.ok(result.sqlCalls.some((call) => call.statement.includes("evidence_rescan_deferred")));
});

test("a missing or already-claimed evidence row returns conflict without reading storage", async () => {
  const result = await invokeRescan({ claimMode: "busy" });
  assert.equal(result.status, 409);
  assert.equal(result.scannerCalls, 0);
  assert.deepEqual(result.gatewayCalls, []);
});


test("quarantine read gateway failure fails closed and records deferred audit", async () => {
  const result = await invokeRescan({ readStatus: 503 });
  assert.equal(result.status, 503);
  assert.equal(result.scannerCalls, 0);
  assert.ok(result.sqlCalls.some((call) => call.statement.includes("evidence_rescan_deferred")));
  assert.equal(result.gatewayCalls.some((call) => call.path === "/promote"), false);
});

test("promotion failure leaves evidence unavailable and records deferred audit", async () => {
  const result = await invokeRescan({ promoteStatus: 500 });
  assert.equal(result.status, 503);
  assert.equal(result.scannerCalls, 1);
  assert.ok(result.sqlCalls.some((call) => call.statement.includes("evidence_rescan_deferred")));
  assert.equal(result.body.scanStatus, undefined);
});

test("scanner timeout fails closed and records deferred audit", async () => {
  const result = await invokeRescan({ scannerError: new Error("synthetic scanner timeout") });
  assert.equal(result.status, 503);
  assert.equal(result.scannerCalls, 1);
  assert.ok(result.sqlCalls.some((call) => call.statement.includes("evidence_rescan_deferred")));
  assert.equal(result.gatewayCalls.some((call) => call.path === "/promote"), false);
});

test("unknown scanner verdict fails closed instead of being treated as rejection", async () => {
  const result = await invokeRescan({ verdict: "unknown" });
  assert.equal(result.status, 503);
  assert.equal(result.scannerCalls, 1);
  assert.equal(result.sqlCalls.some((call) => call.statement.includes("evidence_rescan_rejected")), false);
  assert.ok(result.sqlCalls.some((call) => call.statement.includes("evidence_rescan_deferred")));
});

test("completion metadata or audit transaction failure triggers deferred recovery audit", async () => {
  const result = await invokeRescan({ failCompletion: true });
  assert.equal(result.status, 503);
  assert.ok(result.sqlCalls.some((call) => call.statement.includes("SET scan_claim_token = NULL")));
  assert.ok(result.sqlCalls.some((call) => call.statement.includes("evidence_rescan_deferred")));
});

test("deferred audit is attempted even when releasing the claim fails", async () => {
  const result = await invokeRescan({ readStatus: 503, failClaimRelease: true });
  assert.equal(result.status, 503);
  assert.ok(result.sqlCalls.some((call) => call.statement.includes("SET scan_claim_token = NULL")));
  assert.ok(result.sqlCalls.some((call) => call.statement.includes("evidence_rescan_deferred")));
});

test("claim release failure does not mask a deferred audit write failure", async () => {
  const result = await invokeRescan({
    readStatus: 503,
    failClaimRelease: true,
    failDeferredAudit: true
  });
  assert.equal(result.status, 503);
  assert.ok(result.sqlCalls.some((call) => call.statement.includes("evidence_rescan_deferred")));
});


test("unauthenticated administrator request is rejected before database or storage access", async () => {
  const result = await invokeRescan({ authMode: "unauthenticated" });
  assert.equal(result.status, 401);
  assert.deepEqual(result.body, { error: "Administrator authentication required" });
  assert.deepEqual(result.sqlCalls, []);
  assert.deepEqual(result.gatewayCalls, []);
  assert.equal(result.scannerCalls, 0);
});

test("request with an invalid Origin is rejected before database or storage access", async () => {
  const result = await invokeRescan({ originAllowed: false });
  assert.equal(result.status, 403);
  assert.deepEqual(result.body, { error: "Origin not allowed" });
  assert.deepEqual(result.sqlCalls, []);
  assert.deepEqual(result.gatewayCalls, []);
  assert.equal(result.scannerCalls, 0);
});


test("invalid private gateway URLs are rejected before database or storage access", async (t) => {
  for (const gatewayUrl of [
    "http://gateway.example.test",
    "https://user:password@gateway.example.test",
    "https://gateway.example.test?override=1",
    "https://gateway.example.test#fragment",
    "not-a-url"
  ]) {
    await t.test(gatewayUrl, async () => {
      const result = await invokeRescan({ gatewayUrl });
      assert.equal(result.status, 503);
      assert.deepEqual(result.sqlCalls, []);
      assert.deepEqual(result.gatewayCalls, []);
      assert.equal(result.scannerCalls, 0);
    });
  }
});
