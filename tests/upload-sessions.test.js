const test = require("node:test");
const assert = require("node:assert/strict");
const {
  DEFAULT_TTL_SECONDS, MAX_TTL_SECONDS, MAX_UPLOADS,
  createReportUploadSession, reserveUploadSlot, releaseUploadSlot, revokeUploadSession
} = require("../api/_lib/upload-sessions");

const reportId = "2f1c2e5b-4b6a-4d9d-9b20-6e0c5b1d7e31";
const sessionId = "8b2f0e4a-3c12-4f7e-8c8f-2d5f0e4a9b31";

function mockSql(rows) {
  const calls = [];
  const sql = async (strings, ...values) => {
    calls.push({ query: strings.join("?"), values });
    return rows;
  };
  sql.calls = calls;
  return sql;
}

test("creates report-bound sessions with a short default lifetime and returns token once", async () => {
  const sql = mockSql([{ id: sessionId, report_id: reportId, max_uploads: MAX_UPLOADS }]);
  const result = await createReportUploadSession(sql, reportId);
  assert.match(result.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(result.session.report_id, reportId);
  assert.equal(sql.calls.length, 1);
  assert.match(sql.calls[0].query, /INSERT INTO public\.report_upload_sessions/);
  assert.match(sql.calls[0].query, /now\(\) \+ \(\? \* interval '1 second'\)/);
  assert.equal(sql.calls[0].values[0], reportId);
  assert.match(sql.calls[0].values[1], /^[0-9a-f]{64}$/);
  assert.equal(sql.calls[0].values[2], DEFAULT_TTL_SECONDS);
  assert.equal(sql.calls[0].values[3], MAX_UPLOADS);
});

test("rejects invalid report identifiers and unsafe TTLs before database access", async () => {
  const sql = mockSql([]);
  await assert.rejects(() => createReportUploadSession(sql, "not-a-uuid"), /report identifier/);
  await assert.rejects(() => createReportUploadSession(sql, reportId, { ttlSeconds: 59 }), /lifetime/);
  await assert.rejects(() => createReportUploadSession(sql, reportId, { ttlSeconds: MAX_TTL_SECONDS + 1 }), /lifetime/);
  assert.equal(sql.calls.length, 0);
});

test("reserves upload quota atomically and refuses invalid or exhausted capabilities", async () => {
  const sql = mockSql([{ id: sessionId, report_id: reportId, uploaded_count: 1, max_uploads: 3 }]);
  const result = await reserveUploadSlot(sql, "A".repeat(43));
  assert.equal(result.id, sessionId);
  assert.match(sql.calls[0].query, /uploaded_count = uploaded_count \+ 1/);
  assert.match(sql.calls[0].query, /revoked_at IS NULL/);
  assert.match(sql.calls[0].query, /expires_at > now\(\)/);
  assert.match(sql.calls[0].query, /uploaded_count < max_uploads/);

  const exhausted = mockSql([]);
  assert.equal(await reserveUploadSlot(exhausted, "B".repeat(43)), null);
  await assert.rejects(() => reserveUploadSlot(exhausted, "bad"), /Invalid upload capability/);
});

test("releases a reserved slot and revokes a session idempotently", async () => {
  const sql = mockSql([{ id: sessionId }]);
  assert.equal(await releaseUploadSlot(sql, sessionId), true);
  assert.match(sql.calls[0].query, /uploaded_count = uploaded_count - 1/);
  assert.match(sql.calls[0].query, /uploaded_count > 0/);
  assert.equal(await revokeUploadSession(sql, sessionId), true);
  assert.match(sql.calls[1].query, /COALESCE\(revoked_at, now\(\)\)/);
  await assert.rejects(() => releaseUploadSlot(sql, "invalid"), /session identifier/);
});
