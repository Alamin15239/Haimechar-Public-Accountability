"use strict";

function normalizeText(value) {
  return String(value || "").normalize("NFKC").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}

function buildDeterministicFindings({ report, evidence = [], duplicateEvidence = [], similarReports = [] }) {
  const findings = [];
  if (!report) throw new TypeError("A report is required");

  if (report.incident_date && report.submitted_at) {
    const incident = new Date(String(report.incident_date) + "T00:00:00.000Z");
    const submitted = new Date(report.submitted_at);
    const submittedDay = Number.isFinite(submitted.getTime()) ? submitted.toISOString().slice(0, 10) : "";
    if (Number.isFinite(incident.getTime()) && submittedDay
        && String(report.incident_date) > submittedDay) {
      findings.push({
        finding_type: "date_mismatch", severity: "medium", confidence: 1,
        title: "Incident date is after submission date",
        details: "The reported incident date occurs after the report submission timestamp. This may be a data-entry error or a date inconsistency and requires administrator review."
      });
    }
  }

  if (!String(report.location_text || "").trim()) {
    findings.push({
      finding_type: "location_unverified", severity: "info", confidence: 1,
      title: "No incident location was supplied",
      details: "The report does not include a location. Location verification cannot be performed until the reporter or administrator supplies a usable location."
    });
  }

  for (const item of duplicateEvidence) {
    findings.push({
      finding_type: "exact_duplicate", severity: "medium", confidence: 1,
      evidence_id: item.evidence_id,
      related_report_id: item.related_report_id,
      title: "Exact evidence file already exists",
      details: "The SHA-256 digest matches another stored evidence file. This proves byte-for-byte file duplication, not that either report is false."
    });
  }

  const title = normalizeText(report.title);
  const description = normalizeText(report.description);
  for (const other of similarReports) {
    const sameTitle = title && title === normalizeText(other.title);
    const sameDescription = description && description === normalizeText(other.description);
    if (sameTitle || sameDescription) {
      findings.push({
        finding_type: "text_inconsistency", severity: "low", confidence: 1,
        related_report_id: other.id,
        title: "Report text exactly matches another submission",
        details: "The normalized title or description exactly matches another report. Reports may describe the same event; this is a review lead, not proof of a false complaint."
      });
    }
  }

  if (evidence.some(item => item.scan_status !== "clean")) {
    findings.push({
      finding_type: "manual_review", severity: "high", confidence: 1,
      title: "Evidence has not passed the malware scan",
      details: "At least one attached file is not marked clean. Keep it unavailable and resolve the security scan before opening or relying on the file."
    });
  }

  return findings;
}

module.exports = { buildDeterministicFindings, normalizeText };
