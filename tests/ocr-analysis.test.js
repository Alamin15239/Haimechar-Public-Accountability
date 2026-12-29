"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  MAX_TEXT_LENGTH, sanitizeOcrText, validateOcrResult, buildOcrObservation
} = require("../admin/api/_lib/ocr-analysis");

test("preserves Bengali and English text while normalizing Unicode", () => {
  const result = validateOcrResult({ text: "  বাংলা  English\ttext ", language: "bn", confidence: 0.91 });
  assert.equal(result.text, "বাংলা English text");
  assert.equal(result.language, "bn");
});

test("removes control characters and bounds extracted text", () => {
  assert.equal(sanitizeOcrText("A\u0000B"), "AB");
  assert.equal(sanitizeOcrText("x".repeat(MAX_TEXT_LENGTH + 10)).length, MAX_TEXT_LENGTH);
});

test("rejects unsupported language and invalid confidence", () => {
  assert.throws(() => validateOcrResult({ text: "x", language: "xx" }), /language/);
  assert.throws(() => validateOcrResult({ text: "x", confidence: 1.1 }), /confidence/);
});

test("rejects invalid page count", () => {
  assert.throws(() => validateOcrResult({ text: "x", pageCount: 0 }), /pageCount/);
});

test("low-confidence OCR is a review lead, not an authenticity verdict", () => {
  const finding = buildOcrObservation({ text: "সনদ", language: "bn", confidence: 0.4 });
  assert.equal(finding.finding_type, "ocr_observation");
  assert.equal(finding.severity, "low");
  assert.match(finding.details, /original evidence/);
  assert.doesNotMatch(finding.details, /false complaint|verified as authentic/i);
});

test("empty OCR result requests manual review", () => {
  const finding = buildOcrObservation({ text: "", language: "und" });
  assert.match(finding.details, /manual review/i);
});
