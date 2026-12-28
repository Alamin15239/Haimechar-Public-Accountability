"use strict";

const DEFAULT_PUBLIC_ORIGIN = "https://haimechar-public-accountability.vercel.app";

async function verifyTurnstile(token, remoteIp, dependencies = {}) {
  const env = dependencies.env || process.env;
  const fetchImpl = dependencies.fetch || fetch;
  if (!env.TURNSTILE_SECRET_KEY || !token || typeof token !== "string" || token.length > 2048) return false;

  let expectedHostname;
  try {
    const publicOrigin = new URL(env.PUBLIC_ORIGIN || DEFAULT_PUBLIC_ORIGIN);
    if (publicOrigin.protocol !== "https:" || publicOrigin.username || publicOrigin.password) return false;
    expectedHostname = publicOrigin.hostname;
  } catch {
    return false;
  }

  const body = new URLSearchParams({
    secret: env.TURNSTILE_SECRET_KEY,
    response: token
  });
  // Do not send or persist the visitor IP.
  const response = await fetchImpl("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body
  });
  if (!response.ok) return false;
  const result = await response.json();
  return result.success === true && result.hostname === expectedHostname;
}

module.exports = { verifyTurnstile };
