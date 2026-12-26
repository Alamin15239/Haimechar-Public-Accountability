const test = require("node:test");
const assert = require("node:assert/strict");
const { createUploadCapability, hashUploadCapability } = require("../api/_lib/upload-capability");

test("creates a high-entropy URL-safe capability and stores only its SHA-256 hash", () => {
  const capability = createUploadCapability();
  assert.match(capability.token, /^[A-Za-z0-9_-]{43}$/);
  assert.match(capability.tokenHash, /^[0-9a-f]{64}$/);
  assert.equal(capability.tokenHash, hashUploadCapability(capability.token));
  assert.notEqual(capability.token, capability.tokenHash);
});

test("generates independent capabilities", () => {
  const first = createUploadCapability();
  const second = createUploadCapability();
  assert.notEqual(first.token, second.token);
  assert.notEqual(first.tokenHash, second.tokenHash);
});

test("rejects malformed or missing capabilities", () => {
  for (const token of [undefined, null, "", "short", "x".repeat(44), "not a token"]) {
    assert.throws(() => hashUploadCapability(token), /Invalid upload capability/);
  }
});
