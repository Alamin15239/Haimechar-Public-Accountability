"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { prepareEvidenceFindingRows } = require("../admin/api/_lib/evidence-persistence-preparation");

const reportId = "123e4567-e89b-42d3-a456-426614174000";
const runId = "123e4567-e89b-42d3-a456-426614174010";
const evidenceId = "123e4567-e89b-42d3-a456-426614174001";
const otherEvidenceId = "123e4567-e89b-42d3-a456-426614174002";
const finding = {
  report_id: reportId, evidence_id: evidenceId,
  finding_type: "metadata_location_privacy", severity: "info",
  confidence: 0.9, title: "Location metadata present",
  details: "GPS metadata was detected; review privacy implications."
};
const makeBatch = (findings = [finding]) => ({
  report_id: reportId, reviewOnly: true, findingCount: findings.length, findings
});

test("prepares minimal migration-compatible rows without database side effects", () => {
  const result = prepareEvidenceFindingRows({
    runId, trustedReportId: reportId, batch: makeBatch(), allowedEvidenceIds: [evidenceId]
  });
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

test("rejects findings outside the migration allowlist", () => {
  assert.throws(() => prepareEvidenceFindingRows({
    runId, trustedReportId: reportId, batch: makeBatch([{ ...finding, finding_type: "fraud_verdict" }]),
    allowedEvidenceIds: [evidenceId]
  }), /Unsupported migration finding_type/);
});

test("requires the batch report to match the caller trusted report", () => {\n  assert.throws(() => prepareEvidenceFindingRows({\n    runId, trustedReportId: otherEvidenceId, batch: makeBatch(),\n    allowedEvidenceIds: [evidenceId]\n  }), /trusted report/);\n});\n\ntest("rejects report or evidence ownership mismatches", () => {
  assert.throws(() => prepareEvidenceFindingRows({
    runId, trustedReportId: reportId, batch: makeBatch([{ ...finding, report_id: otherEvidenceId }]),
    allowedEvidenceIds: [evidenceId]
  }), /does not match/);
  assert.throws(() => prepareEvidenceFindingRows({
    runId, trustedReportId: reportId, batch: makeBatch([{ ...finding, evidence_id: otherEvidenceId }]),
    allowedEvidenceIds: [evidenceId]
  }), /outside the trusted/);
});

test("rejects unknown, verdict-like, and unapproved fields", () => {
  assert.throws(() => prepareEvidenceFindingRows({
    runId, trustedReportId: reportId, batch: makeBatch([{ ...finding, verdict: "false" }]),
    allowedEvidenceIds: [evidenceId]
  }), /Unrecognized finding field/);
  assert.throws(() => prepareEvidenceFindingRows({
    runId, trustedReportId: reportId, batch: { ...makeBatch(), verdict: "false" },
    allowedEvidenceIds: [evidenceId]
  }), /Unrecognized batch field/);
});

test("validates severity, confidence, text limits, and source URL", () => {
  for (const patch of [
    { severity: "critical" }, { confidence: 1.1 },
    { title: "" }, { details: "x".repeat(4001) },
    { source_url: "http://example.com" },
    { source_url: "https://user:pass@example.com" }
  ]) {
    assert.throws(() => prepareEvidenceFindingRows({
      runId, trustedReportId: reportId, batch: makeBatch([{ ...finding, ...patch }]),
      allowedEvidenceIds: [evidenceId]
    }));
  }
});

test("rejects malformed identifiers and oversized batches", () => {
  assert.throws(() => prepareEvidenceFindingRows({
    runId: "bad", batch: makeBatch(), allowedEvidenceIds: [evidenceId]
  }), /runId/);
  assert.throws(() => prepareEvidenceFindingRows({
    runId, trustedReportId: reportId, batch: makeBatch(), allowedEvidenceIds: ["bad"]
  }), /allowed evidence ID/);
  const tooMany = Array.from({ length: 201 }, () => finding);
  assert.throws(() => prepareEvidenceFindingRows({
    runId, trustedReportId: reportId, batch: makeBatch(tooMany), allowedEvidenceIds: [evidenceId]
  }), /Too many findings/);
});

// CI coverage for the persistence preparation boundary.
