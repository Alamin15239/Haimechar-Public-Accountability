"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const migration = read("db/migrations/007_report_submission_key.sql");
const initialSchema = read("db/migrations/001_initial_schema.sql");
const leastPrivilege = read("db/migrations/004_runtime_least_privilege.sql");
const intakeRoute = read("api/reports.js");
// Comments are prose, not statements: evaluate grants/policies on SQL only.
const statements = migration.split("\n").filter((line) => !line.trim().startsWith("--")).join("\n");
const prose = migration.replace(/^--\s?/gm, "");

test("migrations remain ordered and the replay-protection migration follows 006", () => {
  const files = fs.readdirSync(path.join(root, "db/migrations")).filter((f) => f.endsWith(".sql")).sort();
  const index = files.indexOf("009_citizen_accounts.sql");
  assert.ok(index > 0, "009 citizen migration exists after earlier migrations");
  assert.equal(files[index - 3], "006_ai_evidence_verification.sql");
  assert.equal(files[index - 2], "007_report_submission_key.sql");
  assert.equal(files[index - 1], "008_admin_session_revocation.sql");
  assert.equal(files[index + 1], "010_resend_email_outbox.sql");
  assert.equal(files[index + 2], "011_citizen_email_tokens.sql");
  assert.equal(files[index + 3], "012_runtime_default_privilege_hardening.sql");
  assert.equal(files[index + 4], "013_citizen_notifications_admin_email_update.sql");
  assert.equal(files[index + 5], "014_report_geography.sql");
  assert.equal(files.at(-1), "014_report_geography.sql");
});

test("the submission key column and its unique index are idempotent and nullable", () => {
  assert.match(migration, /ALTER TABLE public\.reports\s+ADD COLUMN IF NOT EXISTS submission_key uuid;/);
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS reports_submission_key_idx\s+ON public\.reports\(submission_key\)\s+WHERE submission_key IS NOT NULL;/);
  assert.doesNotMatch(initialSchema, /submission_key/, "existing reports need no backfill");
});

test("the replay-protection migration grants no new privileges and changes no RLS policy", () => {
  assert.doesNotMatch(statements, /GRANT|REVOKE|POLICY|ROW LEVEL SECURITY/i);
  // The runtime role's existing INSERT grant is what the intake route relies on.
  assert.match(leastPrivilege, /GRANT SELECT, INSERT ON TABLE public\.reports TO haimechar_runtime;/);
  assert.match(leastPrivilege, /REVOKE UPDATE, DELETE ON TABLE public\.reports FROM haimechar_runtime;/);
});

test("the intake route only relies on the column through the ON CONFLICT guard and a keyed lookup", () => {
  assert.match(intakeRoute, /ON CONFLICT \(submission_key\) WHERE submission_key IS NOT NULL DO NOTHING/);
  assert.match(intakeRoute, /WHERE submission_key = \$\{submissionKey\} LIMIT 1/);
  // column list, ON CONFLICT target, ON CONFLICT predicate, keyed lookup
  assert.equal((intakeRoute.match(/submission_key/g) || []).length, 4);
});

test("the migration documents that it must precede deployment of the intake route", () => {
  assert.match(prose, /BEFORE deploying code that\s+writes the submission_key column/);
  assert.match(prose, /Intake fails closed if the column is absent/);
});

test("administrator session migration restricts session registry access to the admin role", () => {
  const migration = read("db/migrations/008_admin_session_revocation.sql");
  assert.match(migration, /session_hash text PRIMARY KEY/);
  assert.match(migration, /REVOKE ALL PRIVILEGES ON TABLE public\.admin_sessions FROM haimechar_runtime/);
  assert.match(migration, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.admin_sessions TO haimechar_admin/);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
});

test("citizen migration adds private ownership, sessions, recovery and deletion controls", () => {
  const citizen = read("db/migrations/009_citizen_accounts.sql");
  assert.match(citizen, /CREATE TABLE IF NOT EXISTS public\.citizen_accounts/);
  assert.match(citizen, /CREATE TABLE IF NOT EXISTS public\.citizen_sessions/);
  assert.match(citizen, /CREATE TABLE IF NOT EXISTS public\.citizen_recovery_codes/);
  assert.match(citizen, /ADD COLUMN IF NOT EXISTS citizen_id uuid/);
  assert.match(citizen, /CREATE TABLE IF NOT EXISTS public\.citizen_notifications/);
  assert.match(citizen, /CREATE OR REPLACE FUNCTION public\.delete_citizen_report/);
  assert.match(citizen, /SECURITY DEFINER/);
  assert.match(citizen, /GRANT EXECUTE ON FUNCTION public\.delete_citizen_report/);
});

test("citizen email migration stores only token hashes and exposes narrowly scoped queue functions", () => {
  const email = read("db/migrations/011_citizen_email_tokens.sql");
  assert.ok(email.includes("CREATE TABLE IF NOT EXISTS public.citizen_email_tokens"));
  assert.match(email, /token_hash text NOT NULL UNIQUE/);
  assert.match(email, /expires_at timestamptz NOT NULL/);
  assert.match(email, /consumed_at timestamptz/);
  assert.match(email, /FOR UPDATE/);
  assert.match(email, /interval '24 hours'/);
  assert.match(email, /interval '30 minutes'/);
  assert.ok(email.includes("CREATE OR REPLACE FUNCTION public.issue_citizen_email_token"));
  assert.ok(email.includes("CREATE OR REPLACE FUNCTION public.enqueue_citizen_auth_email"));
  assert.match(email, /SECURITY DEFINER/g);
  assert.ok(email.includes("GRANT EXECUTE ON FUNCTION public.issue_citizen_email_token"));
  assert.ok(email.includes("GRANT EXECUTE ON FUNCTION public.enqueue_citizen_auth_email"));
  assert.ok(email.includes("REVOKE ALL PRIVILEGES ON public.citizen_email_tokens FROM PUBLIC"));
  assert.doesNotMatch(email, /GRANT .* ON TABLE public\.email_outbox TO haimechar_runtime/i);
});
