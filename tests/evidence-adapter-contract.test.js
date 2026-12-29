"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { collectEvidenceAdapterFindings } = require("../admin/api/_lib/evidence-adapter-contract");

const reportId = "123e4567-e89b-42d3-a456-426614174000";
const evidenceId = "123e4567-e89b-42d3-a456-426614174001";
const otherEvidenceId = "123e4567-e89b-42d3-a456-426614174002";

test("collects bounded review-only findings and attaches report/evidence scope", () => {
  const result = collectEvidenceAdapterFindings({
    reportId,
    allowedEvidenceIds: [evidenceId, otherEvidenceId],
    ocr: [{ evidenceId, result: { text: "ব্যক্তিগত তথ্য", language: "bn", confidence: 0.4 } }],
    images: [{ evidenceId, leftHash: "0000000000000000", rightHash: "0000000000000001" }],
    metadata: [{ evidenceId: otherEvidenceId, metadata: { gpsPresent: true } }],
    videos: [{
      evidenceId,
      video: {
        durationSeconds: 30,
        keyframes: [
          { timestampSeconds: 0, fingerprint: "abcdef0123456789" },
          { timestampSeconds: 15, fingerprint: "abcdef0123456789" }
        ]
      }
    }]
  });

  assert.equal(result.reviewOnly, true);
  assert.equal(result.findingCount, 4);
  for (const finding of result.findings) {
    assert.equal(finding.report_id, reportId);
    assert.ok([evidenceId, otherEvidenceId].includes(finding.evidence_id));
    assert.ok(finding.finding_type);
    assert.doesNotMatch(JSON.stringify(finding), /ব্যক্তিগত তথ্য/);
  }
  assert.deepEqual(
    result.findings.map(item => item.finding_type).sort(),
    ["image_similarity_observation", "metadata_location_privacy", "ocr_observation", "video_repeated_keyframe_observation"].sort()
  );
});

test("rejects evidence IDs not belonging to the report batch", () => {
  assert.throws(() => collectEvidenceAdapterFindings({
    reportId,
    allowedEvidenceIds: [evidenceId],
    ocr: [{ evidenceId: otherEvidenceId, result: { text: "x" } }]
  }), /outside the current report/);
});

test("rejects malformed report and evidence identifiers", () => {
  assert.throws(() => collectEvidenceAdapterFindings({
    reportId: "not-a-uuid", allowedEvidenceIds: [evidenceId]
  }), /reportId/);
  assert.throws(() => collectEvidenceAdapterFindings({
    reportId, allowedEvidenceIds: ["bad"]
  }), /unique valid evidence IDs/);
});

test("rejects invalid adapter payloads and excessive batch sizes", () => {
  assert.throws(() => collectEvidenceAdapterFindings({
    reportId, allowedEvidenceIds: [evidenceId],
    ocr: [{ evidenceId, result: { text: "x", language: "xx" } }]
  }), /language/);
  assert.throws(() => collectEvidenceAdapterFindings({
    reportId, allowedEvidenceIds: [evidenceId], metadata: "not-an-array"
  }), /at most 50/);
  assert.throws(() => collectEvidenceAdapterFindings({
    reportId, allowedEvidenceIds: [evidenceId, evidenceId]
  }), /unique valid evidence IDs/);
});

test("returns only review observations and never a report verdict", () => {
  const result = collectEvidenceAdapterFindings({
    reportId, allowedEvidenceIds: [evidenceId],
    images: [{ evidenceId, leftHash: "0000000000000000", rightHash: "0000000000000000" }]
  });
  assert.equal(result.reviewOnly, true);
  assert.equal("verdict" in result, false);
  assert.equal("decision" in result, false);
  assert.equal(result.findings[0].finding_type, "image_similarity_observation");
});

test("rejects evidence batches larger than the configured bound", () => {
  const tooMany = Array.from({ length: 51 }, (_, index) =>
    "123e4567-e89b-42d3-a456-" + String(index).padStart(12, "0")
  );
  assert.throws(() => collectEvidenceAdapterFindings({
    reportId, allowedEvidenceIds: tooMany
  }), /between 1 and 50/);
});
