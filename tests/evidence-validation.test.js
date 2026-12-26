const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { MAX_EVIDENCE_BYTES, inspectEvidence, sanitizeFilename } = require("../api/_lib/evidence-validation");

const fixtures = {
  "application/pdf": Buffer.from("%PDF-1.7\nfixture"),
  "image/jpeg": Buffer.from([0xff,0xd8,0xff,0xdb,0x00,0x43]),
  "image/png": Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0x00]),
  "image/webp": Buffer.from("RIFFxxxxWEBPVP8 ")
};

for (const [type, bytes] of Object.entries(fixtures)) {
  test("accepts matching " + type + " signature", () => {
    const result = inspectEvidence(bytes, type, "report-file");
    assert.equal(result.contentType, type);
    assert.equal(result.sizeBytes, bytes.length);
    assert.equal(result.sha256Hex, crypto.createHash("sha256").update(bytes).digest("hex"));
    assert.equal(result.originalFilename, "report-file");
  });
}

test("rejects MIME spoofing and unsupported active/document formats", () => {
  assert.throws(() => inspectEvidence(Buffer.from("<script>alert(1)</script>"), "image/png", "x.png"), /does not match/);
  assert.throws(() => inspectEvidence(Buffer.from("<svg/>"), "image/svg+xml", "x.svg"), /does not match/);
  assert.throws(() => inspectEvidence(Buffer.from("PK\x03\x04"), "application/pdf", "x.pdf"), /does not match/);
  assert.throws(() => inspectEvidence(Buffer.from("plain text"), "text/plain", "x.txt"), /does not match/);
});

test("rejects empty and oversized payloads", () => {
  assert.throws(() => inspectEvidence(Buffer.alloc(0), "application/pdf", "x.pdf"), /size/);
  assert.throws(() => inspectEvidence(Buffer.alloc(MAX_EVIDENCE_BYTES + 1), "application/pdf", "x.pdf"), /size/);
});

test("sanitizes path traversal, control characters and unusual filename characters", () => {
  assert.equal(sanitizeFilename("../../private\\..\\report?.pdf"), "report_.pdf");
  assert.equal(sanitizeFilename("\u0000"), "evidence");
  assert.equal(sanitizeFilename("a".repeat(140)), "a".repeat(120));
});
