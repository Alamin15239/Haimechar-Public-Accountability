const crypto = require("crypto");
const neon = (connectionString) => require("@neondatabase/serverless").neon(connectionString);
const COOKIE = "__Host-haimechar_admin";

function config(env = process.env) {
  return Boolean(env.ADMIN_EMAIL && env.ADMIN_PASSWORD_HASH && env.ADMIN_SESSION_SECRET && env.ADMIN_DATABASE_URL && env.ADMIN_ORIGIN);
}
function sign(value, env = process.env) {
  return crypto.createHmac("sha256", env.ADMIN_SESSION_SECRET).update(value).digest("base64url");
}
function issue(email, env = process.env) {
  const payload = Buffer.from(JSON.stringify({
    email: String(email).trim().toLowerCase(),
    exp: Date.now() + 2 * 60 * 60 * 1000,
    nonce: crypto.randomBytes(16).toString("hex")
  })).toString("base64url");
  return payload + "." + sign(payload, env);
}
function verify(token, env = process.env) {
  if (typeof token !== "string" || token.length > 4096 || !config(env)) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const expected = Buffer.from(sign(parts[0], env)), actual = Buffer.from(parts[1]);
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;
  try {
    const data = JSON.parse(Buffer.from(parts[0], "base64url").toString());
    if (!data || data.email !== env.ADMIN_EMAIL.trim().toLowerCase()
      || !Number.isSafeInteger(data.exp) || data.exp <= Date.now()
      || typeof data.nonce !== "string" || !/^[0-9a-f]{32}$/.test(data.nonce)) return null;
    return data;
  } catch { return null; }
}
function sessionHash(nonce) {
  if (typeof nonce !== "string" || !/^[0-9a-f]{32}$/.test(nonce)) throw new TypeError("Invalid administrator session nonce");
  return crypto.createHash("sha256").update(nonce).digest("hex");
}
function cookie(req) {
  const raw = req.headers.cookie || "";
  const pair = raw.split(";").map(x => x.trim()).find(x => x.startsWith(COOKIE + "="));
  if (!pair) return null;
  try { return decodeURIComponent(pair.slice(COOKIE.length + 1)); } catch { return null; }
}
function setCookie(res, value, maxAge = 7200) {
  res.setHeader("Set-Cookie", COOKIE + "=" + encodeURIComponent(value) + "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=" + maxAge);
}
function clearCookie(res) { setCookie(res, "", 0); }

function createRequireAdmin({ neonImpl = neon, env = process.env, logger = console } = {}) {
  return async function requireAdmin(req, res) {
    const user = verify(cookie(req), env);
    if (!user) { res.status(401).json({ error: "Administrator authentication required" }); return null; }
    try {
      const sql = neonImpl(env.ADMIN_DATABASE_URL);
      const rows = await sql`SELECT session_hash FROM public.admin_sessions
        WHERE session_hash = ${sessionHash(user.nonce)}
          AND revoked_at IS NULL AND expires_at > now() LIMIT 1`;
      if (!rows || rows.length !== 1) { res.status(401).json({ error: "Administrator authentication required" }); return null; }
      return user;
    } catch (error) {
      logger.error("Admin session validation unavailable:", error?.code || "database error");
      res.status(503).json({ error: "Administrator authentication is temporarily unavailable" });
      return null;
    }
  };
}
async function requireAdmin(req, res, env = process.env) {
  return createRequireAdmin({ env })(req, res);
}
function createRevokeSession({ neonImpl = neon, env = process.env } = {}) {
  return async function revokeSession(nonce) {
    const sql = neonImpl(env.ADMIN_DATABASE_URL);
    await sql`UPDATE public.admin_sessions SET revoked_at = COALESCE(revoked_at, now())
      WHERE session_hash = ${sessionHash(nonce)} AND revoked_at IS NULL`;
  };
}
function originAllowed(req, env = process.env) { return req.headers.origin === env.ADMIN_ORIGIN; }
function passwordMatchesHash(password, stored) {
  const [salt, hash] = String(stored || "").split(":");
  if (!salt || !hash || typeof password !== "string") return false;
  const actual = crypto.pbkdf2Sync(password, salt, 310000, 64, "sha512").toString("hex");
  const a = Buffer.from(actual), b = Buffer.from(hash);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function passwordMatches(password, env = process.env) {
  return passwordMatchesHash(password, env.ADMIN_PASSWORD_HASH);
}
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  return salt + ":" + crypto.pbkdf2Sync(password, salt, 310000, 64, "sha512").toString("hex");
}
module.exports = { config, issue, verify, sessionHash, cookie, setCookie, clearCookie,
  requireAdmin, createRequireAdmin, createRevokeSession, originAllowed, passwordMatches,
  passwordMatchesHash, hashPassword };
