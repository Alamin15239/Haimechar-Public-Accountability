const crypto = require("crypto");

const COOKIE_NAME = "haimechar_admin";
const MAX_AGE = 8 * 60 * 60;

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function sign(value) {
  return crypto.createHmac("sha256", process.env.ADMIN_SESSION_SECRET).update(value).digest("base64url");
}

function makeSession(email) {
  const payload = Buffer.from(JSON.stringify({ email, exp: Math.floor(Date.now() / 1000) + MAX_AGE })).toString("base64url");
  return payload + "." + sign(payload);
}

function verifySession(req) {
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!secret || secret.length < 32) return null;
  const header = req.headers.cookie || "";
  const item = header.split(";").map(v => v.trim()).find(v => v.startsWith(COOKIE_NAME + "="));
  if (!item) return null;
  const token = decodeURIComponent(item.slice(COOKIE_NAME.length + 1));
  const parts = token.split(".");
  if (parts.length !== 2 || !safeEqual(sign(parts[0]), parts[1])) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    if (!payload.email || !Number.isInteger(payload.exp) || payload.exp < Math.floor(Date.now() / 1000)) return null;
    if (payload.email !== process.env.ADMIN_EMAIL) return null;
    return { email: payload.email };
  } catch {
    return null;
  }
}

function setSessionCookie(res, token) {
  res.setHeader("Set-Cookie", COOKIE_NAME + "=" + encodeURIComponent(token) + "; Path=/api/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=" + MAX_AGE);
}

function clearSessionCookie(res) {
  res.setHeader("Set-Cookie", COOKIE_NAME + "=; Path=/api/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=0");
}

function requireAdmin(req, res) {
  const session = verifySession(req);
  if (!session) {
    res.status(401).json({ error: "Authentication required" });
    return null;
  }
  return session;
}

module.exports = { safeEqual, makeSession, verifySession, setSessionCookie, clearSessionCookie, requireAdmin };
