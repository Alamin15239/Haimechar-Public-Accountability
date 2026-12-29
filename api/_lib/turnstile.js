const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const SITEVERIFY_TIMEOUT_MS = 10000;
// Default to the canonical public website. Overridable only for isolated tests.
const DEFAULT_HOSTNAME = "haimechar-public-accountability.vercel.app";

function createTurnstileVerifier(dependencies = {}) {
  const fetchImpl = dependencies.fetch || fetch;
  const secret = dependencies.secret !== undefined ? dependencies.secret : process.env.TURNSTILE_SECRET_KEY;
  const expectedHostname = dependencies.hostname || DEFAULT_HOSTNAME;
  const timeoutMs = dependencies.timeoutMs || SITEVERIFY_TIMEOUT_MS;

  // The visitor IP is deliberately never read, sent or persisted.
  return async function verifyTurnstile(token) {
    if (!secret || typeof token !== "string" || !token || token.length > 2048) return false;
    const body = new URLSearchParams({ secret, response: token });
    let response;
    try {
      response = await fetchImpl(SITEVERIFY_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
        signal: AbortSignal.timeout(timeoutMs)
      });
    } catch {
      // Network failure, DNS failure or timeout is an unavailable verifier,
      // not evidence that the visitor supplied an invalid token.
      const unavailable = new Error("Turnstile siteverify unavailable");
      unavailable.code = "TURNSTILE_UNAVAILABLE";
      throw unavailable;
    }
    if (!response.ok) {
      // A provider outage is not a failed visitor. Distinguish it from an
      // explicit rejection so callers can respond with "unavailable".
      const unavailable = new Error("Turnstile siteverify unavailable");
      unavailable.code = "TURNSTILE_UNAVAILABLE";
      unavailable.status = response.status;
      throw unavailable;
    }
    let result;
    try { result = await response.json(); } catch { return false; }
    // Only an explicit success for our exact hostname is accepted.
    return result?.success === true && result.hostname === expectedHostname;
  };
}

const verifyTurnstile = createTurnstileVerifier();

module.exports = { createTurnstileVerifier, verifyTurnstile, DEFAULT_HOSTNAME };
