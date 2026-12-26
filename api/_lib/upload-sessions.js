const { createUploadCapability, hashUploadCapability } = require("./upload-capability");

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DEFAULT_TTL_SECONDS = 15 * 60;
const MAX_TTL_SECONDS = 60 * 60;
const MAX_UPLOADS = 3;

function validateReportId(reportId) {
  if (typeof reportId !== "string" || !UUID_PATTERN.test(reportId)) {
    throw new TypeError("Invalid report identifier");
  }
}

function validateTtl(ttlSeconds) {
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 60 || ttlSeconds > MAX_TTL_SECONDS) {
    throw new RangeError("Upload capability lifetime must be between 60 and 3600 seconds");
  }
}

async function createReportUploadSession(sql, reportId, options = {}) {
  if (typeof sql !== "function") throw new TypeError("Database client is required");
  validateReportId(reportId);
  const ttlSeconds = options.ttlSeconds === undefined ? DEFAULT_TTL_SECONDS : options.ttlSeconds;
  validateTtl(ttlSeconds);
  const { token, tokenHash } = createUploadCapability();
  const rows = await sql`
    INSERT INTO public.report_upload_sessions
      (report_id, token_hash, expires_at, max_uploads)
    VALUES
      (${reportId}, ${tokenHash}, now() + (${ttlSeconds} * interval '1 second'), ${MAX_UPLOADS})
    RETURNING id, report_id, expires_at, max_uploads
  `;
  if (!rows || rows.length !== 1) throw new Error("Upload session could not be created");
  // The bearer token is returned exactly once. Only its SHA-256 hash is stored.
  return { token, session: rows[0] };
}

async function reserveUploadSlot(sql, token) {
  if (typeof sql !== "function") throw new TypeError("Database client is required");
  const tokenHash = hashUploadCapability(token);
  const rows = await sql`
    UPDATE public.report_upload_sessions
    SET uploaded_count = uploaded_count + 1
    WHERE token_hash = ${tokenHash}
      AND revoked_at IS NULL
      AND expires_at > now()
      AND uploaded_count < max_uploads
    RETURNING id, report_id, uploaded_count, max_uploads, expires_at
  `;
  return rows && rows.length === 1 ? rows[0] : null;
}

async function releaseUploadSlot(sql, sessionId) {
  if (typeof sql !== "function") throw new TypeError("Database client is required");
  if (typeof sessionId !== "string" || !UUID_PATTERN.test(sessionId)) {
    throw new TypeError("Invalid upload session identifier");
  }
  const rows = await sql`
    UPDATE public.report_upload_sessions
    SET uploaded_count = uploaded_count - 1
    WHERE id = ${sessionId}
      AND uploaded_count > 0
    RETURNING id, uploaded_count
  `;
  return Boolean(rows && rows.length === 1);
}

async function revokeUploadSession(sql, sessionId) {
  if (typeof sql !== "function") throw new TypeError("Database client is required");
  if (typeof sessionId !== "string" || !UUID_PATTERN.test(sessionId)) {
    throw new TypeError("Invalid upload session identifier");
  }
  const rows = await sql`
    UPDATE public.report_upload_sessions
    SET revoked_at = COALESCE(revoked_at, now())
    WHERE id = ${sessionId}
    RETURNING id, revoked_at
  `;
  return Boolean(rows && rows.length === 1);
}

module.exports = {
  DEFAULT_TTL_SECONDS,
  MAX_TTL_SECONDS,
  MAX_UPLOADS,
  createReportUploadSession,
  reserveUploadSlot,
  releaseUploadSlot,
  revokeUploadSession
};
