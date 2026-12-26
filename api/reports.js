const { neon } = require("@neondatabase/serverless");
const crypto = require("crypto");
const { verifyTurnstile } = require("./_lib/turnstile");
const { consumeSubmissionSlot } = require("./_lib/rate-limit");

const categories = new Set(["corruption", "public_services", "land", "procurement", "education", "health", "roads", "environment", "other"]);
const cleanText = (value) => typeof value === "string" ? value.trim() : "";
const validDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const intakeConfigured = () => process.env.REPORT_INTAKE_ENABLED === "true"
  && Boolean(process.env.DATABASE_URL)
  && Boolean(process.env.TURNSTILE_SITE_KEY && process.env.TURNSTILE_SECRET_KEY)
  && typeof process.env.RATE_LIMIT_HMAC_SECRET === "string"
  && Buffer.byteLength(process.env.RATE_LIMIT_HMAC_SECRET, "utf8") >= 32;

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (!intakeConfigured()) {
    return res.status(503).json({ error: "Private report intake is not enabled yet." });
  }
  if (req.headers.origin !== "https://haimechar-public-accountability.vercel.app") {
    return res.status(403).json({ error: "Request origin not allowed" });
  }
  if (typeof req.headers["content-type"] !== "string"
      || !/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"])) {
    return res.status(415).json({ error: "Content-Type must be application/json" });
  }

  const declaredLength = Number(req.headers["content-length"] || 0);
  if (declaredLength > 20000) return res.status(413).json({ error: "Submission is too large" });

  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : null;
  if (!body || Buffer.byteLength(JSON.stringify(body), "utf8") > 20000) {
    return res.status(400).json({ error: "Invalid submission format" });
  }
  if (cleanText(body.website)) return res.status(400).json({ error: "Invalid submission" });

  const category = cleanText(body.category);
  const title = cleanText(body.title);
  const description = cleanText(body.description);
  const location = cleanText(body.location) || null;
  const incidentDate = cleanText(body.incidentDate) || null;
  const name = cleanText(body.name) || null;
  const email = cleanText(body.email) || null;
  const phone = cleanText(body.phone) || null;
  const anonymous = body.anonymous !== false;
  const contactConsent = body.contactConsent === true;
  const publicationConsent = body.publicationConsent === true;

  if (body.anonymous !== undefined && typeof body.anonymous !== "boolean") {
    return res.status(400).json({ error: "Invalid anonymity preference." });
  }
  if (body.contactConsent !== undefined && typeof body.contactConsent !== "boolean") {
    return res.status(400).json({ error: "Invalid contact consent." });
  }
  if (body.publicationConsent !== undefined && typeof body.publicationConsent !== "boolean") {
    return res.status(400).json({ error: "Invalid publication consent." });
  }
  if (!categories.has(category) || title.length < 8 || title.length > 180
      || description.length < 30 || description.length > 12000) {
    return res.status(400).json({ error: "Please provide a valid category, title and description." });
  }
  if ((location && location.length > 240) || (name && name.length > 120)
      || (email && email.length > 254) || (phone && phone.length > 40)) {
    return res.status(400).json({ error: "One or more fields exceed the allowed length." });
  }
  if (incidentDate && !validDate(incidentDate)) {
    return res.status(400).json({ error: "Invalid incident date." });
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: "Invalid email address." });
  }
  if (!anonymous && !name && !email && !phone) {
    return res.status(400).json({ error: "Provide contact details or submit anonymously." });
  }
  if (!contactConsent && (email || phone)) {
    return res.status(400).json({ error: "Please select contact consent or remove contact details." });
  }

  try {
    if (!(await verifyTurnstile(body.turnstileToken))) {
      return res.status(400).json({ error: "Security verification failed. Please try again." });
    }
  } catch (error) {
    console.error("Turnstile verification unavailable:", error?.message || "unknown error");
    return res.status(503).json({ error: "Secure submission is temporarily unavailable. Please try again later." });
  }

  try {
    const sql = neon(process.env.DATABASE_URL);
    const limit = await consumeSubmissionSlot(sql, req);
    if (!limit.allowed) {
      const retrySeconds = Math.max(1, Math.ceil((limit.resetAt.getTime() - Date.now()) / 1000));
      res.setHeader("Retry-After", String(retrySeconds));
      return res.status(429).json({ error: "Submission limit reached. Please try again later." });
    }

    const reference = "HCP-" + crypto.randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase();
    const rows = await sql`
      WITH inserted AS (
        INSERT INTO public.reports
          (reference_code, category, title, description, location_text, incident_date,
           submitter_name, contact_email, contact_phone, is_anonymous,
           consent_to_contact, publication_consent)
        VALUES
          (${reference}, ${category}, ${title}, ${description}, ${location}, ${incidentDate},
           ${contactConsent ? name : null}, ${contactConsent ? email : null}, ${contactConsent ? phone : null},
           ${anonymous}, ${contactConsent}, ${publicationConsent})
        RETURNING id, reference_code, submitted_at
      ),
      event_inserted AS (
        INSERT INTO public.report_events (report_id, actor_id, event_type, to_status)
        SELECT id, 'system', 'report_received', 'received' FROM inserted
        RETURNING report_id
      )
      SELECT inserted.reference_code, inserted.submitted_at
      FROM inserted
      INNER JOIN event_inserted ON event_inserted.report_id = inserted.id
    `;

    if (!rows.length) throw new Error("Report and audit event were not committed together");
    return res.status(201).json({
      accepted: true,
      referenceCode: rows[0].reference_code,
      receivedAt: rows[0].submitted_at
    });
  } catch (error) {
    console.error("Report submission failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "Submission could not be saved. Please try again later." });
  }
};
