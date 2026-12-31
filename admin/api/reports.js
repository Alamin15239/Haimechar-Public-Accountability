"use strict";
const { neon } = require("@neondatabase/serverless");
const { requireAdmin, config } = require("./_lib/auth");

module.exports = async function reports(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (!config()) return res.status(503).json({ error: "Administrator access is not configured" });
  if (!await requireAdmin(req, res)) return;

  try {
    const sql = neon(process.env.ADMIN_DATABASE_URL);
    const id = String(req.query?.id || "");
    if (id) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
        return res.status(400).json({ error: "Invalid case reference" });
      }
      const evidence = await sql`SELECT id,original_filename,content_type,size_bytes,uploaded_at,scanned_at,scan_status
        FROM public.evidence_files WHERE report_id=${id} ORDER BY uploaded_at DESC LIMIT 50`;
      const events = await sql`SELECT event_type,actor_id,from_status,to_status,note,created_at
        FROM public.report_events WHERE report_id=${id} ORDER BY created_at DESC LIMIT 50`;
      return res.status(200).json({ evidence, events });
    }

    const reports = await sql`SELECT r.id,r.reference_code,r.category,r.title,r.description,r.location_text,r.division,r.district,r.upazila_area,
      r.incident_date,r.submitter_name,r.contact_email,r.contact_phone,r.is_anonymous,r.consent_to_contact,
      r.publication_consent,r.status,r.verification_status,r.public_summary,r.public_approved_at,r.submitted_at,r.updated_at,
      (SELECT count(*)::int FROM public.evidence_files e WHERE e.report_id=r.id) AS evidence_count,
      (SELECT count(*)::int FROM public.report_verification_findings f
        WHERE f.report_id=r.id AND f.reviewer_outcome IS NULL
        AND f.run_id=(SELECT id FROM public.report_verification_runs v
          WHERE v.report_id=r.id ORDER BY v.created_at DESC,v.id DESC LIMIT 1)) AS open_findings
      FROM public.reports r ORDER BY r.submitted_at DESC LIMIT 100`;
    const stats = await sql`SELECT count(*)::int AS total,
      count(*) FILTER(WHERE status='received')::int AS received,
      count(*) FILTER(WHERE status IN ('under_review','verification'))::int AS reviewing,
      count(*) FILTER(WHERE verification_status='verified')::int AS verified
      FROM public.reports`;
    return res.status(200).json({ reports, stats: stats[0] });
  } catch (error) {
    console.error("Admin report query failed", error?.code || "database error");
    return res.status(503).json({ error: "Private queue is temporarily unavailable" });
  }
};
