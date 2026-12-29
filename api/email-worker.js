"use strict";

const { neon } = require("@neondatabase/serverless");
const nodemailer = require("nodemailer");

const MAX_BATCH = 10;
function safeErrorCode(error) {
  const code = String(error?.code || error?.responseCode || "delivery_error");
  return /^[A-Z0-9_-]{1,40}$/i.test(code) ? code : "delivery_error";
}
module.exports = async function emailWorker(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "POST" && req.method !== "GET") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const env = process.env;
  if (!env.EMAIL_WORKER_SECRET || !env.ADMIN_DATABASE_URL
    || !env.SMTP_HOST || !env.SMTP_PORT || !env.SMTP_USER || !env.SMTP_PASSWORD
    || !env.EMAIL_FROM) {
    return res.status(503).json({ error: "Mail delivery is not configured" });
  }
  const auth = req.headers.authorization || "";
  if (auth !== "Bearer " + env.EMAIL_WORKER_SECRET) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  let transport;
  try {
    const sql = neon(env.ADMIN_DATABASE_URL);
    transport = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: Number(env.SMTP_PORT),
      secure: env.SMTP_SECURE === "true",
      auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
      pool: false,
      tls: { minVersion: "TLSv1.2" }
    });
    const claimed = await sql`WITH candidates AS (
      SELECT id FROM public.email_outbox
      WHERE ((status IN ('queued','failed') AND next_attempt_at <= now())
        OR (status='sending' AND lease_until < now()))
        AND attempts < 12
      ORDER BY created_at
      FOR UPDATE SKIP LOCKED
      LIMIT ${MAX_BATCH}
    )
    UPDATE public.email_outbox e
    SET status='sending', attempts=e.attempts+1, lease_until=now()+interval '2 minutes'
    FROM candidates c WHERE e.id=c.id
    RETURNING e.id,e.recipient,e.subject,e.text_body,e.html_body,e.attempts`;
    let sent = 0, failed = 0;
    for (const item of claimed) {
      try {
        await transport.sendMail({
          from: env.EMAIL_FROM,
          to: item.recipient,
          subject: item.subject,
          text: item.text_body,
          ...(item.html_body ? { html: item.html_body } : {})
        });
        await sql`UPDATE public.email_outbox SET status='sent',sent_at=now(),
          lease_until=NULL,last_error_code=NULL WHERE id=${item.id} AND status='sending'`;
        sent++;
      } catch (error) {
        const delayMinutes = Math.min(360, 2 ** Math.min(item.attempts, 8));
        await sql`UPDATE public.email_outbox SET
          status=CASE WHEN attempts >= 12 THEN 'failed' ELSE 'queued' END,
          next_attempt_at=now()+make_interval(mins => ${delayMinutes}),
          lease_until=NULL,last_error_code=${safeErrorCode(error)}
          WHERE id=${item.id} AND status='sending'`;
        failed++;
      }
    }
    return res.status(200).json({ processed: claimed.length, sent, failed });
  } catch (error) {
    console.error("Email worker failed:", safeErrorCode(error));
    return res.status(503).json({ error: "Mail queue is temporarily unavailable" });
  } finally {
    if (transport) transport.close();
  }
};
