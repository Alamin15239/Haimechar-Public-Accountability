const crypto = require("crypto");
const path = require("path");

const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;
const ALLOWED_TYPES = new Map([
  ["application/pdf", (b) => b.length >= 5 && b.subarray(0, 5).toString("ascii") === "%PDF-"],
  ["image/jpeg", (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ["image/png", (b) => b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]))],
  ["image/webp", (b) => b.length >= 12 && b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WEBP"]
]);

function sanitizeFilename(value) {
  if (typeof value !== "string") return "evidence";
  const leaf = path.basename(value.replace(/\\/g, "/"));
  const safe = leaf.replace(/[\u0000-\u001f\u007f]/g, "").replace(/[^\p{L}\p{N}._ -]/gu, "_").trim().slice(0, 120);
  return safe && safe !== "." && safe !== ".." ? safe : "evidence";
}

function inspectEvidence(input, declaredType, filename) {
  if (!Buffer.isBuffer(input) && !(input instanceof Uint8Array)) {
    throw new TypeError("Evidence must be provided as binary data");
  }
  const bytes = Buffer.from(input);
  if (bytes.length < 1 || bytes.length > MAX_EVIDENCE_BYTES) {
    throw new RangeError("Evidence size is outside the allowed limit");
  }
  if (typeof declaredType !== "string") throw new TypeError("Unsupported evidence type");
  const contentType = declaredType.split(";")[0].trim().toLowerCase();
  const signatureCheck = ALLOWED_TYPES.get(contentType);
  if (!signatureCheck || !signatureCheck(bytes)) {
    throw new TypeError("Evidence content does not match an allowed file type");
  }
  return {
    bytes,
    contentType,
    sizeBytes: bytes.length,
    sha256Hex: crypto.createHash("sha256").update(bytes).digest("hex"),
    originalFilename: sanitizeFilename(filename)
  };
}

module.exports = { MAX_EVIDENCE_BYTES, inspectEvidence, sanitizeFilename };
