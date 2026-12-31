"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const ID = "6d9a8f7e-6b5c-4d3e-8f2a-1b0c9d8e7f6a";
const REPORT_ID = "11111111-2222-4333-8444-555555555555";
const OBJECT_ID = "7d9a8f7e-6b5c-4d3e-8f2a-1b0c9d8e7f6b";
const TOKEN = "8d9a8f7e-6b5c-4d3e-8f2a-1b0c9d8e7f6c";

async function invokeDelete({ busy = false, deleteError = null, invalidUrl = false } = {}) {
  const originalLoad = Module._load;
  const names = ["ADMIN_DATABASE_URL", "R2_UPLOAD_GATEWAY_URL", "R2_UPLOAD_GATEWAY_SECRET"];
  const previous = Object.fromEntries(names.map(name => [name, process.env[name]]));
  const sqlCalls = [];
  const objectDeletes = [];
  const sql = async (strings, ...values) => {
    const query = strings.join("?");
    sqlCalls.push({ query, values });
    if (query.includes("SET scan_claim_token = gen_random_uuid")) {
      return busy ? [] : [{
        id: ID, report_id: REPORT_ID, storage_key: "quarantine/" + OBJECT_ID,
        scan_claim_token: TOKEN
      }];
    }
    if (query.includes("DELETE FROM public.evidence_files")) return [{ report_id: REPORT_ID }];
    return [];
  };
  const stubs = {
    "@neondatabase/serverless": { neon: () => sql },
    "./_lib/auth": {
      config: () => true,
      requireAdmin: () => ({ email: "admin@example.test" }),
      originAllowed: () => true
    },
    "./_lib/evidence-object-deletion": {
      validateGatewayUrl: value => !invalidUrl && value === "https://gateway.example",
      parseEvidenceStorageKey: key => {
        const m = /^(quarantine|evidence)\/([0-9a-f-]{36})$/i.exec(key || "");
        return m ? { namespace: m[1], objectId: m[2] } : null;
      },
      deleteEvidenceObjects: async args => {
        objectDeletes.push(args);
        if (deleteError) throw deleteError;
        return ["quarantine/" + OBJECT_ID, "evidence/" + OBJECT_ID];
      }
    }
  };
  for (const [name, value] of Object.entries({
    ADMIN_DATABASE_URL: "postgres://synthetic.invalid/test",
    R2_UPLOAD_GATEWAY_URL: "https://gateway.example",
    R2_UPLOAD_GATEWAY_SECRET: "synthetic-secret-with-at-least-32-characters"
  })) process.env[name] = value;
  Module._load = function(request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request];
    return originalLoad.call(this, request, parent, isMain);
  };
  const route = require.resolve("../api/evidence-delete");
  delete require.cache[route];
  try {
    const handler = require("../api/evidence-delete");
    const headers = {};
    const res = {
      statusCode: 200, body: null,
      setHeader(name, value) { headers[name.toLowerCase()] = value; },
      status(code) { this.statusCode = code; return this; },
      json(value) { this.body = value; return this; }
    };
    await handler({
      method: "POST",
      body: { id: ID, reason: "Synthetic test deletion reason" },
      headers: { origin: "https://admin.example.test" }
    }, res);
    return { status: res.statusCode, body: res.body, sqlCalls, objectDeletes };
  } finally {
    Module._load = originalLoad;
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
    delete require.cache[route];
  }
}

test("manual evidence deletion reserves the row before deleting both objects", async () => {
  const result = await invokeDelete();
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { deleted: true, audited: true });
  assert.equal(result.objectDeletes.length, 1);
  assert.ok(result.sqlCalls[0].query.includes("SET scan_claim_token = gen_random_uuid"));
  assert.ok(result.sqlCalls[1].query.includes("scan_claim_token = ?"));
});

test("manual deletion refuses a row with an active rescan claim", async () => {
  const result = await invokeDelete({ busy: true });
  assert.equal(result.status, 409);
  assert.deepEqual(result.objectDeletes, []);
  assert.equal(result.sqlCalls.length, 1);
});

test("failed storage deletion releases its claim for safe retry", async () => {
  const result = await invokeDelete({ deleteError: new Error("synthetic gateway failure") });
  assert.equal(result.status, 503);
  assert.equal(result.objectDeletes.length, 1);
  assert.ok(result.sqlCalls.some(call => call.query.includes("SET scan_claim_token = NULL")));
});
