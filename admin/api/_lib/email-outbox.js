"use strict";

const crypto = require("crypto");
const neon = connectionString => require("@neondatabase/serverless").neon(connectionString, {
  fetchFunction: (url, options = {}) => fetch(url, {
    ...options, signal: AbortSignal.timeout(DISPATCH_DB_TIMEOUT_MS)
  })
});
const RESEND_ENDPOINT = "https://api.resend.com/emails";
const MAX_ATTEMPTS = 8;
const DISPATCH_DB_TIMEOUT_MS = 1500;
const RESEND_TIMEOUT_MS = 4500;
const DISPATCH_BATCH_SIZE = 1;

const TYPES = new Set(["citizen_verification","citizen_password_reset","report_status","security_alert","admin_password_reset"]);
function validMessage(message) {
  return message && TYPES.has(message.type)
    && typeof message.to === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(message.to)
    && typeof message.subject === "string" && message.subject.length > 0 && message.subject.length <= 200
    && typeof message.text === "string" && message.text.length > 0 && message.text.length <= 20000
    && (message.html == null || (typeof message.html === "string" && message.html.length <= 50000));
}
function createEmailOutbox({ neonImpl = neon, env = process.env } = {}) {
  return async function enqueueEmail(message) {
    if (!validMessage(message)) throw new TypeError("Invalid outbound email message");
    if (!env.ADMIN_DATABASE_URL) throw new Error("Email queue database is not configured");
    const key = message.idempotencyKey || crypto.randomUUID();
    if (typeof key !== "string" || key.length < 16 || key.length > 160) throw new TypeError("Invalid email idempotency key");
    const sql = neonImpl(env.ADMIN_DATABASE_URL);
    const rows = await sql`INSERT INTO public.email_outbox
      (recipient,message_type,subject,text_body,html_body,idempotency_key)
      VALUES (${message.to.trim().toLowerCase()},${message.type},${message.subject},
        ${message.text},${message.html || null},${key})
      ON CONFLICT (idempotency_key) DO NOTHING
      RETURNING id,status`;
    if (rows.length) return { queued: true, id: rows[0].id };
    const existing = await sql`SELECT id,status FROM public.email_outbox WHERE idempotency_key=${key} LIMIT 1`;
    return { queued: false, duplicate: true, id: existing[0]?.id || null };
  };
}
function configured(env) {
  return typeof env.RESEND_API_KEY === "string" && env.RESEND_API_KEY.startsWith("re_")
    && typeof env.EMAIL_FROM === "string"
    && /^(?:[^<>]*<)?[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>?$/.test(env.EMAIL_FROM.trim());
}
function createResendSender({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  return async function send(message) {
    if (!configured(env)) throw Object.assign(new Error("Resend is not configured"), { code: "email_not_configured" });
    if (typeof fetchImpl !== "function") throw Object.assign(new Error("Fetch is unavailable"), { code: "fetch_unavailable" });
    const payload = { from: env.EMAIL_FROM, to: [message.recipient], subject: message.subject,
      text: message.text_body, ...(message.html_body ? { html: message.html_body } : {}),
      ...(env.EMAIL_REPLY_TO ? { reply_to: env.EMAIL_REPLY_TO } : {}) };
    const response = await fetchImpl(RESEND_ENDPOINT, {
      method: "POST",
      headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json",
        "Idempotency-Key": "haimechar-email-" + message.id },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(RESEND_TIMEOUT_MS)
    });
    let body = {}; try { body = await response.json(); } catch {}
    if (!response.ok || typeof body.id !== "string") {
      const code = response.status === 429 ? "resend_rate_limited"
        : response.status >= 500 ? "resend_unavailable" : "resend_rejected";
      throw Object.assign(new Error("Resend rejected the email"), { code, retryable: response.status === 429 || response.status >= 500 });
    }
    return { providerMessageId: body.id };
  };
}
function createResendDispatcher({ neonImpl = neon, env = process.env, sendEmail, batchSize = DISPATCH_BATCH_SIZE } = {}) {
  const sender = sendEmail || createResendSender({ env });
  return async function dispatch() {
    if (!configured(env)) throw Object.assign(new Error("Resend is not configured"), { code: "email_not_configured" });
    if (!env.ADMIN_DATABASE_URL) throw Object.assign(new Error("Email database is not configured"), { code: "email_database_not_configured" });
    const sql = neonImpl(env.ADMIN_DATABASE_URL);
    // Requeue stale claims and permanently discard expired/terminal auth links.
    // The token TTLs are mirrored conservatively from migration 011.
    await sql`UPDATE public.email_outbox SET
      status=CASE
        WHEN attempt_count >= ${MAX_ATTEMPTS}
          OR (message_type='citizen_verification' AND created_at <= now()-interval '24 hours')
          OR (message_type IN ('citizen_password_reset','admin_password_reset') AND created_at <= now()-interval '30 minutes')
        THEN 'dead' ELSE 'failed' END,
      text_body=CASE
        WHEN message_type IN ('citizen_verification','citizen_password_reset','admin_password_reset')
          AND (attempt_count >= ${MAX_ATTEMPTS}
            OR (message_type='citizen_verification' AND created_at <= now()-interval '24 hours')
            OR (message_type IN ('citizen_password_reset','admin_password_reset') AND created_at <= now()-interval '30 minutes'))
        THEN '[redacted]' ELSE text_body END,
      html_body=CASE
        WHEN message_type IN ('citizen_verification','citizen_password_reset','admin_password_reset')
          AND (attempt_count >= ${MAX_ATTEMPTS}
            OR (message_type='citizen_verification' AND created_at <= now()-interval '24 hours')
            OR (message_type IN ('citizen_password_reset','admin_password_reset') AND created_at <= now()-interval '30 minutes'))
        THEN NULL ELSE html_body END,
      next_attempt_at=now(),
      last_error_code=CASE
        WHEN (message_type='citizen_verification' AND created_at <= now()-interval '24 hours')
          OR (message_type IN ('citizen_password_reset','admin_password_reset') AND created_at <= now()-interval '30 minutes')
        THEN 'email_link_expired' ELSE 'dispatch_timeout' END,
      updated_at=now()
      WHERE (status='sending' AND updated_at < now()-interval '10 minutes')
        OR (status IN ('queued','failed') AND (
          (message_type='citizen_verification' AND created_at <= now()-interval '24 hours')
          OR (message_type IN ('citizen_password_reset','admin_password_reset') AND created_at <= now()-interval '30 minutes')
        ))`;
    const claimed = await sql`WITH candidates AS (
      SELECT id FROM public.email_outbox WHERE status IN ('queued','failed')
        AND next_attempt_at <= now() AND attempt_count < ${MAX_ATTEMPTS}
      ORDER BY created_at ASC FOR UPDATE SKIP LOCKED
      LIMIT ${Math.max(1, Math.min(DISPATCH_BATCH_SIZE, batchSize))}
    ) UPDATE public.email_outbox e SET status='sending', attempt_count=e.attempt_count+1,
      updated_at=now(), last_error_code=NULL FROM candidates c WHERE e.id=c.id
      RETURNING e.id,e.recipient,e.message_type,e.subject,e.text_body,e.html_body,e.attempt_count`;
    const results = [];
    for (const message of claimed) {
      try {
        const sent = await sender(message);
        await sql`WITH delivered AS (
          UPDATE public.email_outbox SET status='sent', provider_message_id=${sent.providerMessageId},
            sent_at=now(), updated_at=now(), last_error_code=NULL,
            text_body=CASE WHEN message_type IN ('citizen_verification','citizen_password_reset','admin_password_reset')
              THEN '[redacted]' ELSE text_body END,
            html_body=CASE WHEN message_type IN ('citizen_verification','citizen_password_reset','admin_password_reset')
              THEN NULL ELSE html_body END
          WHERE id=${message.id} AND status='sending'
          RETURNING id,idempotency_key,attempt_count
        )
        UPDATE public.citizen_notifications n SET email_status='sent',
          email_attempts=LEAST(20,delivered.attempt_count), emailed_at=now(),
          last_error_code=NULL
        FROM delivered
        WHERE n.id::text=split_part(delivered.idempotency_key,':',2)
          AND delivered.idempotency_key LIKE 'citizen-report-status:%'`;
        results.push({ id: message.id, status: "sent" });
      } catch (error) {
        const terminal = error?.retryable === false || message.attempt_count >= MAX_ATTEMPTS;
        const delaySeconds = Math.min(21600, 60 * (2 ** Math.min(message.attempt_count - 1, 8)));
        const retryAt = new Date(Date.now() + delaySeconds * 1000).toISOString();
        const code = /^[a-z0-9_]{1,64}$/i.test(error?.code || "") ? error.code : "delivery_failed";
        await sql`WITH failed AS (
          UPDATE public.email_outbox SET status=${terminal ? "dead" : "failed"},
            next_attempt_at=${retryAt}, last_error_code=${code}, updated_at=now(),
            text_body=CASE WHEN ${terminal} AND message_type IN ('citizen_verification','citizen_password_reset','admin_password_reset')
              THEN '[redacted]' ELSE text_body END,
            html_body=CASE WHEN ${terminal} AND message_type IN ('citizen_verification','citizen_password_reset','admin_password_reset')
              THEN NULL ELSE html_body END
          WHERE id=${message.id} AND status='sending'
          RETURNING idempotency_key,attempt_count
        )
        UPDATE public.citizen_notifications n SET email_status='failed',
          email_attempts=LEAST(20,failed.attempt_count), last_error_code=${code}
        FROM failed
        WHERE n.id::text=split_part(failed.idempotency_key,':',2)
          AND failed.idempotency_key LIKE 'citizen-report-status:%'`;
        results.push({ id: message.id, status: terminal ? "dead" : "retry" });
      }
    }
    return { processed: claimed.length, results };
  };
}
module.exports = { TYPES, RESEND_ENDPOINT, MAX_ATTEMPTS, DISPATCH_DB_TIMEOUT_MS, RESEND_TIMEOUT_MS, DISPATCH_BATCH_SIZE, validMessage, configured,
  createEmailOutbox, createResendSender, createResendDispatcher };
