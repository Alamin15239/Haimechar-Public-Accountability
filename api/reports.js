const crypto = require("crypto");
const { verifyTurnstile } = require("./_lib/turnstile");
const { consumeSubmissionSlot } = require("./_lib/rate-limit");
const { createUploadCapability } = require("./_lib/upload-capability");
const { isEvidenceUploadEnabled } = require("./_lib/evidence-upload-config");
const { validateReportPayload } = require("./_lib/report-validation");
const { publicFormEnabled } = require("./_lib/intake-config");
const { readCookie, hashSecret, clearCookie } = require("./_lib/citizen-auth");

const PUBLIC_ORIGIN = "https://haimechar-public-accountability.vercel.app";
const MAX_BODY_BYTES = 20000;

function createReportHandler(dependencies = {}) {
  const env = dependencies.env || process.env;
  const neonImpl = dependencies.neon || (connectionString => require("@neondatabase/serverless").neon(connectionString));
  const verifyTurnstileImpl = dependencies.verifyTurnstile || verifyTurnstile;
  const consumeSubmissionSlotImpl = dependencies.consumeSubmissionSlot || consumeSubmissionSlot;
  const createUploadCapabilityImpl = dependencies.createUploadCapability || createUploadCapability;
  const isEvidenceUploadEnabledImpl = dependencies.isEvidenceUploadEnabled || isEvidenceUploadEnabled;
  const logger = dependencies.logger || console;

  return async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store, max-age=0");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");

    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      return res.status(405).json({ error: "Method not allowed", code: "method_not_allowed" });
    }
    if (!publicFormEnabled(env)) {
      return res.status(503).json({ error: "Public report intake is not open yet.", code: "intake_disabled" });
    }
    if (req.headers.origin !== PUBLIC_ORIGIN) {
      return res.status(403).json({ error: "Request origin not allowed", code: "origin_not_allowed" });
    }
    if (typeof req.headers["content-type"] !== "string"
        || !/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"])) {
      return res.status(415).json({ error: "Content-Type must be application/json", code: "content_type" });
    }

    const declaredLength = Number(req.headers["content-length"] || 0);
    if (declaredLength > MAX_BODY_BYTES) return res.status(413).json({ error: "Submission is too large", code: "too_large" });

    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : null;
    if (!body || Buffer.byteLength(JSON.stringify(body), "utf8") > MAX_BODY_BYTES) {
      return res.status(400).json({ error: "Invalid submission format", code: "validation_failed" });
    }
    const validation = validateReportPayload(body);
    if (validation.error) return res.status(400).json({ error: validation.error, code: "validation_failed" });

    const {
      category, title, description, location, division, district, upazilaArea, incidentDate, name, email, phone,
      anonymous, contactConsent, publicationConsent, submissionKey
    } = validation.value;

    try {
      if (!(await verifyTurnstileImpl(body.turnstileToken))) {
        return res.status(400).json({ error: "Security verification failed. Please try again.", code: "turnstile_failed" });
      }
    } catch (error) {
      // Provider outage, timeout or misconfiguration. Never log the token.
      logger.error("Turnstile verification unavailable:", error?.code || error?.message || "unknown error");
      return res.status(503).json({ error: "Secure submission is temporarily unavailable. Please try again later.", code: "unavailable" });
    }

    try {
      const sql = neonImpl(env.DATABASE_URL);
      let citizenId = null;
      const citizenToken = readCookie(req);
      if (citizenToken) {
        // Account ownership is optional for public intake. A stale or malformed
        // citizen cookie must never prevent a guest from submitting a report.
        if (!/^[A-Za-z0-9_-]{43}$/.test(citizenToken)) {
          clearCookie(res);
        } else {
          const account = await sql`SELECT a.id FROM public.citizen_sessions s
            JOIN public.citizen_accounts a ON a.id=s.citizen_id
            WHERE s.session_hash=${hashSecret(citizenToken)}
              AND s.revoked_at IS NULL AND s.expires_at>now() AND a.status='active' LIMIT 1`;
          if (!account.length) clearCookie(res);
          else citizenId = account[0].id;
        }
      }
      // Every attempt consumes a rate-limit slot, including replays, so a
      // retried request can never be used to bypass the submission limit.
      const limit = await consumeSubmissionSlotImpl(sql, req, env);
      if (!limit.allowed) {
        const retrySeconds = Math.max(1, Math.ceil((limit.resetAt.getTime() - Date.now()) / 1000));
        res.setHeader("Retry-After", String(retrySeconds));
        return res.status(429).json({ error: "Submission limit reached. Please try again later.", code: "rate_limited" });
      }

      const reference = "JS-" + crypto.randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase();
      // Issue a bearer capability only when the separate upload gate and all
      // server-side gateway credentials are configured. Never persist plaintext.
      const uploadCredential = isEvidenceUploadEnabledImpl(env)
        ? createUploadCapabilityImpl()
        : null;
      const rows = await sql`
        WITH inserted AS (
          INSERT INTO public.reports
            (reference_code, category, title, description, location_text, division, district, upazila_area, incident_date,
             submitter_name, contact_email, contact_phone, is_anonymous,
             consent_to_contact, publication_consent, submission_key, citizen_id)
          VALUES
            (${reference}, ${category}, ${title}, ${description}, ${location}, ${division}, ${district}, ${upazilaArea}, ${incidentDate},
             ${contactConsent ? name : null}, ${contactConsent ? email : null}, ${contactConsent ? phone : null},
             ${anonymous}, ${contactConsent}, ${publicationConsent}, ${submissionKey}, ${citizenId})
          ON CONFLICT (submission_key) WHERE submission_key IS NOT NULL DO NOTHING
          RETURNING id, reference_code, submitted_at
        ),
        event_inserted AS (
          INSERT INTO public.report_events (report_id, actor_id, event_type, to_status)
          SELECT id, 'system', 'report_received', 'received' FROM inserted
          RETURNING report_id
        ),
        upload_session_inserted AS (
          INSERT INTO public.report_upload_sessions
            (report_id, token_hash, expires_at, max_uploads)
          SELECT id, ${uploadCredential ? uploadCredential.tokenHash : null},
            now() + interval '15 minutes', 3
          FROM inserted
          WHERE ${Boolean(uploadCredential)}
          RETURNING expires_at, max_uploads
        )
        SELECT inserted.reference_code, inserted.submitted_at,
          upload_session_inserted.expires_at AS upload_expires_at,
          upload_session_inserted.max_uploads AS upload_max_uploads
        FROM inserted
        INNER JOIN event_inserted ON event_inserted.report_id = inserted.id
        LEFT JOIN upload_session_inserted ON true
      `;

      if (!rows.length) {
        // The submission key already exists: this is a retry of a report that
        // was committed earlier. Return the original receipt, never a second
        // report and never a fresh upload capability.
        const existing = submissionKey ? await sql`
          SELECT reference_code, submitted_at FROM public.reports
          WHERE submission_key = ${submissionKey} LIMIT 1
        ` : [];
        if (!existing.length) throw new Error("Report and audit event were not committed together");
        return res.status(200).json({
          accepted: true,
          replayed: true,
          referenceCode: existing[0].reference_code,
          receivedAt: existing[0].submitted_at
        });
      }

      const response = {
        accepted: true,
        referenceCode: rows[0].reference_code,
        receivedAt: rows[0].submitted_at
      };
      // The raw token is returned once, and only if its hash-backed session was
      // created in the same database statement as the report and audit event.
      if (uploadCredential && rows[0].upload_expires_at) {
        response.uploadCapability = {
          token: uploadCredential.token,
          expiresAt: rows[0].upload_expires_at,
          maxUploads: Number(rows[0].upload_max_uploads)
        };
      }
      return res.status(201).json(response);
    } catch (error) {
      // Log only the database error code; never the body, token or address.
      logger.error("Report submission failed:", error?.code || "unknown error");
      return res.status(503).json({ error: "Submission could not be saved. Please try again later.", code: "unavailable" });
    }
  };
}

module.exports = createReportHandler();
module.exports.createReportHandler = createReportHandler;
module.exports.PUBLIC_ORIGIN = PUBLIC_ORIGIN;
