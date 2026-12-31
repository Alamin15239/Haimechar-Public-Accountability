"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { configured, validMessage, createResendSender, RESEND_ENDPOINT,
  DISPATCH_DB_TIMEOUT_MS, RESEND_TIMEOUT_MS, DISPATCH_BATCH_SIZE } = require("./email-outbox");

const env = { RESEND_API_KEY: "re_test_key", EMAIL_FROM: "Jonosartho <noreply@example.org>" };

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


function dispatcherSql(claimed, statements) {
  return () => async (parts, ...values) => {
    const query = parts.join("?");
    statements.push({ query, values });
    return query.includes("RETURNING e.id,e.recipient") ? claimed : [];
  };
}

test("dispatcher claims queued messages and records successful provider delivery", async () => {
  const statements = [];
  const message = { id: "123e4567-e89b-12d3-a456-426614174000", recipient: "citizen@example.com",
    message_type: "report_status", subject: "Update", text_body: "Your report changed.", html_body: null,
    attempt_count: 1 };
  const { createResendDispatcher } = require("./email-outbox");
  const dispatch = createResendDispatcher({
    env: { ...env, ADMIN_DATABASE_URL: "postgres://test" },
    neonImpl: dispatcherSql([message], statements),
    sendEmail: async item => ({ providerMessageId: "re_msg_456" })
  });
  const result = await dispatch();
  assert.deepEqual(result, { processed: 1, results: [{ id: message.id, status: "sent" }] });
  assert.ok(statements.some(x => x.query.includes("SET status='sending'") && x.query.includes("attempt_count=e.attempt_count+1")));
  const delivered = statements.find(x => x.query.includes("WITH delivered AS"));
  assert.ok(delivered, "outbox success and citizen notification state update atomically");
  assert.match(delivered.query, /UPDATE public\.citizen_notifications n SET email_status='sent'/);
  assert.match(delivered.query, /email_attempts=LEAST\(20,delivered\.attempt_count\)/);
  assert.match(delivered.query, /citizen-report-status:%/);
});


test("successful verification and reset delivery redact plaintext links from the outbox", async () => {
  const { createResendDispatcher } = require("./email-outbox");
  for (const type of ["citizen_verification", "citizen_password_reset"]) {
    const statements = [];
    const message = { id: "123e4567-e89b-12d3-a456-426614174009",
      recipient: "citizen@example.com", message_type: type, subject: "Auth link",
      text_body: "https://example.invalid/account.html#reset=synthetic-secret",
      html_body: "<a href='https://example.invalid/?token=synthetic-secret'>Continue</a>",
      attempt_count: 1 };
    const dispatch = createResendDispatcher({
      env: { ...env, ADMIN_DATABASE_URL: "postgres://test" },
      neonImpl: dispatcherSql([message], statements),
      sendEmail: async () => ({ providerMessageId: "re_auth_message" })
    });
    const result = await dispatch();
    assert.equal(result.results[0].status, "sent");
    const delivered = statements.find(x => x.query.includes("WITH delivered AS"));
    assert.ok(delivered);
    assert.match(delivered.query, /text_body=CASE WHEN message_type IN/);
    assert.match(delivered.query, /THEN '\[redacted\]' ELSE text_body END/);
    assert.match(delivered.query, /html_body=CASE WHEN message_type IN/);
    assert.match(delivered.query, /THEN NULL ELSE html_body END/);
  }
});

test("dispatcher retries transient failures and dead-letters terminal failures", async () => {
  const { createResendDispatcher } = require("./email-outbox");
  const message = { id: "123e4567-e89b-12d3-a456-426614174001", recipient: "citizen@example.com",
    message_type: "report_status", subject: "Update", text_body: "Your report changed.", html_body: null,
    attempt_count: 1 };
  const transientStatements = [];
  const retry = createResendDispatcher({
    env: { ...env, ADMIN_DATABASE_URL: "postgres://test" },
    neonImpl: dispatcherSql([message], transientStatements),
    sendEmail: async () => { throw Object.assign(new Error("temporary"), { code: "resend_unavailable", retryable: true }); }
  });
  const retryResult = await retry();
  assert.equal(retryResult.results[0].status, "retry");
  const failed = transientStatements.find(x => x.query.includes("WITH failed AS"));
  assert.ok(failed, "outbox failure and citizen notification state update atomically");
  assert.match(failed.query, /UPDATE public\.citizen_notifications n SET email_status='failed'/);
  assert.match(failed.query, /email_attempts=LEAST\(20,failed\.attempt_count\)/);
  assert.ok(failed.values.includes("resend_unavailable"));

  const terminalStatements = [];
  const dead = createResendDispatcher({
    env: { ...env, ADMIN_DATABASE_URL: "postgres://test" },
    neonImpl: dispatcherSql([message], terminalStatements),
    sendEmail: async () => { throw Object.assign(new Error("rejected"), { code: "resend_rejected", retryable: false }); }
  });
  const deadResult = await dead();
  assert.equal(deadResult.results[0].status, "dead");
  const terminalUpdate = terminalStatements.find(x => x.query.includes("WITH failed AS"));
  assert.ok(terminalUpdate && terminalUpdate.values.includes("dead"));
  assert.match(terminalUpdate.query, /text_body=CASE WHEN \? AND message_type IN/);
  assert.match(terminalUpdate.query, /html_body=CASE WHEN \? AND message_type IN/);
});


test("classifies provider server errors as retryable and client rejections as terminal", async () => {
  const { createResendSender } = require("./email-outbox");
  for (const [status, retryable, code] of [
    [500, true, "resend_unavailable"],
    [503, true, "resend_unavailable"],
    [400, false, "resend_rejected"],
    [401, false, "resend_rejected"]
  ]) {
    const send = createResendSender({ env, fetchImpl: async () => ({
      ok: false, status, json: async () => ({ message: "provider response" })
    }) });
    await assert.rejects(send({ id: "mail-1234567890123456", recipient: "a@example.com",
      subject: "x", text_body: "y" }),
      error => error.code === code && error.retryable === retryable);
  }
});

test("rejects successful provider responses without a message id", async () => {
  const send = createResendSender({ env, fetchImpl: async () => ({
    ok: true, status: 200, json: async () => ({})
  }) });
  await assert.rejects(send({ id: "mail-1234567890123456", recipient: "a@example.com",
    subject: "x", text_body: "y" }),
    error => error.code === "resend_rejected" && error.retryable === false);
});

test("passes reply-to and omits empty HTML from provider payload", async () => {
  let request;
  const send = createResendSender({
    env: { ...env, EMAIL_REPLY_TO: "support@example.org" },
    fetchImpl: async (url, options) => {
      request = { url, options };
      return { ok: true, status: 200, json: async () => ({ id: "re_msg_reply" }) };
    }
  });
  await send({ id: "mail-1234567890123456", recipient: "a@example.com",
    subject: "x", text_body: "y", html_body: null });
  const payload = JSON.parse(request.options.body);
  assert.equal(payload.reply_to, "support@example.org");
  assert.equal(Object.hasOwn(payload, "html"), false);
  assert.equal(typeof request.options.signal?.aborted, "boolean");
});

test("dispatcher clamps oversized batches and recovers stale sending rows", async () => {
  const { createResendDispatcher } = require("./email-outbox");
  const statements = [];
  const dispatch = createResendDispatcher({
    env: { ...env, ADMIN_DATABASE_URL: "postgres://test" },
    neonImpl: dispatcherSql([], statements),
    sendEmail: async () => { throw new Error("no messages expected"); },
    batchSize: 100
  });
  const result = await dispatch();
  assert.deepEqual(result, { processed: 0, results: [] });
  const recovery = statements.find(x => x.query.includes("dispatch_timeout"));
  assert.ok(recovery);
  assert.ok(recovery.query.includes("interval '10 minutes'"));
  const claim = statements.find(x => x.query.includes("RETURNING e.id,e.recipient"));
  assert.ok(claim);
  assert.equal(claim.values.at(-1), DISPATCH_BATCH_SIZE);
  assert.equal(DISPATCH_BATCH_SIZE, 1);
  assert.equal(DISPATCH_DB_TIMEOUT_MS, 1500);
  assert.equal(RESEND_TIMEOUT_MS, 4500);
  assert.match(recovery.query, /citizen_password_reset/);
  assert.match(recovery.query, /email_link_expired/);
  assert.match(recovery.query, /\[redacted\]/);
});

test("dispatcher dead-letters a message after its eighth failed attempt", async () => {
  const { createResendDispatcher } = require("./email-outbox");
  const statements = [];
  const message = { id: "123e4567-e89b-12d3-a456-426614174008", recipient: "citizen@example.com",
    message_type: "report_status", subject: "Update", text_body: "Your report changed.", html_body: null,
    attempt_count: 8 };
  const dispatch = createResendDispatcher({
    env: { ...env, ADMIN_DATABASE_URL: "postgres://test" },
    neonImpl: dispatcherSql([message], statements),
    sendEmail: async () => { throw Object.assign(new Error("temporary"), { code: "resend_unavailable", retryable: true }); }
  });
  const result = await dispatch();
  assert.equal(result.results[0].status, "dead");
  assert.ok(statements.some(x => x.query.includes("SET status=?") && x.values.includes("dead")));
});
