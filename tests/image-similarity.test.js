"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createDifferenceHash,
  hammingDistance,
  compareDifferenceHashes,
  buildImageSimilarityObservation
} = require("../admin/api/_lib/image-similarity");

function sampleFrom(compare) {
  return Array.from({ length: 8 }, () =>
    Array.from({ length: 9 }, (_, column) => compare(column) ? 220 : 20)
  );
}

test("creates a stable 64-bit difference hash", () => {
  const sample = sampleFrom(column => column < 4);
  const hash = createDifferenceHash(sample);
  assert.match(hash, /^[a-f0-9]{16}$/);
  assert.equal(createDifferenceHash(sample), hash);
});

test("rejects malformed dimensions and out-of-range pixels", () => {
  assert.throws(() => createDifferenceHash([[1, 2, 3]]), /8 rows/);
  const invalid = sampleFrom(column => column < 4);
  invalid[0][0] = 256;
  assert.throws(() => createDifferenceHash(invalid), /0 to 255/);
});

test("measures Hamming distance between valid hashes", () => {
  assert.equal(hammingDistance("0000000000000000", "0000000000000003"), 2);
  assert.equal(hammingDistance("ffffffffffffffff", "0000000000000000"), 64);
});

test("near-duplicate signal remains review-only", () => {
  const result = compareDifferenceHashes("0000000000000000", "0000000000000007", 3);
  assert.equal(result.possibleNearDuplicate, true);
  assert.equal(result.distance, 3);
  assert.equal(result.reviewOnly, true);
  const finding = buildImageSimilarityObservation("0000000000000000", "0000000000000007", 3);
  assert.equal(finding.finding_type, "image_similarity_observation");
  assert.match(finding.details, /original files/);
});

test("rejects invalid hashes and thresholds", () => {
  assert.throws(() => hammingDistance("bad", "0000000000000000"), /16 hexadecimal/);
  assert.throws(() => compareDifferenceHashes("0000000000000000", "0000000000000000", 65), /0 to 64/);
});
