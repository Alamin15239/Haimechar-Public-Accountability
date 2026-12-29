const crypto = require("crypto");
const COOKIE = "__Host-haimechar_citizen";
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const PASSWORD_MIN = 12;
const PASSWORD_MAX = 256;

const neon = connectionString => require("@neondatabase/serverless").neon(connectionString);

function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}
function validEmail(value) {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}
function passwordHash(password) {
  if (typeof password !== "string" || password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
    throw new TypeError("Password must be between 12 and 256 characters");
  }
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return salt.toString("hex") + ":" + hash.toString("hex");
}
function passwordMatches(password, encoded) {
  if (typeof password !== "string" || password.length < PASSWORD_MIN || password.length > PASSWORD_MAX
      || typeof encoded !== "string") return false;
  const [saltHex, hashHex, extra] = encoded.split(":");
  if (extra !== undefined || !/^[0-9a-f]{32}$/.test(saltHex || "")
      || !/^[0-9a-f]{128}$/.test(hashHex || "")) return false;
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, "hex"), 64,
    { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const expected = Buffer.from(hashHex, "hex");
  return crypto.timingSafeEqual(actual, expected);
}
function hashSecret(value) {
  if (typeof value !== "string" || value.length < 20 || value.length > 256) throw new TypeError("Invalid secret");
  return crypto.createHash("sha256").update(value).digest("hex");
}
function createRecoveryCodes(count = 8) {
  return Array.from({ length: count }, () => crypto.randomBytes(18).toString("base64url").toUpperCase());
}
function readCookie(req) {
  const raw = req.headers.cookie || "";
  const pair = raw.split(";").map(x => x.trim()).find(x => x.startsWith(COOKIE + "="));
  if (!pair) return null;
  try { return decodeURIComponent(pair.slice(COOKIE.length + 1)); } catch { return null; }
}
function setCookie(res, token) {
  res.setHeader("Set-Cookie", COOKIE + "=" + encodeURIComponent(token)
    + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" + Math.floor(SESSION_MS / 1000));
}
function clearCookie(res) {
  res.setHeader("Set-Cookie", COOKIE + "=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0");
}
function originAllowed(req, env = process.env) {
  return req.headers.origin === (env.CITIZEN_APP_ORIGIN || "https://haimechar-public-accountability.vercel.app");
}
async function createSession(sql, citizenId) {
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_MS);
  await sql`INSERT INTO public.citizen_sessions(session_hash,citizen_id,expires_at)
    VALUES(${hashSecret(token)},${citizenId},${expiresAt.toISOString()})`;
  return token;
}
async function requireCitizen(req, res, sql) {
  const token = readCookie(req);
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    res.status(401).json({ error: "Sign in is required" });
    return null;
  }
  try {
    const rows = await sql`SELECT a.id,a.email,a.display_name,a.email_verified_at
      FROM public.citizen_sessions s
      JOIN public.citizen_accounts a ON a.id=s.citizen_id
      WHERE s.session_hash=${hashSecret(token)}
        AND s.revoked_at IS NULL AND s.expires_at>now() AND a.status='active'
      LIMIT 1`;
    if (!rows || rows.length !== 1) {
      clearCookie(res);
      res.status(401).json({ error: "Sign in is required" });
      return null;
    }
    return rows[0];
  } catch (error) {
    console.error("Citizen session lookup unavailable:", error?.code || "database error");
    res.status(503).json({ error: "Account service is temporarily unavailable" });
    return null;
  }
}
module.exports = {
  neon, normalizeEmail, validEmail, passwordHash, passwordMatches,
  hashSecret, createRecoveryCodes, readCookie, setCookie, clearCookie,
  originAllowed, createSession, requireCitizen, PASSWORD_MIN, PASSWORD_MAX
};
