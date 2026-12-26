const crypto = require("crypto");

const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function createUploadCapability() {
  const token = crypto.randomBytes(TOKEN_BYTES).toString("base64url");
  return { token, tokenHash: hashUploadCapability(token) };
}

function hashUploadCapability(token) {
  if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) {
    throw new TypeError("Invalid upload capability");
  }
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

module.exports = { createUploadCapability, hashUploadCapability };
