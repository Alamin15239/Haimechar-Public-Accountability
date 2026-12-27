const test = require("node:test");
const assert = require("node:assert/strict");
const {
  RETENTION_DAYS,
  BATCH_SIZE,
  isEvidenceStorageKey,
  isRetentionExpired,
  deleteExpiredEvidence
} = require("./evidence-retention");

const NOW = Date.parse("2026-12-27T00:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

test("retention policy is fixed at 90 days with bounded batches", () => {
  assert.equal(RETENTION_DAYS, 90);
  assert.equal(BATCH_SIZE, 25);
});

test("evidence expires at or before 90 days from upload", () => {
  assert.equal(isRetentionExpired(new Date(NOW - 90 * DAY), NOW), true);
  assert.equal(isRetentionExpired(new Date(NOW - 90 * DAY + 1), NOW), false);
  assert.equal(isRetentionExpired(new Date(NOW - 91 * DAY), NOW), true);
});

test("invalid timestamps are never treated as expired", () => {
  assert.equal(isRetentionExpired("not-a-date", NOW), false);
  assert.equal(isRetentionExpired(null, NOW), false);
});

test("only UUID-backed quarantine and clean evidence keys are accepted", () => {
  const id = "6d9a8f7e-6b5c-4d3e-8f2a-1b0c9d8e7f6a";
  assert.equal(isEvidenceStorageKey("quarantine/" + id), true);
  assert.equal(isEvidenceStorageKey("evidence/" + id), true);
  assert.equal(isEvidenceStorageKey("evidence/../../secret"), false);
  assert.equal(isEvidenceStorageKey("other/" + id), false);
  assert.equal(isEvidenceStorageKey("evidence/" + id + "/extra"), false);
});


test("expired evidence is deleted from storage before metadata and audit are committed", async () => {
  const events = [];
  let sqlCalls = 0;
  const id = "6d9a8f7e-6b5c-4d3e-8f2a-1b0c9d8e7f6a";
  const candidate = {
    id,
    report_id: "11111111-2222-4333-8444-555555555555",
    storage_key: "evidence/" + id,
    uploaded_at: new Date(Date.now() - 91 * DAY)
  };
  const sql = async (strings, ...values) => {
    sqlCalls += 1;
    events.push(sqlCalls === 1 ? "select" : "delete-and-audit");
    if (sqlCalls === 1) return [candidate];
    assert.equal(values.includes(id), true);
    return [{ report_id: candidate.report_id }];
  };
  const fetchImpl = async (url, options) => {
    events.push("storage-delete");
    assert.equal(url, "https://gateway.example/delete");
    assert.equal(options.method, "DELETE");
    assert.equal(options.headers.Authorization, "Bearer " + "s".repeat(40));
    assert.deepEqual(JSON.parse(options.body), { objectKey: candidate.storage_key });
    return Response.json({ ok: true }, { status: 200 });
  };

  const result = await deleteExpiredEvidence({
    sql,
    gatewayUrl: "https://gateway.example/",
    gatewaySecret: "s".repeat(40),
    fetchImpl
  });
  assert.deepEqual(result, { examined: 1, deleted: 1, failed: 0 });
  assert.deepEqual(events, ["select", "storage-delete", "delete-and-audit"]);
});

test("database metadata is retained when storage deletion is not confirmed", async () => {
  let sqlCalls = 0;
  const id = "6d9a8f7e-6b5c-4d3e-8f2a-1b0c9d8e7f6a";
  const sql = async () => {
    sqlCalls += 1;
    return sqlCalls === 1 ? [{
      id,
      report_id: "11111111-2222-4333-8444-555555555555",
      storage_key: "quarantine/" + id,
      uploaded_at: new Date(Date.now() - 91 * DAY)
    }] : [{ report_id: "11111111-2222-4333-8444-555555555555" }];
  };
  const result = await deleteExpiredEvidence({
    sql,
    gatewayUrl: "https://gateway.example",
    gatewaySecret: "s".repeat(40),
    fetchImpl: async () => Response.json({ ok: false }, { status: 503 })
  });
  assert.deepEqual(result, { examined: 1, deleted: 0, failed: 1 });
  assert.equal(sqlCalls, 1);
});
