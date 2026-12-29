const test = require("node:test");
const assert = require("node:assert/strict");
const { createEvidenceRetentionHandler } = require("./evidence-retention");

const ENV = {
  CRON_SECRET: "c".repeat(48),
  DATABASE_URL: "postgres://runtime:synthetic@example.test/db",
  R2_UPLOAD_GATEWAY_URL: "https://gateway.example.test",
  R2_UPLOAD_GATEWAY_SECRET: "g".repeat(48)
};

function makeResponse() {
  return {
    statusCode: null,
    headers: {},
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

function makeHarness(options = {}) {
  const events = [];
  const logs = [];
  const sql = async () => [];
  const handler = createEvidenceRetentionHandler({
    env: options.env || ENV,
    neon: connectionString => {
      events.push("database-connect");
      assert.equal(connectionString, ENV.DATABASE_URL);
      return sql;
    },
    deleteQuarantineCopy: async gateway => {
      events.push("quarantine-cleanup");
      assert.equal(gateway.sql, sql);
      if (options.cleanupError) throw options.cleanupError;
      return options.cleanupResult || { examined: 2, cleaned: 2, skipped: 0, failed: 0 };
    },
    deleteExpiredEvidence: async gateway => {
      events.push("retention");
      assert.equal(gateway.sql, sql);
      if (options.retentionError) throw options.retentionError;
      return options.retentionResult || { examined: 1, deleted: 1, failed: 0 };
    },
    logger: { info: (...args) => logs.push(["info", ...args]), error: (...args) => logs.push(["error", ...args]) }
  });
  return { handler, events, logs };
}

function request(method = "GET", authorization = "Bearer " + ENV.CRON_SECRET) {
  return { method, headers: { authorization } };
}

test("only an authorized GET can start scheduled evidence maintenance", async () => {
  const h = makeHarness();
  const wrongMethod = makeResponse();
  await h.handler(request("POST"), wrongMethod);
  assert.equal(wrongMethod.statusCode, 405);
  assert.equal(wrongMethod.headers.Allow, "GET");

  const unauthorized = makeResponse();
  await h.handler(request("GET", "Bearer wrong"), unauthorized);
  assert.equal(unauthorized.statusCode, 401);
  assert.deepEqual(h.events, []);
});

test("rejects missing or weak cron secret and incomplete private storage configuration", async () => {
  for (const env of [
    { ...ENV, CRON_SECRET: "" },
    { ...ENV, CRON_SECRET: "short" },
    { ...ENV, R2_UPLOAD_GATEWAY_URL: "http://gateway.example.test" },
    { ...ENV, R2_UPLOAD_GATEWAY_URL: "https://user:pass@gateway.example.test" },
    { ...ENV, R2_UPLOAD_GATEWAY_URL: "https://gateway.example.test?token=unsafe" },
    { ...ENV, R2_UPLOAD_GATEWAY_URL: "https://gateway.example.test#fragment" },
    { ...ENV, R2_UPLOAD_GATEWAY_SECRET: "short" },
    { ...ENV, DATABASE_URL: "" }
  ]) {
    const h = makeHarness({ env });
    const res = makeResponse();
    await h.handler(request(), res);
    assert.equal(res.statusCode, env.CRON_SECRET === "" || env.CRON_SECRET === "short" ? 401 : 503);
    assert.deepEqual(h.events, []);
  }
});

test("runs quarantine retry before 90-day retention and reports both results", async () => {
  const h = makeHarness();
  const res = makeResponse();
  await h.handler(request(), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(h.events, ["database-connect", "quarantine-cleanup", "retention"]);
  assert.deepEqual(res.body, {
    ok: true,
    policyDays: 90,
    quarantineCleanup: { examined: 2, cleaned: 2, skipped: 0, failed: 0 },
    retention: { examined: 1, deleted: 1, failed: 0 }
  });
  assert.equal(res.headers["Cache-Control"], "no-store, max-age=0");
  assert.equal(res.headers["X-Content-Type-Options"], "nosniff");
  assert.equal(h.logs.length, 1);
  assert.equal(h.logs[0][0], "info");
  const summary = JSON.parse(h.logs[0][2]);
  assert.equal(summary.event, "evidence_retention_completed");
  assert.equal(summary.policyDays, 90);
  assert.deepEqual(summary.retention, { examined: 1, deleted: 1, failed: 0 });
  assert.equal(summary.failed, 0);
  assert.equal(typeof summary.durationMs, "number");
});

test("quarantine cleanup failure does not prevent independent retention cleanup", async () => {
  const h = makeHarness({ cleanupError: new Error("synthetic gateway outage") });
  const res = makeResponse();
  await h.handler(request(), res);
  assert.equal(res.statusCode, 207);
  assert.equal(res.body.ok, false);
  assert.deepEqual(h.events, ["database-connect", "quarantine-cleanup", "retention"]);
  assert.equal(res.body.quarantineCleanup.failed, 1);
  assert.equal(res.body.retention.deleted, 1);
  assert.equal(h.logs.length, 2);
  assert.equal(h.logs[0][0], "error");
  assert.equal(h.logs[1][0], "info");
  assert.equal(JSON.parse(h.logs[1][2]).failed, 1);
});

test("retention database failure returns generic 503 without leaking internals", async () => {
  const h = makeHarness({ retentionError: new Error("synthetic private database detail") });
  const res = makeResponse();
  await h.handler(request(), res);
  assert.equal(res.statusCode, 503);
  assert.deepEqual(res.body, { error: "Evidence retention task could not complete" });
  assert.equal(JSON.stringify(res.body).includes("private database detail"), false);
  assert.equal(h.logs.length, 1);
  assert.equal(h.logs[0][0], "error");
  assert.equal(JSON.stringify(h.logs).includes("private database detail"), false);
});
