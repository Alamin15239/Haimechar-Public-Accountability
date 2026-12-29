"use strict";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_FINDINGS = 200;
const MAX_EVIDENCE_IDS = 50;
const MAX_RELATED_REPORT_IDS = 200;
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
    throw new TypeError("source_url must be a valid public HTTPS URL");
  }
  let parsed;
  try { parsed = new URL(value); } catch { throw new TypeError("source_url must be a valid public HTTPS URL"); }
  const hostname = parsed.hostname.toLowerCase();
  const blockedSuffixes = [".localhost", ".local", ".internal", ".test", ".onion"];
  const ipLiteral = hostname.startsWith("[") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password
      || (parsed.port && parsed.port !== "443") || ipLiteral || !hostname.includes(".")
      || blockedSuffixes.some((suffix) => hostname.endsWith(suffix))
      || parsed.search || parsed.hash) {
    throw new TypeError("source_url must use a public DNS hostname over standard HTTPS without credentials, query, or fragment");
  }
  return value;
}

// Pure preparation only. trustedRunId and trustedReportId must come from the
// caller's authenticated database read, not from adapter-controlled batch data.
function prepareEvidenceFindingRows({
  runId, trustedRunId, batch, trustedReportId, allowedEvidenceIds, allowedRelatedReportIds = []
}) {
  const safeRunId = requireUuid(runId, "runId");
  const safeTrustedRunId = requireUuid(trustedRunId, "trustedRunId");
  if (safeRunId !== safeTrustedRunId) {
    throw new RangeError("runId does not match the trusted verification run");
  }
  if (!batch || typeof batch !== "object" || Array.isArray(batch)
      || batch.reviewOnly !== true || !Array.isArray(batch.findings)) {
    throw new TypeError("A review-only adapter batch is required");
  }
  const allowedBatchFields = new Set(["report_id", "findings", "findingCount", "reviewOnly"]);
  for (const key of Object.keys(batch)) {
    if (!allowedBatchFields.has(key)) throw new TypeError("Unrecognized batch field: " + key);
  }
  if (batch.findingCount != null && batch.findingCount !== batch.findings.length) {
    throw new TypeError("findingCount does not match the findings array");
  }
  const reportId = requireUuid(batch.report_id, "report_id");
  const trustedId = requireUuid(trustedReportId, "trustedReportId");
  if (reportId !== trustedId) throw new RangeError("Batch report_id does not match the trusted report");

  if (!Array.isArray(allowedEvidenceIds) || allowedEvidenceIds.length > MAX_EVIDENCE_IDS) {
    throw new RangeError("allowedEvidenceIds must contain between 0 and 50 IDs");
  }
  const allowed = new Set(allowedEvidenceIds.map((id) => requireUuid(id, "allowed evidence ID")));
  if (allowed.size !== allowedEvidenceIds.length) {
    throw new TypeError("allowedEvidenceIds must be unique");
  }
  if (!Array.isArray(allowedRelatedReportIds)
      || allowedRelatedReportIds.length > MAX_RELATED_REPORT_IDS) {
    throw new RangeError("allowedRelatedReportIds must contain between 0 and 200 IDs");
  }
  const allowedRelated = new Set(
    allowedRelatedReportIds.map((id) => requireUuid(id, "allowed related report ID"))
  );
  if (allowedRelated.size !== allowedRelatedReportIds.length
      || allowedRelated.has(reportId)) {
    throw new TypeError("allowedRelatedReportIds must be unique and exclude the current report");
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
    const evidenceId = finding.evidence_id == null
      ? null : requireUuid(finding.evidence_id, "evidence_id");
    if (evidenceId !== null && !allowed.has(evidenceId)) {
      throw new RangeError("Finding evidence_id is outside the trusted report evidence set");
    }
    if (!FINDING_TYPES.has(finding.finding_type)) {
      throw new TypeError("Unsupported migration finding_type");
    }
    const severity = finding.severity == null ? "info" : finding.severity;
    if (!["info", "low", "medium", "high"].includes(severity)) {
      throw new TypeError("Unsupported finding severity");
    }
    const confidence = finding.confidence == null ? null : finding.confidence;
    if (confidence !== null
        && (typeof confidence !== "number" || !Number.isFinite(confidence)
          || confidence < 0 || confidence > 1)) {
      throw new TypeError("confidence must be a number between 0 and 1");
    }
    const relatedReportId = finding.related_report_id == null
      ? null : requireUuid(finding.related_report_id, "related_report_id");
    if (relatedReportId !== null && !allowedRelated.has(relatedReportId)) {
      throw new RangeError("related_report_id is outside the trusted related-report set");
    }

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

module.exports = {
  FINDING_TYPES, MAX_FINDINGS, prepareEvidenceFindingRows
};
