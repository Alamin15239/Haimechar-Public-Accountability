"use strict";

const auth = require("../../admin/api/_lib/auth");
const handlers = Object.freeze({
  "/api/auth/login": require("../../admin/api/auth/login"),
  "/api/auth/session": require("../../admin/api/auth/session"),
  "/api/auth/logout": require("../../admin/api/auth/logout"),
  "/api/reports": require("../../admin/api/reports"),
  "/api/report-detail": require("../../admin/api/report-detail"),
  "/api/report-update": require("../../admin/api/report-update"),
  "/api/evidence-rescan": require("../../admin/api/evidence-rescan"),
  "/api/evidence-delete": require("../../admin/api/evidence-delete"),
  "/api/evidence-retention-run": require("../../admin/api/evidence-retention-run")
});

const ADMIN_HEADERS = Object.freeze({
  "Cache-Control": "private, no-store, max-age=0",
  "Pragma": "no-cache",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy": "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-src 'none'",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains; preload"
});

function decodeBase64Url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const raw = atob(padded);
  return Uint8Array.from(raw, char => char.charCodeAt(0));
}

function decodeJsonPart(value) {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value)));
}

async function verifyAccessJwt(request) {
  const team = process.env.CF_ACCESS_TEAM_DOMAIN || "";
  const audience = process.env.CF_ACCESS_AUD || "";
  if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/i.test(team) || !audience) return false;

  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token || token.length > 16384) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;

  try {
    const header = decodeJsonPart(parts[0]);
    const claims = decodeJsonPart(parts[1]);
    if (header.alg !== "RS256" || typeof header.kid !== "string") return false;
    const issuer = "https://" + team;
    const now = Math.floor(Date.now() / 1000);
    if (claims.iss !== issuer || !Array.isArray(claims.aud) || !claims.aud.includes(audience)
        || !Number.isFinite(claims.exp) || claims.exp <= now
        || (Number.isFinite(claims.nbf) && claims.nbf > now + 30)) return false;

    const certResponse = await fetch(issuer + "/cdn-cgi/access/certs", {
      method: "GET",
      headers: { Accept: "application/json" },
      cf: { cacheTtl: 300, cacheEverything: true }
    });
    if (!certResponse.ok) return false;
    const certs = await certResponse.json();
    const jwk = Array.isArray(certs.keys) ? certs.keys.find(key => key.kid === header.kid && key.kty === "RSA") : null;
    if (!jwk) return false;

    const key = await crypto.subtle.importKey(
      "jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]
    );
    return await crypto.subtle.verify(
      { name: "RSASSA-PKCS1-v1_5" },
      key,
      decodeBase64Url(parts[2]),
      new TextEncoder().encode(parts[0] + "." + parts[1])
    );
  } catch {
    return false;
  }
}

function json(status, value, headers = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...ADMIN_HEADERS, ...headers }
  });
}

async function invoke(handler, request, url) {
  const headersIn = Object.create(null);
  for (const [key, value] of request.headers) headersIn[key.toLowerCase()] = value;
  let body = {};
  if (request.method !== "GET" && request.method !== "HEAD") {
    const type = request.headers.get("content-type") || "";
    if (type.toLowerCase().includes("application/json")) {
      try { body = await request.json(); } catch { return json(400, { error: "Invalid request" }); }
      if (!body || typeof body !== "object" || Array.isArray(body)) return json(400, { error: "Invalid request" });
    }
  }
  const req = {
    method: request.method,
    headers: headersIn,
    body,
    query: Object.fromEntries(url.searchParams.entries()),
    url: url.pathname + url.search
  };
  const responseHeaders = new Headers(ADMIN_HEADERS);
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
    console.error("Admin API handler failed:", error && error.message ? error.message : "unknown error");
    return json(503, { error: "Request could not be completed" });
  }
}

async function downloadEvidence(request, url) {
  if (request.method !== "GET") return json(405, { error: "Method not allowed" }, { Allow: "GET" });
  if (!auth.config()) return json(503, { error: "Administrator access is not configured" });
  const reqHeaders = Object.create(null);
  for (const [key, value] of request.headers) reqHeaders[key.toLowerCase()] = value;
  const req = { method: "GET", headers: reqHeaders, query: Object.fromEntries(url.searchParams.entries()) };
  let authStatus = 401;
  const authRes = {
    status(code) { authStatus = code; return this; },
    json(value) { this.payload = value; return this; }
  };
  const actor = auth.requireAdmin(req, authRes);
  if (!actor) return json(authStatus, authRes.payload || { error: "Administrator authentication required" });
  if (request.headers.has("origin") && !auth.originAllowed(req)) return json(403, { error: "Origin not allowed" });

  const id = String(url.searchParams.get("id") || "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return json(400, { error: "Invalid evidence reference" });
  }
  const gatewayUrl = process.env.R2_UPLOAD_GATEWAY_URL || "";
  const gatewaySecret = process.env.R2_UPLOAD_GATEWAY_SECRET || "";
  if (!gatewayUrl.startsWith("https://") || gatewaySecret.length < 32) {
    return json(503, { error: "Private evidence access is not configured" });
  }

  try {
    const { neon } = require("@neondatabase/serverless");
    const sql = neon(process.env.ADMIN_DATABASE_URL);
    const rows = await sql`SELECT id, report_id, storage_key, original_filename, content_type, size_bytes
      FROM public.evidence_files WHERE id = ${id} AND scan_status = 'clean' LIMIT 1`;
    if (!rows || rows.length !== 1) return json(404, { error: "Clean evidence was not found" });
    const item = rows[0];
    if (typeof item.storage_key !== "string" || !/^evidence\/[0-9a-f-]{36}$/i.test(item.storage_key)) {
      return json(404, { error: "Evidence is not available for download" });
    }
    const size = Number(item.size_bytes);
    const contentType = String(item.content_type || "").toLowerCase();
    const allowed = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);
    if (!Number.isSafeInteger(size) || size < 1 || size > 10 * 1024 * 1024 || !allowed.has(contentType)) {
      return json(415, { error: "Evidence metadata is invalid" });
    }

    const upstream = await fetch(gatewayUrl.replace(/\/+$/, "") + "/download", {
      method: "POST",
      headers: { Authorization: "Bearer " + gatewaySecret, "Content-Type": "application/json" },
      body: JSON.stringify({ objectKey: item.storage_key }),
      signal: AbortSignal.timeout(60000),
      cache: "no-store",
      redirect: "error"
    });
    if (upstream.status === 404) return json(404, { error: "Evidence is no longer available" });
    if (!upstream.ok || !upstream.body) return json(503, { error: "Evidence download is temporarily unavailable" });
    const upstreamType = String(upstream.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const upstreamSize = Number(upstream.headers.get("content-length") || 0);
    if (upstreamType !== contentType || upstreamSize !== size) {
      await upstream.body.cancel().catch(() => {});
      return json(502, { error: "Evidence integrity metadata did not match" });
    }

    await sql`INSERT INTO public.report_events (report_id, actor_id, event_type, note)
      VALUES (${item.report_id}, ${actor.email}, 'evidence_download_authorized',
      'Administrator requested a clean evidence download through the private gateway.')`;

    const rawName = String(item.original_filename || "evidence-" + id);
    const filename = rawName.replace(/[\r\n"]/g, "_").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120) || "evidence-" + id;
    const headers = new Headers({
      "Content-Type": contentType,
      "Content-Length": String(size),
      "Content-Disposition": 'attachment; filename="' + filename + '"',
      ...ADMIN_HEADERS,
      "X-Download-Options": "noopen"
    });
    return new Response(upstream.body, { status: 200, headers });
  } catch (error) {
    console.error("Admin evidence download failed:", error && error.message ? error.message : "unknown error");
    return json(503, { error: "Evidence download is temporarily unavailable" });
  }
}

module.exports = {
  async fetch(request, env) {
    if (!(await verifyAccessJwt(request))) return json(403, { error: "Cloudflare Access authorization required" });
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      if (url.pathname === "/api/evidence-download") return downloadEvidence(request, url);
      const handler = handlers[url.pathname];
      if (!handler) return json(404, { error: "Not found" });
      return invoke(handler, request, url);
    }
    const asset = await env.ASSETS.fetch(request);
    const headers = new Headers(asset.headers);
    for (const [key, value] of Object.entries(ADMIN_HEADERS)) headers.set(key, value);
    return new Response(asset.body, { status: asset.status, statusText: asset.statusText, headers });
  }
};
