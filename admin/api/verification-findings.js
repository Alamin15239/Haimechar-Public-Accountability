"use strict";

const { neon } = require("@neondatabase/serverless");
const { requireAdmin, config } = require("./_lib/auth");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (!config()) return res.status(503).json({ error: "Administrator access is not configured" });
  if (!requireAdmin(req, res)) return;

  const reportId = String(req.query?.reportId || "");
  if (!UUID.test(reportId)) return res.status(400).json({ error: "A valid report reference is required" });
  try {
    const sql = neon(process.env.ADMIN_DATABASE_URL);
    const runs = await sql`
      SELECT id,status,engine_version,requested_by,started_at,completed_at,summary,created_at
      FROM public.report_verification_runs
      WHERE report_id=${reportId}
      ORDER BY created_at DESC LIMIT 10
    `;
    const findings = runs.length ? await sql`
      SELECT id,run_id,evidence_id,finding_type,severity,confidence,title,details,
        source_label,source_url,related_report_id,reviewed_at,reviewer_outcome,created_at
      FROM public.report_verification_findings
      WHERE report_id=${reportId}
      ORDER BY created_at DESC LIMIT 100
    ` : [];
    return res.status(200).json({ runs, findings });
  } catch (error) {
    console.error("Admin verification findings query failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "Verification results are temporarily unavailable" });
  }
};
