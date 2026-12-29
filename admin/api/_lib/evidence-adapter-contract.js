"use strict";

const { buildOcrObservation, validateOcrResult } = require("./ocr-analysis");
const { buildImageSimilarityObservation } = require("./image-similarity");
const { analyzeMetadata } = require("./metadata-analysis");
const { analyzeKeyframeObservations } = require("./video-keyframe-analysis");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_EVIDENCE_ITEMS = 50;
const MAX_TOTAL_FINDINGS = 200;

function requireEvidenceId(value, allowedEvidenceIds) {
  if (typeof value !== "string" || !UUID.test(value)) {
    throw new TypeError("Adapter output must include a valid evidenceId");
  }
  if (!allowedEvidenceIds.has(value)) {
    throw new RangeError("Adapter output references evidence outside the current report");
  }
  return value;
}

function requireArray(value, field) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > MAX_EVIDENCE_ITEMS) {
    throw new RangeError(field + " must be an array of at most 50 items");
  }
  return value;
}

// Accepts results only from a future trusted, sandboxed adapter boundary.
// This module performs no file, database, network, or provider operations.
function collectEvidenceAdapterFindings(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("Evidence adapter batch must be an object");
  }
  if (typeof input.reportId !== "string" || !UUID.test(input.reportId)) {
    throw new TypeError("A valid reportId is required");
  }
  if (!Array.isArray(input.allowedEvidenceIds) || input.allowedEvidenceIds.length < 1
      || input.allowedEvidenceIds.length > MAX_EVIDENCE_ITEMS) {
    throw new RangeError("allowedEvidenceIds must contain between 1 and 50 evidence IDs");
  }

  const allowedEvidenceIds = new Set(input.allowedEvidenceIds);
  if (allowedEvidenceIds.size !== input.allowedEvidenceIds.length
      || [...allowedEvidenceIds].some(id => typeof id !== "string" || !UUID.test(id))) {
    throw new TypeError("allowedEvidenceIds must contain unique valid evidence IDs");
  }

  const findings = [];
  const append = (evidenceId, observation) => {
    if (!observation || typeof observation !== "object" || Array.isArray(observation)) {
      throw new TypeError("Adapter observation must be an object");
    }
    if (observation.reviewOnly !== true) {
      throw new TypeError("Adapter observations must be explicitly review-only");
    }
    const { reviewOnly, ...finding } = observation;
    findings.push({ ...finding, evidence_id: evidenceId, report_id: input.reportId });
    if (findings.length > MAX_TOTAL_FINDINGS) {
      throw new RangeError("Adapter batch produced too many findings");
    }
  };

  for (const item of requireArray(input.ocr, "ocr")) {
    const evidenceId = requireEvidenceId(item?.evidenceId, allowedEvidenceIds);
    const result = validateOcrResult(item.result);
    // OCR text is intentionally not copied into the finding or returned batch.
    append(evidenceId, {
      ...buildOcrObservation({
        language: result.language,
        confidence: result.confidence,
        pageCount: result.pageCount,
        text: result.text
      }),
      reviewOnly: true
    });
  }

  for (const item of requireArray(input.images, "images")) {
    const evidenceId = requireEvidenceId(item?.evidenceId, allowedEvidenceIds);
    append(evidenceId, buildImageSimilarityObservation(
      item.leftHash, item.rightHash, item.maxDistance
    ));
  }

  for (const item of requireArray(input.metadata, "metadata")) {
    const evidenceId = requireEvidenceId(item?.evidenceId, allowedEvidenceIds);
    const result = analyzeMetadata(item.metadata);
    for (const finding of result.findings) append(evidenceId, { ...finding, reviewOnly: true });
  }

  for (const item of requireArray(input.videos, "videos")) {
    const evidenceId = requireEvidenceId(item?.evidenceId, allowedEvidenceIds);
    const result = analyzeKeyframeObservations(item.video);
    for (const finding of result.findings) append(evidenceId, finding);
  }

  return {
    report_id: input.reportId,
    findings,
    findingCount: findings.length,
    reviewOnly: true
  };
}

module.exports = {
  MAX_EVIDENCE_ITEMS,
  MAX_TOTAL_FINDINGS,
  collectEvidenceAdapterFindings
};
