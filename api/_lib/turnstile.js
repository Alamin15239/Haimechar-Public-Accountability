async function verifyTurnstile(token, remoteIp) {
  if (!process.env.TURNSTILE_SECRET_KEY || !token || typeof token !== "string" || token.length > 2048) return false;
  const body = new URLSearchParams({
    secret: process.env.TURNSTILE_SECRET_KEY,
    response: token
  });
  // Do not send or persist the visitor IP.
  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body
  });
  if (!response.ok) return false;
  const result = await response.json();
  return result.success === true && result.hostname === "haimechar-public-accountability.vercel.app";
}

module.exports = { verifyTurnstile };
