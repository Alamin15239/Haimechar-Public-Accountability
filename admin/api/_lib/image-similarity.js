"use strict";

// Provider-neutral difference-hash primitives.
// A trusted image decoder must supply a normalized 9x8 grayscale sample.
// This module never fetches, decodes, stores, or identifies people in images.
const HASH_BITS = 64;
const DEFAULT_MAX_DISTANCE = 6;

function validateGrayscaleSample(sample) {
  if (!Array.isArray(sample) || sample.length !== 8) {
    throw new TypeError("grayscale sample must contain exactly 8 rows");
  }
  for (const row of sample) {
    if (!Array.isArray(row) || row.length !== 9) {
      throw new TypeError("each grayscale row must contain exactly 9 values");
    }
    for (const value of row) {
      if (!Number.isFinite(value) || value < 0 || value > 255) {
        throw new RangeError("grayscale values must be finite numbers from 0 to 255");
      }
    }
  }
  return sample;
}

function createDifferenceHash(sample) {
  validateGrayscaleSample(sample);
  let bits = 0n;
  let position = 0n;
  for (const row of sample) {
    for (let column = 0; column < 8; column += 1) {
      if (row[column] > row[column + 1]) bits |= 1n << position;
      position += 1n;
    }
  }
  return bits.toString(16).padStart(16, "0");
}

function validateHash(hash) {
  if (typeof hash !== "string" || !/^[a-f0-9]{16}$/i.test(hash)) {
    throw new TypeError("difference hash must be 16 hexadecimal characters");
  }
  return BigInt("0x" + hash);
}

function hammingDistance(left, right) {
  let value = validateHash(left) ^ validateHash(right);
  let count = 0;
  while (value) {
    value &= value - 1n;
    count += 1;
  }
  return count;
}

function compareDifferenceHashes(left, right, maxDistance = DEFAULT_MAX_DISTANCE) {
  if (!Number.isInteger(maxDistance) || maxDistance < 0 || maxDistance > HASH_BITS) {
    throw new RangeError("maxDistance must be an integer from 0 to 64");
  }
  const distance = hammingDistance(left, right);
  return {
    distance,
    maxDistance,
    possibleNearDuplicate: distance <= maxDistance,
    reviewOnly: true
  };
}

function buildImageSimilarityObservation(left, right, maxDistance = DEFAULT_MAX_DISTANCE) {
  const comparison = compareDifferenceHashes(left, right, maxDistance);
  return {
    finding_type: "image_similarity_observation",
    severity: comparison.possibleNearDuplicate ? "low" : "info",
    details: comparison.possibleNearDuplicate
      ? "The image fingerprints are similar. Review both original files; resizing, cropping, compression, and unrelated similar scenes can affect this signal."
      : "The image fingerprints are not close under this comparison. This does not establish that the images are unrelated or authentic.",
    ...comparison
  };
}

module.exports = {
  HASH_BITS,
  DEFAULT_MAX_DISTANCE,
  validateGrayscaleSample,
  createDifferenceHash,
  hammingDistance,
  compareDifferenceHashes,
  buildImageSimilarityObservation
};
