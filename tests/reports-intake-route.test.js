"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createReportHandler, PUBLIC_ORIGIN } = require("../api/reports");

const ORIGIN = "https://haimechar-public-accountability.vercel.app";
const KEY = "5f2c9a1e-3b4d-4e6f-8a9b-0c1d2e3f4a5b";
const ENV = {
  REPORT_INTAKE_ENABLED: "true",
  REPORT_INTAKE_PUBLIC_FORM_ENABLED: "true",
  DATABASE_URL: "postgres://runtime:synthetic@example.test/db",
  TURNSTILE_SITE_KEY: "synthetic-site-key",
  TURNSTILE_SECRET_KEY: "synthetic-secret-key",
  RATE_LIMIT_HMAC_SECRET: "h".repeat(48)
};
const UPLOAD_ENV = {
  ...ENV,
  EVIDENCE_UPLOAD_ENABLED: "true",
  R2_UPLOAD_GATEWAY_URL: "https://gateway.example.test",
  R2_UPLOAD_GATEWAY_SECRET: "g".repeat(48),
  BOUNCER_API_KEY: "bnc_live_" + "k".repeat(32)
};

const PAYLOAD = {
  category: "public_services",
  title: "Synthetic service counter observation",
  description: "Synthetic description used only for automated tests. No real person, place or allegation is referenced.",
  location: "Synthetic test location",
  incidentDate: "2026-12-01",
  anonymous: true,
  contactConsent: false,
  publicationConsent: false,
  turnstileToken: "synthetic-turnstile-token",
  submissionKey: KEY
};

function makeContext() {
  return {
    statusCode: 200, headers: {}, body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; }
  };
}

function makeRequest(overrides = {}) {
  return {
    method: "POST",
    headers: {
      origin: ORIGIN,
      "content-type": "application/json",
      "content-length": "1500",
      "x-real-ip": "203.0.113.9",
      ...overrides.headers
    },
    body: overrides.body === undefined ? { ...PAYLOAD } : overrides.body,
    ...overrides.rest
  };
}

function makeHarness(options = {}) {
  const calls = [];
  const logs = [];
  const sql = async (strings, ...values) => {
    const query = strings.join("?");
    calls.push({ query, values });
    if (query.includes("FROM public.citizen_sessions s")) return options.citizenRows || [];
    if (query.includes("WITH inserted AS")) {
      if (options.insertError) throw options.insertError;
      if (options.replay) return [];
      return options.insertRows || [{
        reference_code: "HCP-SYNTHETIC01", submitted_at: "2026-12-29T10:00:00.000Z",
        upload_expires_at: options.uploadRows ? "2026-12-29T10:15:00.000Z" : null,
        upload_max_uploads: 3
      }];
    }
    if (query.includes("WHERE submission_key")) {
      return options.replayRows || [{ reference_code: "HCP-EXISTING01", submitted_at: "2026-12-29T09:59:00.000Z" }];
    }
    throw new Error("Unexpected SQL statement: " + query.slice(0, 40));
  };
  const deps = {
    env: options.env || ENV,
    neon: () => sql,
    verifyTurnstile: async (token) => { calls.push({ turnstile: token }); if (options.turnstileThrows) throw options.turnstileThrows; return options.turnstile !== false; },
    consumeSubmissionSlot: async (...args) => { calls.push({ rateLimit: true }); if (options.rateLimitThrows) throw options.rateLimitThrows; return options.limit || { allowed: true, remaining: 7, resetAt: new Date(Date.now() + 3600000) }; },
    createUploadCapability: () => ({ token: "s".repeat(43), tokenHash: "a".repeat(64) }),
    isEvidenceUploadEnabled: () => Boolean(options.uploadEnabled),
    logger: { error: (...args) => logs.push(args.join(" ")) }
  };
  return { handler: createReportHandler(deps), calls, logs, sql };
}

test("intake route is exported as a Vercel handler with an injectable factory", () => {
  assert.equal(typeof require("../api/reports"), "function");
  assert.equal(typeof createReportHandler, "function");
  assert.equal(PUBLIC_ORIGIN, ORIGIN);
});

test("rejects non-POST methods with an Allow header", async () => {
  const { handler } = makeHarness();
  const res = await handler(makeRequest({ rest: { method: "GET" }, body: undefined }), makeContext());
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.Allow, "POST");
  assert.equal(res.headers["Cache-Control"], "no-store, max-age=0");
});

test("fails closed with 503 when any intake setting is missing", async () => {
  for (const key of Object.keys(ENV)) {
    const env = { ...ENV }; delete env[key];
    const { handler, calls } = makeHarness({ env });
    const res = await handler(makeRequest(), makeContext());
    assert.equal(res.statusCode, 503, key);
    assert.equal(calls.length, 0, "no provider or database call before configuration is confirmed");
  }
});

test("rejects direct API submissions until the separate public-launch flag is true", async () => {
  for (const launchFlag of [undefined, "false", "TRUE", "1"]) {
    const env = { ...ENV };
    if (launchFlag === undefined) delete env.REPORT_INTAKE_PUBLIC_FORM_ENABLED;
    else env.REPORT_INTAKE_PUBLIC_FORM_ENABLED = launchFlag;
    const { handler, calls } = makeHarness({ env });
    const res = await handler(makeRequest(), makeContext());
    assert.equal(res.statusCode, 503, String(launchFlag));
    assert.equal(res.body.code, "intake_disabled");
    assert.equal(res.body.error, "Public report intake is not open yet.");
    assert.equal(calls.length, 0, "closed API must not call Turnstile, rate-limit storage or the database");
  }
});

test("enforces the canonical public origin and JSON content type before touching the body", async () => {
  const { handler, calls } = makeHarness();
  for (const origin of ["https://evil.example.test", "null", undefined]) {
    const res = await handler(makeRequest({ body: undefined, headers: { origin } }), makeContext());
    assert.equal(res.statusCode, 403, String(origin));
  }
  const text = await handler(makeRequest({ headers: { "content-type": "text/plain" } }), makeContext());
  assert.equal(text.statusCode, 415);
  const jsonWithCharset = await handler(makeRequest({ headers: { "content-type": "application/json; charset=utf-8" } }), makeContext());
  assert.equal(jsonWithCharset.statusCode, 201);
  assert.equal(calls.filter((c) => c.turnstile).length, 1);
});

test("rejects oversized declared and actual payloads, arrays and empty bodies", async () => {
  const { handler, calls } = makeHarness();
  const declared = await handler(makeRequest({ headers: { "content-length": "20001" } }), makeContext());
  assert.equal(declared.statusCode, 413);
  const large = await handler(makeRequest({ body: { ...PAYLOAD, description: "x".repeat(20000) } }), makeContext());
  assert.equal(large.statusCode, 400);
  for (const body of [[], null, "string"]) {
    const res = await handler(makeRequest({ body }), makeContext());
    assert.equal(res.statusCode, 400);
  }
  assert.equal(calls.length, 0);
});

test("schema validation failures return a generic 400 before Turnstile or the database", async () => {
  const { handler, calls } = makeHarness();
  const invalid = [
    { ...PAYLOAD, category: "politics" },
    { ...PAYLOAD, title: "short" },
    { ...PAYLOAD, description: "too short" },
    { ...PAYLOAD, incidentDate: "2026-02-30" },
    { ...PAYLOAD, incidentDate: "2999-01-01" },
    { ...PAYLOAD, incidentDate: "01/02/2026" },
    { ...PAYLOAD, anonymous: false },
    { ...PAYLOAD, email: "not-an-email", contactConsent: true },
    { ...PAYLOAD, phone: "017000000000" },
    { ...PAYLOAD, website: "http://spam.example.test" },
    { ...PAYLOAD, contactConsent: "yes" },
    { ...PAYLOAD, submissionKey: "not-a-uuid" }
  ];
  for (const body of invalid) {
    const res = await handler(makeRequest({ body }), makeContext());
    assert.equal(res.statusCode, 400, JSON.stringify(body).slice(0, 80));
    assert.equal(typeof res.body.error, "string");
  }
  assert.equal(calls.length, 0);
});

test("a rejected Turnstile token is a 400 and a provider outage is a 503 without leaking the token", async () => {
  const rejected = makeHarness({ turnstile: false });
  const rejectedResponse = await rejected.handler(makeRequest(), makeContext());
  assert.equal(rejectedResponse.statusCode, 400);
  assert.equal(rejectedResponse.body.code, "turnstile_failed", "a stable code lets the client ask for a fresh security check");
  assert.equal(rejected.calls.some((c) => c.rateLimit), false, "no slot consumed for an unverified request");

  const outage = makeHarness({ turnstileThrows: Object.assign(new Error("boom"), { code: "TURNSTILE_UNAVAILABLE" }) });
  const res = await outage.handler(makeRequest(), makeContext());
  assert.equal(res.statusCode, 503);
  assert.match(res.body.error, /temporarily unavailable/i);
  assert.equal(JSON.stringify(outage.logs).includes(PAYLOAD.turnstileToken), false);
  assert.equal(JSON.stringify(outage.logs).includes(PAYLOAD.description), false);
  assert.equal(outage.calls.some((c) => c.rateLimit), false);
});

test("rate-limit exhaustion returns 429 with Retry-After and never inserts", async () => {
  const resetAt = new Date(Date.now() + 30 * 1000);
  const { handler, calls } = makeHarness({ limit: { allowed: false, remaining: 0, resetAt } });
  const res = await handler(makeRequest(), makeContext());
  assert.equal(res.statusCode, 429);
  assert.equal(res.body.code, "rate_limited");
  assert.ok(Number(res.headers["Retry-After"]) >= 1 && Number(res.headers["Retry-After"]) <= 30);
  assert.equal(calls.some((c) => c.query), false);
});

test("a rate-limit storage failure blocks intake instead of bypassing the limit", async () => {
  const { handler, calls } = makeHarness({ rateLimitThrows: new Error("connection refused") });
  const res = await handler(makeRequest(), makeContext());
  assert.equal(res.statusCode, 503);
  assert.equal(calls.some((c) => c.query), false);
});

test("a successful anonymous submission writes report, audit event and capability in one statement", async () => {
  const { handler, calls } = makeHarness();
  const res = await handler(makeRequest(), makeContext());
  assert.equal(res.statusCode, 201);
  assert.deepEqual(res.body, {
    accepted: true, referenceCode: "HCP-SYNTHETIC01", receivedAt: "2026-12-29T10:00:00.000Z"
  });
  assert.equal("uploadCapability" in res.body, false, "no capability when the upload gate is off");
  assert.equal("id" in res.body, false, "internal identifiers are never returned");

  const order = calls.map((c) => c.turnstile ? "turnstile" : c.rateLimit ? "rate-limit" : "insert");
  assert.deepEqual(order, ["turnstile", "rate-limit", "insert"], "verify, then limit, then persist");
  const insert = calls.find((c) => c.query);
  assert.match(insert.query, /INSERT INTO public\.reports[\s\S]*?submission_key\)/);
  assert.match(insert.query, /ON CONFLICT \(submission_key\) WHERE submission_key IS NOT NULL DO NOTHING/);
  assert.match(insert.query, /'report_received'/);
  assert.match(insert.query, /INNER JOIN event_inserted/, "the report row is only returned if the audit event committed");
  const values = insert.values;
  assert.match(values[0], /^JS-[A-Z0-9]{10}$/);
  assert.equal(values[15], KEY, "the normalized submission key is persisted");
  assert.equal(values[16], null, "anonymous guest submissions are not linked to a citizen account");
  assert.equal(values[17], null, "no capability hash is written when the upload gate is off");
  assert.equal(values[18], false, "the upload session insert is filtered out");
  assert.equal(values[9], null, "no name is stored for an anonymous report");
});

test("public submissions remain available with malformed or expired optional citizen cookies", async () => {
  const malformed = makeHarness();
  const malformedRes = await malformed.handler(makeRequest({ headers: { cookie: "__Host-haimechar_citizen=invalid" } }), makeContext());
  assert.equal(malformedRes.statusCode, 201);
  assert.equal(malformed.calls.some((call) => call.query && call.query.includes("citizen_sessions")), false);
  assert.equal(malformed.calls.find((call) => call.query).values[16], null);

  const expired = makeHarness({ citizenRows: [] });
  const expiredRes = await expired.handler(makeRequest({ headers: { cookie: "__Host-haimechar_citizen=" + "a".repeat(43) } }), makeContext());
  assert.equal(expiredRes.statusCode, 201);
  assert.equal(expired.calls.some((call) => call.query && call.query.includes("citizen_sessions")), true);
  assert.equal(expired.calls.find((call) => call.query && call.query.includes("INSERT INTO public.reports")).values[16], null);
});

test("contact details are only persisted with explicit consent", async () => {
  const { handler, calls } = makeHarness();
  const contact = { ...PAYLOAD, anonymous: false, contactConsent: true, name: "Synthetic Person", email: "person@example.test", phone: "+8801000000000" };
  await handler(makeRequest({ body: contact }), makeContext());
  let values = calls.find((c) => c.query).values;
  assert.deepEqual(values.slice(9, 12), ["Synthetic Person", "person@example.test", "+8801000000000"]);
  assert.equal(values[12], false, "is_anonymous");
  assert.equal(values[13], true, "consent_to_contact");

  const withoutConsent = makeHarness();
  await withoutConsent.handler(makeRequest({ body: { ...PAYLOAD, name: "Ignored Name" } }), makeContext());
  values = withoutConsent.calls.find((c) => c.query).values;
  assert.deepEqual(values.slice(9, 12), [null, null, null], "name is discarded without consent");
  assert.equal(values[14], false, "publication consent defaults to false");
});

test("the upload capability is returned only when the upload gate is fully configured", async () => {
  const { handler } = makeHarness({ uploadEnabled: true, uploadRows: true });
  const res = await handler(makeRequest(), makeContext());
  assert.equal(res.statusCode, 201);
  assert.deepEqual(res.body.uploadCapability, {
    token: "s".repeat(43), expiresAt: "2026-12-29T10:15:00.000Z", maxUploads: 3
  });
  assert.equal("tokenHash" in res.body.uploadCapability, false, "only the raw token leaves the server, once");
});

test("a replayed submission returns the original receipt, consumes a slot and issues no new capability", async () => {
  const { handler, calls } = makeHarness({ replay: true, uploadEnabled: true, replayRows: undefined });
  const res = await handler(makeRequest(), makeContext());
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { accepted: true, replayed: true, referenceCode: "HCP-EXISTING01", receivedAt: "2026-12-29T09:59:00.000Z" });
  assert.equal("uploadCapability" in res.body, false);
  assert.equal(calls.filter((c) => c.rateLimit).length, 1, "replays still count against the limit");
  const lookup = calls.find((c) => c.query && c.query.includes("SELECT reference_code, submitted_at FROM public.reports"));
  assert.ok(lookup, "the original report is looked up by key");
  assert.equal(lookup.values[0], KEY);
});

test("an insert that returns no row without a matching key is a failure, not a silent success", async () => {
  const { handler, logs } = makeHarness({ insertRows: [] , replayRows: []});
  const res = await handler(makeRequest(), makeContext());
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.accepted, undefined);
  assert.ok(logs.some((line) => /Report submission failed/.test(line)));
});

test("database failures return a generic 503 and log only the error code", async () => {
  const failure = Object.assign(new Error("detail: Key (reference_code)=(HCP-ABC) violates something; row contains personal data"), { code: "23505" });
  const { handler, logs } = makeHarness({ insertError: failure });
  const res = await handler(makeRequest(), makeContext());
  assert.equal(res.statusCode, 503);
  assert.deepEqual(res.body, { error: "Submission could not be saved. Please try again later.", code: "unavailable" });
  assert.equal(JSON.stringify(logs).includes("personal data"), false);
  assert.equal(JSON.stringify(logs).includes("HCP-ABC"), false);
  assert.ok(logs.some((line) => line.includes("23505")));
});

test("a request without a submission key still inserts normally and never performs a replay lookup", async () => {
  const { handler, calls } = makeHarness();
  const res = await handler(makeRequest({ body: { ...PAYLOAD, submissionKey: undefined } }), makeContext());
  assert.equal(res.statusCode, 201);
  assert.equal(calls.some((c) => c.query && c.query.includes("SELECT reference_code, submitted_at FROM public.reports")), false);
  assert.equal(calls.find((c) => c.query).values[15], null);
});
