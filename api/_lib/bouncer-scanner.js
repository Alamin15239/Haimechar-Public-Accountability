const API_BASE = "https://api.usebouncer.dev";
const REQUEST_TIMEOUT_MS = 15000;
const MAX_POLL_DURATION_MS = 120000;
const MAX_UPLOAD_FIELDS = 32;

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function readJson(response, label) {
  let payload;
  try { payload = await response.json(); } catch { payload = null; }
  if (!response.ok || !payload || payload.status !== "success" || !payload.data) {
    throw new Error("Bouncer " + label + " request failed");
  }
  return payload.data;
}

function validateUploadTarget(upload) {
  if (!upload || typeof upload.url !== "string" || !upload.fields
      || typeof upload.fields !== "object" || Array.isArray(upload.fields)) {
    throw new Error("Bouncer did not return a valid upload target");
  }
  let url;
  try { url = new URL(upload.url); } catch {
    throw new Error("Bouncer returned an invalid upload URL");
  }
  if (url.protocol !== "https:" || !url.hostname.endsWith(".amazonaws.com")
      || url.username || url.password) {
    throw new Error("Bouncer returned an untrusted upload host");
  }
  const entries = Object.entries(upload.fields);
  if (entries.length < 1 || entries.length > MAX_UPLOAD_FIELDS) {
    throw new Error("Bouncer returned invalid upload fields");
  }
  for (const [key, value] of entries) {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(key)
        || (typeof value !== "string" && typeof value !== "number")
        || String(value).length > 8192) {
      throw new Error("Bouncer returned invalid upload fields");
    }
  }
  return { url: url.toString(), fields: entries };
}

function validatePollUrl(value, scanId) {
  const path = typeof value === "string" && value ? value : "/v2/scan/" + encodeURIComponent(scanId);
  let url;
  try { url = new URL(path, API_BASE); } catch {
    throw new Error("Bouncer returned an invalid poll URL");
  }
  if (url.origin !== API_BASE || !/^\/v[12]\/scan\/[A-Za-z0-9_-]+$/.test(url.pathname)
      || url.search || url.hash) {
    throw new Error("Bouncer returned an untrusted poll URL");
  }
  return url.toString();
}

async function scanWithBouncer({
  bytes,
  fileName,
  mimeType,
  sha256,
  apiKey,
  fetchImpl = fetch,
  pollIntervalMs = 2000,
  maxPollDurationMs = MAX_POLL_DURATION_MS
}) {
  if (typeof apiKey !== "string" || !apiKey.startsWith("bnc_live_") || apiKey.length < 20) {
    throw new Error("Bouncer API key is not configured");
  }
  if ((!Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array))
      || !Number.isSafeInteger(bytes.length) || bytes.length < 1) {
    throw new TypeError("Bouncer scan requires non-empty binary evidence");
  }
  if (typeof fileName !== "string" || !fileName || fileName.length > 120
      || typeof mimeType !== "string" || !mimeType
      || typeof sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(sha256)) {
    throw new TypeError("Bouncer scan metadata is invalid");
  }

  const createResponse = await fetchImpl(API_BASE + "/v2/scan", {
    method: "POST",
    headers: {
      "X-API-Key": apiKey,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ file_name: fileName, mime_type: mimeType }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    cache: "no-store",
    redirect: "error"
  });
  const created = await readJson(createResponse, "scan creation");
  if (typeof created.scan_id !== "string" || !/^[A-Za-z0-9_-]{4,128}$/.test(created.scan_id)) {
    throw new Error("Bouncer did not return a valid scan ID");
  }

  const target = validateUploadTarget(created.upload);
  const pollUrl = validatePollUrl(created.poll_url, created.scan_id);
  const form = new FormData();
  for (const [key, value] of target.fields) form.append(key, String(value));
  form.append("file", new Blob([bytes], { type: mimeType }), fileName);

  const uploadResponse = await fetchImpl(target.url, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(60000),
    cache: "no-store",
    redirect: "error"
  });
  if (!uploadResponse.ok) throw new Error("Bouncer evidence upload failed");

  const deadline = Date.now() + maxPollDurationMs;
  while (Date.now() <= deadline) {
    const pollResponse = await fetchImpl(pollUrl, {
      method: "GET",
      headers: { "X-API-Key": apiKey },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: "no-store",
      redirect: "error"
    });
    const result = await readJson(pollResponse, "result polling");
    if (result.status === "failed") throw new Error("Bouncer scan failed");
    if (result.status === "completed") {
      const file = result.file;
      if (!file || Number(file.size) !== bytes.length
          || typeof file.sha256 !== "string"
          || file.sha256.toLowerCase() !== sha256.toLowerCase()) {
        throw new Error("Bouncer scan result did not match the uploaded evidence");
      }
      if (result.verdict === "clean") return "clean";
      if (result.verdict === "suspicious" || result.verdict === "malicious") return "infected";
      throw new Error("Bouncer returned an unknown malware verdict");
    }
    if (result.status !== "pending" && result.status !== "scanning") {
      throw new Error("Bouncer returned an unknown scan status");
    }
    if (pollIntervalMs > 0) await wait(pollIntervalMs);
  }
  throw new Error("Bouncer scan did not finish before the timeout");
}

module.exports = { scanWithBouncer };
