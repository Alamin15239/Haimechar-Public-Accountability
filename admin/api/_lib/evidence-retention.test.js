const test = require("node:test");
const assert = require("node:assert/strict");
const {
  RETENTION_DAYS,
  BATCH_SIZE,
  isEvidenceStorageKey,
  isEvidenceStorageKeyForId,
  isRetentionExpired,
  deleteExpiredEvidence
} = require("./evidence-retention");

const DAY = 24 * 60 * 60 * 1000;

test("admin-bundled retention helper keeps the same 90-day bounded policy", () => {
  assert.equal(RETENTION_DAYS, 90);
  assert.equal(BATCH_SIZE, 25);
});

test("admin-bundled helper validates UUID storage keys and expiry", () => {
  const id = "6d9a8f7e-6b5c-4d3e-8f2a-1b0c9d8e7f6a";
  assert.equal(isEvidenceStorageKey("evidence/" + id), true);
  assert.equal(isEvidenceStorageKey("quarantine/" + id), true);
  assert.equal(isEvidenceStorageKey("evidence/../../private"), false);
  assert.equal(isEvidenceStorageKeyForId("evidence/" + id, id), true);
  assert.equal(isEvidenceStorageKeyForId("quarantine/" + id, id), true);
  assert.equal(isEvidenceStorageKeyForId("evidence/11111111-2222-4333-8444-555555555555", id), false);
  assert.equal(isRetentionExpired(new Date(Date.now() - 90 * DAY)), true);
  assert.equal(isRetentionExpired("invalid-date"), false);
});

test("admin retention deletes both promoted and quarantine copies before its database audit", async () => {
  const id = "6d9a8f7e-6b5c-4d3e-8f2a-1b0c9d8e7f6a";
  const candidate = {
    id,
    report_id: "11111111-2222-4333-8444-555555555555",
    storage_key: "evidence/" + id,
    uploaded_at: new Date(Date.now() - 91 * DAY)
  };
  const events = [];
  let calls = 0;
  const sql = async () => {
    calls += 1;
    events.push(calls === 1 ? "select" : "database-delete-and-audit");
    return calls === 1 ? [candidate] : [{ report_id: candidate.report_id }];
  };
  const deletedKeys = [];
  const fetchImpl = async (url, options) => {
    events.push("private-storage-delete");
    assert.equal(url, "https://gateway.example/delete");
    assert.equal(options.method, "DELETE");
    assert.equal(options.cache, "no-store");
    assert.equal(options.redirect, "error");
    deletedKeys.push(JSON.parse(options.body).objectKey);
    return Response.json({ ok: true });
  };
  const result = await deleteExpiredEvidence({
    sql,
    gatewayUrl: "https://gateway.example",
    gatewaySecret: "s".repeat(40),
    fetchImpl
  });
  assert.deepEqual(result, { examined: 1, deleted: 1, failed: 0 });
  assert.deepEqual(deletedKeys, ["quarantine/" + id, "evidence/" + id]);
  assert.deepEqual(events, ["select", "private-storage-delete", "private-storage-delete", "database-delete-and-audit"]);
});

test("admin retention keeps metadata when either storage namespace cannot be deleted", async () => {
  const id = "6d9a8f7e-6b5c-4d3e-8f2a-1b0c9d8e7f6a";
  const candidate = {
    id,
    report_id: "11111111-2222-4333-8444-555555555555",
    storage_key: "evidence/" + id,
    uploaded_at: new Date(Date.now() - 91 * DAY)
  };
  let sqlCalls = 0;
  let fetchCalls = 0;
  const sql = async () => {
    sqlCalls += 1;
    return sqlCalls === 1 ? [candidate] : [{ report_id: candidate.report_id }];
  };
  const result = await deleteExpiredEvidence({
    sql,
    gatewayUrl: "https://gateway.example",
    gatewaySecret: "s".repeat(40),
    fetchImpl: async () => {
      fetchCalls += 1;
      return fetchCalls === 1
        ? Response.json({ ok: true })
        : Response.json({ ok: false }, { status: 503 });
    }
  });
  assert.deepEqual(result, { examined: 1, deleted: 0, failed: 1 });
  assert.equal(fetchCalls, 2);
  assert.equal(sqlCalls, 1, "metadata must remain until both object deletions are confirmed");
});


test("admin retention safely retries metadata deletion after storage objects were already removed", async () => {
  const id = "6d9a8f7e-6b5c-4d3e-8f2a-1b0c9d8e7f6a";
  const candidate = {
    id,
    report_id: "11111111-2222-4333-8444-555555555555",
    storage_key: "evidence/" + id,
    uploaded_at: new Date(Date.now() - 91 * DAY)
  };
  let sqlCalls = 0;
  const sql = async () => {
    sqlCalls += 1;
    if (sqlCalls === 1 || sqlCalls === 3) return [candidate];
    if (sqlCalls === 2) throw new Error("synthetic database or audit failure");
    return [{ report_id: candidate.report_id }];
  };
  const deletedKeys = [];
  const fetchImpl = async (_url, options) => {
    const key = JSON.parse(options.body).objectKey;
    deletedKeys.push(key);
    return Response.json({ ok: true, alreadyDeleted: true });
  };
  const args = {
    sql,
    gatewayUrl: "https://gateway.example",
    gatewaySecret: "s".repeat(40),
    fetchImpl
  };

  const first = await deleteExpiredEvidence(args);
  assert.deepEqual(first, { examined: 1, deleted: 0, failed: 1 });
  const retry = await deleteExpiredEvidence(args);
  assert.deepEqual(retry, { examined: 1, deleted: 1, failed: 0 });
  assert.deepEqual(deletedKeys, [
    "quarantine/" + id, "evidence/" + id,
    "quarantine/" + id, "evidence/" + id
  ]);
  assert.equal(sqlCalls, 4);
});
