"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const endpoint = read("admin/api/verification.js");
const schema = read("db/migrations/001_initial_schema.sql");
const privileges = read("db/migrations/004_runtime_least_privilege.sql");
const verificationMigration = read("db/migrations/006_ai_evidence_verification.sql");
const adminUi = read("admin/admin.js");

test("verification endpoint requires configured administrator authentication for both methods", () => {
  assert.match(endpoint, /if \(!config\(\)\) return res\.status\(503\)/);
  assert.match(endpoint, /const actor = await requireAdmin\(req, res\);\s*if \(!actor\) return;/);
  assert.match(endpoint, /\[\"GET\", \"POST\"\]/);
});

test("verification writes enforce the configured origin before creating a run", () => {
  const runHandler = endpoint.slice(endpoint.indexOf("async function runVerification"), endpoint.indexOf("async function readFindings"));
  assert.match(runHandler, /if \(!originAllowed\(req\)\) return res\.status\(403\)/);
  assert.ok(runHandler.indexOf("originAllowed(req)") < runHandler.indexOf("INSERT INTO public.report_verification_runs"));
});

test("verification audit event uses the existing report_events schema and admin grants", () => {
  assert.match(schema, /CREATE TABLE IF NOT EXISTS public\.report_events[\s\S]*?actor_id text[\s\S]*?event_type text[\s\S]*?note text/);
  assert.match(endpoint, /INSERT INTO public\.report_events\(report_id,actor_id,event_type,note\)/);
  assert.match(privileges, /GRANT SELECT, INSERT ON TABLE public\.report_events TO haimechar_admin/);
});

test("verification tables grant the admin role read and write access under RLS", () => {
  for (const table of ["report_verification_runs", "report_verification_findings", "evidence_analysis", "verification_sources"]) {
    assert.match(verificationMigration, new RegExp("ALTER TABLE public\." + table + " ENABLE ROW LEVEL SECURITY"));
    assert.match(verificationMigration, new RegExp("GRANT SELECT, INSERT, UPDATE ON public\." + table + " TO haimechar_admin"));
  }
});

test("verification endpoint never updates a report truth or publication status", () => {
  assert.doesNotMatch(endpoint, /UPDATE public\.reports/);
  assert.match(endpoint, /decision: \"human_review_required\"/);
});

test("audit logging happens before completion so audit failures cannot leave a completed run", () => {
  const auditWrite = endpoint.indexOf("INSERT INTO public.report_events");
  const completeWrite = endpoint.indexOf("SET status='completed'");
  assert.ok(auditWrite >= 0 && completeWrite > auditWrite);
  assert.match(endpoint, /WHERE id=\$\{runId\} AND status='running'[\s\S]*?RETURNING id/);
  assert.match(endpoint, /if \(!completedRows\.length\) throw new Error/);
});

test("partial verification failures retain a partial status when findings were saved", () => {
  assert.match(endpoint, /let findingsInserted = 0/);
  assert.match(endpoint, /findingsInserted \+= 1/);
  assert.match(endpoint, /status=\$\{findingsInserted > 0 \? "partial" : "failed"\}/);
  assert.match(endpoint, /partial results require administrator review/);
});

test("GET findings are scoped to the newest run shown by the admin interface", () => {
  const readHandler = endpoint.slice(endpoint.indexOf("async function readFindings"), endpoint.indexOf("module.exports"));
  assert.match(readHandler, /ORDER BY created_at DESC, id DESC LIMIT 10/);
  assert.match(readHandler, /AND run_id=\([\s\S]*?ORDER BY created_at DESC, id DESC LIMIT 1/);
  assert.match(readHandler, /ORDER BY created_at DESC, id DESC LIMIT 150/);
});


test("verification runs are serialized per report and abandoned runs are audibly recovered", () => {
  assert.match(verificationMigration, /CREATE UNIQUE INDEX IF NOT EXISTS verification_runs_one_running_per_report_idx[\s\S]*?WHERE status = 'running'/);
  assert.match(endpoint, /started_at < now\(\) - interval '15 minutes'/);
  assert.match(endpoint, /ai_verification_stale_run_recovered/);
  assert.match(endpoint, /error\?\.code === "23505"/);
  assert.match(endpoint, /res\.status\(409\)/);
});


test("admin UI reloads persisted partial findings after a verification request fails", () => {
  const handler = adminUi.slice(adminUi.indexOf("async function runVerification"), adminUi.indexOf("async function loadVerification"));
  assert.match(handler, /catch\(error\)[\s\S]*?await loadVerification\(c\)/);
});

test("verification findings pass through trusted persistence preparation before SQL insertion", () => {
  assert.match(endpoint, /evidence-persistence-preparation/);
  assert.match(endpoint, /trustedRunId:\s*runId/);
  assert.match(endpoint, /trustedReportId:\s*reports\[0\]\.id/);
  assert.match(endpoint, /allowedEvidenceIds:\s*evidence\.map/);
  assert.match(endpoint, /allowedRelatedReportIds/);
  assert.match(endpoint, /prepared\.rows/);
  assert.match(endpoint, /source_label,source_url,related_report_id/);
  assert.match(endpoint, /FROM current_evidence current/);
});

test("duplicate-evidence scope matches the exact 50 evidence IDs authorized for persistence", () => {
  const duplicateQuery = endpoint.slice(endpoint.indexOf("WITH current_evidence"), endpoint.indexOf("const similarReports"));
  assert.match(duplicateQuery, /WHERE report_id=\$\{reportId\}[\s\S]*?ORDER BY uploaded_at DESC, id DESC LIMIT 50/);
  assert.doesNotMatch(duplicateQuery, /WHERE report_id=\$\{reportId\} AND sha256_hex IS NOT NULL/);
  assert.match(duplicateQuery, /current\.sha256_hex IS NOT NULL/);
});
