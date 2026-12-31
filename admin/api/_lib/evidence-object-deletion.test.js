"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { deleteEvidenceObjects, validateGatewayUrl } = require("./evidence-object-deletion");

const ID = "6d9a8f7e-6b5c-4d3e-8f2a-1b0c9d8e7f6a";
const SECRET = "s".repeat(40);
const OPTIONS = {
  gatewayUrl: "https://gateway.example/",
  gatewaySecret: SECRET,
  evidenceId: ID
};

test("early deletion confirms quarantine and clean namespaces before metadata can be removed", async () => {
  const calls = [];
  const deleted = await deleteEvidenceObjects({
    ...OPTIONS,
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return Response.json({ ok: true }, { status: 200 });
    }
  });
  assert.deepEqual(deleted, ["quarantine/" + ID, "evidence/" + ID]);
  assert.deepEqual(calls.map(call => call.url), [
    "https://gateway.example/delete",
    "https://gateway.example/delete"
  ]);
  assert.deepEqual(calls.map(call => JSON.parse(call.options.body).objectKey), deleted);
  for (const call of calls) {
    assert.equal(call.options.method, "DELETE");
    assert.equal(call.options.headers.Authorization, "Bearer " + SECRET);
    assert.equal(call.options.cache, "no-store");
    assert.equal(call.options.redirect, "error");
  }
});

test("first namespace failure stops deletion and preserves the database record", async () => {
  let calls = 0;
  await assert.rejects(deleteEvidenceObjects({
    ...OPTIONS,
    fetchImpl: async () => {
      calls += 1;
      return Response.json({ ok: false }, { status: 503 });
    }
  }), /deletion was not confirmed/);
  assert.equal(calls, 1);
});

test("second namespace failure is surfaced after quarantine deletion", async () => {
  let calls = 0;
  await assert.rejects(deleteEvidenceObjects({
    ...OPTIONS,
    fetchImpl: async () => {
      calls += 1;
      return calls === 1
        ? Response.json({ ok: true }, { status: 200 })
        : Response.json({ ok: false }, { status: 409 });
    }
  }), /deletion was not confirmed/);
  assert.equal(calls, 2);
});

test("gateway URLs with credentials, query strings, fragments or non-HTTPS schemes are rejected", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return Response.json({ ok: true }); };
  const invalidUrls = [
    "http://gateway.example",
    "https://user:password@gateway.example",
    "https://gateway.example?token=secret",
    "https://gateway.example#fragment",
    "not a URL"
  ];
  for (const gatewayUrl of invalidUrls) {
    assert.equal(validateGatewayUrl(gatewayUrl), null);
    await assert.rejects(deleteEvidenceObjects({ ...OPTIONS, gatewayUrl, fetchImpl }), /settings/);
  }
  assert.equal(calls, 0);
});

test("successful HTTP responses without a positive JSON acknowledgement are not trusted", async () => {
  await assert.rejects(deleteEvidenceObjects({
    ...OPTIONS,
    fetchImpl: async () => new Response("not-json", { status: 200 })
  }), /deletion was not confirmed/);
});

test("storageKey object UUID (gateway-generated, differs from row id) drives deletion", async () => {
  const { parseEvidenceStorageKey } = require("./evidence-object-deletion");
  const OBJECT = "7d9a8f7e-6b5c-4d3e-8f2a-1b0c9d8e7f6b";
  assert.deepEqual(parseEvidenceStorageKey("evidence/" + OBJECT),
    { namespace: "evidence", objectId: OBJECT });
  assert.equal(parseEvidenceStorageKey("evidence/../../secret"), null);
  assert.equal(parseEvidenceStorageKey("evidence/" + OBJECT + "/extra"), null);
  const keys = [];
  const deleted = await deleteEvidenceObjects({
    gatewayUrl: OPTIONS.gatewayUrl, gatewaySecret: SECRET,
    storageKey: "evidence/" + OBJECT,
    fetchImpl: async (url, options) => {
      keys.push(JSON.parse(options.body).objectKey);
      return Response.json({ ok: true });
    }
  });
  assert.deepEqual(deleted, ["quarantine/" + OBJECT, "evidence/" + OBJECT]);
  assert.deepEqual(keys, deleted);
  await assert.rejects(deleteEvidenceObjects({
    gatewayUrl: OPTIONS.gatewayUrl, gatewaySecret: SECRET,
    storageKey: "evidence/not-a-uuid",
    fetchImpl: async () => Response.json({ ok: true })
  }), /settings/);
});
