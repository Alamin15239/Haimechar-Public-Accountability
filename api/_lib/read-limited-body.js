const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;

async function readLimitedBody(request, maxBytes = DEFAULT_MAX_BYTES) {
  if (!request || typeof request[Symbol.asyncIterator] !== "function") {
    throw new TypeError("Request body stream is unavailable");
  }
  if (!Number.isInteger(maxBytes) || maxBytes < 1 || maxBytes > DEFAULT_MAX_BYTES) {
    throw new RangeError("Invalid request body limit");
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += bytes.length;
    if (total > maxBytes) throw new RangeError("Evidence exceeds the upload limit");
    chunks.push(bytes);
  }
  if (total < 1) throw new RangeError("Evidence body is empty");
  return Buffer.concat(chunks, total);
}

module.exports = { DEFAULT_MAX_BYTES, readLimitedBody };
