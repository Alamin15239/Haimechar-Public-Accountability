"use strict";

const handlers = Object.freeze({
  "/api/health": require("../../api/health"),
  "/api/config": require("../../api/config"),
  "/api/public-reports": require("../../api/public-reports"),
  "/api/reports": require("../../api/reports"),
});

const SECURITY_HEADERS = Object.freeze({
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy": "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; connect-src 'self'",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains; preload"
});

function json(status, value, headers = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers }
  });
}

async function invoke(handler, request, url) {
  const headersIn = Object.create(null);
  for (const [key, value] of request.headers) headersIn[key.toLowerCase()] = value;
  // Cloudflare overwrites this edge-provided address header; the rate limiter
  // consumes only the validated address and stores an HMAC digest.
  if (!headersIn["x-real-ip"] && request.headers.get("cf-connecting-ip")) {
    headersIn["x-real-ip"] = request.headers.get("cf-connecting-ip");
  }

  let body = {};
  if (request.method !== "GET" && request.method !== "HEAD") {
    const type = request.headers.get("content-type") || "";
    if (type.toLowerCase().includes("application/json")) {
      try {
        body = await request.json();
      } catch {
        return json(400, { error: "Invalid request" });
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return json(400, { error: "Invalid request" });
      }
    }
  }

  const req = {
    method: request.method,
    headers: headersIn,
    body,
    query: Object.fromEntries(url.searchParams.entries()),
    url: url.pathname + url.search
  };
  const responseHeaders = new Headers();
  let status = 200;
  let payload = null;
  let sent = false;
  const res = {
    setHeader(name, value) { responseHeaders.set(name, String(value)); },
    status(code) { status = code; return this; },
    json(value) {
      responseHeaders.set("Content-Type", "application/json; charset=utf-8");
      payload = JSON.stringify(value);
      sent = true;
      return this;
    }
  };

  try {
    await handler(req, res);
    if (!sent) return new Response(null, { status: status === 200 ? 204 : status, headers: responseHeaders });
    return new Response(payload, { status, headers: responseHeaders });
  } catch (error) {
    console.error("Public API handler failed:", error && error.message ? error.message : "unknown error");
    return json(503, { error: "Request could not be completed" });
  }
}

function withSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) headers.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

module.exports = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      if (url.pathname === "/api/evidence-upload") return json(503, { error: "Evidence uploads remain disabled on the Cloudflare migration build." });
      const handler = handlers[url.pathname];
      if (!handler) return json(404, { error: "Not found" });
      const response = await invoke(handler, request, url);
      return withSecurityHeaders(response);
    }
    return withSecurityHeaders(await env.ASSETS.fetch(request));
  }
};
