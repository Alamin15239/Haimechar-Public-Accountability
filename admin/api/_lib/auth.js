const crypto = require("crypto");
const COOKIE = "__Host-haimechar_admin";

function config() {
  return Boolean(
    process.env.ADMIN_EMAIL
    && process.env.ADMIN_PASSWORD_HASH
    && process.env.ADMIN_SESSION_SECRET
    && process.env.ADMIN_DATABASE_URL
    && process.env.ADMIN_ORIGIN
  );
}

function sign(value) {
  return crypto.createHmac("sha256", process.env.ADMIN_SESSION_SECRET)
    .update(value)
    .digest("base64url");
}

function issue(email) {
  const payload = Buffer.from(JSON.stringify({
    email,
    exp: Date.now() + 2 * 60 * 60 * 1000,
    nonce: crypto.randomBytes(16).toString("hex")
  })).toString("base64url");
  return payload + "." + sign(payload);
}

function verify(token) {
  if (typeof token !== "string" || token.length > 4096 || !config()) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  if (!payload || !signature) return null;

  const expected = Buffer.from(sign(payload));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;

  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (
      !data
      || data.email !== process.env.ADMIN_EMAIL.toLowerCase()
      || !Number.isSafeInteger(data.exp)
      || data.exp <= Date.now()
      || typeof data.nonce !== "string"
      || !/^[0-9a-f]{32}$/.test(data.nonce)
    ) return null;
    return data;
  } catch {
    return null;
  }
}

function cookie(req) {
  const raw = req.headers.cookie || "";
  const pair = raw.split(";").map(x => x.trim()).find(x => x.startsWith(COOKIE + "="));
  if (!pair) return null;
  try {
    return decodeURIComponent(pair.slice(COOKIE.length + 1));
  } catch {
    return null;
  }
}

function setCookie(res, value, maxAge = 7200) {
  res.setHeader(
    "Set-Cookie",
    COOKIE + "=" + encodeURIComponent(value)
      + "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=" + maxAge
  );
}

function clearCookie(res) {
  setCookie(res, "", 0);
}

function requireAdmin(req, res) {
  const user = verify(cookie(req));
  if (!user) {
    res.status(401).json({ error: "Administrator authentication required" });
    return null;
  }
  return user;
}

function originAllowed(req) {
  return req.headers.origin === process.env.ADMIN_ORIGIN;
}

function passwordMatches(password) {
  const [salt, hash] = (process.env.ADMIN_PASSWORD_HASH || "").split(":");
  if (!salt || !hash) return false;
  const actual = crypto.pbkdf2Sync(password, salt, 310000, 64, "sha512").toString("hex");
  const a = Buffer.from(actual);
  const b = Buffer.from(hash);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = {
  config, issue, verify, cookie, setCookie, clearCookie,
  requireAdmin, originAllowed, passwordMatches
};
