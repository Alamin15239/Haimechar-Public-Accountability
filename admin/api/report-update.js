"use strict";

const neon = (connectionString) => require("@neondatabase/serverless").neon(connectionString);
const { requireAdmin, config, originAllowed } = require("./_lib/auth");

const statuses = new Set(["received", "under_review", "verification", "referred", "resolved", "rejected"]);
const verifications = new Set(["unverified", "in_progress", "verified", "not_verified"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SUMMARY_MIN = 20;
const SUMMARY_MAX = 2000;

// Saving a review never publishes anything by itself. Publication additionally
// requires an explicit `approvePublication: true` in the same request, and even
// then only happens when consent, verification, a neutral summary and a
// publishable status are all present. Withdrawing the approval unpublishes.
function createReportUpdateHandler(dependencies = {}) {
  const neonImpl = dependencies.neon || neon;
  const env = dependencies.env || process.env;
  const configImpl = dependencies.config || config;
  const requireAdminImpl = dependencies.requireAdmin || requireAdmin;
  const originAllowedImpl = dependencies.originAllowed || originAllowed;
  const logger = dependencies.logger || console;

  return async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ error: "Method not allowed" }); }
    if (!configImpl(env)) return res.status(503).json({ error: "Administrator access is not configured" });
    const actor = await requireAdminImpl(req, res, env); if (!actor) return;
    if (!originAllowedImpl(req, env)) return res.status(403).json({ error: "Origin not allowed" });

    const b = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
    const id = String(b.id || "");
    const status = String(b.status || "");
    const verification = String(b.verificationStatus || "");
    const summary = typeof b.publicSummary === "string" ? b.publicSummary.trim().slice(0, SUMMARY_MAX) : "";
    const reviewNote = typeof b.reviewNote === "string" ? b.reviewNote.trim().slice(0, SUMMARY_MAX) : "";
    const approvePublication = b.approvePublication === true;
    const consentConfirmed = b.publicationChecks === true;

    if (!UUID.test(id) || !statuses.has(status) || !verifications.has(verification)) {
      return res.status(400).json({ error: "Invalid review data" });
    }
    if (approvePublication && !consentConfirmed) {
      return res.status(400).json({ error: "Confirm that verification, privacy review and right-of-reply handling are complete before approving publication" });
    }
    try {
      const sql = neonImpl(env.ADMIN_DATABASE_URL);
      const result = await sql`
       WITH previous AS (
        SELECT id,status,publication_consent FROM public.reports WHERE id=${id} FOR UPDATE
       ), changed AS (
        UPDATE public.reports r SET
         status=${status}, verification_status=${verification},
         public_summary=${summary||null},
         public_approved_at=CASE WHEN ${approvePublication} AND previous.publication_consent=true AND ${verification}='verified' AND char_length(${summary})>=${SUMMARY_MIN} AND ${status} IN ('under_review','verification','referred','resolved') THEN now() ELSE NULL END,
         updated_at=now()
        FROM previous WHERE r.id=previous.id
        RETURNING r.id,r.status,r.public_approved_at,r.citizen_id,r.reference_code
       ), event_inserted AS (
       INSERT INTO public.report_events(report_id,actor_id,event_type,from_status,to_status,note)
       SELECT changed.id,${actor.email},'admin_review',previous.status,changed.status,
        CASE WHEN changed.public_approved_at IS NOT NULL THEN 'Explicitly approved for public display after verification, privacy review and right-of-reply handling. ' || ${reviewNote}
             WHEN ${approvePublication} THEN 'Publication approval requested but the publication conditions were not met; nothing was published. ' || ${reviewNote}
             ELSE 'Review update; not approved for public display. ' || ${reviewNote} END
       FROM changed JOIN previous ON previous.id=changed.id
       RETURNING report_id
      ), notification_inserted AS (
       INSERT INTO public.citizen_notifications(citizen_id,report_id,event_type,message,email_status)
       SELECT changed.citizen_id,changed.id,'report_status_changed',
        'Your report ' || changed.reference_code || ' status is now ' || changed.status || '.',
        CASE WHEN account.email_verified_at IS NOT NULL THEN 'queued' ELSE 'skipped' END
       FROM changed JOIN previous ON previous.id=changed.id
       JOIN public.citizen_accounts account ON account.id=changed.citizen_id
       WHERE changed.citizen_id IS NOT NULL AND previous.status IS DISTINCT FROM changed.status
       RETURNING id,citizen_id,report_id
      ), email_outbox_inserted AS (
       INSERT INTO public.email_outbox
        (recipient,message_type,subject,text_body,idempotency_key)
       SELECT account.email,'report_status',
        'Haimchar report status update',
        'The status of your Haimchar report ' || report.reference_code || ' is now ' || report.status || '. Sign in to your citizen account to view the update.',
        'citizen-report-status:' || notification_inserted.id::text
       FROM notification_inserted
       JOIN public.citizen_accounts account ON account.id=notification_inserted.citizen_id
       JOIN public.reports report ON report.id=notification_inserted.report_id
       WHERE account.email_verified_at IS NOT NULL
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING id
      )
      SELECT report_id FROM event_inserted`;
      if (!result.length) return res.status(404).json({ error: "Case not found" });
      const approved = await sql`SELECT public_approved_at IS NOT NULL AS approved FROM public.reports WHERE id=${id}`;
      return res.status(200).json({ saved: true, publicApproved: Boolean(approved[0]?.approved) });
    } catch (e) {
      logger.error("Admin update failed:", e?.code || "unknown error");
      return res.status(503).json({ error: "Review update could not be saved" });
    }
  };
}

module.exports = createReportUpdateHandler();
module.exports.createReportUpdateHandler = createReportUpdateHandler;
module.exports.SUMMARY_MIN = SUMMARY_MIN;
