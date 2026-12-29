"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { scanWithBouncer } = require("./bouncer-scanner");

const API_KEY = "bnc_live_test_key_12345678901234567890";
const FILE = Buffer.from("%PDF-test-content");
const SHA = require("crypto").createHash("sha256").update(FILE).digest("hex");
const CREATED = {
  status: "success",
  data: {
    scan_id: "scan_test_123",
    upload: {
      url: "https://bouncer-test-uploads.s3.amazonaws.com/",
      fields: { key: "uploads/scan_test_123/report.pdf", policy: "signed-policy" }
    },
    poll_url: "/v2/scan/scan_test_123"
  }
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

function fakeFetch(results, calls = []) {
  return async (url, options = {}) => {
    calls.push({ url: String(url), options });
    const next = results.shift();
    if (typeof next === "function") return next(url, options);
    if (!next) throw new Error("Unexpected Bouncer request");
    return next;
  };
}

test("Bouncer v2 uploads the file and accepts only a hash-matched clean verdict", async () => {
  const calls = [];
  const fetchImpl = fakeFetch([
    jsonResponse(CREATED, 201),
    new Response(null, { status: 204 }),
    jsonResponse({ status: "success", data: { status: "pending" } }),
    jsonResponse({
      status: "success",
      data: {
        status: "completed",
        verdict: "clean",
        file: { size: FILE.length, sha256: SHA }
      }
    })
  ], calls);

  const verdict = await scanWithBouncer({
    bytes: FILE,
    fileName: "report.pdf",
    mimeType: "application/pdf",
    sha256: SHA,
    apiKey: API_KEY,
    fetchImpl,
    pollIntervalMs: 0
  });

  assert.equal(verdict, "clean");
  assert.equal(calls.length, 4);
  assert.equal(calls[0].url, "https://api.usebouncer.dev/v2/scan");
  assert.equal(calls[1].url, CREATED.data.upload.url);
  assert.equal(calls[1].options.body.get("key"), CREATED.data.upload.fields.key);
  assert.equal(calls[1].options.body.get("file").size, FILE.length);
  assert.equal(calls[2].url, "https://api.usebouncer.dev/v2/scan/scan_test_123");
  assert.equal(calls[1].options.headers, undefined);
  for (const call of calls) {
    assert.equal(call.options.cache, "no-store");
    assert.equal(call.options.redirect, "error");
  }
});

test("Bouncer suspicious and malicious verdicts are rejected", async () => {
  for (const verdict of ["suspicious", "malicious"]) {
    const fetchImpl = fakeFetch([
      jsonResponse(CREATED, 201),
      new Response(null, { status: 204 }),
      jsonResponse({
        status: "success",
        data: { status: "completed", verdict, file: { size: FILE.length, sha256: SHA } }
      })
    ]);
    assert.equal(await scanWithBouncer({
      bytes: FILE, fileName: "report.pdf", mimeType: "application/pdf",
      sha256: SHA, apiKey: API_KEY, fetchImpl, pollIntervalMs: 0
    }), "infected");
  }
});

test("Bouncer results with a mismatched hash or size fail closed", async () => {
  const fetchImpl = fakeFetch([
    jsonResponse(CREATED, 201),
    new Response(null, { status: 204 }),
    jsonResponse({
      status: "success",
      data: { status: "completed", verdict: "clean", file: { size: FILE.length, sha256: "0".repeat(64) } }
    })
  ]);
  await assert.rejects(scanWithBouncer({
    bytes: FILE, fileName: "report.pdf", mimeType: "application/pdf",
    sha256: SHA, apiKey: API_KEY, fetchImpl, pollIntervalMs: 0
  }), /did not match/);
});

test("Bouncer quota or authentication failures fail closed", async () => {
  const fetchImpl = fakeFetch([jsonResponse({
    status: "error",
    error: { code: "rate_limit_exceeded" }
  }, 429)]);
  await assert.rejects(scanWithBouncer({
    bytes: FILE, fileName: "report.pdf", mimeType: "application/pdf",
    sha256: SHA, apiKey: API_KEY, fetchImpl, pollIntervalMs: 0
  }), /scan creation request failed/);
});

test("Bouncer upload and poll URLs are restricted to trusted HTTPS endpoints", async () => {
  const badTarget = structuredClone(CREATED);
  badTarget.data.upload.url = "https://evil.example/upload";
  const fetchImpl = fakeFetch([jsonResponse(badTarget, 201)]);
  await assert.rejects(scanWithBouncer({
    bytes: FILE, fileName: "report.pdf", mimeType: "application/pdf",
    sha256: SHA, apiKey: API_KEY, fetchImpl
  }), /untrusted upload host/);
});

test("missing Bouncer key never starts a scan", async () => {
  let calls = 0;
  await assert.rejects(scanWithBouncer({
    bytes: FILE, fileName: "report.pdf", mimeType: "application/pdf",
    sha256: SHA, apiKey: "", fetchImpl: async () => { calls += 1; }
  }), /API key is not configured/);
  assert.equal(calls, 0);
});


test("Bouncer poll URL must remain on the trusted API origin", async () => {
  const badPoll = structuredClone(CREATED);
  badPoll.data.poll_url = "https://evil.example/steal-scan";
  const fetchImpl = fakeFetch([jsonResponse(badPoll, 201)]);
  await assert.rejects(scanWithBouncer({
    bytes: FILE, fileName: "report.pdf", mimeType: "application/pdf",
    sha256: SHA, apiKey: API_KEY, fetchImpl
  }), /untrusted poll URL/);
});
