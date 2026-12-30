"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createEvidenceUploadHandler } = require("./evidence-upload");

const REPORT_ID = "11111111-2222-4333-8444-555555555555";
const EVIDENCE_ID = "6d9a8f7e-6b5c-4d3e-8f2a-1b0c9d8e7f6a";
const SESSION_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const QUARANTINE_KEY = "quarantine/" + EVIDENCE_ID;
const CLEAN_KEY = "evidence/" + EVIDENCE_ID;
const BYTES = Buffer.from("%PDF-");
const ENV = {
  EVIDENCE_UPLOAD_ENABLED: "true",
  DATABASE_URL: "postgres://runtime:secret@example.test/db",
  R2_UPLOAD_GATEWAY_URL: "https://gateway.example.test",
  R2_UPLOAD_GATEWAY_SECRET: "g".repeat(48),
  BOUNCER_API_KEY: "bnc_live_" + "k".repeat(32),
  REPORT_INTAKE_ENABLED: "true",
  REPORT_INTAKE_PUBLIC_FORM_ENABLED: "true",
  TURNSTILE_SITE_KEY: "synthetic-site-key",
  TURNSTILE_SECRET_KEY: "synthetic-secret-key",
  RATE_LIMIT_HMAC_SECRET: "r".repeat(48)
};

function makeSql({ insertError, updateError } = {}) {
  const calls = [];
  const sql = async (strings, ...values) => {
    const query = strings.join("?");
    calls.push({ query, values });
    if (query.includes("INSERT INTO public.evidence_files")) {
      if (insertError) throw insertError;
      return [{ id: EVIDENCE_ID, uploaded_at: "2026-12-28T00:00:00.000Z", scan_status: "pending" }];
    }
    if (query.includes("UPDATE public.evidence_files")) {
      if (updateError) throw updateError;
      return [{ report_id: REPORT_ID }];
    }
    throw new Error("Unexpected SQL statement");
  };
  sql.calls = calls;
  return sql;
}

function makeResponse() {
  return {
    statusCode: null,
    headers: {},
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

function makeRequest(overrides = {}) {
  return {
    method: "POST",
    headers: {
      origin: "https://haimechar-public-accountability.vercel.app",
      authorization: "Bearer synthetic-upload-capability",
      "content-type": "application/pdf",
      "content-length": String(BYTES.length),
      "x-evidence-filename": "synthetic.pdf",
      ...overrides
    },
    async *[Symbol.asyncIterator]() { yield BYTES; }
  };
}

function makeHarness(options = {}) {
  const sql = makeSql(options);
  const calls = [];
  const logs = [];
  let released = 0;
  const gatewayFetch = async (url, init) => {
    const path = new URL(url).pathname;
    calls.push({ path, init });
    if (path === "/upload") {
      if (options.uploadResponse) return options.uploadResponse;
      return Response.json({
        ok: true, objectKey: QUARANTINE_KEY,
        sizeBytes: BYTES.length, contentType: "application/pdf"
      }, { status: 201 });
    }
    if (path === "/promote") {
      if (options.promoteResponse) return options.promoteResponse;
      return Response.json({
        ok: true, objectKey: CLEAN_KEY,
        sizeBytes: BYTES.length, contentType: "application/pdf"
      }, { status: 200 });
    }
    if (path === "/delete") {
      if (options.deleteResponse) return options.deleteResponse;
      return Response.json({ ok: true }, { status: 200 });
    }
    throw new Error("Unexpected gateway path " + path);
  };
  const handler = createEvidenceUploadHandler({
    env: ENV,
    neon: () => sql,
    reserveUploadSlot: async () => ({
      id: SESSION_ID, report_id: REPORT_ID, uploaded_count: 1, max_uploads: 3
    }),
    releaseUploadSlot: async () => { released += 1; return true; },
    readLimitedBody: async () => BYTES,
    inspectEvidence: bytes => ({
      bytes, contentType: "application/pdf", sizeBytes: bytes.length,
      sha256Hex: "a".repeat(64), originalFilename: "synthetic.pdf"
    }),
    isEvidenceUploadEnabled: () => true,
    scanWithBouncer: options.scan || (async () => "clean"),
    fetch: gatewayFetch,
    logger: { error: (...args) => logs.push(args) }
  });
  return { handler, sql, calls, logs, released: () => released };
}

test("evidence upload fails closed while the public report form is disabled", async () => {
  const h = makeHarness();
  h.handler = createEvidenceUploadHandler({
    env: { ...ENV, REPORT_INTAKE_PUBLIC_FORM_ENABLED: "false" },
    neon: () => h.sql,
    reserveUploadSlot: async () => { throw new Error("must not reserve a slot"); },
    isEvidenceUploadEnabled: () => true,
    fetch: async () => { throw new Error("must not contact storage"); },
    logger: { error() {} }
  });
  const res = makeResponse();
  await h.handler(makeRequest(), res);

  assert.equal(res.statusCode, 503);
  assert.deepEqual(res.body, { error: "Evidence upload is not configured" });
  assert.equal(h.sql.calls.length, 0);
  assert.equal(h.calls.length, 0);
  assert.equal(h.released(), 0);
});

test("clean evidence is quarantined, recorded, scanned, promoted, committed, then quarantine is deleted", async () => {
  const h = makeHarness();
  const res = makeResponse();
  await h.handler(makeRequest(), res);

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.accepted, true);
  assert.equal(res.body.scanStatus, "clean");
  assert.deepEqual(h.calls.map(call => call.path), ["/upload", "/promote", "/delete"]);
  for (const call of h.calls) {
    assert.equal(call.init.cache, "no-store");
    assert.equal(call.init.redirect, "error");
  }
  assert.equal(h.sql.calls.length, 2);
  assert.ok(h.sql.calls[0].query.includes("INSERT INTO public.evidence_files"));
  assert.ok(h.sql.calls[1].query.includes("UPDATE public.evidence_files"));
  assert.deepEqual(JSON.parse(h.calls[2].init.body), { objectKey: QUARANTINE_KEY });
  assert.equal(h.released(), 0);
});

test("Bouncer outage fails closed and leaves private evidence pending without promotion", async () => {
  const h = makeHarness({ scan: async () => { throw new Error("synthetic scanner outage"); } });
  const res = makeResponse();
  await h.handler(makeRequest(), res);

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.scanStatus, "pending");
  assert.deepEqual(h.calls.map(call => call.path), ["/upload"]);
  assert.equal(h.sql.calls.length, 1);
  assert.equal(h.released(), 0);
});

test("infected evidence is marked rejected and cleanup requires a confirmed gateway response", async () => {
  const h = makeHarness({
    scan: async () => "infected",
    deleteResponse: Response.json({ ok: false }, { status: 503 })
  });
  const res = makeResponse();
  await h.handler(makeRequest(), res);

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.scanStatus, "rejected");
  assert.deepEqual(h.calls.map(call => call.path), ["/upload", "/delete"]);
  assert.ok(h.logs.some(entry => String(entry[0]).includes("cleanup remains outstanding")));
  assert.equal(h.released(), 0);
});

test("metadata insert failure deletes quarantine and releases the reserved upload slot only after confirmation", async () => {
  const h = makeHarness({ insertError: new Error("synthetic metadata failure") });
  const res = makeResponse();
  await h.handler(makeRequest(), res);

  assert.equal(res.statusCode, 503);
  assert.deepEqual(h.calls.map(call => call.path), ["/upload", "/delete"]);
  assert.equal(h.released(), 1);
});

test("metadata insert failure with unconfirmed cleanup retains the upload reservation", async () => {
  const h = makeHarness({
    insertError: new Error("synthetic metadata failure"),
    deleteResponse: Response.json({ ok: false }, { status: 503 })
  });
  const res = makeResponse();
  await h.handler(makeRequest(), res);

  assert.equal(res.statusCode, 503);
  assert.deepEqual(h.calls.map(call => call.path), ["/upload", "/delete"]);
  assert.equal(h.released(), 0);
});

test("promotion failure leaves metadata pending and does not expose or delete quarantine", async () => {
  const h = makeHarness({
    promoteResponse: Response.json({ error: "synthetic promotion failure" }, { status: 503 })
  });
  const res = makeResponse();
  await h.handler(makeRequest(), res);

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.scanStatus, "pending");
  assert.deepEqual(h.calls.map(call => call.path), ["/upload", "/promote"]);
  assert.equal(h.sql.calls.length, 1);
});

test("promotion success followed by database commit failure leaves a recoverable pending record", async () => {
  const h = makeHarness({ updateError: new Error("synthetic clean-state commit failure") });
  const res = makeResponse();
  await h.handler(makeRequest(), res);

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.scanStatus, "pending");
  assert.deepEqual(h.calls.map(call => call.path), ["/upload", "/promote"]);
  assert.equal(h.sql.calls.length, 2);
  assert.equal(h.released(), 0);
});

test("uncertain gateway upload failure retains reservation to avoid quota bypass", async () => {
  const h = makeHarness({
    uploadResponse: Response.json({ error: "gateway unavailable" }, { status: 503 })
  });
  const res = makeResponse();
  await h.handler(makeRequest(), res);

  assert.equal(res.statusCode, 503);
  assert.deepEqual(h.calls.map(call => call.path), ["/upload"]);
  assert.equal(h.released(), 0);
});

test("origin and method checks reject requests before reserving an upload slot", async () => {
  const h = makeHarness();
  const wrongOrigin = makeResponse();
  await h.handler(makeRequest({ origin: "https://attacker.example" }), wrongOrigin);
  assert.equal(wrongOrigin.statusCode, 403);

  const wrongMethod = makeResponse();
  await h.handler({ ...makeRequest(), method: "GET" }, wrongMethod);
  assert.equal(wrongMethod.statusCode, 405);
  assert.equal(h.sql.calls.length, 0);
  assert.equal(h.calls.length, 0);
});


test("clean evidence remains available when redundant quarantine cleanup cannot be confirmed", async () => {
  const h = makeHarness({
    deleteResponse: Response.json({ ok: false }, { status: 503 })
  });
  const res = makeResponse();
  await h.handler(makeRequest(), res);

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.scanStatus, "clean");
  assert.deepEqual(h.calls.map(call => call.path), ["/upload", "/promote", "/delete"]);
  assert.equal(h.sql.calls.length, 2);
  assert.ok(h.logs.some(entry => String(entry[0]).includes("Promoted evidence quarantine cleanup failed")));
  assert.equal(h.released(), 0);
});
