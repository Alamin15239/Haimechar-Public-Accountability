"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === "@neondatabase/serverless") return { neon: () => async () => [] };
  if (request === "./_lib/auth") return { requireAdmin() {}, config: () => false, originAllowed: () => false };
  if (request === "./_lib/bouncer-scanner") return { scanWithBouncer: async () => "clean" };
  if (request === "./_lib/evidence-validation") return { inspectEvidence() {}, MAX_EVIDENCE_BYTES: 10 * 1024 * 1024 };
  if (request === "./_lib/evidence-object-deletion") return { validateGatewayUrl: () => null };
  return originalLoad.call(this, request, parent, isMain);
};
const { readLimitedGatewayBody } = require("../admin/api/evidence-rescan");
Module._load = originalLoad;

function stream(chunks) {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(Buffer.from(chunk));
      controller.close();
    }
  });
}

test("rescan reader accepts an exact-size body", async () => {
  const result = await readLimitedGatewayBody(stream(["abc", "def"]), 6);
  assert.equal(result.toString(), "abcdef");
});

test("rescan reader rejects a truncated body", async () => {
  await assert.rejects(readLimitedGatewayBody(stream(["abc"]), 6), /size did not match/);
});

test("rescan reader rejects an oversized body before buffering it all", async () => {
  await assert.rejects(readLimitedGatewayBody(stream(["abcdef"]), 3), /exceeded its verified size/);
});

test("rescan reader rejects invalid expected sizes", async () => {
  await assert.rejects(readLimitedGatewayBody(stream(["a"]), 0), /size is invalid/);
});
