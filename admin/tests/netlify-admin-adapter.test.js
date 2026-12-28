"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createAdapter, parseBody } = require("../netlify/functions/_lib/adapter");

test("adapter maps method, headers, JSON body and query parameters", async () => {
  let observed;
  const handler = createAdapter(async (req, res) => {
    observed = req;
    res.setHeader("Cache-Control", "no-store");
    res.status(201).json({ ok: true });
  });
  const response = await handler({
    httpMethod: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://admin.example.test" },
    body: JSON.stringify({ action: "test" }),
    queryStringParameters: { id: "abc" }
  });
  assert.equal(observed.method, "POST");
  assert.equal(observed.headers.origin, "https://admin.example.test");
  assert.deepEqual(observed.body, { action: "test" });
  assert.deepEqual(observed.query, { id: "abc" });
  assert.equal(response.statusCode, 201);
  assert.equal(response.headers["Cache-Control"], "no-store");
  assert.deepEqual(JSON.parse(response.body), { ok: true });
});

test("adapter rejects malformed JSON and base64 bodies", async () => {
  assert.throws(() => parseBody({ body: "{", headers: { "content-type": "application/json" } }));
  assert.throws(() => parseBody({ body: "e30=", isBase64Encoded: true, headers: { "content-type": "application/json" } }));
});

test("adapter does not accept non-JSON bodies as request objects", async () => {
  assert.deepEqual(parseBody({ body: "email=admin", headers: { "content-type": "application/x-www-form-urlencoded" } }), {});
});

test("handler without an explicit response returns 204", async () => {
  const handler = createAdapter(async () => {});
  const response = await handler({ httpMethod: "GET", headers: {} });
  assert.equal(response.statusCode, 204);
  assert.equal(response.body, "");
});
