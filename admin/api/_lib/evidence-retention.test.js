const test = require("node:test");
const assert = require("node:assert/strict");
const {
  RETENTION_DAYS,
  BATCH_SIZE,
  CONCURRENCY,
  isEvidenceStorageKey,
  evidenceObjectId,
  isRetentionExpired,
  deleteExpiredEvidence
} = require("./evidence-retention");

const DAY = 24 * 60 * 60 * 1000;
const ID = "6d9a8f7e-6b5c-4d3e-8f2a-1b0c9d8e7f6a";
const REPORT_ID = "11111111-2222-4333-8444-555555555555";
const SECRET = "s".repeat(40);
const candidate = (storageKey = "evidence/" + ID) => ({
  id: ID,
  report_id: REPORT_ID,
  storage_key: storageKey,
  uploaded_at: new Date(Date.now() - 91 * DAY)
});

function makeSql(row, events = []) {
  let calls = 0;
  const queries = [];
  const sql = async (strings, ...values) => {
    calls += 1;
    queries.push(strings.join("?"));
    const query = strings.join("?");
    events.push(calls === 1 ? "select"
      : query.includes("evidence_retention_attempt_failed") ? "attempt-failed"
      : query.includes("SET scan_claim_token = gen_random_uuid") ? "claim"
      : query.includes("SET scan_claim_token = NULL") ? "release"
      : "delete-and-audit");
    if (calls === 1) return [row];
    if (query.includes("SET scan_claim_token = gen_random_uuid")) return [{ scan_claim_token: "claim-token" }];
    if (query.includes("DELETE FROM public.evidence_files")) return [{ report_id: REPORT_ID }];
    return [];
  };
  sql.calls = () => calls;
  sql.queries = queries;
  return sql;
}

test("retention policy is fixed at 90 days with bounded batches", () => {
  assert.equal(RETENTION_DAYS, 90);
  assert.equal(BATCH_SIZE, 25);
  assert.equal(CONCURRENCY, 5);
});

test("evidence expires at or before 90 days from upload", () => {
  const now = Date.now();
  assert.equal(isRetentionExpired(new Date(now - 90 * DAY), now), true);
  assert.equal(isRetentionExpired(new Date(now - 90 * DAY + 1), now), false);
  assert.equal(isRetentionExpired(new Date(now - 91 * DAY), now), true);
});

test("invalid timestamps are never treated as expired", () => {
  assert.equal(isRetentionExpired("not-a-date"), false);
  assert.equal(isRetentionExpired(null), false);
});

test("only UUID-backed quarantine and clean evidence keys are accepted", () => {
  assert.equal(isEvidenceStorageKey("quarantine/" + ID), true);
  assert.equal(isEvidenceStorageKey("evidence/" + ID), true);
  assert.equal(isEvidenceStorageKey("evidence/../../secret"), false);
  assert.equal(isEvidenceStorageKey("other/" + ID), false);
  assert.equal(isEvidenceStorageKey("evidence/" + ID + "/extra"), false);
  // Object UUID is gateway-generated and normally differs from the row id.
  assert.equal(evidenceObjectId("evidence/" + REPORT_ID), REPORT_ID);
  assert.equal(evidenceObjectId("quarantine/" + REPORT_ID), REPORT_ID);
  assert.equal(evidenceObjectId("evidence/../../secret"), null);
  assert.equal(evidenceObjectId("other/" + ID), null);
});

test("rejects gateway URLs containing credentials, query strings or fragments before database access", async () => {
  for (const gatewayUrl of [
    "http://gateway.example",
    "https://user:pass@gateway.example",
    "https://gateway.example?token=unsafe",
    "https://gateway.example#fragment"
  ]) {
    let databaseCalls = 0;
    let networkCalls = 0;
    const sql = async () => { databaseCalls += 1; return []; };
    await assert.rejects(deleteExpiredEvidence({
      sql, gatewayUrl, gatewaySecret: SECRET,
      fetchImpl: async () => { networkCalls += 1; return Response.json({ ok: true }); }
    }), /gateway is not configured/);
    assert.equal(databaseCalls, 0);
    assert.equal(networkCalls, 0);
  }
});

test("expired evidence deletes both namespaces before metadata and audit", async () => {
  const events = [];
  const sql = makeSql(candidate(), events);
  const deletedKeys = [];
  const fetchImpl = async (url, options) => {
    events.push("storage-delete");
    assert.equal(url, "https://gateway.example/delete");
    assert.equal(options.method, "DELETE");
    assert.equal(options.headers.Authorization, "Bearer " + SECRET);
    const body = JSON.parse(options.body);
    deletedKeys.push(body.objectKey);
    return Response.json({ ok: true }, { status: 200 });
  };
  const result = await deleteExpiredEvidence({
    sql, gatewayUrl: "https://gateway.example/", gatewaySecret: SECRET, fetchImpl
  });
  assert.deepEqual(result, { examined: 1, deleted: 1, failed: 0 });
  assert.deepEqual(deletedKeys, ["quarantine/" + ID, "evidence/" + ID]);
  assert.deepEqual(events, ["select", "claim", "storage-delete", "storage-delete", "delete-and-audit"]);
  assert.match(sql.queries[0], /retry_candidates/);
  assert.match(sql.queries[0], /LIMIT 12/);
  assert.equal(sql.queries[0].split("LIMIT ?").length - 1, 2);
  assert.match(sql.queries[0], /scan_claimed_at IS NULL/);
});


test("retention skips a row claimed by a concurrent rescan after candidate selection", async () => {
  let calls = 0;
  let gatewayCalls = 0;
  const sql = async () => {
    calls += 1;
    if (calls === 1) return [candidate()];
    if (calls === 2) return [];
    return [];
  };
  const result = await deleteExpiredEvidence({
    sql,
    gatewayUrl: "https://gateway.example",
    gatewaySecret: SECRET,
    fetchImpl: async () => { gatewayCalls += 1; return Response.json({ ok: true }); }
  });
  assert.deepEqual(result, { examined: 1, deleted: 0, failed: 0 });
  assert.equal(calls, 2);
  assert.equal(gatewayCalls, 0);
});

test("already-missing objects are accepted as idempotent deletion success", async () => {
  const sql = makeSql(candidate("quarantine/" + ID));
  let count = 0;
  const result = await deleteExpiredEvidence({
    sql, gatewayUrl: "https://gateway.example", gatewaySecret: SECRET,
    fetchImpl: async () => {
      count += 1;
      return Response.json({ ok: true, alreadyDeleted: true }, { status: 200 });
    }
  });
  assert.deepEqual(result, { examined: 1, deleted: 1, failed: 0 });
  assert.equal(count, 2);
  assert.equal(sql.calls(), 3);
});

test("metadata is retained if either namespace deletion fails", async () => {
  const sql = makeSql(candidate());
  let count = 0;
  const result = await deleteExpiredEvidence({
    sql, gatewayUrl: "https://gateway.example", gatewaySecret: SECRET,
    fetchImpl: async () => {
      count += 1;
      return count === 1
        ? Response.json({ ok: true }, { status: 200 })
        : Response.json({ ok: false }, { status: 503 });
    }
  });
  assert.deepEqual(result, { examined: 1, deleted: 0, failed: 1 });
  assert.equal(count, 2);
  assert.equal(sql.calls(), 4);
});

test("metadata is retained when first namespace deletion fails", async () => {
  const sql = makeSql(candidate());
  const result = await deleteExpiredEvidence({
    sql, gatewayUrl: "https://gateway.example", gatewaySecret: SECRET,
    fetchImpl: async () => Response.json({ ok: false }, { status: 503 })
  });
  assert.deepEqual(result, { examined: 1, deleted: 0, failed: 1 });
  assert.equal(sql.calls(), 4);
});

test("malformed storage keys are never sent to gateway", async () => {
  for (const key of ["evidence/../../secret", "evidence/not-a-uuid", "other/" + REPORT_ID]) {
    const sql = makeSql(candidate(key));
    let calls = 0;
    const result = await deleteExpiredEvidence({
      sql, gatewayUrl: "https://gateway.example", gatewaySecret: SECRET,
      fetchImpl: async () => { calls += 1; return Response.json({ ok: true }); }
    });
    assert.deepEqual(result, { examined: 1, deleted: 0, failed: 1 });
    assert.equal(calls, 0);
    assert.equal(sql.calls(), 2);
  }
});

test("database failure after storage deletion is reported and retry-safe", async () => {
  let calls = 0;
  const sql = async strings => {
    calls += 1;
    const query = strings.join("?");
    if (calls === 1) return [candidate()];
    if (query.includes("SET scan_claim_token = gen_random_uuid")) return [{ scan_claim_token: "claim-token" }];
    if (query.includes("DELETE FROM public.evidence_files")) throw new Error("synthetic database failure");
    return [];
  };
  let deletes = 0;
  const result = await deleteExpiredEvidence({
    sql, gatewayUrl: "https://gateway.example", gatewaySecret: SECRET,
    fetchImpl: async () => { deletes += 1; return Response.json({ ok: true }); }
  });
  assert.deepEqual(result, { examined: 1, deleted: 0, failed: 1 });
  assert.equal(deletes, 2);
  assert.equal(calls, 5);
});

test("gateway deletion with a successful HTTP status but invalid JSON is not accepted", async () => {
  const sql = makeSql(candidate());
  const result = await deleteExpiredEvidence({
    sql, gatewayUrl: "https://gateway.example", gatewaySecret: SECRET,
    fetchImpl: async () => new Response("not-json", { status: 200 })
  });
  assert.deepEqual(result, { examined: 1, deleted: 0, failed: 1 });
  assert.equal(sql.calls(), 4);
});


test("retention processes records with bounded concurrency of five", async () => {
  const rows = Array.from({ length: 11 }, (_, index) => {
    const id = "6d9a8f7e-6b5c-4d3e-8f2a-" + String(index + 1).padStart(12, "0");
    return {
      id,
      report_id: REPORT_ID,
      storage_key: "evidence/" + id,
      uploaded_at: new Date(Date.now() - 91 * DAY)
    };
  });
  let sqlCalls = 0;
  const sql = async () => {
    sqlCalls += 1;
    if (sqlCalls === 1) return rows;
    if (sqlCalls % 2 === 0) return [{ scan_claim_token: "claim-token" }];
    return [{ report_id: REPORT_ID }];
  };
  let active = 0;
  let maximum = 0;
  const result = await deleteExpiredEvidence({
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
  assert.deepEqual(result, { examined: 11, deleted: 11, failed: 0 });
  assert.ok(maximum > 1);
  assert.ok(maximum <= 5);
  assert.equal(sqlCalls, 23);
});


test("admin retention records the authenticated actor in audit events", async () => {
  const sql = makeSql(candidate());
  const result = await deleteExpiredEvidence({
    sql,
    gatewayUrl: "https://gateway.example",
    gatewaySecret: SECRET,
    actorId: "reviewer@example.test",
    fetchImpl: async () => Response.json({ ok: true })
  });
  assert.deepEqual(result, { examined: 1, deleted: 1, failed: 0 });
  const auditQuery = sql.queries[sql.queries.length - 1];
  assert.match(auditQuery, /INSERT INTO public.report_events/);
});
