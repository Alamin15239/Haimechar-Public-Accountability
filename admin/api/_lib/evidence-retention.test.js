const test = require("node:test");
const assert = require("node:assert/strict");
const {
  RETENTION_DAYS,
  BATCH_SIZE,
  isEvidenceStorageKey,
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
  assert.equal(isRetentionExpired(new Date(Date.now() - 90 * DAY)), true);
  assert.equal(isRetentionExpired("invalid-date"), false);
});

test("admin-bundled helper deletes the private object before its database audit", async () => {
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
  const fetchImpl = async (url, options) => {
    events.push("private-storage-delete");
    assert.equal(url, "https://gateway.example/delete");
    assert.equal(options.method, "DELETE");
    return Response.json({ ok: true });
  };
  const result = await deleteExpiredEvidence({
    sql,
    gatewayUrl: "https://gateway.example",
    gatewaySecret: "s".repeat(40),
    fetchImpl
  });
  assert.deepEqual(result, { examined: 1, deleted: 1, failed: 0 });
  assert.deepEqual(events, ["select", "private-storage-delete", "database-delete-and-audit"]);
});
