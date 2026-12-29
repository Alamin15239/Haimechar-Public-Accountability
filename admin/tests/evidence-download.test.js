"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const { Writable } = require("node:stream");
const { once } = require("node:events");
const crypto = require("node:crypto");

let activeHarness;
const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === "@neondatabase/serverless") {
    return { neon: () => activeHarness.sql };
  }
  if (request === "./_lib/auth"
      && parent?.filename === path.join(__dirname, "../api/evidence-download.js")) {
    return {
      config: () => activeHarness.configured,
      requireAdmin: (req, res) => {
        if (!activeHarness.authenticated) {
          res.status(401).json({ error: "Administrator authentication required" });
          return null;
        }
        return { email: "admin@example.test" };
      },
      originAllowed: req => req.headers.origin === process.env.ADMIN_ORIGIN
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const handler = require("../api/evidence-download");
Module._load = originalLoad;

const EVIDENCE_ID = "6d9a8f7e-6b5c-4d3e-8f2a-1b0c9d8e7f6a";
const REPORT_ID = "11111111-2222-4333-8444-555555555555";
const OBJECT_KEY = "evidence/" + EVIDENCE_ID;
const FILE_BYTES = Buffer.from("%PDF-synthetic-evidence");

class TestResponse extends Writable {
  constructor() {
    super();
    this.statusCode = 200;
    this.headers = {};
    this.chunks = [];
    this.headersSent = false;
  }
  _write(chunk, encoding, callback) {
    this.chunks.push(Buffer.from(chunk));
    callback();
  }
  setHeader(name, value) {
    this.headers[name] = value;
  }
  status(code) {
    this.statusCode = code;
    return this;
  }
  json(body) {
    this.body = body;
    this.headersSent = true;
    this.end();
    return this;
  }
  writeHead(code, headers) {
    this.statusCode = code;
    Object.assign(this.headers, headers);
    this.headersSent = true;
    return this;
  }
  text() {
    return Buffer.concat(this.chunks).toString("utf8");
  }
}

function makeHarness(options = {}) {
  const previousEnv = {};
  const env = {
    ADMIN_DATABASE_URL: "postgres://admin:synthetic@example.test/db",
    ADMIN_ORIGIN: "https://admin.example.test",
    R2_UPLOAD_GATEWAY_URL: "https://gateway.example.test",
    R2_UPLOAD_GATEWAY_SECRET: "g".repeat(48)
  };
  for (const [key, value] of Object.entries(env)) {
    previousEnv[key] = process.env[key];
    process.env[key] = value;
  }

  const sqlCalls = [];
  const gatewayCalls = [];
  let cancelled = false;
  activeHarness = {
    configured: options.configured !== false,
    authenticated: options.authenticated !== false,
    sql: async (strings, ...values) => {
      const query = strings.join("?");
      sqlCalls.push({ query, values });
      if (query.includes("SELECT id, report_id, storage_key")) {
        if (options.rows !== undefined) return options.rows;
        return [{
          id: EVIDENCE_ID,
          report_id: REPORT_ID,
          storage_key: options.storageKey || OBJECT_KEY,
          original_filename: options.filename || "synthetic report?.pdf",
          content_type: options.contentType || "application/pdf",
          size_bytes: options.size === undefined ? FILE_BYTES.length : options.size,
          sha256_hex: options.sha256 || crypto.createHash("sha256").update(FILE_BYTES).digest("hex")
        }];
      }
      if (query.includes("INSERT INTO public.report_events")) {
        if (options.auditError) throw options.auditError;
        return [];
      }
      throw new Error("Unexpected SQL query: " + query);
    }
  };

  const originalFetch = global.fetch;
  global.fetch = async (url, init) => {
    gatewayCalls.push({ url, init });
    if (options.upstream) return options.upstream;
    const body = options.body || FILE_BYTES;
    return new Response(body, {
      status: options.upstreamStatus || 200,
      headers: {
        "content-type": options.upstreamType || "application/pdf",
        "content-length": String(options.upstreamLength === undefined ? body.length : options.upstreamLength)
      }
    });
  };

  return {
    sqlCalls,
    gatewayCalls,
    wasCancelled: () => cancelled,
    makeCancellableUpstream(status = 200) {
      const stream = new ReadableStream({
        start(controller) { controller.enqueue(FILE_BYTES); controller.close(); },
        cancel() { cancelled = true; }
      });
      return new Response(stream, {
        status,
        headers: {
          "content-type": "application/pdf",
          "content-length": String(FILE_BYTES.length)
        }
      });
    },
    request(overrides = {}) {
      return {
        method: "GET",
        query: { id: EVIDENCE_ID },
        headers: { origin: "https://admin.example.test", ...overrides }
      };
    },
    response() {
      return new TestResponse();
    },
    cleanup() {
      global.fetch = originalFetch;
      for (const [key, value] of Object.entries(previousEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      activeHarness = null;
    }
  };
}

test("authenticated clean evidence downloads through the private gateway and records an audit event", async t => {
  const h = makeHarness();
  t.after(h.cleanup);
  const req = h.request();
  const res = h.response();

  await handler(req, res);
  await once(res, "finish");

  assert.equal(res.statusCode, 200);
  assert.equal(res.text(), FILE_BYTES.toString("utf8"));
  assert.equal(res.headers["Content-Type"], "application/pdf");
  assert.equal(res.headers["Content-Length"], String(FILE_BYTES.length));
  assert.match(res.headers["Content-Disposition"], /^attachment; filename="synthetic_report_\.pdf"$/);
  assert.equal(res.headers["Cache-Control"], "private, no-store, max-age=0");
  assert.equal(res.headers["X-Content-Type-Options"], "nosniff");
  assert.equal(h.gatewayCalls.length, 1);
  assert.equal(h.gatewayCalls[0].url, "https://gateway.example.test/download");
  assert.equal(h.gatewayCalls[0].init.cache, "no-store");
  assert.equal(h.gatewayCalls[0].init.redirect, "error");
  assert.deepEqual(JSON.parse(h.gatewayCalls[0].init.body), { objectKey: OBJECT_KEY });
  assert.equal(h.sqlCalls.length, 2);
  assert.match(h.sqlCalls[0].query, /scan_status = 'clean'/);
  assert.match(h.sqlCalls[1].query, /evidence_download_authorized/);
});

test("unauthenticated requests are rejected before database or gateway access", async t => {
  const h = makeHarness({ authenticated: false });
  t.after(h.cleanup);
  const res = h.response();

  await handler(h.request(), res);

  assert.equal(res.statusCode, 401);
  assert.equal(h.sqlCalls.length, 0);
  assert.equal(h.gatewayCalls.length, 0);
});

test("wrong origin, invalid evidence ID, and non-GET methods are rejected before database access", async t => {
  const h = makeHarness();
  t.after(h.cleanup);

  const wrongOrigin = h.response();
  await handler(h.request({ origin: "https://attacker.example" }), wrongOrigin);
  assert.equal(wrongOrigin.statusCode, 403);

  const invalidId = h.response();
  await handler({ ...h.request(), query: { id: "not-a-uuid" } }, invalidId);
  assert.equal(invalidId.statusCode, 400);

  const wrongMethod = h.response();
  await handler({ ...h.request(), method: "POST" }, wrongMethod);
  assert.equal(wrongMethod.statusCode, 405);
  assert.equal(wrongMethod.headers.Allow, "GET");

  assert.equal(h.sqlCalls.length, 0);
  assert.equal(h.gatewayCalls.length, 0);
});

test("missing evidence is never sent to the gateway", async t => {
  const missing = makeHarness({ rows: [] });
  t.after(missing.cleanup);
  const missingRes = missing.response();
  await handler(missing.request(), missingRes);
  assert.equal(missingRes.statusCode, 404);
  assert.equal(missing.gatewayCalls.length, 0);

});

test("quarantined evidence cannot be downloaded", async t => {
  const h = makeHarness({ storageKey: "quarantine/" + EVIDENCE_ID });
  t.after(h.cleanup);
  const res = h.response();
  await handler(h.request(), res);
  assert.equal(res.statusCode, 404);
  assert.equal(h.gatewayCalls.length, 0);
});

test("gateway content type or length mismatch is rejected without releasing evidence bytes", async t => {
  const h = makeHarness({ upstreamLength: FILE_BYTES.length + 1 });
  t.after(h.cleanup);
  const res = h.response();

  await handler(h.request(), res);

  assert.equal(res.statusCode, 502);
  assert.deepEqual(res.body, { error: "Evidence integrity metadata did not match" });
  assert.equal(res.text(), "");
});

test("audit failure releases no evidence bytes after integrity verification", async t => {
  const h = makeHarness({ auditError: new Error("synthetic audit database failure") });
  t.after(h.cleanup);
  const upstream = h.makeCancellableUpstream();
  global.fetch = async (url, init) => {
    h.gatewayCalls.push({ url, init });
    return upstream;
  };
  const res = h.response();

  await handler(h.request(), res);

  assert.equal(res.statusCode, 503);
  assert.deepEqual(res.body, { error: "Evidence download is temporarily unavailable" });
  assert.equal(res.text(), "");
  assert.equal(h.wasCancelled(), false);
});

test("same-size content substitution fails SHA-256 verification before audit or download", async t => {
  const altered = Buffer.from(FILE_BYTES);
  altered[altered.length - 1] ^= 1;
  const h = makeHarness({ body: altered });
  t.after(h.cleanup);
  const res = h.response();

  await handler(h.request(), res);

  assert.equal(res.statusCode, 503);
  assert.equal(res.text(), "");
  assert.equal(h.sqlCalls.length, 1);
  assert.equal(h.gatewayCalls.length, 1);
});


test("missing or malformed stored SHA-256 fails closed", async t => {
  const h = makeHarness({ sha256: "not-a-sha256" });
  t.after(h.cleanup);
  const res = h.response();

  await handler(h.request(), res);

  assert.equal(res.statusCode, 503);
  assert.equal(res.text(), "");
  assert.equal(h.sqlCalls.length, 1);
});


for (const [status, expectedStatus] of [[404, 404], [503, 503]]) {
  test("gateway HTTP " + status + " response body is cancelled", async t => {
    const h = makeHarness();
    t.after(h.cleanup);
    const upstream = h.makeCancellableUpstream(status);
    global.fetch = async (url, init) => {
      h.gatewayCalls.push({ url, init });
      return upstream;
    };
    const res = h.response();

    await handler(h.request(), res);

    assert.equal(res.statusCode, expectedStatus);
    assert.equal(res.text(), "");
    assert.equal(h.wasCancelled(), true);
    assert.equal(h.sqlCalls.length, 1);
  });
}
