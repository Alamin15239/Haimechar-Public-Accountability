"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const migration = fs.readFileSync(
  path.join(__dirname, "..", "db", "migrations", "012_runtime_default_privilege_hardening.sql"),
  "utf8"
);

test("migration applies atomically", () => {
  assert.match(migration, /^\s*--[\s\S]*?BEGIN;/);
  assert.match(migration, /COMMIT;\s*$/);
});

test("new public tables and sequences no longer inherit broad application-role grants", () => {
  assert.match(migration, /ALTER DEFAULT PRIVILEGES FOR ROLE haimechar_owner IN SCHEMA public\s+REVOKE ALL ON TABLES FROM haimechar_runtime, haimechar_admin;/);
  assert.match(migration, /ALTER DEFAULT PRIVILEGES FOR ROLE haimechar_owner IN SCHEMA public\s+REVOKE ALL ON SEQUENCES FROM haimechar_runtime, haimechar_admin;/);
  assert.match(migration, /REVOKE ALL PRIVILEGES ON SEQUENCE public\.admin_login_attempts_id_seq\s+FROM haimechar_runtime;/);
  assert.doesNotMatch(migration, /GRANT\s+ALL\s+PRIVILEGES?\s+ON\s+(?:TABLES|SEQUENCES)/i);
});

test("citizen table grants are reset before the intended per-role privileges are restored", () => {
  assert.match(migration, /REVOKE ALL PRIVILEGES ON TABLE[\s\S]*?public\.email_outbox\s+FROM haimechar_runtime, haimechar_admin;/);
  const expected = [
    /GRANT SELECT, INSERT, UPDATE\s+ON TABLE public\.citizen_accounts TO haimechar_runtime;/,
    /GRANT SELECT, INSERT, UPDATE\s+ON TABLE public\.citizen_accounts TO haimechar_admin;/,
    /GRANT SELECT, INSERT, UPDATE, DELETE\s+ON TABLE public\.citizen_sessions TO haimechar_runtime;/,
    /GRANT SELECT, INSERT, UPDATE, DELETE\s+ON TABLE public\.citizen_recovery_codes TO haimechar_runtime;/,
    /GRANT SELECT, INSERT, UPDATE\s+ON TABLE public\.citizen_notifications TO haimechar_runtime;/,
    /GRANT SELECT, INSERT\s+ON TABLE public\.citizen_notifications TO haimechar_admin;/,
    /GRANT INSERT\s+ON TABLE public\.citizen_deletion_audit TO haimechar_runtime;/,
    /GRANT SELECT, INSERT, DELETE\s+ON TABLE public\.citizen_auth_attempts TO haimechar_runtime;/,
    /GRANT SELECT, INSERT, UPDATE\s+ON TABLE public\.citizen_email_tokens TO haimechar_runtime;/,
    /GRANT SELECT, INSERT, UPDATE\s+ON TABLE public\.email_outbox TO haimechar_admin;/,
    /GRANT SELECT, INSERT, UPDATE, DELETE\s+ON TABLE public\.admin_sessions TO haimechar_admin;/
  ];
  for (const pattern of expected) assert.match(migration, pattern, pattern.toString());
});

test("migration does not add production data changes or open report intake", () => {
  assert.doesNotMatch(migration, /\b(INSERT INTO|UPDATE public\.reports|DELETE FROM public\.reports|REPORT_INTAKE)/i);
  assert.match(migration, /after an isolated schema rehearsal/i);
});
