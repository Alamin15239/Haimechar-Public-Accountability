"use strict";

const { createResendDispatcher } = require("../../api/_lib/email-outbox");

module.exports = async function emailDispatch(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const secret = process.env.CRON_SECRET;
  if (typeof secret !== "string" || secret.length < 32
      || req.headers.authorization !== "Bearer " + secret) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  if (!process.env.ADMIN_DATABASE_URL) {
    return res.status(503).json({ error: "Email dispatch is not configured" });
  }

  try {
    const result = await createResendDispatcher()();
    return res.status(200).json(result);
  } catch (error) {
    const code = /^[a-z0-9_]{1,64}$/i.test(error?.code || "")
      ? error.code : "email_dispatch_unavailable";
    console.error("Private email dispatch unavailable:", code);
    return res.status(503).json({ error: "Email dispatch is temporarily unavailable.", code });
  }
};
