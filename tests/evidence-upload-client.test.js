"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const evidence = require("../evidence-upload-client");
const { inspectEvidence, MAX_EVIDENCE_BYTES } = require("../api/_lib/evidence-validation");

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
const PDF = Buffer.from("%PDF-1.7\n%");
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(4)]);
const EXE = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);

function fakeXhr(script) {
  const listeners = {};
  const xhr = {
    status: 0, responseText: "", headers: {}, sent: null, aborted: false,
    upload: { addEventListener(type, fn) { (listeners["upload:" + type] ||= []).push(fn); } },
    open(method, url) { this.method = method; this.url = url; },
    setRequestHeader(name, value) { this.headers[name] = value; },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    abort() { this.aborted = true; (listeners.abort || []).forEach((fn) => fn()); },
    send(body) { this.sent = body; script(this, listeners); }
  };
  xhr.emit = (type, event) => (listeners[type] || []).forEach((fn) => fn(event));
  return xhr;
}

test("content sniffing matches the server's signature rules and ignores names and MIME", async () => {
  assert.equal(evidence.sniffEvidenceType(PNG), "image/png");
  assert.equal(evidence.sniffEvidenceType(JPEG), "image/jpeg");
  assert.equal(evidence.sniffEvidenceType(PDF), "application/pdf");
  assert.equal(evidence.sniffEvidenceType(WEBP), "image/webp");
  assert.equal(evidence.sniffEvidenceType(EXE), null);
  assert.equal(evidence.sniffEvidenceType(Buffer.alloc(0)), null);
  assert.equal(evidence.sniffEvidenceType(null), null);
  assert.equal(evidence.sniffEvidenceType(new Uint8Array(PNG)), "image/png");
  for (const bytes of [PNG, JPEG, PDF, WEBP, EXE]) {
    let accepted = null;
    try { inspectEvidence(Buffer.concat([bytes, Buffer.alloc(16)]), evidence.sniffEvidenceType(bytes) || "application/octet-stream"); accepted = "ok"; } catch {}
    // Whatever the server accepts, the client must also sniff; nothing else.
    assert.equal(accepted, evidence.sniffEvidenceType(bytes) ? "ok" : null, bytes.toString("hex").slice(0, 8));
  }
});

test("a spoofed file is refused locally before any network request", async () => {
  const file = () => ({ slice: () => ({ arrayBuffer: async () => EXE.buffer.slice(EXE.byteOffset, EXE.byteOffset + EXE.length) }) });
  assert.deepEqual(await evidence.inspectFile(file()), { ok: false, error: "unsupported" });
  const png = () => ({ slice: () => ({ arrayBuffer: async () => PNG.buffer.slice(PNG.byteOffset, PNG.byteOffset + PNG.length) }) });
  assert.deepEqual(await evidence.inspectFile(png()), { ok: true, contentType: "image/png" });
});

test("filenames are sanitised identically on client and server", () => {
  for (const name of ["../../etc/passwd", "report final.pdf", "  ", "..", "a\u0000b.png", "ফাইল.jpg", "x".repeat(200) + ".pdf", undefined]) {
    assert.equal(evidence.sanitizeFilename(name), require("../api/_lib/evidence-validation").sanitizeFilename(name), String(name));
  }
  assert.equal(evidence.sanitizeFilename("../../etc/passwd"), "passwd");
});

test("pre-flight checks refuse empty, oversized, excess and late uploads", () => {
  const open = { remaining: 3, expired: false };
  assert.equal(evidence.precheckFile({ size: 100 }, open), null);
  assert.equal(evidence.precheckFile({ size: MAX_EVIDENCE_BYTES }, open), null);
  assert.equal(evidence.precheckFile({ size: MAX_EVIDENCE_BYTES + 1 }, open), "too_large");
  assert.equal(evidence.precheckFile({ size: 0 }, open), "empty");
  assert.equal(evidence.precheckFile({ size: 100 }, { remaining: 0, expired: false }), "too_many");
  assert.equal(evidence.precheckFile({ size: 100 }, { remaining: 2, expired: true }), "expired");
  assert.equal(evidence.precheckFile(null, open), "failed");
});

test("scan statuses are reported conservatively: only an explicit clean result is clean", () => {
  assert.equal(evidence.mapScanStatus("clean"), "clean");
  assert.equal(evidence.mapScanStatus("rejected"), "rejected");
  assert.equal(evidence.mapScanStatus("quarantined"), "rejected");
  for (const status of ["pending", undefined, null, "CLEAN", "ok", ""]) assert.equal(evidence.mapScanStatus(status), "pending", String(status));
});

test("HTTP failures map to user-facing outcomes without exposing internals", () => {
  assert.equal(evidence.mapUploadFailure(0), "network");
  assert.equal(evidence.mapUploadFailure(401), "expired");
  assert.equal(evidence.mapUploadFailure(403), "expired");
  assert.equal(evidence.mapUploadFailure(413), "too_large");
  assert.equal(evidence.mapUploadFailure(415), "unsupported");
  assert.equal(evidence.mapUploadFailure(503), "unavailable");
  assert.equal(evidence.mapUploadFailure(418), "failed");
});

test("uploads go only to the same-origin proxy with the capability as a bearer header", async () => {
  const xhr = fakeXhr((request, listeners) => {
    listeners["upload:progress"].forEach((fn) => fn({ lengthComputable: true, loaded: 50, total: 100 }));
    request.status = 201;
    request.responseText = JSON.stringify({ accepted: true, evidenceId: "internal", scanStatus: "clean" });
    listeners.load.forEach((fn) => fn());
  });
  const progress = [];
  const result = await evidence.uploadEvidence({ xhrFactory: () => xhr, token: "tok", contentType: "image/png", filename: "safe.png", body: PNG, onProgress: (p) => progress.push(p) });
  assert.deepEqual(result, { status: "clean" });
  assert.equal(xhr.url, "/api/evidence-upload");
  assert.equal(xhr.method, "POST");
  assert.equal(xhr.headers.Authorization, "Bearer tok");
  assert.equal(xhr.headers["Content-Type"], "image/png");
  assert.equal(xhr.headers["x-evidence-filename"], "safe.png");
  assert.deepEqual(progress, [50]);
  assert.equal(JSON.stringify(result).includes("internal"), false);
});

test("server outcomes are surfaced as pending, rejected, failed or expired", async () => {
  const run = async (status, payload) => {
    const xhr = fakeXhr((request, listeners) => { request.status = status; request.responseText = JSON.stringify(payload); listeners.load.forEach((fn) => fn()); });
    return evidence.uploadEvidence({ xhrFactory: () => xhr, token: "tok", contentType: "application/pdf", filename: "a.pdf", body: PDF });
  };
  assert.deepEqual(await run(201, { accepted: true, scanStatus: "pending" }), { status: "pending" });
  assert.deepEqual(await run(201, { accepted: true, scanStatus: "rejected" }), { status: "rejected" });
  assert.deepEqual(await run(403, { error: "Upload permission is expired, revoked or exhausted" }), { status: "expired" });
  assert.deepEqual(await run(503, { error: "Evidence could not be stored securely" }), { status: "unavailable" });
  assert.deepEqual(await run(201, { unexpected: true }), { status: "failed" });
  assert.deepEqual(await run(201, "not json"), { status: "failed" });
});

test("network errors, aborts and timeouts never resolve as success", async () => {
  const errored = fakeXhr((request, listeners) => listeners.error.forEach((fn) => fn()));
  assert.deepEqual(await evidence.uploadEvidence({ xhrFactory: () => errored, token: "tok", contentType: "application/pdf", filename: "a.pdf", body: PDF }), { status: "network" });
  const aborted = fakeXhr((request) => request.abort());
  assert.deepEqual(await evidence.uploadEvidence({ xhrFactory: () => aborted, token: "tok", contentType: "application/pdf", filename: "a.pdf", body: PDF }), { status: "network" });
  const hanging = fakeXhr(() => {});
  // A real XHR fires "abort" when timed out, which the UI reports as a failed connection.
  assert.deepEqual(await evidence.uploadEvidence({ xhrFactory: () => hanging, token: "tok", contentType: "application/pdf", filename: "a.pdf", body: PDF, timeoutMs: 10 }), { status: "network" });
  assert.equal(hanging.aborted, true);
});

test("every evidence message exists in both languages and the accept list matches the server", () => {
  for (const [key, pair] of Object.entries(evidence.MESSAGES)) {
    assert.equal(pair.length, 2, key);
    assert.ok(/[\u0980-\u09FF]/.test(pair[0]), key);
  }
  assert.equal(evidence.MAX_EVIDENCE_BYTES, MAX_EVIDENCE_BYTES);
  assert.equal(evidence.MAX_UPLOADS, 3);
  assert.equal(evidence.ACCEPT_ATTRIBUTE.includes(".pdf"), true);
  assert.equal(evidence.t("bn", "uploading", { percent: 45 }), "আপলোড হচ্ছে… ৪৫%");
  assert.equal(evidence.t("en", "uploading", { percent: 45 }), "Uploading… 45%");
  assert.equal(evidence.t("bn", "remaining", { count: 2 }), "২টি ফাইল যোগ করা যাবে");
});
