"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createVerificationHandler, REVIEW_OUTCOMES } = require("../admin/api/verification");
const { createReportUpdateHandler } = require("../admin/api/report-update");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const adminUi = read("admin/admin.js");
const adminShell = read("admin/index.html");
const verificationMigration = read("db/migrations/006_ai_evidence_verification.sql");

const REPORT = "11111111-2222-4333-8444-555555555555";
const FINDING = "6d9a8f7e-6b5c-4d3e-8f2a-1b0c9d8e7f6a";
const ACTOR = { email: "admin@example.test" };

function context() {
  return {
    statusCode: 200, headers: {}, body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; }
  };
}

function verificationHarness({ sql: sqlImpl, unauthenticated = false, unconfigured = false, wrongOrigin = false } = {}) {
  const calls = [];
  const sql = async (strings, ...values) => {
    const query = strings.join("?");
    calls.push({ query, values });
    if (sqlImpl) return sqlImpl(query, values);
    if (query.includes("UPDATE public.report_verification_findings")) return [{ report_id: REPORT }];
    throw new Error("Unexpected SQL statement: " + query.slice(0, 40));
  };
  const handler = createVerificationHandler({
    env: { ADMIN_DATABASE_URL: "postgres://admin:synthetic@example.test/db" },
    neon: () => sql,
    config: () => !unconfigured,
    requireAdmin: (req, res) => { if (unauthenticated) { res.status(401).json({ error: "Administrator authentication required" }); return null; } return ACTOR; },
    originAllowed: () => !wrongOrigin
  });
  return { handler, calls };
}

const review = (overrides = {}) => ({ method: "POST", body: { findingId: FINDING, outcome: "dismissed", note: "  Not relevant to this case.  " }, ...overrides });

test("a human disposition updates the finding and writes its audit event in one statement", async () => {
  const { handler, calls } = verificationHarness();
  const res = await handler(review(), context());
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { reviewed: true, findingId: FINDING, outcome: "dismissed" });
  assert.equal(calls.length, 1, "disposition and audit event commit atomically");
  const [{ query, values }] = calls;
  assert.match(query, /UPDATE public\.report_verification_findings\s+SET reviewer_outcome=\?, reviewed_at=now\(\), reviewed_by=\?/);
  assert.match(query, /INSERT INTO public\.report_events\(report_id,actor_id,event_type,note\)/);
  assert.match(query, /'ai_verification_finding_reviewed'/);
  assert.match(query, /FROM reviewed\s+RETURNING report_id/);
  assert.equal(values[0], "dismissed");
  assert.equal(values[1], ACTOR.email, "the reviewer is recorded");
  assert.equal(values[2], FINDING);
  assert.equal(values[5], "Not relevant to this case.", "note is trimmed");
  assert.equal(res.headers["Cache-Control"], "private, no-store, max-age=0");
});

test("dispositions are limited to the three schema outcomes and never change the report", async () => {
  assert.deepEqual([...REVIEW_OUTCOMES].sort(), ["confirmed", "dismissed", "needs_more_evidence"]);
  for (const outcome of ["confirmed", "dismissed", "needs_more_evidence"]) {
    assert.match(verificationMigration, new RegExp("'" + outcome + "'"), "schema must accept " + outcome);
    const { handler } = verificationHarness();
    assert.equal((await handler(review({ body: { findingId: FINDING, outcome } }), context())).statusCode, 200);
  }
  const { handler, calls } = verificationHarness();
  await handler(review(), context());
  assert.doesNotMatch(calls[0].query, /UPDATE public\.reports|public_approved_at|verification_status|status=/);
});

test("invalid finding ids and outcomes are rejected before any database access", async () => {
  const { handler, calls } = verificationHarness();
  for (const body of [
    { findingId: "not-a-uuid", outcome: "dismissed" },
    { findingId: FINDING, outcome: "guilty" },
    { findingId: FINDING, outcome: "true" },
    { findingId: FINDING },
    { findingId: FINDING, outcome: ["dismissed"] },
    { findingId: [FINDING], outcome: "dismissed" },
    { findingId: FINDING, outcome: { value: "dismissed" } }
  ]) {
    const res = await handler({ method: "POST", body }, context());
    assert.equal(res.statusCode, 400, JSON.stringify(body));
  }
  assert.equal(calls.length, 0);
  // A POST without a finding id is a verification run request, not a disposition.
  for (const body of [{ outcome: "dismissed" }, null, "string", []]) {
    const res = await handler({ method: "POST", body }, context());
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /report reference/);
  }
  assert.equal(calls.length, 0);
});

test("finding review requires configuration, authentication and the configured origin", async () => {
  const unconfigured = await verificationHarness({ unconfigured: true }).handler(review(), context());
  assert.equal(unconfigured.statusCode, 503);
  const denied = context();
  await verificationHarness({ unauthenticated: true }).handler(review(), denied);
  assert.equal(denied.statusCode, 401, "the 401 is written by the auth guard");
  const wrongOrigin = await verificationHarness({ wrongOrigin: true }).handler(review(), context());
  assert.equal(wrongOrigin.statusCode, 403);
  assert.equal((await verificationHarness({ wrongOrigin: true, sql: () => { throw new Error("must not query"); } }).handler(review(), context())).statusCode, 403);
});

test("an unknown finding returns 404 and a database failure returns a generic 503 without details", async () => {
  const missing = await verificationHarness({ sql: () => [] }).handler(review(), context());
  assert.equal(missing.statusCode, 404);
  const failure = await verificationHarness({ sql: () => { throw new Error("relation details"); } }).handler(review(), context());
  assert.equal(failure.statusCode, 503);
  assert.deepEqual(failure.body, { error: "The review outcome could not be saved" });
});

test("GET returns the newest run and its findings without recording a disposition", async () => {
  const run = { id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", status: "completed" };
  const finding = { id: FINDING, run_id: run.id, finding_type: "missing_location" };
  const { handler, calls } = verificationHarness({
    sql: (query) => query.includes("report_verification_runs") && !query.includes("report_verification_findings")
      ? [run]
      : [finding]
  });
  const get = await handler({ method: "GET", query: { reportId: REPORT }, body: { findingId: FINDING, outcome: "dismissed" } }, context());
  assert.equal(get.statusCode, 200);
  assert.deepEqual(get.body, { runs: [run], findings: [finding] });
  assert.equal(calls.length, 2);
  assert.ok(calls.every(({ query }) => !query.includes("UPDATE")), "GET must not write");
});

test("GET never records a disposition and non-GET/POST methods are refused", async () => {
  const { handler, calls } = verificationHarness({ sql: () => { throw new Error("no"); } });
  const get = await handler({ method: "GET", query: { reportId: REPORT }, body: { findingId: FINDING, outcome: "dismissed" } }, context());
  assert.equal(get.statusCode, 503);
  assert.deepEqual(get.body, { error: "Verification results are temporarily unavailable" });
  assert.equal(calls.length, 1);
  assert.doesNotMatch(calls[0].query, /UPDATE/);
  const put = await handler({ method: "PUT", body: { findingId: FINDING, outcome: "dismissed" } }, context());
  assert.equal(put.statusCode, 405);
  assert.equal(put.headers.Allow, "GET, POST");
});

/* ------------------------- report-update: publication ------------------------- */

function updateHarness({ consent = true, rows = [{ report_id: REPORT }], approved = [false], unauthenticated = false, wrongOrigin = false } = {}) {
  const calls = [];
  const sql = async (strings, ...values) => {
    const query = strings.join("?");
    calls.push({ query, values });
    if (query.includes("WITH previous AS")) return rows;
    if (query.includes("SELECT public_approved_at IS NOT NULL")) return approved.map((a) => ({ approved: a, publication_consent: consent }));
    throw new Error("Unexpected SQL statement");
  };
  const handler = createReportUpdateHandler({
    env: {},
    neon: () => sql,
    config: () => true,
    requireAdmin: (req, res) => { if (unauthenticated) { res.status(401).json({ error: "x" }); return null; } return ACTOR; },
    originAllowed: () => !wrongOrigin,
    logger: { error() {} }
  });
  return { handler, calls };
}

const reviewBody = (overrides = {}) => ({
  id: REPORT, status: "resolved", verificationStatus: "verified",
  publicSummary: "A neutral synthetic summary that is long enough for display.",
  reviewNote: "Synthetic review note.", ...overrides
});

test("saving a review never publishes unless approvePublication is explicitly true", async () => {
  const implicit = updateHarness();
  const res = await implicit.handler({ method: "POST", body: reviewBody() }, context());
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.publicApproved, false);
  const approveValue = implicit.calls[0].values.find((value) => typeof value === "boolean");
  assert.equal(approveValue, false, "the approval flag defaults to false");
  assert.match(implicit.calls[0].query, /CASE WHEN \? AND previous\.publication_consent=true AND/);

  for (const value of ["true", 1, "yes", null]) {
    const h = updateHarness();
    await h.handler({ method: "POST", body: reviewBody({ approvePublication: value }) }, context());
    assert.equal(h.calls[0].values.find((v) => typeof v === "boolean"), false, String(value));
  }
});

test("explicit approval with the reviewer's confirmation publishes only when every condition holds", async () => {
  const ok = updateHarness({ approved: [true] });
  const res = await ok.handler({ method: "POST", body: reviewBody({ approvePublication: true, publicationChecks: true }) }, context());
  assert.equal(res.body.publicApproved, true);
  assert.match(ok.calls[0].query, /Explicitly approved for public display after verification, privacy review and right-of-reply handling/);

  const noConsent = updateHarness({ consent: false });
  assert.equal((await noConsent.handler({ method: "POST", body: reviewBody({ approvePublication: true, publicationChecks: true }) }, context())).body.publicApproved, false);
  const unverified = updateHarness();
  assert.equal((await unverified.handler({ method: "POST", body: reviewBody({ approvePublication: true, publicationChecks: true, verificationStatus: "in_progress" }) }, context())).body.publicApproved, false);
  const shortSummary = updateHarness();
  await shortSummary.handler({ method: "POST", body: reviewBody({ approvePublication: true, publicationChecks: true, publicSummary: "too short" }) }, context());
  assert.match(shortSummary.calls[0].query, /Publication approval requested but the publication conditions were not met; nothing was published/);
  const rejectedStatus = updateHarness();
  assert.equal((await rejectedStatus.handler({ method: "POST", body: reviewBody({ approvePublication: true, publicationChecks: true, status: "rejected" }) }, context())).body.publicApproved, false);
});

test("approval without the reviewer's confirmation is refused and nothing is written", async () => {
  const h = updateHarness();
  const res = await h.handler({ method: "POST", body: reviewBody({ approvePublication: true }) }, context());
  assert.equal(res.statusCode, 400);
  assert.equal(h.calls.length, 0);
});

test("approval with unmet conditions returns the exact plain-language list of what is still needed", async () => {
  const approve = { approvePublication: true, publicationChecks: true };
  // AL's case: unverified + empty summary + status received, consent granted.
  const al = updateHarness();
  const alRes = await al.handler({ method: "POST", body: reviewBody({ ...approve, status: "received", verificationStatus: "unverified", publicSummary: "" }) }, context());
  assert.equal(alRes.statusCode, 200);
  assert.equal(alRes.body.publicApproved, false);
  assert.deepEqual(alRes.body.publicationUnmet, [
    "Verification status is not “verified” (currently “unverified”).",
    "Public summary is missing or shorter than 20 characters (currently 0 characters).",
    "Case status “received” cannot be published; use under_review, verification, referred or resolved."
  ]);
  assert.match(alRes.body.message, /^Saved, but nothing was published\. Still needed: /);
  for (const item of alRes.body.publicationUnmet) assert.ok(alRes.body.message.includes(item));

  const singles = [
    [{ verificationStatus: "in_progress" }, ["Verification status is not “verified” (currently “in_progress”)."]],
    [{ publicSummary: "too short" }, ["Public summary is missing or shorter than 20 characters (currently 9 characters)."]],
    [{ status: "rejected" }, ["Case status “rejected” cannot be published; use under_review, verification, referred or resolved."]]
  ];
  for (const [overrides, expected] of singles) {
    const h = updateHarness();
    const res = await h.handler({ method: "POST", body: reviewBody({ ...approve, ...overrides }) }, context());
    assert.deepEqual(res.body.publicationUnmet, expected, JSON.stringify(overrides));
  }

  const noConsent = updateHarness({ consent: false });
  const noConsentRes = await noConsent.handler({ method: "POST", body: reviewBody(approve) }, context());
  assert.deepEqual(noConsentRes.body.publicationUnmet, ["The reporter did not consent to publication."]);

  // Summary over the maximum is truncated by the handler, not an unmet condition.
  const long = updateHarness({ approved: [true] });
  const longRes = await long.handler({ method: "POST", body: reviewBody({ ...approve, publicSummary: "x".repeat(2500) }) }, context());
  assert.equal(longRes.body.publicApproved, true);
  assert.deepEqual(longRes.body.publicationUnmet, []);
});

test("published and no-approval saves keep their messages with an empty unmet list", async () => {
  const ok = updateHarness({ approved: [true] });
  const okRes = await ok.handler({ method: "POST", body: reviewBody({ approvePublication: true, publicationChecks: true }) }, context());
  assert.equal(okRes.body.message, "Saved. Explicitly approved for public display.");
  assert.deepEqual(okRes.body.publicationUnmet, []);

  const plain = updateHarness();
  const plainRes = await plain.handler({ method: "POST", body: reviewBody() }, context());
  assert.equal(plainRes.body.publicApproved, false);
  assert.equal(plainRes.body.message, "Saved. Nothing was published.");
  assert.deepEqual(plainRes.body.publicationUnmet, [], "no approval requested means no unmet list");
});

test("approval without confirmation lists the confirmation plus locally known unmet conditions", async () => {
  const h = updateHarness();
  const res = await h.handler({ method: "POST", body: reviewBody({ approvePublication: true, status: "received", verificationStatus: "unverified", publicSummary: "" }) }, context());
  assert.equal(res.statusCode, 400);
  assert.equal(h.calls.length, 0, "nothing is written");
  assert.deepEqual(res.body.publicationUnmet, [
    "Confirm that verification, privacy review and right-of-reply handling are complete.",
    "Verification status is not “verified” (currently “unverified”).",
    "Public summary is missing or shorter than 20 characters (currently 0 characters).",
    "Case status “received” cannot be published; use under_review, verification, referred or resolved."
  ]);
  assert.match(res.body.message, /^Nothing was saved or published\. Still needed: /);
});

test("admin UI lists every publication condition and renders the unmet list accessibly", () => {
  assert.match(adminUi, /Publication needs ALL of these in the same save/);
  assert.match(adminUi, /reporter consent to publication, verification status “verified”, a public summary of at least 20 characters, and case status under_review, verification, referred or resolved/);
  assert.match(adminUi, /saving again without this box ticked withdraws an earlier approval and unpublishes the case/);
  assert.match(adminUi, /id="save-result" role="status" aria-live="polite"/);
  assert.match(adminUi, /function showSaveResult\(result,fallback\)/);
  assert.match(adminUi, /Saved, but nothing was published\. Still needed:/);
  assert.match(adminUi, /unmet\.map\(item=>"<li>"\+safe\(item\)\+"<\/li>"\)/);
  assert.match(adminUi, /error\.data=data/, "API errors keep the unmet list for display");
});

test("report update keeps its authentication, origin and validation guards", async () => {
  const denied = context();
  await updateHarness({ unauthenticated: true }).handler({ method: "POST", body: reviewBody() }, denied);
  assert.equal(denied.statusCode, 401);
  assert.equal((await updateHarness({ wrongOrigin: true }).handler({ method: "POST", body: reviewBody() }, context())).statusCode, 403);
  const invalid = updateHarness();
  assert.equal((await invalid.handler({ method: "POST", body: reviewBody({ status: "published" }) }, context())).statusCode, 400);
  assert.equal(invalid.calls.length, 0);
  const missing = updateHarness({ rows: [] });
  assert.equal((await missing.handler({ method: "POST", body: reviewBody() }, context())).statusCode, 404);
  const method = await updateHarness().handler({ method: "GET", body: {} }, context());
  assert.equal(method.statusCode, 405);
});

/* ------------------------------- admin UI ------------------------------- */

test("admin UI labels verification output as an automated suggestion and offers the three human decisions", () => {
  assert.match(adminUi, /Automated suggestion — a reviewer must decide whether it is relevant\. It is not a conclusion about the report\./);
  assert.match(adminUi, /const OUTCOME_LABELS=\{confirmed:"Confirmed relevant",dismissed:"Dismissed",needs_more_evidence:"Needs more evidence"\}/);
  assert.match(adminUi, /api\("\/api\/verification",\{method:"POST",body:JSON\.stringify\(\{findingId:id,outcome,note\}\)\}\)/);
  assert.doesNotMatch(adminUi, /corrupt|fraudulent|guilty|fake/i);
});

test("admin UI requires an explicit, confirmed publication approval control", () => {
  assert.match(adminUi, /approve-publication/);
  assert.match(adminUi, /approvePublication:\$\("#approve-publication"\)\?\.checked===true,publicationChecks:\$\("#approve-publication"\)\?\.checked===true/);
  assert.match(adminUi, /Approve for public display\. I confirm the facts were independently verified/);
  assert.match(adminUi, /The reporter did not consent to publication, so this case cannot be published\./);
});

test("admin UI offers queue search and filters without adding server functions", () => {
  assert.match(adminShell, /id="case-search"/);
  assert.match(adminShell, /id="case-status-filter"/);
  assert.match(adminUi, /function matchesFilters\(c\)/);
  const functions = fs.readdirSync(path.join(root, "admin/api"), { recursive: true })
    .filter((f) => typeof f === "string" && f.endsWith(".js") && !f.endsWith(".test.js") && !f.includes("_lib"));
  assert.equal(functions.length, 12, "Vercel Hobby allows at most 12 functions per deployment");
});

test("citizen status notifications are emitted only for real transitions and email only for verified accounts", async () => {
  const h = updateHarness();
  const res = await h.handler({ method: "POST", body: reviewBody() }, context());
  assert.equal(res.statusCode, 200);
  const { query } = h.calls[0];
  assert.match(query, /previous\.status IS DISTINCT FROM changed\.status/,
    "unchanged status must not create another citizen notification");
  assert.match(query, /CASE WHEN account\.email_verified_at IS NOT NULL THEN 'queued' ELSE 'skipped' END/,
    "unverified citizens still receive the in-app notification but no email queue entry");
  assert.match(query, /WHERE account\.email_verified_at IS NOT NULL/);
  assert.match(query, /ON CONFLICT \(idempotency_key\) DO NOTHING/);
  assert.match(query, /'citizen-report-status:' \|\| notification_inserted\.id::text/);
});
