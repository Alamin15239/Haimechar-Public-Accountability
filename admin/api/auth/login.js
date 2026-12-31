"use strict";

// Administrator sign-in plus password help, all on this one route so the
// admin project stays within its 12-function limit:
//   (no action)        email + password sign-in (DB hash override wins over
//                      the ADMIN_PASSWORD_HASH env var when migration 015
//                      has been applied and a reset/change stored a hash)
//   action "forgot"    generic response; emails a single-use 30-minute
//                      reset link to ADMIN_EMAIL only
//   action "reset"     consume the token, store the new hash, revoke every
//                      admin session
//   action "change"    signed-in admin changes password (current required)
//   action "citizen-reset" signed-in admin sends a citizen the standard
//                      reset email; generic response, audit logged
const crypto = require("crypto");
const neon = (connectionString) => require("@neondatabase/serverless").neon(connectionString);
const { config, issue, verify, sessionHash, setCookie, originAllowed,
  passwordMatches, passwordMatchesHash, hashPassword, requireAdmin } = require("../_lib/auth");

const GENERIC_FORGOT = { accepted: true,
  message: "If that is the administrator email, a password reset link will be sent." };
const GENERIC_CITIZEN = { accepted: true,
  message: "If an active citizen account exists for that address, a password reset link will be sent." };
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

function hash(value) { return crypto.createHash("sha256").update(String(value)).digest("hex"); }
function validNewPassword(password) {
  return typeof password === "string" && password.length >= 12 && password.length <= 256;
}

function createLoginHandler(dependencies = {}) {
  const neonImpl = dependencies.neon || neon;
  const env = dependencies.env || process.env;
  const configImpl = dependencies.config || config;
  const requireAdminImpl = dependencies.requireAdmin || requireAdmin;
  const originAllowedImpl = dependencies.originAllowed || originAllowed;
  const logger = dependencies.logger || console;

  async function storedHash(sql) {
    try {
      const rows = await sql`SELECT password_hash FROM public.admin_credentials WHERE id = 1 LIMIT 1`;
      return rows[0]?.password_hash || null;
    } catch { return null; } // pre-migration 015: env hash remains the credential
  }
  async function passwordOk(sql, password) {
    const stored = await storedHash(sql);
    return stored ? passwordMatchesHash(password, stored) : passwordMatches(password, env);
  }
  async function audit(sql, action, target) {
    try {
      await sql`INSERT INTO public.admin_audit(actor_hash, action, target_hash)
        VALUES (${hash(env.ADMIN_EMAIL.trim().toLowerCase())}, ${action},
                ${target ? hash(target) : null})`;
    } catch { /* audit table arrives with migration 015; never block auth on it */ }
  }
  async function attemptAllowed(sql, purpose, subject, limit) {
    const fingerprint = crypto.createHmac("sha256", env.ADMIN_SESSION_SECRET)
      .update(purpose + ":" + subject).digest("hex");
    const rows = await sql`
      WITH cleanup AS (DELETE FROM public.admin_login_attempts
        WHERE attempted_at < now() - interval '24 hours' RETURNING id),
      inserted AS (INSERT INTO public.admin_login_attempts(email_fingerprint)
        VALUES (${fingerprint}) RETURNING id),
      counts AS (SELECT count(*)::int AS attempts FROM public.admin_login_attempts
        WHERE email_fingerprint = ${fingerprint}
          AND attempted_at > now() - interval '15 minutes')
      SELECT counts.attempts FROM counts CROSS JOIN (SELECT count(*) FROM cleanup) AS cleaned`;
    return (rows[0]?.attempts || 0) < limit;
  }

  return async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ error: "Method not allowed" }); }
    if (!configImpl(env)) return res.status(503).json({ error: "Administrator access is not configured yet. No private data is accessible." });
    if (!originAllowedImpl(req, env)) return res.status(403).json({ error: "Origin not allowed" });
    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
    const action = String(body.action || "");
    const adminEmail = env.ADMIN_EMAIL.trim().toLowerCase();

    try {
      const sql = neonImpl(env.ADMIN_DATABASE_URL);

      if (action === "forgot") {
        const email = String(body.email || "").trim().toLowerCase();
        if (await attemptAllowed(sql, "admin-reset", adminEmail, 4) && email === adminEmail) {
          try {
            const token = crypto.randomBytes(32).toString("base64url");
            await sql`WITH cleanup AS (
                DELETE FROM public.admin_password_reset_tokens
                WHERE expires_at < now() - interval '1 day' OR consumed_at IS NOT NULL
                RETURNING token_hash)
              INSERT INTO public.admin_password_reset_tokens(token_hash, expires_at)
              VALUES (${hash(token)}, now() + interval '30 minutes')`;
            const link = env.ADMIN_ORIGIN + "/#reset=" + encodeURIComponent(token);
            await sql`INSERT INTO public.email_outbox
                (recipient, message_type, subject, text_body, idempotency_key)
              VALUES (${adminEmail}, 'admin_password_reset',
                'Reset your Jonosartho administrator password',
                ${"A request was made to reset the Jonosartho administrator password.\n\n"
                  + "Open this link to choose a new password (valid for 30 minutes):\n" + link
                  + "\n\nIf you did not request this, ignore this message. Your password will not change."},
                ${"admin-reset:" + hash(token).slice(0, 40)})
              ON CONFLICT (idempotency_key) DO NOTHING`;
            await audit(sql, "admin_password_reset_requested", adminEmail);
          } catch (error) {
            logger.error("Admin reset request failed:", error?.code || "database error");
          }
        }
        return res.status(200).json(GENERIC_FORGOT);
      }

      if (action === "reset") {
        const token = typeof body.token === "string" ? body.token : "";
        if (!TOKEN.test(token) || !validNewPassword(body.newPassword)) {
          return res.status(400).json({ error: "Reset link is invalid or expired, or the new password is too short (minimum 12 characters)." });
        }
        if (!await attemptAllowed(sql, "admin-reset-consume", adminEmail, 8)) {
          return res.status(429).json({ error: "Too many attempts. Try again in 15 minutes." });
        }
        const consumed = await sql`UPDATE public.admin_password_reset_tokens
          SET consumed_at = now()
          WHERE token_hash = ${hash(token)} AND consumed_at IS NULL AND expires_at > now()
          RETURNING token_hash`;
        if (!consumed.length) {
          return res.status(400).json({ error: "Reset link is invalid, expired, or already used." });
        }
        await sql`INSERT INTO public.admin_credentials(id, password_hash, updated_at)
          VALUES (1, ${hashPassword(body.newPassword)}, now())
          ON CONFLICT (id) DO UPDATE
            SET password_hash = EXCLUDED.password_hash, updated_at = now()`;
        await sql`UPDATE public.admin_sessions SET revoked_at = COALESCE(revoked_at, now())
          WHERE revoked_at IS NULL`;
        await audit(sql, "admin_password_reset_completed", adminEmail);
        return res.status(200).json({ reset: true,
          message: "Password changed. Sign in with your new password." });
      }

      if (action === "change" || action === "citizen-reset") {
        const actor = await requireAdminImpl(req, res, env); if (!actor) return;
        if (action === "change") {
          if (!validNewPassword(body.newPassword)
              || !await passwordOk(sql, String(body.currentPassword || ""))) {
            return res.status(400).json({ error: "Current password is incorrect, or the new password is too short (minimum 12 characters)." });
          }
          await sql`INSERT INTO public.admin_credentials(id, password_hash, updated_at)
            VALUES (1, ${hashPassword(body.newPassword)}, now())
            ON CONFLICT (id) DO UPDATE
              SET password_hash = EXCLUDED.password_hash, updated_at = now()`;
          await sql`UPDATE public.admin_sessions SET revoked_at = COALESCE(revoked_at, now())
            WHERE revoked_at IS NULL AND session_hash <> ${sessionHash(actor.nonce)}`;
          await audit(sql, "admin_password_changed", adminEmail);
          return res.status(200).json({ changed: true,
            message: "Password changed. Other signed-in sessions were signed out." });
        }
        const email = String(body.email || "").trim().toLowerCase();
        if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
            && await attemptAllowed(sql, "citizen-reset", email, 4)) {
          try {
            const rows = await sql`SELECT id, email FROM public.citizen_accounts
              WHERE email_normalized = ${email} AND status = 'active' LIMIT 1`;
            if (rows.length) {
              const token = crypto.randomBytes(32).toString("base64url");
              const issued = await sql`SELECT public.issue_citizen_email_token(
                ${rows[0].id}, 'reset_password', ${hash(token)}) AS id`;
              if (issued[0]?.id) {
                const origin = (env.CITIZEN_APP_ORIGIN
                  || "https://haimechar-public-accountability.vercel.app").replace(/\/+$/, "");
                const link = origin + "/account.html#reset=" + encodeURIComponent(token);
                await sql`SELECT public.enqueue_citizen_auth_email(
                  ${rows[0].id}, 'citizen_password_reset',
                  'Reset your Jonosartho password',
                  ${"A request was made to reset the password for your Jonosartho citizen account.\n\n"
                    + "Open this link to choose a new password (valid for 30 minutes):\n" + link
                    + "\n\nIf you did not request this, you can ignore this message. Your password will not change."},
                  ${"citizen-reset:" + issued[0].id}) AS id`;
                await audit(sql, "citizen_password_reset_sent", email);
              }
            }
          } catch (error) {
            logger.error("Citizen reset send failed:", error?.code || "database error");
          }
        }
        return res.status(200).json(GENERIC_CITIZEN);
      }

      if (action) return res.status(400).json({ error: "Unknown action" });

      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!await attemptAllowed(sql, "admin-login", adminEmail, 8)) {
        return res.status(429).json({ error: "Too many sign-in attempts. Try again in 15 minutes." });
      }
      if (email !== adminEmail || password.length < 12 || password.length > 256
          || !await passwordOk(sql, password)) {
        return res.status(401).json({ error: "Invalid credentials" });
      }
      const token = issue(email, env), user = verify(token, env);
      if (!user) throw new Error("New administrator session could not be verified");
      const fingerprint = crypto.createHmac("sha256", env.ADMIN_SESSION_SECRET)
        .update("admin-login:" + adminEmail).digest("hex");
      await sql`DELETE FROM public.admin_login_attempts WHERE email_fingerprint = ${fingerprint}`;
      await sql`WITH cleanup AS (
          DELETE FROM public.admin_sessions
          WHERE expires_at < now() - interval '30 days'
             OR (revoked_at IS NOT NULL AND revoked_at < now() - interval '30 days'))
        INSERT INTO public.admin_sessions(session_hash, expires_at)
        VALUES (${sessionHash(user.nonce)}, to_timestamp(${user.exp} / 1000.0))`;
      setCookie(res, token);
      return res.status(200).json({ authenticated: true });
    } catch (error) {
      logger.error("Admin sign-in failed:", error?.code || "database error");
      return res.status(503).json({ error: "Sign in is temporarily unavailable" });
    }
  };
}

module.exports = createLoginHandler();
module.exports.createLoginHandler = createLoginHandler;
