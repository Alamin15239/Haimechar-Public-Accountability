"use strict";
const { createResendDispatcher } = require("./_lib/email-outbox");
module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== "Bearer " + secret) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  try {
    const result = await createResendDispatcher()();
    return res.status(200).json(result);
  } catch (error) {
    const code = /^[a-z0-9_]{1,64}$/i.test(error?.code || "") ? error.code : "email_dispatch_unavailable";
    console.error("Email dispatch unavailable:", code);
    return res.status(503).json({ error: "Email dispatch is temporarily unavailable.", code });
  }
};
