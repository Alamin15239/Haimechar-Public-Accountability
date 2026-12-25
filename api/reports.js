const { neon } = require("@neondatabase/serverless");
const crypto = require("crypto");
const { verifyTurnstile } = require("./_lib/turnstile");
const { consumeSubmissionSlot } = require("./_lib/rate-limit");

const categories = new Set(["corruption","public_services","land","procurement","education","health","roads","environment","other"]);
const cleanText = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";
const intakeConfigured = () => process.env.REPORT_INTAKE_ENABLED === "true"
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

  const body = req.body && typeof req.body === "object" ? req.body : {};
  if (cleanText(body.website, 200)) return res.status(400).json({ error: "Invalid submission" });

  const sql = neon(process.env.DATABASE_URL);
  try {
    const limit = await consumeSubmissionSlot(sql, req);
    if (!limit.allowed) {
      const retrySeconds = Math.max(1, Math.ceil((limit.resetAt.getTime() - Date.now()) / 1000));
      res.setHeader("Retry-After", String(retrySeconds));
      return res.status(429).json({ error: "Submission limit reached. Please try again later." });
    }
  } catch (error) {
    console.error("Submission protection unavailable:", error?.message || "unknown error");
    return res.status(503).json({ error: "Secure submission is temporarily unavailable. Please try again later." });
  }

  if (!(await verifyTurnstile(body.turnstileToken))) {
    return res.status(400).json({ error: "Security verification failed. Please try again." });
  }

  const category = cleanText(body.category, 40);
  const title = cleanText(body.title, 180);
  const description = cleanText(body.description, 12000);
  const location = cleanText(body.location, 240) || null;
  const incidentDate = cleanText(body.incidentDate, 10) || null;
  const name = cleanText(body.name, 120) || null;
  const email = cleanText(body.email, 254) || null;
  const phone = cleanText(body.phone, 40) || null;
  const anonymous = body.anonymous !== false;
  const contactConsent = body.contactConsent === true;
  const publicationConsent = body.publicationConsent === true;

  if (!categories.has(category) || title.length < 8 || description.length < 30) {
    return res.status(400).json({ error: "Please provide a valid category, title and description." });
  }
  if (incidentDate && !/^\d{4}-\d{2}-\d{2}$/.test(incidentDate)) return res.status(400).json({ error: "Invalid incident date." });
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Invalid email address." });
  if (!anonymous && !name && !email && !phone) return res.status(400).json({ error: "Provide contact details or submit anonymously." });
  if (!contactConsent && (email || phone)) {
    return res.status(400).json({ error: "Please select contact consent or remove contact details." });
  }

  const reference = "HCP-" + crypto.randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase();
  try {
    const rows = await sql`
      INSERT INTO public.reports
        (reference_code, category, title, description, location_text, incident_date,
         submitter_name, contact_email, contact_phone, is_anonymous,
         consent_to_contact, publication_consent)
      VALUES
        (${reference}, ${category}, ${title}, ${description}, ${location}, ${incidentDate},
         ${contactConsent ? name : null}, ${contactConsent ? email : null}, ${contactConsent ? phone : null},
         ${anonymous}, ${contactConsent}, ${publicationConsent})
      RETURNING reference_code, submitted_at
    `;
    await sql`INSERT INTO public.report_events (report_id, actor_id, event_type, to_status)
      SELECT id, 'system', 'report_received', 'received' FROM public.reports WHERE reference_code = ${reference}`;
    return res.status(201).json({ accepted: true, referenceCode: rows[0].reference_code, receivedAt: rows[0].submitted_at });
  } catch (error) {
    console.error("Report submission failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "Submission could not be saved. Please try again later." });
  }
};
