"use strict";

const crypto = require("crypto");
const neon = (connectionString) => require("@neondatabase/serverless").neon(connectionString);
const { requireAdmin, config, originAllowed } = require("./_lib/auth");
const { deleteEvidenceObjects, validateGatewayUrl, parseEvidenceStorageKey } = require("./_lib/evidence-object-deletion");

const statuses = new Set(["received", "under_review", "verification", "referred", "resolved", "rejected"]);
const verifications = new Set(["unverified", "in_progress", "verified", "not_verified"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SUMMARY_MIN = 20;
const SUMMARY_MAX = 2000;
const PUBLISHABLE_STATUSES = new Set(["under_review", "verification", "referred", "resolved"]);

// Plain-language list of the publication conditions that are not met, so the
// admin UI can tell the reviewer exactly what is still needed instead of only
// saying nothing was published. Feedback only: the publication decision itself
// stays in the SQL CASE below. `consent` may be undefined when it is not known
// yet (before the database read); unknown consent is not listed.
function publicationUnmet({ consent, verification, summary, status, checksConfirmed = true }) {
  const unmet = [];
  if (!checksConfirmed) unmet.push("Confirm that verification, privacy review and right-of-reply handling are complete.");
  if (consent === false) unmet.push("The reporter did not consent to publication.");
  if (verification !== "verified") unmet.push(`Verification status is not “verified” (currently “${verification}”).`);
  if (summary.length < SUMMARY_MIN) unmet.push(`Public summary is missing or shorter than ${SUMMARY_MIN} characters (currently ${summary.length} characters).`);
  if (!PUBLISHABLE_STATUSES.has(status)) unmet.push(`Case status “${status}” cannot be published; use under_review, verification, referred or resolved.`);
  return unmet;
}

// Saving a review never publishes anything by itself. Publication additionally
// requires an explicit `approvePublication: true` in the same request, and even
// then only happens when consent, verification, a neutral summary and a
// publishable status are all present. A plain save no longer unpublishes an
// already-published case (that footgun is gone); use action "unpublish".
// Simple-admin actions on this same route (12-function limit):
//   action "approve"   attestation + summary -> verified + publishable status
//                      + approval in one save, all gates still enforced in SQL
//   action "delete"    confirmReference must match; evidence objects are
//                      deleted from private storage first, then the report
//                      via public.delete_admin_report (migration 015)
//   action "unpublish" withdraw public display only
function createReportUpdateHandler(dependencies = {}) {
  const neonImpl = dependencies.neon || neon;
  const env = dependencies.env || process.env;
  const configImpl = dependencies.config || config;
  const requireAdminImpl = dependencies.requireAdmin || requireAdmin;
  const originAllowedImpl = dependencies.originAllowed || originAllowed;
  const logger = dependencies.logger || console;
  const deleteEvidenceObjectsImpl = dependencies.deleteEvidenceObjects || deleteEvidenceObjects;

  async function deleteReport(sql, b, id, actor, res) {
    const owned = await sql`SELECT id, reference_code FROM public.reports WHERE id = ${id} LIMIT 1`;
    if (!owned.length) return res.status(404).json({ error: "Case not found" });
    if (String(b.confirmReference || "").trim() !== owned[0].reference_code) {
      return res.status(400).json({ error: "Type the case reference exactly to confirm deletion. Nothing was deleted." });
    }
    const gatewayUrl = env.R2_UPLOAD_GATEWAY_URL, gatewaySecret = env.R2_UPLOAD_GATEWAY_SECRET;
    let claimed = [];
    try {
      const evidence = await sql`UPDATE public.evidence_files
        SET scan_claim_token = ${crypto.randomUUID()}, scan_claimed_at = now()
        WHERE report_id = ${id}
          AND (scan_claimed_at IS NULL OR scan_claimed_at < now() - interval '5 minutes')
        RETURNING id, storage_key, scan_claim_token`;
      const total = await sql`SELECT count(*)::int AS count FROM public.evidence_files WHERE report_id = ${id}`;
      if (evidence.length !== Number(total[0]?.count || 0)) {
        claimed = evidence;
        throw Object.assign(new Error("busy"), { statusCode: 409,
          publicMessage: "Evidence is currently being scanned or processed. Try again shortly; nothing was deleted." });
      }
      claimed = evidence;
      if (evidence.length && (!validateGatewayUrl(gatewayUrl)
          || typeof gatewaySecret !== "string" || gatewaySecret.length < 32)) {
        throw Object.assign(new Error("unconfigured"), { statusCode: 503,
          publicMessage: "Secure evidence deletion is not configured. Nothing was deleted." });
      }
      for (const item of evidence) {
        if (!parseEvidenceStorageKey(item.storage_key)) {
          throw new Error("Evidence storage key is not a valid private object key");
        }
        await deleteEvidenceObjectsImpl({ gatewayUrl, gatewaySecret, storageKey: item.storage_key });
      }
      if (typeof env.ADMIN_SESSION_SECRET !== "string" || env.ADMIN_SESSION_SECRET.length < 32) {
        throw new Error("Deletion audit secret is not configured");
      }
      const auditHash = (value) => crypto.createHmac("sha256", env.ADMIN_SESSION_SECRET)
        .update(String(value)).digest("hex");
      const removed = await sql`SELECT public.delete_admin_report(
        ${id}, ${auditHash(actor.email)}, ${auditHash(owned[0].reference_code)},
        ${evidence.length * 2}) AS deleted`;
      if (!removed[0]?.deleted) throw new Error("Report deletion was not committed");
      claimed = [];
      return res.status(200).json({ deleted: true,
        evidenceObjectsDeleted: evidence.length * 2,
        message: "Case " + owned[0].reference_code + " and its evidence were permanently deleted." });
    } catch (error) {
      for (const item of claimed) {
        try {
          await sql`UPDATE public.evidence_files
            SET scan_claim_token = NULL, scan_claimed_at = NULL
            WHERE id = ${item.id} AND scan_claim_token = ${item.scan_claim_token}`;
        } catch { /* claim expires on its own */ }
      }
      if (error.statusCode) return res.status(error.statusCode).json({ error: error.publicMessage });
      throw error;
    }
  }

  return async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ error: "Method not allowed" }); }
    if (!configImpl(env)) return res.status(503).json({ error: "Administrator access is not configured" });
    const actor = await requireAdminImpl(req, res, env); if (!actor) return;
    if (!originAllowedImpl(req, env)) return res.status(403).json({ error: "Origin not allowed" });

    const b = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
    const id = String(b.id || "");
    let status = String(b.status || "");
    let verification = String(b.verificationStatus || "");
    const summary = typeof b.publicSummary === "string" ? b.publicSummary.trim().slice(0, SUMMARY_MAX) : "";
    const reviewNote = typeof b.reviewNote === "string" ? b.reviewNote.trim().slice(0, SUMMARY_MAX) : "";
    let approvePublication = b.approvePublication === true;
    let consentConfirmed = b.publicationChecks === true;
    const action = String(b.action || "");

    if (action === "delete" || action === "unpublish") {
      if (!UUID.test(id)) return res.status(400).json({ error: "Invalid review data" });
      try {
        const sql = neonImpl(env.ADMIN_DATABASE_URL);
        if (action === "unpublish") {
          const rows = await sql`
            WITH previous AS (
              SELECT id, status, public_approved_at FROM public.reports WHERE id = ${id} FOR UPDATE
            ), changed AS (
              UPDATE public.reports r SET public_approved_at = NULL, updated_at = now()
              FROM previous WHERE r.id = previous.id
              RETURNING r.id
            ), event_inserted AS (
              INSERT INTO public.report_events(report_id, actor_id, event_type, from_status, to_status, note)
              SELECT changed.id, ${actor.email}, 'admin_review', previous.status, previous.status,
                'Withdrawn from public display by administrator.'
              FROM changed JOIN previous ON previous.id = changed.id
              RETURNING report_id
            )
            SELECT report_id FROM event_inserted`;
          if (!rows.length) return res.status(404).json({ error: "Case not found" });
          return res.status(200).json({ saved: true, publicApproved: false,
            message: "Withdrawn from public display. The case itself was not changed." });
        }
        return await deleteReport(sql, b, id, actor, res);
      } catch (e) {
        logger.error("Admin action failed:", e?.code || "no-code", String(e?.message || "unknown error").slice(0, 200));
        return res.status(503).json({ error: "The action could not be completed. Nothing was deleted." });
      }
    }

    if (action === "approve") {
      if (!UUID.test(id)) return res.status(400).json({ error: "Invalid review data" });
      if (b.attestation !== true) {
        return res.status(400).json({
          error: "Confirm that verification, privacy review and right-of-reply handling are complete before approving publication",
          publicationUnmet: publicationUnmet({ verification: "verified", summary, status: "under_review", checksConfirmed: false })
        });
      }
      if (summary.length < SUMMARY_MIN) {
        return res.status(400).json({
          error: "A public summary of at least " + SUMMARY_MIN + " characters is required to publish.",
          publicationUnmet: publicationUnmet({ verification: "verified", summary, status: "under_review" })
        });
      }
      try {
        const sql = neonImpl(env.ADMIN_DATABASE_URL);
        const current = await sql`SELECT status, publication_consent, public_approved_at
          FROM public.reports WHERE id = ${id} LIMIT 1`;
        if (!current.length) return res.status(404).json({ error: "Case not found" });
        if (current[0].publication_consent !== true) {
          return res.status(400).json({
            error: "The reporter did not consent to publication, so this case cannot be published.",
            publicationUnmet: ["The reporter did not consent to publication."]
          });
        }
        status = PUBLISHABLE_STATUSES.has(current[0].status) ? current[0].status : "under_review";
        verification = "verified";
        approvePublication = true;
        consentConfirmed = true;
      } catch (e) {
        logger.error("Admin approve failed:", e?.code || "unknown error");
        return res.status(503).json({ error: "Approval could not be saved. Nothing was published." });
      }
    } else if (action) {
      return res.status(400).json({ error: "Unknown action" });
    }

    if (!UUID.test(id) || !statuses.has(status) || !verifications.has(verification)) {
      return res.status(400).json({ error: "Invalid review data" });
    }
    if (approvePublication && !consentConfirmed) {
      const unmet = publicationUnmet({ verification, summary, status, checksConfirmed: false });
      return res.status(400).json({
        error: "Confirm that verification, privacy review and right-of-reply handling are complete before approving publication",
        publicationUnmet: unmet,
        message: `Nothing was saved or published. Still needed: ${unmet.join(" ")}`
      });
    }
    try {
      const sql = neonImpl(env.ADMIN_DATABASE_URL);
      const result = await sql`
       WITH previous AS (
        SELECT id,status,publication_consent,public_approved_at FROM public.reports WHERE id=${id} FOR UPDATE
       ), changed AS (
        UPDATE public.reports r SET
         status=${status}, verification_status=${verification},
         public_summary=${summary||null},
         public_approved_at=CASE WHEN ${approvePublication} AND previous.publication_consent=true AND ${verification}='verified' AND char_length(${summary})>=${SUMMARY_MIN} AND ${status} IN ('under_review','verification','referred','resolved') THEN now()
          WHEN previous.public_approved_at IS NOT NULL AND previous.publication_consent=true AND ${verification}='verified' AND char_length(${summary})>=${SUMMARY_MIN} AND ${status} IN ('under_review','verification','referred','resolved') THEN previous.public_approved_at
          ELSE NULL END,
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
        'Jonosartho report status update',
        'The status of your Jonosartho report ' || report.reference_code || ' is now ' || report.status || '. Sign in to your citizen account to view the update.',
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
      const approved = await sql`SELECT public_approved_at IS NOT NULL AS approved, publication_consent FROM public.reports WHERE id=${id}`;
      const publicApproved = Boolean(approved[0]?.approved);
      const unmet = approvePublication && !publicApproved
        ? publicationUnmet({ consent: approved[0]?.publication_consent === true, verification, summary, status })
        : [];
      const message = publicApproved
        ? "Saved. Explicitly approved for public display."
        : unmet.length
          ? `Saved, but nothing was published. Still needed: ${unmet.join(" ")}`
          : "Saved. Nothing was published.";
      return res.status(200).json({ saved: true, publicApproved, publicationUnmet: unmet, message });
    } catch (e) {
      logger.error("Admin update failed:", e?.code || "unknown error");
      return res.status(503).json({ error: "Review update could not be saved" });
    }
  };
}

module.exports = createReportUpdateHandler();
module.exports.createReportUpdateHandler = createReportUpdateHandler;
module.exports.SUMMARY_MIN = SUMMARY_MIN;
module.exports.publicationUnmet = publicationUnmet;
