"use strict";

// Provider-neutral boundary for Bengali/English OCR adapters.
// This module validates OCR output; it does not download, decode, or submit evidence.
const MAX_TEXT_LENGTH = 20000;
const SUPPORTED_LANGUAGES = new Set(["bn", "en", "und"]);

function sanitizeOcrText(value) {
  return String(value ?? "")
    .normalize("NFC")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/[\t\r ]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_TEXT_LENGTH);
}

function validateOcrResult(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("OCR result must be an object");
  }
  const language = String(input.language || "und").toLowerCase();
  if (!SUPPORTED_LANGUAGES.has(language)) {
    throw new TypeError("OCR language must be bn, en, or und");
  }
  const confidence = input.confidence == null ? null : Number(input.confidence);
  if (confidence !== null && (!Number.isFinite(confidence) || confidence < 0 || confidence > 1)) {
    throw new RangeError("OCR confidence must be between 0 and 1");
  }
  const pageCount = input.pageCount == null ? null : Number(input.pageCount);
  if (pageCount !== null && (!Number.isInteger(pageCount) || pageCount < 1 || pageCount > 500)) {
    throw new RangeError("OCR pageCount must be an integer from 1 to 500");
  }
  return {
    text: sanitizeOcrText(input.text),
    language,
    confidence,
    pageCount
  };
}

function buildOcrObservation(input) {
  const result = validateOcrResult(input);
  if (!result.text) {
    return {
      finding_type: "ocr_observation",
      severity: "info",
      confidence: result.confidence,
      title: "No readable text was extracted",
      details: "OCR returned no readable text. This may reflect image quality, handwriting, language support, or a document without text; manual review is required."
    };
  }
  if (result.confidence !== null && result.confidence < 0.65) {
    return {
      finding_type: "ocr_observation",
      severity: "low",
      confidence: result.confidence,
      title: "OCR text has low extraction confidence",
      details: "The extracted text may contain recognition errors. Compare it with the original evidence before relying on any wording."
    };
  }
  return {
    finding_type: "ocr_observation",
    severity: "info",
    confidence: result.confidence,
    title: "OCR text is available for review",
    details: "Text was extracted for administrator review. OCR output is an aid, may contain errors, and does not establish whether the document or claim is authentic."
  };
}

module.exports = { MAX_TEXT_LENGTH, sanitizeOcrText, validateOcrResult, buildOcrObservation };
