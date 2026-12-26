const test = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { readLimitedBody, DEFAULT_MAX_BYTES } = require("../api/_lib/read-limited-body");

test("reads a bounded binary request body without altering bytes", async () => {
  const expected = Buffer.from([0, 1, 2, 255, 128]);
  const request = Readable.from([expected.subarray(0, 2), expected.subarray(2)]);
  assert.deepEqual(await readLimitedBody(request, 16), expected);
});

test("rejects empty bodies and body streams that exceed the configured limit", async () => {
  await assert.rejects(() => readLimitedBody(Readable.from([]), 16), /empty/);
  await assert.rejects(() => readLimitedBody(Readable.from([Buffer.alloc(10), Buffer.alloc(7)]), 16), /upload limit/);
});

test("does not permit an unsafe or oversized configured limit", async () => {
  assert.ok(DEFAULT_MAX_BYTES <= 10 * 1024 * 1024);
  await assert.rejects(() => readLimitedBody(Readable.from(["x"]), 0), /body limit/);
  await assert.rejects(() => readLimitedBody(Readable.from(["x"]), DEFAULT_MAX_BYTES + 1), /body limit/);
});
