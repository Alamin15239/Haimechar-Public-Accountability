"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const migrationPath = path.join(__dirname, "..", "db", "migrations", "006_ai_evidence_verification.sql");
const migration = fs.readFileSync(migrationPath, "utf8");

const requiredFindingTypes = [
  "text_inconsistency",
  "date_mismatch",
  "location_unverified",
  "exact_duplicate",
  "manual_review",
  "ocr_observation",
  "image_similarity_observation",
  "metadata_mime_mismatch",
  "metadata_timestamp_order",
  "metadata_dimensions",
  "metadata_location_privacy",
  "video_repeated_keyframe_observation"
];

test("verification migration accepts all currently emitted finding types", () => {
  const constraint = migration.match(/finding_type\s+text\s+NOT NULL\s+CHECK\s*\(finding_type\s+IN\s*\(([\s\S]*?)\)\)/i);
  assert.ok(constraint, "finding_type CHECK constraint must exist");
  for (const type of requiredFindingTypes) {
    assert.match(constraint[1], new RegExp("'" + type + "'"), "missing finding type: " + type);
  }
});

test("verification finding types remain review observations, not verdict labels", () => {
  assert.doesNotMatch(migration, /'true'|'false'|'fraud'|'fake'/i);
  assert.match(migration, /reviewer_outcome[\s\S]*'confirmed'[\s\S]*'dismissed'[\s\S]*'needs_more_evidence'/);
});

test("evidence analysis schema avoids storing raw OCR text", () => {
  assert.match(migration, /ocr_text_sha256 text CHECK \(ocr_text_sha256 IS NULL OR ocr_text_sha256 ~ '\^\[a-f0-9\]\{64\}\$'\)/);
  assert.match(migration, /ocr_character_count integer CHECK \(ocr_character_count IS NULL OR ocr_character_count BETWEEN 0 AND 20000\)/);
  assert.doesNotMatch(migration, /\bocr_text\s+text\b/i);
  assert.match(migration, /Raw OCR text is intentionally not persisted/);
});

test("evidence analysis table definition is complete and appears only once", () => {
  const tableDefinitions = migration.match(/CREATE TABLE IF NOT EXISTS public\.evidence_analysis\s*\(/gi) || [];
  assert.equal(tableDefinitions.length, 1, "evidence_analysis must have exactly one table definition");
  assert.match(migration, /ocr_text_sha256[^\n]*\n\s*ocr_character_count integer[^\n]*\n\s*metadata_observations jsonb/);
  assert.doesNotMatch(migration, /^\\),\\s*ocr_character_count integer/im);
});
