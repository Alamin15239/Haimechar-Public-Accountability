"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createGatewayRequest } = require("./evidence-gateway-request");

test("private evidence gateway requests reject redirects", async () => {
  let requestedUrl;
  let requestedOptions;
  const gatewayRequest = createGatewayRequest({
    gatewayUrl: "https://gateway.example.test///",
    timeoutMs: 15000,
    fetchImpl: async (url, options) => {
      requestedUrl = url;
      requestedOptions = options;
      return new Response(null, { status: 204 });
    }
  });

  const response = await gatewayRequest("/upload", {
    method: "POST",
    redirect: "follow",
    body: Buffer.from("synthetic test body")
  });

  assert.equal(response.status, 204);
  assert.equal(requestedUrl, "https://gateway.example.test/upload");
  assert.equal(requestedOptions.method, "POST");
  assert.equal(requestedOptions.redirect, "error");
  assert.ok(requestedOptions.signal instanceof AbortSignal);
});

test("missing gateway configuration fails when a request is attempted", async () => {
  const gatewayRequest = createGatewayRequest({ gatewayUrl: () => undefined });
  await assert.rejects(gatewayRequest("/upload"), /URL is required/);
});
