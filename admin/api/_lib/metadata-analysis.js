"use strict";

// Provider-neutral metadata observations. A trusted parser must supply metadata.
// This module does not open files, extract GPS coordinates, or determine authenticity.
function validMime(value) {
  return typeof value === "string" && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(value.trim());
}

function parseTimestamp(value, field) {
  if (value == null || value === "") return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) throw new TypeError(field + " must be a valid date string");
  return time;
}

function validateMetadata(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("metadata must be an object");
  }
  const declaredMime = input.declaredMime == null ? null : String(input.declaredMime).trim().toLowerCase();
  const detectedMime = input.detectedMime == null ? null : String(input.detectedMime).trim().toLowerCase();
  if (declaredMime !== null && !validMime(declaredMime)) throw new TypeError("declaredMime must be a valid MIME type");
  if (detectedMime !== null && !validMime(detectedMime)) throw new TypeError("detectedMime must be a valid MIME type");
  const width = input.width == null ? null : Number(input.width);
  const height = input.height == null ? null : Number(input.height);
  for (const [name, value] of [["width", width], ["height", height]]) {
    if (value !== null && (!Number.isInteger(value) || value < 1 || value > 100000)) {
      throw new RangeError(name + " must be an integer from 1 to 100000");
    }
  }
  if ((width === null) !== (height === null)) throw new TypeError("width and height must be supplied together");
  if (input.gpsPresent != null && typeof input.gpsPresent !== "boolean") {
    throw new TypeError("gpsPresent must be a boolean");
  }
  return {
    declaredMime,
    detectedMime,
    createdAt: parseTimestamp(input.createdAt, "createdAt"),
    modifiedAt: parseTimestamp(input.modifiedAt, "modifiedAt"),
    width,
    height,
    gpsPresent: input.gpsPresent === true
  };
}

function analyzeMetadata(input) {
  const metadata = validateMetadata(input);
  const findings = [];
  const add = (finding_type, title, details, severity = "low") => findings.push({
    finding_type,
    title,
    details,
    severity,
    reviewOnly: true
  });

  if (metadata.declaredMime && metadata.detectedMime && metadata.declaredMime !== metadata.detectedMime) {
    add(
      "metadata_mime_mismatch",
      "Declared and detected file types differ",
      "The file type reported by metadata differs from the detected type. Check the original file and upload handling; this can also result from conversion or incomplete metadata."
    );
  }
  if (metadata.createdAt !== null && metadata.modifiedAt !== null && metadata.modifiedAt < metadata.createdAt) {
    add(
      "metadata_timestamp_order",
      "File timestamps are out of order",
      "The modification timestamp is earlier than the creation timestamp. Device clocks, metadata rewriting, or conversion can explain this; verify against the original source."
    );
  }
  if (metadata.width !== null && (metadata.width > 30000 || metadata.height > 30000)) {
    add(
      "metadata_dimensions",
      "Image dimensions are unusually large",
      "The reported dimensions exceed 30,000 pixels on at least one side. Confirm parser limits and inspect the original safely."
    );
  }
  if (metadata.gpsPresent) {
    add(
      "metadata_location_privacy",
      "Location metadata may be present",
      "The file may contain embedded location metadata. Restrict access and avoid exposing coordinates unnecessarily.",
      "info"
    );
  }
  return {
    findings,
    findingCount: findings.length,
    reviewOnly: true
  };
}

module.exports = { validateMetadata, analyzeMetadata };
