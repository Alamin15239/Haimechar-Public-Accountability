"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const runbook = fs.readFileSync(path.join(__dirname, "..", "docs", "OPERATIONS.md"), "utf8");
const migrations = fs.readdirSync(path.join(__dirname, "..", "db", "migrations")).filter((f) => f.endsWith(".sql")).sort();
const workflows = fs.readdirSync(path.join(__dirname, "..", ".github", "workflows")).sort();

test("runbook covers every required incident scenario", () => {
  for (const heading of [
    "Scanner (Bouncer) outage", "Evidence gateway", "Database (Neon) outage",
    "Suspected exposure", "Deletion or correction request", "Administrator account revocation"
  ]) {
    assert.match(runbook, new RegExp("^### " + heading.replace(/[()]/g, "\\$&"), "m"), heading);
  }
  assert.match(runbook, /## 2\. Launch checklist/);
  assert.match(runbook, /## 4\. End-to-end acceptance/);
  assert.match(runbook, /## 6\. Retention/);
});

test("runbook names only variable names and hosts, never secret-shaped values", () => {
  assert.doesNotMatch(runbook, /bnc_live_[A-Za-z0-9]{4,}/);
  assert.doesNotMatch(runbook, /postgres(ql)?:\/\/[^:\s]+:[^@\s]+@/);
  assert.doesNotMatch(runbook, /\b[0-9a-f]{32,}\b/);
  assert.doesNotMatch(runbook, /-----BEGIN/);
  assert.doesNotMatch(runbook, /\b1x0000/);
  // Variable references appear as names only.
  for (const name of ["REPORT_INTAKE_PUBLIC_FORM_ENABLED", "EVIDENCE_UPLOAD_ENABLED", "CRON_SECRET", "R2_UPLOAD_GATEWAY_SECRET"]) {
    assert.ok(runbook.includes(name), name);
    // Boolean feature flags may show their on/off value; secrets never may.
    assert.doesNotMatch(runbook, new RegExp(name + "=(?!(?:true|false)\x60)[^\x60\\s]"), name + " must not carry a value");
  }
});

test("runbook references real files, the newest migration and the real workflows", () => {
  // Once the replay-protection migration lands, the runbook must reference it.
  if (migrations.includes("007_report_submission_key.sql")) assert.ok(runbook.includes("007_report_submission_key.sql"));
  if (migrations.includes("012_runtime_default_privilege_hardening.sql")) assert.ok(runbook.includes("012_runtime_default_privilege_hardening.sql"));
  assert.ok(runbook.includes(".github/workflows/production-health.yml"));
  assert.equal(workflows.includes("production-health.yml"), true);
  assert.match(runbook, /Rollback and recovery/);
});

test("migration 012 rehearsal requires production-equivalent role and object ownership", () => {
  assert.match(runbook, /fresh isolated non-production branch/);
  assert.match(runbook, /haimechar_owner/);
  assert.match(runbook, /CREATEROLE.*CREATEDB.*BYPASSRLS/);
  assert.match(runbook, /Do not apply migration 012 to either branch/);
  assert.match(runbook, /copy production data into non-production/i);
});

test("both Vercel projects stay within the function limit and the runbook counts match", () => {
  const countFunctions = (dir) => fs.readdirSync(path.join(__dirname, "..", dir), { recursive: true })
    .filter((f) => typeof f === "string" && f.endsWith(".js") && !f.endsWith(".test.js")
      && !f.split(path.sep).includes("_lib")).length;
  const publicCount = countFunctions("api");
  const adminCount = countFunctions(path.join("admin", "api"));
  assert.ok(publicCount <= 12, "public project exceeds the Vercel Hobby function limit");
  assert.ok(adminCount <= 12, "admin project exceeds the Vercel Hobby function limit");
  assert.ok(runbook.includes(`haimechar-public-accountability\` (Vercel, ${publicCount} functions)`),
    "runbook public function count is stale");
  assert.ok(runbook.includes(`haimechar-private-admin\` (Vercel, ${adminCount} functions`),
    "runbook admin function count is stale");
});

test("runbook forbids the actions the project constraints prohibit", () => {
  assert.match(runbook, /Never publish a report because a scanner/);
  assert.match(runbook, /Never change Cloudflare DNS/);
  assert.match(runbook, /Never call it manually in production/);
  assert.match(runbook, /Never store raw visitor addresses/);
});
