const PUBLIC_ORIGIN = "https://haimechar-public-accountability.vercel.app";
const MAX_BYTES = 10 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp"
]);

function responseHeaders(request) {
  const origin = request.headers.get("Origin");
  return {
    "Access-Control-Allow-Origin": origin === PUBLIC_ORIGIN ? origin : "null",
    "Access-Control-Allow-Methods": "POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Vary": "Origin",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  };
}

function json(body, status, headers) {
  return Response.json(body, { status, headers });
}

function constantTimeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = new TextEncoder().encode(left);
  const b = new TextEncoder().encode(right);
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    difference |= (a[i] || 0) ^ (b[i] || 0);
  }
  return difference === 0;
}

async function readObjectKey(request) {
  try {
    const body = await request.json();
    return body && typeof body.objectKey === "string" ? body.objectKey : "";
  } catch {
    return "";
  }
}

function isQuarantineKey(key) {
  return typeof key === "string" && key.startsWith("quarantine/")
    && UUID.test(key.slice("quarantine/".length));
}

function isEvidenceKey(key) {
  return typeof key === "string" && key.startsWith("evidence/")
    && UUID.test(key.slice("evidence/".length));
}

export default {
  async fetch(request, env) {
    const headers = responseHeaders(request);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });

    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "haimechar-evidence-gateway", storage: "private-r2" }, 200, headers);
    }

    const isUpload = request.method === "POST" && url.pathname === "/upload";
    const isPromote = request.method === "POST" && url.pathname === "/promote";
    const isDownload = request.method === "POST" && url.pathname === "/download";
    const isReadQuarantine = request.method === "POST" && url.pathname === "/read-quarantine";
    const isDelete = request.method === "DELETE" && url.pathname === "/delete";
    if (!isUpload && !isPromote && !isDownload && !isReadQuarantine && !isDelete) {
      return json({ error: "Not found" }, 404, headers);
    }

    if (!env.UPLOAD_GATEWAY_SECRET) {
      return json({ error: "Gateway not configured" }, 503, headers);
    }
    const authorization = request.headers.get("Authorization") || "";
    if (!constantTimeEqual(authorization, "Bearer " + env.UPLOAD_GATEWAY_SECRET)) {
      return json({ error: "Unauthorized" }, 401, headers);
    }

    if (isDelete) {
      const key = await readObjectKey(request);
      if (!isQuarantineKey(key) && !isEvidenceKey(key)) {
        return json({ error: "Invalid object key" }, 400, headers);
      }
      const existing = await env.EVIDENCE_BUCKET.head(key);
      // Missing objects are treated as already deleted so a failed DB commit
      // can be retried safely without leaving metadata behind.
      if (!existing) return json({ ok: true, alreadyDeleted: true }, 200, headers);
      if (isEvidenceKey(key)
          && !["clean", "rejected"].includes(existing.customMetadata?.scanStatus)) {
        return json({ error: "Only terminal clean or rejected evidence can be deleted from the evidence namespace" }, 409, headers);
      }
      await env.EVIDENCE_BUCKET.delete(key);
      return json({ ok: true }, 200, headers);
    }

    if (isReadQuarantine) {
      const key = await readObjectKey(request);
      if (!isQuarantineKey(key)) return json({ error: "Invalid quarantine object key" }, 400, headers);
      const id = key.slice("quarantine/".length);
      let object = await env.EVIDENCE_BUCKET.get(key);
      if (object && object.customMetadata?.scanStatus !== "pending") {
        return json({ error: "Only pending quarantine evidence can be rescanned" }, 409, headers);
      }
      // A previous clean promotion may have succeeded while its DB commit failed.
      // Permit an authenticated retry to read that clean object and reconcile metadata.
      if (!object) {
        object = await env.EVIDENCE_BUCKET.get("evidence/" + id);
        if (!object || object.customMetadata?.scanStatus !== "clean") {
          return json({ error: "Quarantined evidence not found" }, 404, headers);
        }
      }
      const contentType = object.httpMetadata?.contentType || "application/octet-stream";
      if (!ALLOWED_TYPES.has(contentType) || object.size < 1 || object.size > MAX_BYTES) {
        return json({ error: "Evidence metadata is invalid" }, 415, headers);
      }
      headers["Content-Type"] = contentType;
      headers["Content-Length"] = String(object.size);
      headers["X-Evidence-Size"] = String(object.size);
      headers["X-Evidence-Content-Type"] = contentType;
      headers["Cache-Control"] = "private, no-store, max-age=0";
      return new Response(object.body, { status: 200, headers });
    }

    if (isPromote) {
      const sourceKey = await readObjectKey(request);
      if (!isQuarantineKey(sourceKey)) return json({ error: "Invalid object key" }, 400, headers);
      const id = sourceKey.slice("quarantine/".length);
      const targetKey = "evidence/" + id;
      const source = await env.EVIDENCE_BUCKET.get(sourceKey);
      if (source && source.customMetadata?.scanStatus !== "pending"
          && source.customMetadata?.scanStatus !== "clean") {
        return json({ error: "Only pending evidence can be promoted" }, 409, headers);
      }
      if (!source) {
        const existing = await env.EVIDENCE_BUCKET.head(targetKey);
        if (existing && existing.customMetadata?.scanStatus === "clean") {
          return json({
            ok: true,
            objectKey: targetKey,
            sizeBytes: existing.size,
            contentType: existing.httpMetadata?.contentType || "application/octet-stream",
            alreadyPromoted: true
          }, 200, headers);
        }
        return json({ error: "Quarantined evidence not found" }, 404, headers);
      }

      await env.EVIDENCE_BUCKET.put(targetKey, source.body, {
        httpMetadata: source.httpMetadata,
        customMetadata: {
          ...(source.customMetadata || {}),
          scanStatus: "clean",
          promotedAt: new Date().toISOString()
        }
      });
      return json({
        ok: true,
        objectKey: targetKey,
        sizeBytes: source.size,
        contentType: source.httpMetadata?.contentType || "application/octet-stream"
      }, 200, headers);
    }

    if (isDownload) {
      const key = await readObjectKey(request);
      if (!isEvidenceKey(key)) return json({ error: "Invalid object key" }, 400, headers);
      const object = await env.EVIDENCE_BUCKET.get(key);
      if (!object || object.customMetadata?.scanStatus !== "clean") {
        return json({ error: "Evidence not available" }, 404, headers);
      }
      const contentType = object.httpMetadata?.contentType || "application/octet-stream";
      if (!ALLOWED_TYPES.has(contentType) || object.size > MAX_BYTES) {
        return json({ error: "Evidence metadata is invalid" }, 415, headers);
      }
      headers["Content-Type"] = contentType;
      headers["Content-Length"] = String(object.size);
      headers["Content-Disposition"] = "attachment";
      headers["Cache-Control"] = "private, no-store, max-age=0";
      return new Response(object.body, { status: 200, headers });
    }

    const length = Number(request.headers.get("Content-Length") || 0);
    if (!Number.isSafeInteger(length) || length < 1 || length > MAX_BYTES) {
      return json({ error: "File must be between 1 byte and 10 MiB" }, 413, headers);
    }
    const type = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    if (!ALLOWED_TYPES.has(type)) return json({ error: "Unsupported content type" }, 415, headers);

    const body = await request.arrayBuffer();
    if (!body.byteLength || body.byteLength > MAX_BYTES || body.byteLength !== length) {
      return json({ error: "Invalid file size" }, 413, headers);
    }
    const key = "quarantine/" + crypto.randomUUID();
    await env.EVIDENCE_BUCKET.put(key, body, {
      httpMetadata: { contentType: type },
      customMetadata: { scanStatus: "pending" }
    });
    return json({ ok: true, objectKey: key, sizeBytes: body.byteLength, contentType: type }, 201, headers);
  }
};
