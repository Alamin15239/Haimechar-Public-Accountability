"use strict";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_FINDINGS = 200;
const FINDING_TYPES = new Set([
  "text_inconsistency", "date_mismatch", "location_unverified", "exact_duplicate",
  "near_duplicate", "ocr_observation", "face_presence", "image_integrity_signal",
  "image_similarity_observation", "video_frame_similarity",
  "video_repeated_keyframe_observation", "source_match", "source_conflict",
  "metadata_missing", "metadata_mime_mismatch", "metadata_timestamp_order",
  "metadata_dimensions", "metadata_location_privacy", "manual_review"
]);
const FINDING_FIELDS = new Set([
  "finding_type", "severity", "confidence", "title", "details",
  "source_label", "source_url", "related_report_id", "evidence_id", "report_id"
]);

function requireUuid(value, field) {
  if (typeof value !== "string" || !UUID.test(value)) {
    throw new TypeError(field + " must be a valid UUID");
  }
  return value;
}

function boundedText(value, field, max, required = false) {
  if (value == null && !required) return null;
  if (typeof value !== "string" || (required && value.length < 1)
      || value.length > max || (required && !value.trim())) {
    throw new TypeError(field + " must be a " + (required ? "non-empty" : "valid") +
      " string of at most " + max + " characters");
  }
  return value;
}

function validateSourceUrl(value) {
  if (value == null) return null;
  if (typeof value !== "string" || value.length > 2048) {
    throw new TypeError("source_url must be a valid HTTPS URL");
  }
  let parsed;
  try { parsed = new URL(value); } catch { throw new TypeError("source_url must be a valid HTTPS URL"); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw new TypeError("source_url must be a credential-free HTTPS URL");
  }
  return value;
}

// Pure preparation only: no SQL execution, database access, or persistence side effects.
function prepareEvidenceFindingRows({ runId, batch, trustedReportId, allowedEvidenceIds }) {
  const safeRunId = requireUuid(runId, "runId");
  if (!batch || typeof batch !== "object" || Array.isArray(batch)
      || batch.reviewOnly !== true || !Array.isArray(batch.findings)) {
    throw new TypeError("A review-only adapter batch is required");
  }
  const allowedBatchFields = new Set(["report_id", "findings", "findingCount", "reviewOnly"]);\n  for (const key of Object.keys(batch)) {\n    if (!allowedBatchFields.has(key)) throw new TypeError("Unrecognized batch field: " + key);\n  }\n  if (batch.findingCount != null && batch.findingCount !== batch.findings.length) {\n    throw new TypeError("findingCount does not match the findings array");\n  }\n  const reportId = requireUuid(batch.report_id, "report_id");\n  const trustedId = requireUuid(trustedReportId, "trustedReportId");\n  if (reportId !== trustedId) throw new RangeError("Batch report_id does not match the trusted report");
  if (!Array.isArray(allowedEvidenceIds) || allowedEvidenceIds.length < 1
      || allowedEvidenceIds.length > 50) {
    throw new RangeError("allowedEvidenceIds must contain between 1 and 50 IDs");
  }
  const allowed = new Set(allowedEvidenceIds.map((id) => requireUuid(id, "allowed evidence ID")));
  if (allowed.size !== allowedEvidenceIds.length) {
    throw new TypeError("allowedEvidenceIds must be unique");
  }
  if (batch.findings.length > MAX_FINDINGS) {
    throw new RangeError("Too many findings in persistence batch");
  }

  const rows = batch.findings.map((finding) => {
    if (!finding || typeof finding !== "object" || Array.isArray(finding)) {
      throw new TypeError("Each finding must be an object");
    }
    for (const key of Object.keys(finding)) {
      if (!FINDING_FIELDS.has(key)) throw new TypeError("Unrecognized finding field: " + key);
    }
    if (finding.report_id !== reportId) {
      throw new TypeError("Finding report_id does not match the batch report");
    }
    const evidenceId = requireUuid(finding.evidence_id, "evidence_id");
    if (!allowed.has(evidenceId)) {
      throw new RangeError("Finding evidence_id is outside the trusted report evidence set");
    }
    if (!FINDING_TYPES.has(finding.finding_type)) {
      throw new TypeError("Unsupported migration finding_type");
    }
    const severity = finding.severity == null ? "info" : finding.severity;
    if (!["info", "low", "medium", "high"].includes(severity)) {
      throw new TypeError("Unsupported finding severity");
    }
    let confidence = finding.confidence == null ? null : Number(finding.confidence);
    if (confidence !== null && (!Number.isFinite(confidence) || confidence < 0 || confidence > 1)) {
      throw new TypeError("confidence must be between 0 and 1");
    }
    const relatedReportId = finding.related_report_id == null
      ? null : requireUuid(finding.related_report_id, "related_report_id");

    return Object.freeze({
      run_id: safeRunId,
      report_id: reportId,
      evidence_id: evidenceId,
      finding_type: finding.finding_type,
      severity,
      confidence,
      title: boundedText(finding.title, "title", 180, true),
      details: boundedText(finding.details, "details", 4000, true),
      source_label: boundedText(finding.source_label, "source_label", 180),
      source_url: validateSourceUrl(finding.source_url),
      related_report_id: relatedReportId
    });
  });

  return Object.freeze({
    reviewOnly: true,
    rowCount: rows.length,
    rows: Object.freeze(rows)
  });
}

module.exports = { FINDING_TYPES, MAX_FINDINGS, prepareEvidenceFindingRows };
