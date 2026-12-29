"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { prepareEvidenceFindingRows } = require("../admin/api/_lib/evidence-persistence-preparation");

const reportId = "123e4567-e89b-42d3-a456-426614174000";
const runId = "123e4567-e89b-42d3-a456-426614174010";
const evidenceId = "123e4567-e89b-42d3-a456-426614174001";
const otherEvidenceId = "123e4567-e89b-42d3-a456-426614174002";
const relatedReportId = "123e4567-e89b-42d3-a456-426614174003";
const finding = {
  report_id: reportId, evidence_id: evidenceId,
  finding_type: "metadata_location_privacy", severity: "info",
  confidence: 0.9, title: "Location metadata present",
  details: "GPS metadata was detected; review privacy implications."
};
const makeBatch = (findings = [finding]) => ({
  report_id: reportId, reviewOnly: true, findingCount: findings.length, findings
});
const prepare = (overrides = {}) => prepareEvidenceFindingRows({
  runId, trustedRunId: runId, trustedReportId: reportId,
  batch: makeBatch(), allowedEvidenceIds: [evidenceId], ...overrides
});

test("prepares minimal migration-compatible rows without database side effects", () => {
  const result = prepare();
  assert.equal(result.reviewOnly, true);
  assert.equal(result.rowCount, 1);
  assert.deepEqual(result.rows[0], {
    run_id: runId, report_id: reportId, evidence_id: evidenceId,
    finding_type: "metadata_location_privacy", severity: "info",
    confidence: 0.9, title: "Location metadata present",
    details: "GPS metadata was detected; review privacy implications.",
    source_label: null, source_url: null, related_report_id: null
  });
  assert.equal("verdict" in result, false);
});

test("requires an independently trusted run and report identity", () => {
  assert.throws(() => prepare({ trustedRunId: otherEvidenceId }), /trusted verification run/);
  assert.throws(() => prepare({ trustedReportId: otherEvidenceId }), /trusted report/);
});

test("allows report-level findings without evidence IDs, matching the nullable schema", () => {
  const reportFinding = { ...finding, evidence_id: null };
  const result = prepare({ batch: makeBatch([reportFinding]), allowedEvidenceIds: [] });
  assert.equal(result.rows[0].evidence_id, null);
});

test("rejects evidence IDs outside the trusted report evidence set", () => {
  assert.throws(() => prepare({
    batch: makeBatch([{ ...finding, evidence_id: otherEvidenceId }])
  }), /outside the trusted/);
});

test("requires related report IDs to be in the trusted related-report set", () => {
  const related = { ...finding, related_report_id: relatedReportId };
  assert.throws(() => prepare({ batch: makeBatch([related]) }), /trusted related-report set/);
  const result = prepare({
    batch: makeBatch([related]), allowedRelatedReportIds: [relatedReportId]
  });
  assert.equal(result.rows[0].related_report_id, relatedReportId);
});

test("rejects findings outside the migration allowlist", () => {
  assert.throws(() => prepare({
    batch: makeBatch([{ ...finding, finding_type: "fraud_verdict" }])
  }), /Unsupported migration finding_type/);
});

test("rejects unknown, verdict-like, and unapproved fields", () => {
  assert.throws(() => prepare({
    batch: makeBatch([{ ...finding, verdict: "false" }])
  }), /Unrecognized finding field/);
  assert.throws(() => prepare({
    batch: { ...makeBatch(), verdict: "false" }
  }), /Unrecognized batch field/);
});

test("validates severity, strict numeric confidence, and text limits", () => {
  for (const patch of [
    { severity: "critical" }, { confidence: 1.1 }, { confidence: "0.9" },
    { confidence: true }, { title: "" }, { details: "x".repeat(4001) }
  ]) {
    assert.throws(() => prepare({
      batch: makeBatch([{ ...finding, ...patch }])
    }));
  }
});

test("rejects unsafe source URLs", () => {
  for (const source_url of [
    "http://example.com", "https://user:pass@example.com", "https://127.0.0.1/path",
    "https://localhost/path", "https://example.com:8443/path",
    "https://example.com/path?token=x", "https://example.com/path#fragment"
  ]) {
    assert.throws(() => prepare({
      batch: makeBatch([{ ...finding, source_url }])
    }), /source_url/);
  }
  assert.equal(prepare({
    batch: makeBatch([{ ...finding, source_url: "https://example.com/source" }])
  }).rows[0].source_url, "https://example.com/source");
});

test("rejects malformed identifiers and oversized batches", () => {
  assert.throws(() => prepare({ runId: "bad" }), /runId/);
  assert.throws(() => prepare({ trustedRunId: "bad" }), /trustedRunId/);
  assert.throws(() => prepare({ allowedEvidenceIds: ["bad"] }), /allowed evidence ID/);
  const tooMany = Array.from({ length: 201 }, () => finding);
  assert.throws(() => prepare({ batch: makeBatch(tooMany) }), /Too many findings/);
});

// CI coverage for the persistence preparation boundary.
