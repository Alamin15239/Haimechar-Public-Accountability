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
  assert.match(migration, /ocr_text_sha256 text/);
  assert.match(migration, /ocr_character_count integer/);
  assert.doesNotMatch(migration, /\\bocr_text\\s+text\\b/i);
  assert.match(migration, /Raw OCR text is intentionally not persisted/);
});
