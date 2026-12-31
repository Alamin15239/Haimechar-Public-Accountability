"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { buildDeterministicFindings, normalizeText } = require("../admin/api/_lib/verification-engine");

const base = {
  id: "11111111-1111-4111-8111-111111111111",
  title: "Road damaged near market",
  description: "The public road is damaged near the market.",
  location_text: "Chandpur bazar",
  incident_date: "2026-12-20",
  submitted_at: "2026-12-21T12:00:00.000Z"
};

test("normalizes Unicode text and punctuation consistently", () => {
  assert.equal(normalizeText("  ROAD—Damaged!  "), "road damaged");
});

test("does not flag consistent report data without duplicates", () => {
  assert.deepEqual(buildDeterministicFindings({ report: base }), []);
});

test("flags future incident date as an inconsistency, not a false claim", () => {
  const findings = buildDeterministicFindings({
    report: { ...base, incident_date: "2026-12-25" }
  });
  assert.equal(findings[0].finding_type, "date_mismatch");
  assert.match(findings[0].details, /requires administrator review/);
});

test("flags even a next-calendar-day incident date", () => {
  const findings = buildDeterministicFindings({
    report: { ...base, incident_date: "2026-12-22" }
  });
  assert.equal(findings[0].finding_type, "date_mismatch");
});

test("flags missing location as informational", () => {
  const findings = buildDeterministicFindings({
    report: { ...base, location_text: null }
  });
  assert.equal(findings[0].finding_type, "location_unverified");
  assert.equal(findings[0].severity, "info");
});

test("flags exact file duplicates without calling the report false", () => {
  const findings = buildDeterministicFindings({
    report: base,
    duplicateEvidence: [{
      evidence_id: "22222222-2222-4222-8222-222222222222",
      related_report_id: "33333333-3333-4333-8333-333333333333"
    }]
  });
  assert.equal(findings[0].finding_type, "exact_duplicate");
  assert.match(findings[0].details, /not that either report is false/);
});

test("flags exact matching report text for human review only", () => {
  const findings = buildDeterministicFindings({
    report: base,
    similarReports: [{
      id: "33333333-3333-4333-8333-333333333333",
      title: "ROAD damaged near market",
      description: "Different description"
    }]
  });
  assert.equal(findings[0].finding_type, "text_inconsistency");
  assert.match(findings[0].details, /not proof of a false complaint/);
});

test("flags any non-clean attachment as a security review issue", () => {
  const findings = buildDeterministicFindings({
    report: base,
    evidence: [{ scan_status: "pending" }]
  });
  assert.equal(findings[0].finding_type, "manual_review");
  assert.equal(findings[0].severity, "high");
});
