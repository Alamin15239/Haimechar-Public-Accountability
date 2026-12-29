const test = require("node:test");
const assert = require("node:assert/strict");
const {
  BATCH_SIZE,
  CONCURRENCY,
  CLEANUP_EVENT,
  isCleanEvidenceRecord,
  deleteQuarantineCopy
} = require("./evidence-quarantine-cleanup");

const ID = "6d9a8f7e-6b5c-4d3e-8f2a-1b0c9d8e7f6a";
const REPORT_ID = "11111111-2222-4333-8444-555555555555";
const SECRET = "s".repeat(40);
const candidate = {
  id: ID,
  report_id: REPORT_ID,
  storage_key: "evidence/" + ID,
  scan_status: "clean"
};

function makeSql({ markerError, markerRows = [{ id: 1 }], candidates = [candidate] } = {}) {
  const calls = [];
  const sql = async (strings, ...values) => {
    const query = strings.join("?");
    calls.push({ query, values });
    if (calls.length === 1) return candidates;
    if (markerError) throw markerError;
    return markerRows;
  };
  sql.calls = calls;
  return sql;
}

test("rejects unsafe gateway URLs before database or network access", async () => {
  for (const gatewayUrl of [
    "http://gateway.example",
    "https://user:pass@gateway.example",
    "https://gateway.example?token=unsafe",
    "https://gateway.example#fragment"
  ]) {
    let databaseCalls = 0;
    let networkCalls = 0;
    const sql = async () => { databaseCalls += 1; return []; };
    await assert.rejects(deleteQuarantineCopy({
      sql, gatewayUrl, gatewaySecret: SECRET,
      fetchImpl: async () => { networkCalls += 1; return Response.json({ ok: true }); }
    }), /gateway is not configured/);
    assert.equal(databaseCalls, 0);
    assert.equal(networkCalls, 0);
  }
});

test("cleanup batch is bounded and only clean evidence records with matching UUID keys qualify", () => {
  assert.equal(BATCH_SIZE, 25);
  assert.equal(CONCURRENCY, 5);
  assert.equal(CLEANUP_EVENT, "evidence_quarantine_cleanup_succeeded");
  assert.equal(isCleanEvidenceRecord(candidate), true);
  assert.equal(isCleanEvidenceRecord({ ...candidate, scan_status: "pending" }), false);
  assert.equal(isCleanEvidenceRecord({ ...candidate, storage_key: "quarantine/" + ID }), false);
  assert.equal(isCleanEvidenceRecord({ ...candidate, storage_key: "evidence/../../other" }), false);
  assert.equal(isCleanEvidenceRecord({ ...candidate, id: "bad-id" }), false);
});

test("confirmed idempotent gateway deletion writes a durable audit marker", async () => {
  const events = [];
  const sql = makeSql();
  const fetchImpl = async (url, options) => {
    events.push("storage-delete");
    assert.equal(url, "https://gateway.example/delete");
    assert.equal(options.method, "DELETE");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, "Bearer " + SECRET);
    assert.deepEqual(JSON.parse(options.body), { objectKey: "quarantine/" + ID });
    return Response.json({ ok: true, alreadyDeleted: true }, { status: 200 });
  };
  const result = await deleteQuarantineCopy({
    sql,
    gatewayUrl: "https://gateway.example/",
    gatewaySecret: SECRET,
    fetchImpl
  });
  assert.deepEqual(result, { examined: 1, cleaned: 1, skipped: 0, failed: 0 });
  assert.equal(sql.calls.length, 2);
  assert.match(sql.calls[0].query, /retry_candidates/);
  assert.match(sql.calls[0].query, /LIMIT 12/);
  assert.equal(sql.calls[0].query.split("LIMIT ?").length - 1, 2);
  assert.ok(sql.calls[1].query.includes("INSERT INTO public.report_events"));
  assert.ok(sql.calls[1].values.includes(CLEANUP_EVENT));
  assert.deepEqual(events, ["storage-delete"]);
});

test("gateway failure records a retry timestamp but no success marker", async () => {
  const sql = makeSql();
  const result = await deleteQuarantineCopy({
    sql,
    gatewayUrl: "https://gateway.example",
    gatewaySecret: SECRET,
    fetchImpl: async () => Response.json({ ok: false }, { status: 503 })
  });
  assert.deepEqual(result, { examined: 1, cleaned: 0, skipped: 0, failed: 1 });
  assert.equal(sql.calls.length, 2);
  assert.ok(sql.calls[1].query.includes("evidence_quarantine_cleanup_attempt_failed"));
});

test("successful object deletion with failed audit write remains retryable", async () => {
  const sql = makeSql({ markerError: new Error("synthetic audit database outage") });
  let deletes = 0;
  const result = await deleteQuarantineCopy({
    sql,
    gatewayUrl: "https://gateway.example",
    gatewaySecret: SECRET,
    fetchImpl: async () => {
      deletes += 1;
      return Response.json({ ok: true }, { status: 200 });
    }
  });
  assert.deepEqual(result, { examined: 1, cleaned: 0, skipped: 0, failed: 1 });
  assert.equal(deletes, 1);
  assert.equal(sql.calls.length, 3);
});

test("malformed or non-clean records never reach the gateway", async () => {
  const sql = makeSql({ candidates: [
    { ...candidate, scan_status: "pending" },
    { ...candidate, storage_key: "evidence/../../bad" }
  ] });
  let deletes = 0;
  const result = await deleteQuarantineCopy({
    sql,
    gatewayUrl: "https://gateway.example",
    gatewaySecret: SECRET,
    fetchImpl: async () => { deletes += 1; return Response.json({ ok: true }); }
  });
  assert.deepEqual(result, { examined: 2, cleaned: 0, skipped: 0, failed: 2 });
  assert.equal(deletes, 0);
  assert.equal(sql.calls.length, 3);
});

test("an already-recorded cleanup marker is counted as skipped without failing", async () => {
  const sql = makeSql({ markerRows: [] });
  const result = await deleteQuarantineCopy({
    sql,
    gatewayUrl: "https://gateway.example",
    gatewaySecret: SECRET,
    fetchImpl: async () => Response.json({ ok: true }, { status: 200 })
  });
  assert.deepEqual(result, { examined: 1, cleaned: 0, skipped: 1, failed: 0 });
});


test("quarantine cleanup processes candidates with a bounded concurrency of five", async () => {
  const candidates = Array.from({ length: 12 }, (_, index) => {
    const id = "6d9a8f7e-6b5c-4d3e-8f2a-" + String(index + 1).padStart(12, "0");
    return { id, report_id: REPORT_ID, storage_key: "evidence/" + id, scan_status: "clean" };
  });
  const sql = makeSql({ candidates });
  let active = 0;
  let maximum = 0;
  const result = await deleteQuarantineCopy({
    sql,
    gatewayUrl: "https://gateway.example",
    gatewaySecret: SECRET,
    fetchImpl: async () => {
      active += 1;
      maximum = Math.max(maximum, active);
      await new Promise(resolve => setTimeout(resolve, 10));
      active -= 1;
      return Response.json({ ok: true }, { status: 200 });
    }
  });
  assert.deepEqual(result, { examined: 12, cleaned: 12, skipped: 0, failed: 0 });
  assert.ok(maximum > 1);
  assert.ok(maximum <= 5);
});
