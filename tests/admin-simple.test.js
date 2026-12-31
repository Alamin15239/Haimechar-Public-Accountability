"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { createReportUpdateHandler } = require("../admin/api/report-update");
const { createLoginHandler } = require("../admin/api/auth/login");
const { hashPassword } = require("../admin/api/_lib/auth");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const REPORT = "11111111-2222-4333-8444-555555555555";
const EVIDENCE = "22222222-3333-4444-8555-666666666666";
// Gateway-generated object UUID: in production this differs from the row id.
const EVIDENCE_OBJECT = "33333333-4444-4555-8666-777777777777";
const ACTOR = { email: "admin@example.test", nonce: "a".repeat(32) };
const ENV = {
  ADMIN_EMAIL: "admin@example.test",
  ADMIN_PASSWORD_HASH: hashPassword("env-password-123"),
  ADMIN_SESSION_SECRET: "s".repeat(48),
  ADMIN_DATABASE_URL: "postgres://admin:synthetic@example.test/db",
  ADMIN_ORIGIN: "https://admin.example.test",
  R2_UPLOAD_GATEWAY_URL: "https://gateway.example.test",
  R2_UPLOAD_GATEWAY_SECRET: "g".repeat(48)
};

function context() {
  return { statusCode: 200, headers: {}, body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; } };
}
const req = (body) => ({ method: "POST", headers: { origin: ENV.ADMIN_ORIGIN }, body });

function updateHarness({ current, evidence = [], total, unauthenticated = false, wrongOrigin = false } = {}) {
  const calls = [], gateway = [];
  const sql = async (strings, ...values) => {
    const query = strings.join("?");
    calls.push({ query, values });
    if (query.includes("SELECT status, publication_consent, public_approved_at")) return current ? [current] : [];
    if (query.includes("SELECT id, reference_code FROM public.reports")) return current ? [{ id: REPORT, reference_code: "JS-TEST123456" }] : [];
    if (query.includes("UPDATE public.evidence_files") && query.includes("scan_claim_token =")) return evidence;
    if (query.includes("count(*)::int AS count FROM public.evidence_files")) return [{ count: total ?? evidence.length }];
    if (query.includes("delete_admin_report")) return [{ deleted: true }];
    if (query.includes("UPDATE public.evidence_files")) return [];
    if (query.includes("WITH previous AS")) return [{ report_id: REPORT }];
    if (query.includes("SELECT public_approved_at IS NOT NULL")) return [{ approved: true, publication_consent: true }];
    throw new Error("Unexpected SQL: " + query.slice(0, 60));
  };
  const handler = createReportUpdateHandler({
    env: ENV, neon: () => sql, config: () => true,
    requireAdmin: (r, res) => { if (unauthenticated) { res.status(401).json({ error: "Administrator authentication required" }); return null; } return ACTOR; },
    originAllowed: () => !wrongOrigin,
    deleteEvidenceObjects: async (args) => { gateway.push(args); return ["quarantine/" + args.evidenceId, "evidence/" + args.evidenceId]; },
    logger: { error() {} }
  });
  return { handler, calls, gateway };
}
const SUMMARY = "A neutral, evidence-based public summary for citizens.";

test("approve requires attestation and a real summary before any save", async () => {
  const { handler, calls } = updateHarness({ current: { status: "received", publication_consent: true } });
  let res = await handler(req({ action: "approve", id: REPORT, publicSummary: SUMMARY }), context());
  assert.equal(res.statusCode, 400);
  res = await handler(req({ action: "approve", id: REPORT, publicSummary: "short", attestation: true }), context());
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /at least 20 characters/);
  assert.equal(calls.length, 0, "nothing is read or saved");
});

test("approve is blocked plainly when the reporter did not consent", async () => {
  const { handler, calls } = updateHarness({ current: { status: "received", publication_consent: false } });
  const res = await handler(req({ action: "approve", id: REPORT, publicSummary: SUMMARY, attestation: true }), context());
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /did not consent to publication/);
  assert.ok(!calls.some((c) => c.query.includes("UPDATE public.reports")), "nothing saved");
});

test("approve publishes in one save: verified, publishable status, gates in SQL", async () => {
  const { handler, calls } = updateHarness({ current: { status: "received", publication_consent: true } });
  const res = await handler(req({ action: "approve", id: REPORT, publicSummary: SUMMARY, attestation: true }), context());
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.publicApproved, true);
  const update = calls.find((c) => c.query.includes("UPDATE public.reports"));
  assert.ok(update.values.includes("under_review"), "received becomes under_review");
  assert.ok(update.values.includes("verified"));
  assert.ok(update.values.includes(true), "explicit approval flag reaches SQL");
  assert.match(update.query, /previous\.publication_consent=true/);
});

test("approve keeps an already-publishable status instead of downgrading it", async () => {
  const { handler, calls } = updateHarness({ current: { status: "resolved", publication_consent: true } });
  const res = await handler(req({ action: "approve", id: REPORT, publicSummary: SUMMARY, attestation: true }), context());
  assert.equal(res.statusCode, 200);
  const update = calls.find((c) => c.query.includes("UPDATE public.reports"));
  assert.ok(update.values.includes("resolved"));
  assert.ok(!update.values.includes("under_review"));
});

test("a plain save preserves publication; unpublish is explicit", async () => {
  const { handler, calls } = updateHarness({ current: { status: "under_review", publication_consent: true } });
  const res = await handler(req({ id: REPORT, status: "under_review",
    verificationStatus: "verified", publicSummary: SUMMARY }), context());
  assert.equal(res.statusCode, 200);
  const update = calls.find((c) => c.query.includes("UPDATE public.reports"));
  assert.match(update.query, /THEN previous\.public_approved_at/);

  const un = updateHarness({ current: { status: "under_review", publication_consent: true } });
  const res2 = await un.handler(req({ action: "unpublish", id: REPORT }), context());
  assert.equal(res2.statusCode, 200);
  assert.equal(res2.body.publicApproved, false);
  assert.match(un.calls[0].query, /public_approved_at = NULL/);
  assert.match(un.calls[0].query, /Withdrawn from public display/);
});

test("delete needs the exact reference and admin auth + origin", async () => {
  const current = { status: "received", publication_consent: true };
  let h = updateHarness({ current });
  let res = await h.handler(req({ action: "delete", id: REPORT, confirmReference: "JS-WRONG" }), context());
  assert.equal(res.statusCode, 400);
  assert.ok(!h.calls.some((c) => c.query.includes("delete_admin_report")));

  h = updateHarness({ current, unauthenticated: true });
  res = context();
  await h.handler(req({ action: "delete", id: REPORT, confirmReference: "JS-TEST123456" }), res);
  assert.equal(res.statusCode, 401);
  h = updateHarness({ current, wrongOrigin: true });
  res = await h.handler(req({ action: "delete", id: REPORT, confirmReference: "JS-TEST123456" }), context());
  assert.equal(res.statusCode, 403);
});

test("delete removes evidence objects first, then the report via the definer function", async () => {
  const evidence = [{ id: EVIDENCE, storage_key: "evidence/" + EVIDENCE_OBJECT, scan_claim_token: "claim" }];
  const { handler, calls, gateway } = updateHarness({
    current: { status: "received", publication_consent: true }, evidence });
  const res = await handler(req({ action: "delete", id: REPORT, confirmReference: "JS-TEST123456" }), context());
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.deleted, true);
  assert.equal(res.body.evidenceObjectsDeleted, 2);
  assert.equal(gateway.length, 1);
  assert.equal(gateway[0].storageKey, "evidence/" + EVIDENCE_OBJECT);
  const del = calls.find((c) => c.query.includes("delete_admin_report"));
  assert.ok(del, "report deleted through migration 015 function");
  assert.match(del.values[1], /^[0-9a-f]{64}$/, "actor is hashed in audit");
  assert.match(del.values[2], /^[0-9a-f]{64}$/, "reference is hashed in audit");
});

test("delete stops with 409 while evidence is being scanned", async () => {
  const { handler, calls } = updateHarness({
    current: { status: "received", publication_consent: true }, evidence: [], total: 1 });
  const res = await handler(req({ action: "delete", id: REPORT, confirmReference: "JS-TEST123456" }), context());
  assert.equal(res.statusCode, 409);
  assert.ok(!calls.some((c) => c.query.includes("delete_admin_report")));
});

/* ---- password help ---- */
function loginHarness({ stored = null, attempts = 1, citizen = null, unauthenticated = false } = {}) {
  const calls = [];
  const state = { tokens: new Map(), credentials: stored, revoked: 0, outbox: [], audit: [] };
  const sql = async (strings, ...values) => {
    const query = strings.join("?");
    calls.push({ query, values });
    if (query.includes("admin_login_attempts") && query.includes("INSERT")) return [{ attempts }];
    if (query.includes("DELETE FROM public.admin_login_attempts")) return [];
    if (query.includes("SELECT password_hash FROM public.admin_credentials")) {
      return state.credentials ? [{ password_hash: state.credentials }] : [];
    }
    if (query.includes("INSERT INTO public.admin_password_reset_tokens")) {
      state.tokens.set(values[0], { consumed: false }); return [];
    }
    if (query.includes("UPDATE public.admin_password_reset_tokens")) {
      const token = state.tokens.get(values[0]);
      if (!token || token.consumed) return [];
      token.consumed = true; return [{ token_hash: values[0] }];
    }
    if (query.includes("INSERT INTO public.admin_credentials")) { state.credentials = values[0]; return []; }
    if (query.includes("UPDATE public.admin_sessions SET revoked_at")) { state.revoked++; return []; }
    if (query.includes("INSERT INTO public.email_outbox")) { state.outbox.push(values); return []; }
    if (query.includes("INSERT INTO public.admin_audit")) { state.audit.push(values); return []; }
    if (query.includes("FROM public.citizen_accounts")) return citizen ? [citizen] : [];
    if (query.includes("issue_citizen_email_token")) return [{ id: "token-row-1" }];
    if (query.includes("enqueue_citizen_auth_email")) return [{ id: "mail-1" }];
    if (query.includes("INSERT INTO public.admin_sessions")) return [];
    throw new Error("Unexpected SQL: " + query.slice(0, 60));
  };
  const handler = createLoginHandler({
    env: ENV, neon: () => sql, config: () => true, originAllowed: () => true,
    requireAdmin: (r, res) => { if (unauthenticated) { res.status(401).json({ error: "Administrator authentication required" }); return null; } return ACTOR; },
    logger: { error() {} }
  });
  return { handler, calls, state };
}

test("forgot is generic and only emails the administrator address", async () => {
  let h = loginHarness();
  let res = await h.handler(req({ action: "forgot", email: "someone@else.test" }), context());
  assert.equal(res.statusCode, 200);
  assert.equal(h.state.outbox.length, 0);
  const generic = res.body;

  h = loginHarness();
  res = await h.handler(req({ action: "forgot", email: ENV.ADMIN_EMAIL }), context());
  assert.deepEqual(res.body, generic, "same response either way");
  assert.equal(h.state.outbox.length, 1);
  assert.match(h.state.outbox[0][1], /#reset=[A-Za-z0-9_-]{43}/);
  assert.equal(h.state.tokens.size, 1, "only the token hash is stored");

  h = loginHarness({ attempts: 99 });
  res = await h.handler(req({ action: "forgot", email: ENV.ADMIN_EMAIL }), context());
  assert.deepEqual(res.body, generic, "rate limited response stays generic");
  assert.equal(h.state.outbox.length, 0);
});

test("reset token is single-use, stores the new hash and revokes sessions", async () => {
  const h = loginHarness();
  await h.handler(req({ action: "forgot", email: ENV.ADMIN_EMAIL }), context());
  const link = h.state.outbox[0][1];
  const token = link.match(/#reset=([A-Za-z0-9_-]{43})/)[1];

  let res = await h.handler(req({ action: "reset", token, newPassword: "short" }), context());
  assert.equal(res.statusCode, 400, "weak password rejected, token not consumed");

  res = await h.handler(req({ action: "reset", token, newPassword: "brand-new-password-1" }), context());
  assert.equal(res.statusCode, 200);
  assert.ok(h.state.credentials, "new hash stored");
  assert.ok(h.state.revoked >= 1, "all sessions revoked");

  res = await h.handler(req({ action: "reset", token, newPassword: "another-password-12" }), context());
  assert.equal(res.statusCode, 400, "token cannot be reused");

  res = await h.handler(req({ email: ENV.ADMIN_EMAIL, password: "brand-new-password-1" }), context());
  assert.equal(res.statusCode, 200, "sign-in uses the DB hash override");
  res = await h.handler(req({ email: ENV.ADMIN_EMAIL, password: "env-password-123" }), context());
  assert.equal(res.statusCode, 401, "old env password no longer works after reset");
});

test("change password needs the current password and a signed-in admin", async () => {
  let h = loginHarness({ unauthenticated: true });
  let res = context();
  await h.handler(req({ action: "change", currentPassword: "env-password-123",
    newPassword: "brand-new-password-1" }), res);
  assert.equal(res.statusCode, 401);

  h = loginHarness();
  res = await h.handler(req({ action: "change", currentPassword: "wrong-password-123",
    newPassword: "brand-new-password-1" }), context());
  assert.equal(res.statusCode, 400);
  assert.equal(h.state.credentials, null);

  res = await h.handler(req({ action: "change", currentPassword: "env-password-123",
    newPassword: "brand-new-password-1" }), context());
  assert.equal(res.statusCode, 200);
  assert.ok(h.state.credentials);
});

test("admin-triggered citizen reset is generic, audited and auth-gated", async () => {
  let h = loginHarness({ unauthenticated: true });
  let res = context();
  await h.handler(req({ action: "citizen-reset", email: "citizen@example.test" }), res);
  assert.equal(res.statusCode, 401);

  h = loginHarness({ citizen: null });
  res = await h.handler(req({ action: "citizen-reset", email: "ghost@example.test" }), context());
  assert.equal(res.statusCode, 200);
  const generic = res.body;
  assert.ok(!h.calls.some((c) => c.query.includes("issue_citizen_email_token")));

  h = loginHarness({ citizen: { id: REPORT, email: "citizen@example.test" } });
  res = await h.handler(req({ action: "citizen-reset", email: "citizen@example.test" }), context());
  assert.deepEqual(res.body, generic);
  assert.ok(h.calls.some((c) => c.query.includes("issue_citizen_email_token")));
  assert.ok(h.calls.some((c) => c.query.includes("enqueue_citizen_auth_email")));
  assert.equal(h.state.audit.length, 1);
  assert.match(h.state.audit[0][2], /^[0-9a-f]{64}$/, "citizen email hashed in audit");
});

test("migration 015 and the simple UI stay within the function limit", () => {
  const migration = read("db/migrations/015_admin_simple.sql");
  for (const needle of ["admin_credentials", "admin_password_reset_tokens",
    "delete_admin_report", "SECURITY DEFINER", "admin_password_reset",
    "GRANT EXECUTE ON FUNCTION public.delete_admin_report(uuid,text,text,integer) TO haimechar_admin",
    "PREPARED, NOT APPLIED"]) {
    assert.ok(migration.includes(needle), "migration mentions " + needle);
  }
  assert.doesNotMatch(migration, /GRANT DELETE ON TABLE public\.reports/);
  const apiFiles = fs.readdirSync(path.join(root, "admin/api"))
    .filter((f) => f.endsWith(".js") && !f.endsWith(".test.js"));
  const authFiles = fs.readdirSync(path.join(root, "admin/api/auth"))
    .filter((f) => f.endsWith(".js"));
  assert.equal(apiFiles.length + authFiles.length, 12, "admin stays at 12 functions");
  const ui = read("admin/admin.js"), shell = read("admin/index.html");
  for (const needle of ["অনুমোদন · Approve", "মুছুন · Delete", "More options",
    "openApproveDialog", "openDeleteDialog", "summaryDraft"]) {
    assert.ok(ui.includes(needle), "UI has " + needle);
  }
  for (const needle of ["forgot-toggle", "reset-form", "change-password-form", "citizen-reset-form"]) {
    assert.ok(shell.includes(needle), "shell has " + needle);
  }
  assert.doesNotMatch(ui, /corrupt|fraudulent|guilty|fake/i);
});
