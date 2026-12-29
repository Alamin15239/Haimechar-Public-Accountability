"use strict";
const crypto = require("crypto");
const {
  neon, normalizeEmail, validEmail, passwordHash, createRecoveryCodes,
  hashSecret, setCookie, originAllowed, PASSWORD_MIN, PASSWORD_MAX
} = require("../_lib/citizen-auth");
const { issueAndQueue } = require("../_lib/citizen-email");

function fingerprint(email, req, env) {
  if (typeof env.CITIZEN_AUTH_SECRET !== "string" || Buffer.byteLength(env.CITIZEN_AUTH_SECRET) < 32) {
    throw new Error("Citizen auth secret is not configured");
  }
  const ip = String(req.headers["x-vercel-forwarded-for"] || req.headers["x-forwarded-for"] || "")
    .split(",")[0].trim().slice(0, 80);
  return crypto.createHmac("sha256", env.CITIZEN_AUTH_SECRET).update(email + "|" + ip).digest("hex");
}

module.exports = async function registerCitizen(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (!originAllowed(req)) return res.status(403).json({ error: "Origin not allowed" });

  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
  const email = normalizeEmail(body.email);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const password = body.password;
  if (!validEmail(email) || name.length > 120 || typeof password !== "string"
      || password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
    return res.status(400).json({ error: "Enter a valid email, optional name, and a password of at least 12 characters." });
  }

  try {
    const sql = neon(process.env.DATABASE_URL);
    const fp = fingerprint(email, req, process.env);
    const limits = await sql`WITH cleanup AS (
      DELETE FROM public.citizen_auth_attempts
      WHERE attempted_at < now() - interval '24 hours' RETURNING id
    ), inserted AS (
      INSERT INTO public.citizen_auth_attempts(fingerprint) VALUES(${fp}) RETURNING id
    )
    SELECT (SELECT count(*)::int FROM public.citizen_auth_attempts
      WHERE fingerprint=${fp} AND attempted_at > now() - interval '15 minutes') AS attempts
    FROM inserted`;
    if ((limits[0]?.attempts || 0) > 8) {
      return res.status(429).json({ error: "Too many account attempts. Try again later." });
    }

    const recoveryCodes = createRecoveryCodes(8);
    const recoveryHashes = recoveryCodes.map(hashSecret);
    const token = crypto.randomBytes(32).toString("base64url");
    const sessionHash = hashSecret(token);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const passwordEncoded = passwordHash(password);

    // Account, recovery codes and the first session are one atomic statement:
    // a partial registration can never strand an email address without access.
    const rows = await sql`WITH created AS (
      INSERT INTO public.citizen_accounts(email, display_name, password_hash)
      VALUES(${email}, ${name || null}, ${passwordEncoded})
      RETURNING id, email, display_name
    ), recovery AS (
      INSERT INTO public.citizen_recovery_codes(code_hash, citizen_id)
      SELECT recovery_code.code_hash, created.id
      FROM created
      CROSS JOIN unnest(${recoveryHashes}::text[]) AS recovery_code(code_hash)
      RETURNING citizen_id
    ), session AS (
      INSERT INTO public.citizen_sessions(session_hash, citizen_id, expires_at)
      SELECT ${sessionHash}, id, ${expiresAt} FROM created
      RETURNING session_hash
    )
    SELECT created.id, created.email, created.display_name
    FROM created
    WHERE (SELECT count(*) FROM recovery) = ${recoveryHashes.length}
      AND EXISTS (SELECT 1 FROM session)`;

    if (!rows.length) throw new Error("Registration transaction did not complete");
    const citizen = rows[0];
    let verificationQueued = false;
    try { verificationQueued = (await issueAndQueue(sql, citizen, "verify_email")).queued; }
    catch (mailError) { console.error("Initial citizen verification queue failed:", mailError?.code || "queue error"); }
    setCookie(res, token);
    return res.status(201).json({
      created: true,
      citizen: { id: citizen.id, email: citizen.email, name: citizen.display_name },
      recoveryCodes,
      emailVerified: false,
      verificationQueued,
      notice: "Save these recovery codes now. They are shown only once. Verify your email to enable email notifications."
    });
  } catch (error) {
    if (error?.code === "23505") return res.status(409).json({ error: "An account with this email already exists." });
    console.error("Citizen registration failed:", error?.code || "database error");
    return res.status(503).json({ error: "Account registration is temporarily unavailable." });
  }
};
