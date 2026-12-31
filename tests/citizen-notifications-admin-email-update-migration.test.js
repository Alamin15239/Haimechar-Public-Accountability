"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const migration = read("db/migrations/013_citizen_notifications_admin_email_update.sql");
const dispatcher = read("admin/api/_lib/email-outbox.js");
// Comments are prose, not statements: evaluate grants/policies on SQL only.
const statements = migration.split("\n").filter((line) => !line.trim().startsWith("--")).join("\n");

const GRANTED_COLUMNS = ["email_status", "email_attempts", "emailed_at", "last_error_code"];

test("migration 013 applies atomically and precedes 014", () => {
  const files = fs.readdirSync(path.join(root, "db/migrations")).filter((f) => f.endsWith(".sql")).sort();
  assert.equal(files.at(-4), "012_runtime_default_privilege_hardening.sql");
  assert.equal(files.at(-3), "013_citizen_notifications_admin_email_update.sql");
  assert.equal(files.at(-2), "014_report_geography.sql");
  assert.equal(files.at(-1), "015_admin_simple.sql");
  assert.match(statements, /^\s*BEGIN;/);
  assert.match(statements, /COMMIT;\s*$/);
});

test("haimechar_admin receives UPDATE on exactly the four dispatcher columns", () => {
  const grant = statements.match(
    /GRANT UPDATE \(([^)]+)\)\s+ON TABLE public\.citizen_notifications TO haimechar_admin;/
  );
  assert.ok(grant, "column-level UPDATE grant exists");
  const columns = grant[1].split(",").map((column) => column.trim()).sort();
  assert.deepEqual(columns, [...GRANTED_COLUMNS].sort());
});

test("no broad table-level UPDATE, DELETE or ALL grant is given to haimechar_admin", () => {
  assert.doesNotMatch(statements, /GRANT\s+(?:ALL(?:\s+PRIVILEGES)?|UPDATE|DELETE|TRUNCATE)\s+ON\s+(?:TABLE\s+)?public\.citizen_notifications\s+TO\s+haimechar_admin/i);
  assert.doesNotMatch(statements, /GRANT[^;]*\bTO\s+(?:PUBLIC|haimechar_runtime)\b/i);
  // Any inherited broad UPDATE is removed before the column grant is added.
  const revokeAt = statements.indexOf("REVOKE UPDATE ON TABLE public.citizen_notifications FROM haimechar_admin;");
  const grantAt = statements.indexOf("GRANT UPDATE (");
  assert.ok(revokeAt >= 0 && grantAt > revokeAt, "broad UPDATE revoked before column grant");
});

test("UPDATE RLS policy is restricted to dispatchable rows and dispatcher outcomes", () => {
  assert.match(statements, /ALTER TABLE public\.citizen_notifications ENABLE ROW LEVEL SECURITY;/);
  assert.match(
    statements,
    /DROP POLICY IF EXISTS citizen_notifications_admin_email_update\s+ON public\.citizen_notifications;/
  );
  assert.match(
    statements,
    /CREATE POLICY citizen_notifications_admin_email_update\s+ON public\.citizen_notifications\s+FOR UPDATE TO haimechar_admin\s+USING \(email_status IN \('queued', 'failed'\)\)/
  );
  assert.match(
    statements,
    /WITH CHECK \(\s*\(email_status = 'sent'\s+AND emailed_at IS NOT NULL\s+AND last_error_code IS NULL\)\s+OR \(email_status = 'failed'\s+AND last_error_code IS NOT NULL\)\s*\)/
  );
});

test("granted columns match every column the dispatcher updates on citizen_notifications", () => {
  const updates = [...dispatcher.matchAll(/UPDATE public\.citizen_notifications n SET ([^;]+?)\n\s+FROM /g)];
  assert.equal(updates.length, 2, "mark-sent and mark-failed updates found");
  const written = new Set();
  for (const [, assignments] of updates) {
    for (const assignment of assignments.split(/,\s*(?=[a-z_]+=)/)) {
      written.add(assignment.split("=")[0].trim());
    }
  }
  assert.deepEqual([...written].sort(), [...GRANTED_COLUMNS].sort());
});

test("migration changes no data and does not enable email or public intake", () => {
  assert.doesNotMatch(statements, /\b(INSERT INTO|DELETE FROM|UPDATE public\.(?!citizen_notifications)|REPORT_INTAKE|EMAIL_CRON_SECRET)\b/i);
  assert.match(migration, /only after an\s+-- isolated schema rehearsal/i);
  assert.match(migration, /Rollback \(manual, owner only/);
});
