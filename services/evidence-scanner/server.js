"use strict";

const http = require("node:http");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, execFileSync } = require("node:child_process");
const { pipeline } = require("node:stream/promises");

const PORT = Number(process.env.PORT || 3000);
const MAX_BYTES = 10 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 45000;
const SCAN_TIMEOUT_MS = 30000;

function equalSecret(actual, expected) {
  if (typeof actual !== "string" || typeof expected !== "string" || !actual || !expected) return false;
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function parseSignatureInfo(output, file, now = Date.now()) {
  const buildTime = output.match(/^Build time:\s*(.+)$/mi)?.[1]?.trim();
  const version = output.match(/^Version:\s*(\d+)$/mi)?.[1];
  const signatures = output.match(/^(?:Signatures|# of signatures):\s*(\d+)$/mi)?.[1];
  const builtAt = buildTime ? Date.parse(buildTime) : NaN;
  const ageMs = now - builtAt;
  if (Number.isFinite(builtAt) && Number(version) > 0
      && Number(signatures) > 0 && ageMs >= -5 * 60 * 1000
      && ageMs < 72 * 60 * 60 * 1000) {
    return { file, version: Number(version), signatures: Number(signatures), builtAt, ageHours: Math.round(ageMs / 3600000) };
  }
  return null;
}

function getSignatureInfo() {
  for (const file of ["/var/lib/clamav/daily.cvd", "/var/lib/clamav/daily.cld"]) {
    if (!fs.existsSync(file)) continue;
    try {
      // CVD/CLD metadata carries the signature build time. Filesystem mtimes
      // can be preserved by container image layers and are not authoritative.
      const output = execFileSync("sigtool", ["--info=" + file], {
        encoding: "utf8",
        timeout: 15000,
        stdio: ["ignore", "pipe", "ignore"]
      });
      const info = parseSignatureInfo(output, file);
      if (info) return info;
    } catch {
      // Try the alternate database format; fail closed if neither validates.
    }
  }
  return null;
}

let signatureInfoCache = null;
let signatureInfoCheckedAt = 0;

function hasFreshSignatures() {
  const now = Date.now();
  if (now - signatureInfoCheckedAt >= 15 * 60 * 1000) {
    signatureInfoCache = getSignatureInfo();
    signatureInfoCheckedAt = now;
  }
  const ageMs = signatureInfoCache ? now - signatureInfoCache.builtAt : Infinity;
  return Boolean(signatureInfoCache && ageMs >= -5 * 60 * 1000
    && ageMs < 72 * 60 * 60 * 1000);
}

function send(res, status, body) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  res.end(JSON.stringify(body));
}

async function writeBoundedBody(req, destination) {
  let received = 0;
  const limited = async function* () {
    for await (const chunk of req) {
      received += chunk.length;
      if (received > MAX_BYTES) throw Object.assign(new Error("Evidence exceeds 10 MiB"), { statusCode: 413 });
      yield chunk;
    }
  };
  await pipeline(limited(), fs.createWriteStream(destination, { flags: "wx", mode: 0o600 }));
  if (!received) throw Object.assign(new Error("Evidence body is empty"), { statusCode: 400 });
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
  const auth = req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7) : "";
  if (!equalSecret(auth, process.env.SCANNER_SHARED_SECRET)) return send(res, 401, { error: "Unauthorized" });
  if (!hasFreshSignatures()) return send(res, 503, { error: "ClamAV signatures are unavailable or stale" });
  if (req.headers["content-type"] !== "application/octet-stream") return send(res, 415, { error: "Expected binary evidence body" });
  const declaredLength = Number(req.headers["content-length"] || 0);
  if (declaredLength > MAX_BYTES) return send(res, 413, { error: "Evidence exceeds 10 MiB" });

  let directory;
  try {
    directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), "haimechar-scan-"));
    const filePath = path.join(directory, "evidence.bin");
    await writeBoundedBody(req, filePath);
    const status = await runClamScan(filePath);
    return send(res, 200, { ok: true, status });
  } catch (error) {
    if (error.statusCode === 413 || error.statusCode === 400) return send(res, error.statusCode, { error: error.message });
    console.error("Evidence scan unavailable:", error?.message || "unknown error");
    return send(res, 503, { error: "Evidence scan unavailable" });
  } finally {
    if (directory) await fs.promises.rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

const server = http.createServer(async (req, res) => {
  let pathname;
  try {
    pathname = new URL(req.url, "http://localhost").pathname;
  } catch {
    return send(res, 400, { error: "Invalid request path" });
  }
  if (req.method === "GET" && pathname === "/health") {
    if (!process.env.SCANNER_SHARED_SECRET || !hasFreshSignatures()) return send(res, 503, { ok: false, service: "evidence-scanner" });
    return send(res, 200, { ok: true, service: "evidence-scanner" });
  }
  if (req.method === "POST" && pathname === "/scan") return handleScan(req, res);
  res.setHeader("allow", "GET, POST");
  return send(res, 404, { error: "Not found" });
});

if (require.main === module) {
  const signatureInfo = getSignatureInfo();
  signatureInfoCache = signatureInfo;
  signatureInfoCheckedAt = Date.now();
  console.log("Scanner readiness diagnostics:", JSON.stringify({
    sharedSecretConfigured: Boolean(process.env.SCANNER_SHARED_SECRET),
    signatures: signatureInfo ? {
      file: signatureInfo.file,
      version: signatureInfo.version,
      signatures: signatureInfo.signatures,
      ageHours: signatureInfo.ageHours
    } : { validAndFresh: false }
  }));
  server.listen(PORT, "0.0.0.0", () => {
    // Vercel assigns port 80. Bind while privileged, then drop privileges.
    if (typeof process.getuid === "function" && process.getuid() === 0) {
      // Keep read access to ClamAV's signature database after dropping root.
      // initgroups must run before setgid/setuid to apply the scanner user's
      // supplementary clamav group membership.
      process.initgroups("scanner", "scanner");
      process.setgid("scanner");
      process.setuid("scanner");
    }
    console.log("Haimechar evidence scanner listening on " + PORT);
  });
}

module.exports = { equalSecret, MAX_BYTES, parseSignatureInfo };
