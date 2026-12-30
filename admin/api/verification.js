"use strict";

const neon = (connectionString) => require("@neondatabase/serverless").neon(connectionString);
const { requireAdmin: requireAdminImpl, config: configImpl, originAllowed: originAllowedImpl } = require("./_lib/auth");
const { buildDeterministicFindings } = require("./_lib/verification-engine");
const { prepareEvidenceFindingRows } = require("./_lib/evidence-persistence-preparation");

// Human dispositions for an automated finding. These record a reviewer's
// decision about the *finding*, never a verdict on the report itself.
const REVIEW_OUTCOMES = new Set(["confirmed", "dismissed", "needs_more_evidence"]);
const REVIEW_NOTE_MAX = 500;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function headers(res) {
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
}

async function runVerification(req, res, actor, deps) {
  const originAllowed = deps.originAllowed;
  if (!originAllowed(req)) return res.status(403).json({ error: "Origin not allowed" });
  const reportId = String(req.body?.reportId || "");
  if (!UUID.test(reportId)) return res.status(400).json({ error: "A valid report reference is required" });

  let sql;
  let runId;
  let findingsInserted = 0;
  try {
    sql = deps.neon(deps.env.ADMIN_DATABASE_URL);
    const reports = await sql`
      SELECT id,title,description,location_text,incident_date,submitted_at
      FROM public.reports WHERE id=${reportId} LIMIT 1
    `;
    if (!reports.length) return res.status(404).json({ error: "Report not found" });

    const evidence = await sql`
      SELECT id AS evidence_id,report_id,sha256_hex,scan_status
      FROM public.evidence_files WHERE report_id=${reportId}
      ORDER BY uploaded_at DESC, id DESC LIMIT 50
    `;
    const duplicateEvidence = await sql`
      WITH current_evidence AS (
        SELECT id, sha256_hex, uploaded_at
        FROM public.evidence_files
        WHERE report_id=${reportId}
        ORDER BY uploaded_at DESC, id DESC LIMIT 50
      )
      SELECT current.id AS evidence_id, other.report_id AS related_report_id
      FROM current_evidence current
      JOIN public.evidence_files other
        ON current.sha256_hex IS NOT NULL
       AND other.sha256_hex=current.sha256_hex
       AND other.id<>current.id
       AND other.report_id<>${reportId}
      ORDER BY current.uploaded_at DESC, current.id DESC, other.id DESC
      LIMIT 100
    `;
    const similarReports = await sql`
      SELECT id,title,description FROM public.reports
      WHERE id<>${reportId}
        AND (lower(trim(title))=lower(trim(${reports[0].title}))
          OR lower(trim(description))=lower(trim(${reports[0].description})))
      ORDER BY submitted_at DESC, id DESC LIMIT 20
    `;

    const findings = buildDeterministicFindings({
      report: reports[0], evidence, duplicateEvidence, similarReports
    });
    // Recover abandoned runs after 15 minutes. The migration's partial unique
    // index below guarantees that only one active run can exist per report.
    // Audit recovery in the same statement so a failed audit write rolls back it.
    await sql`
      WITH stale_runs AS (
        UPDATE public.report_verification_runs
        SET status='failed', completed_at=now(),
            summary='Previous verification run exceeded the 15-minute execution window and was closed for recovery.'
        WHERE report_id=${reportId} AND status='running'
          AND started_at < now() - interval '15 minutes'
        RETURNING id
      )
      INSERT INTO public.report_events(report_id,actor_id,event_type,note)
      SELECT ${reportId},${actor.email},'ai_verification_stale_run_recovered',
        'Closed abandoned verification run ' || id::text || ' after the 15-minute execution window.'
      FROM stale_runs
    `;

    const runRows = await sql`
      INSERT INTO public.report_verification_runs
        (report_id,status,engine_version,requested_by,started_at)
      VALUES (${reportId},'running','rules-v1',${actor.email},now())
      RETURNING id
    `;
    runId = runRows[0].id;

    const allowedRelatedReportIds = [...new Set([
      ...duplicateEvidence.map(item => item.related_report_id),
      ...similarReports.map(item => item.id)
    ])];
    const prepared = prepareEvidenceFindingRows({
      runId,
      trustedRunId: runId,
      trustedReportId: reports[0].id,
      allowedEvidenceIds: evidence.map(item => item.evidence_id),
      allowedRelatedReportIds,
      batch: {
        report_id: reports[0].id,
        reviewOnly: true,
        findingCount: findings.length,
        findings: findings.map(finding => ({ ...finding, report_id: reports[0].id }))
      }
    });

    for (const finding of prepared.rows) {
      await sql`
        INSERT INTO public.report_verification_findings
          (run_id,report_id,evidence_id,finding_type,severity,confidence,title,details,
           source_label,source_url,related_report_id)
        VALUES (
          ${finding.run_id},${finding.report_id},${finding.evidence_id},${finding.finding_type},
          ${finding.severity},${finding.confidence},${finding.title},${finding.details},
          ${finding.source_label},${finding.source_url},${finding.related_report_id}
        )
      `;
      findingsInserted += 1;
    }

    // Write the audit event before marking the run complete. If it fails, the
    // catch path can still mark this run failed instead of leaving a false success.
    await sql`
      INSERT INTO public.report_events(report_id,actor_id,event_type,note)
      VALUES (${reportId},${actor.email},'ai_verification_run',
        ${"Deterministic verification processing reached finalization. Findings: " + findings.length + ". See the private run record for final status; human review required."})
    `;
    const completedRows = await sql`
      UPDATE public.report_verification_runs
      SET status='completed',completed_at=now(),
          summary=${findings.length + " review finding(s); no automated truth determination was made."}
      WHERE id=${runId} AND status='running'
      RETURNING id
    `;
    if (!completedRows.length) throw new Error("Verification run could not be finalized");
    return res.status(200).json({
      completed: true, runId, findingsCount: findings.length,
      decision: "human_review_required"
    });
  } catch (error) {
    if (sql && runId) {
      try {
        await sql`
          UPDATE public.report_verification_runs
          SET status=${findingsInserted > 0 ? "partial" : "failed"},completed_at=now(),
              summary=${findingsInserted > 0
                ? "Verification processing stopped after " + findingsInserted + " finding(s); partial results require administrator review."
                : "Verification processing failed before findings were saved; administrator review is required."}
          WHERE id=${runId} AND status='running'
        `;
      } catch (statusError) {
        console.error("Could not mark verification run failed:", statusError?.message || "unknown error");
      }
    }
    if (error?.code === "23505") {
      return res.status(409).json({ error: "A verification run is already active for this report. Refresh the results before trying again." });
    }
    console.error("Admin verification run failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "Verification could not be completed; no report decision was changed." });
  }
}

async function reviewFinding(req, res, actor, deps) {
  const originAllowed = deps.originAllowed;
  if (!originAllowed(req)) return res.status(403).json({ error: "Origin not allowed" });
  // Strict string checks: arrays or objects must never coerce into a valid value.
  const findingId = typeof req.body.findingId === "string" ? req.body.findingId.trim() : "";
  const outcome = typeof req.body.outcome === "string" ? req.body.outcome.trim() : "";
  const note = typeof req.body?.note === "string" ? req.body.note.trim().slice(0, REVIEW_NOTE_MAX) : "";
  if (!UUID.test(findingId) || !REVIEW_OUTCOMES.has(outcome)) {
    return res.status(400).json({ error: "A valid finding reference and review outcome are required" });
  }
  try {
    const sql = deps.neon(deps.env.ADMIN_DATABASE_URL);
    // The disposition and its audit event commit together: an audit failure
    // leaves the finding unreviewed rather than silently marked.
    const rows = await sql`
      WITH reviewed AS (
        UPDATE public.report_verification_findings
        SET reviewer_outcome=${outcome}, reviewed_at=now(), reviewed_by=${actor.email}
        WHERE id=${findingId}
        RETURNING id, report_id, finding_type
      )
      INSERT INTO public.report_events(report_id,actor_id,event_type,note)
      SELECT report_id, ${actor.email}, 'ai_verification_finding_reviewed',
        'Human review of automated suggestion (' || finding_type || '): ' || ${outcome}
          || CASE WHEN char_length(${note}) > 0 THEN '. Reviewer note: ' || ${note} ELSE '' END
      FROM reviewed
      RETURNING report_id
    `;
    if (!rows.length) return res.status(404).json({ error: "Finding not found" });
    return res.status(200).json({ reviewed: true, findingId, outcome });
  } catch (error) {
    console.error("Admin finding review failed:", error?.code || "unknown error");
    return res.status(503).json({ error: "The review outcome could not be saved" });
  }
}

async function readFindings(req, res, deps) {
  const reportId = String(req.query?.reportId || "");
  if (!UUID.test(reportId)) return res.status(400).json({ error: "A valid report reference is required" });
  try {
    const sql = deps.neon(deps.env.ADMIN_DATABASE_URL);
    const runs = await sql`
      SELECT id,status,engine_version,requested_by,started_at,completed_at,summary,created_at
      FROM public.report_verification_runs
      WHERE report_id=${reportId}
      ORDER BY created_at DESC, id DESC LIMIT 10
    `;
    // The admin UI displays the newest run's status beside its findings. Scope
    // findings to that run so older results cannot be mistaken for current ones.
    const findings = runs.length ? await sql`
      SELECT id,run_id,evidence_id,finding_type,severity,confidence,title,details,
        source_label,source_url,related_report_id,reviewed_at,reviewer_outcome,created_at
      FROM public.report_verification_findings
      WHERE report_id=${reportId}
        AND run_id=(
          SELECT id FROM public.report_verification_runs
          WHERE report_id=${reportId}
          ORDER BY created_at DESC, id DESC LIMIT 1
        )
      ORDER BY created_at DESC, id DESC LIMIT 150
    ` : [];
    return res.status(200).json({ runs, findings });
  } catch (error) {
    console.error("Admin verification findings query failed:", error?.message || "unknown error");
    return res.status(503).json({ error: "Verification results are temporarily unavailable" });
  }
}

function createVerificationHandler(dependencies = {}) {
  const deps = {
    env: dependencies.env || process.env,
    neon: dependencies.neon || neon,
    config: dependencies.config || configImpl,
    requireAdmin: dependencies.requireAdmin || requireAdminImpl,
    originAllowed: dependencies.originAllowed || originAllowedImpl
  };

  const config = () => deps.config(deps.env);
  const requireAdmin = (req, res) => deps.requireAdmin(req, res, deps.env);

  return async function handler(req, res) {
  headers(res);
  if (!["GET", "POST"].includes(req.method)) {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (!config()) return res.status(503).json({ error: "Administrator access is not configured" });
  const actor = await requireAdmin(req, res);
  if (!actor) return;
  if (req.method === "POST") {
    // A POST that names a finding records a human disposition; any other POST
    // starts a new deterministic verification run.
    return req.body?.findingId !== undefined ? reviewFinding(req, res, actor, deps) : runVerification(req, res, actor, deps);
  }
  return readFindings(req, res, deps);
  };
}

module.exports = createVerificationHandler();
module.exports.createVerificationHandler = createVerificationHandler;
module.exports.REVIEW_OUTCOMES = REVIEW_OUTCOMES;
