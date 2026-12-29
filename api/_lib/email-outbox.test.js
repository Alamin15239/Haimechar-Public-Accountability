"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { configured, validMessage, createResendSender, RESEND_ENDPOINT } = require("./email-outbox");

const env = { RESEND_API_KEY: "re_test_key", EMAIL_FROM: "Haimchar <noreply@example.org>" };

test("validates supported transactional message types and payload limits", () => {
  assert.equal(validMessage({ type: "report_status", to: "citizen@example.com",
    subject: "Report update", text: "Your report changed status." }), true);
  assert.equal(validMessage({ type: "unknown", to: "citizen@example.com",
    subject: "x", text: "y" }), false);
  assert.equal(validMessage({ type: "report_status", to: "not-an-email",
    subject: "x", text: "y" }), false);
});

test("requires both a Resend API key and a syntactically valid sender address", () => {
  assert.equal(configured(env), true);
  assert.equal(configured({ RESEND_API_KEY: "re_test_key" }), false);
  assert.equal(configured({ RESEND_API_KEY: "bad", EMAIL_FROM: "noreply@example.org" }), false);
  assert.equal(configured({ RESEND_API_KEY: "re_test_key", EMAIL_FROM: "not-an-email" }), false);
});

test("sends through the Resend API without exposing credentials in the payload", async () => {
  let request;
  const send = createResendSender({ env, fetchImpl: async (url, options) => {
    request = { url, options };
    return { ok: true, status: 200, json: async () => ({ id: "re_msg_123" }) };
  }});
  const result = await send({ id: "123e4567-e89b-12d3-a456-426614174000",
    recipient: "citizen@example.com", subject: "Report update",
    text_body: "Your report was received.", html_body: "<p>Received</p>" });
  assert.equal(result.providerMessageId, "re_msg_123");
  assert.equal(request.url, RESEND_ENDPOINT);
  assert.equal(request.options.method, "POST");
  assert.equal(request.options.headers.Authorization, "Bearer re_test_key");
  assert.equal(request.options.headers["Idempotency-Key"], "haimechar-email-123e4567-e89b-12d3-a456-426614174000");
  const payload = JSON.parse(request.options.body);
  assert.equal(payload.from, env.EMAIL_FROM);
  assert.deepEqual(payload.to, ["citizen@example.com"]);
  assert.equal(payload.html, "<p>Received</p>");
  assert.equal(Object.hasOwn(payload, "api_key"), false);
});

test("classifies provider throttling as retryable", async () => {
  const send = createResendSender({ env, fetchImpl: async () => ({
    ok: false, status: 429, json: async () => ({ message: "rate limited" })
  })});
  await assert.rejects(send({ id: "mail-1234567890123456", recipient: "a@example.com",
    subject: "x", text_body: "y" }), error => error.code === "resend_rate_limited" && error.retryable === true);
});

test("fails closed when Resend is not configured", async () => {
  const send = createResendSender({ env: {}, fetchImpl: async () => {
    throw new Error("must not call provider");
  }});
  await assert.rejects(send({ recipient: "a@example.com", subject: "x", text_body: "y" }),
    error => error.code === "email_not_configured");
});
