"use strict";
const crypto = require("crypto");
const { hashSecret } = require("./citizen-auth");

function appOrigin(env = process.env) {
  const value = env.CITIZEN_APP_ORIGIN || "https://haimechar-public-accountability.vercel.app";
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Citizen app origin must be a trusted HTTPS origin");
  }
  return url.origin;
}

async function issueAndQueue(sql, citizen, purpose, env = process.env) {
  if (purpose !== "verify_email" && purpose !== "reset_password") {
    throw new TypeError("Unsupported citizen email token purpose");
  }
  // Validate the destination before issuing a one-time token so bad deployment
  // configuration cannot leave an active token that was never queued for delivery.
  const origin = appOrigin(env);
  const token = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashSecret(token);
  const rows = await sql`SELECT public.issue_citizen_email_token(
    ${citizen.id}, ${purpose}, ${tokenHash}
  ) AS id`;
  const id = rows[0]?.id;
  if (!id) return { queued: false, limited: true };

  const verification = purpose === "verify_email";
  const type = verification ? "citizen_verification" : "citizen_password_reset";
  const keyPrefix = verification ? "citizen-verify:" : "citizen-reset:";
  const link = origin + "/account.html#" + (verification ? "verify=" : "reset=") + encodeURIComponent(token);
  const subject = verification ? "Verify your Jonosartho email" : "Reset your Jonosartho password";
  const text = verification
    ? "A request was made to verify this email address for a Jonosartho citizen account.\n\nOpen this link to verify your email address (valid for 24 hours):\n" + link + "\n\nIf you did not create this account, you can ignore this message."
    : "A request was made to reset the password for your Jonosartho citizen account.\n\nOpen this link to choose a new password (valid for 30 minutes):\n" + link + "\n\nIf you did not request this, you can ignore this message. Your password will not change.";
  await sql`SELECT public.enqueue_citizen_auth_email(
    ${citizen.id}, ${type}, ${subject}, ${text}, ${keyPrefix + id}
  ) AS id`;
  return { queued: true };
}

function requestFingerprint(email, req, env = process.env) {
  if (typeof env.CITIZEN_AUTH_SECRET !== "string" || Buffer.byteLength(env.CITIZEN_AUTH_SECRET) < 32) {
    throw new Error("Citizen auth secret is not configured");
  }
  const ip = String(req.headers["x-vercel-forwarded-for"] || req.headers["x-forwarded-for"] || "")
    .split(",")[0].trim().slice(0, 80);
  return crypto.createHmac("sha256", env.CITIZEN_AUTH_SECRET).update(email + "|" + ip).digest("hex");
}

async function rateLimit(sql, email, req, env = process.env) {
  const fingerprint = requestFingerprint(email, req, env);
  const rows = await sql`WITH cleanup AS (
    DELETE FROM public.citizen_auth_attempts
    WHERE attempted_at < now() - interval '24 hours' RETURNING id
  ), inserted AS (
    INSERT INTO public.citizen_auth_attempts(fingerprint) VALUES(${fingerprint}) RETURNING id
  )
  SELECT (SELECT count(*)::int FROM public.citizen_auth_attempts
    WHERE fingerprint=${fingerprint} AND attempted_at > now() - interval '15 minutes') AS attempts
  FROM inserted`;
  return (rows[0]?.attempts || 0) <= 8;
}

module.exports = { appOrigin, issueAndQueue, requestFingerprint, rateLimit };
