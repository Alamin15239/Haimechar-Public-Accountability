"use strict";

const http = require("node:http");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { pipeline } = require("node:stream/promises");

const PORT = Number(process.env.PORT || 80);
const MAX_BYTES = 10 * 1024 * 1024;
const KEY_PATTERN = /^quarantine\/[0-9a-f-]{36}$/i;
const REQUEST_TIMEOUT_MS = 45000;
const SCAN_TIMEOUT_MS = 30000;

function equalSecret(actual, expected) {
  if (typeof actual !== "string" || typeof expected !== "string" || !actual || !expected) return false;
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function send(res, status, body) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  res.end(JSON.stringify(body));
}

async function readJson(req, maxBytes = 2048) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw Object.assign(new Error("Request too large"), { statusCode: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw Object.assign(new Error("Invalid JSON"), { statusCode: 400 }); }
}

async function fetchQuarantinedObject(objectKey, destination) {
  const base = process.env.R2_SCAN_SOURCE_URL;
  const secret = process.env.R2_SCAN_SOURCE_SECRET;
  if (!base || !secret) throw new Error("Scanner source is not configured");

  const url = new URL("/scan-source", base);
  url.searchParams.set("key", objectKey);
  const response = await fetch(url, {
    method: "GET",
    headers: { Authorization: "Bearer " + secret },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    cache: "no-store",
    redirect: "error"
  });
  if (!response.ok || !response.body) throw new Error("Quarantine source unavailable");

  const declaredLength = Number(response.headers.get("content-length") || 0);
  if (declaredLength > MAX_BYTES) throw new Error("Quarantined object exceeds size limit");

  let received = 0;
  const limited = async function* () {
    for await (const chunk of response.body) {
      received += chunk.length;
      if (received > MAX_BYTES) throw new Error("Quarantined object exceeds size limit");
      yield chunk;
    }
  };
  await pipeline(limited(), fs.createWriteStream(destination, { flags: "wx", mode: 0o600 }));
  if (!received) throw new Error("Quarantined object is empty");
}

function runClamScan(filePath) {
  return new Promise((resolve, reject) => {
    const child = spawn("clamscan", ["--no-summary", "--infected", filePath], {
      stdio: ["ignore", "ignore", "pipe"],
      timeout: SCAN_TIMEOUT_MS
    });
    let stderr = "";
    child.stderr.on("data", chunk => { stderr = (stderr + chunk.toString()).slice(-4000); });
    child.once("error", reject);
    child.once("close", code => {
      if (code === 0) return resolve("clean");
      if (code === 1) return resolve("infected");
      reject(new Error("ClamAV scan failed: " + (stderr || "scanner exit " + code)));
    });
  });
}

async function handleScan(req, res) {
  if (!equalSecret(req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7) : "", process.env.SCANNER_SHARED_SECRET)) {
    return send(res, 401, { error: "Unauthorized" });
  }

  let payload;
  try { payload = await readJson(req); }
  catch (error) { return send(res, error.statusCode || 400, { error: error.message }); }

  const objectKey = payload && typeof payload.objectKey === "string" ? payload.objectKey : "";
  if (!KEY_PATTERN.test(objectKey)) return send(res, 400, { error: "Invalid quarantine object key" });

  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), "haimechar-scan-"));
  const filePath = path.join(directory, "evidence.bin");
  try {
    await fetchQuarantinedObject(objectKey, filePath);
    const status = await runClamScan(filePath);
    return send(res, 200, { ok: true, status });
  } catch (error) {
    console.error("Evidence scan unavailable:", error?.message || "unknown error");
    return send(res, 503, { error: "Evidence scan unavailable" });
  } finally {
    await fs.promises.rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    const configured = Boolean(process.env.SCANNER_SHARED_SECRET && process.env.R2_SCAN_SOURCE_URL && process.env.R2_SCAN_SOURCE_SECRET);
    if (!configured) return send(res, 503, { ok: false, service: "evidence-scanner" });
    return send(res, 200, { ok: true, service: "evidence-scanner" });
  }
  if (req.method === "POST" && req.url === "/scan") return handleScan(req, res);
  res.setHeader("allow", "GET, POST");
  return send(res, 404, { error: "Not found" });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("Haimechar evidence scanner listening on " + PORT);
});

module.exports = { equalSecret, KEY_PATTERN, MAX_BYTES };
