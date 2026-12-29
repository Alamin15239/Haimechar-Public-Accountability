"use strict";

const crypto = require("crypto");
const { neon } = require("@neondatabase/serverless");

const TYPES = new Set(["citizen_verification","citizen_password_reset","report_status","security_alert"]);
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
module.exports = { TYPES, validMessage, createEmailOutbox };
