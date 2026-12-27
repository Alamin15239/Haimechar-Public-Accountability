-- Ensure the admin sign-in throttle table exists on fresh installs too.
CREATE TABLE IF NOT EXISTS public.admin_login_attempts (
  id bigserial PRIMARY KEY,
  email_fingerprint text NOT NULL,
  attempted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_login_attempts_fingerprint_time_idx
  ON public.admin_login_attempts(email_fingerprint, attempted_at DESC);
ALTER TABLE public.admin_login_attempts ENABLE ROW LEVEL SECURITY;

-- Forward-only least-privilege correction for runtime and admin roles.
-- Apply as the database owner after migrations 001-003.
-- This migration intentionally converges older installations and fresh installs
-- on the same table grants and RLS policies.

-- Runtime report intake permits create and read operations only. Review mutations belong to admin.
DROP POLICY IF EXISTS runtime_reports_all ON public.reports;
DROP POLICY IF EXISTS runtime_reports_select ON public.reports;
DROP POLICY IF EXISTS runtime_reports_insert ON public.reports;
CREATE POLICY runtime_reports_select
  ON public.reports FOR SELECT TO haimechar_runtime USING (true);
CREATE POLICY runtime_reports_insert
  ON public.reports FOR INSERT TO haimechar_runtime WITH CHECK (true);
REVOKE UPDATE, DELETE ON TABLE public.reports FROM haimechar_runtime;
GRANT SELECT, INSERT ON TABLE public.reports TO haimechar_runtime;

-- Runtime audit writes are append-only.
DROP POLICY IF EXISTS runtime_events_all ON public.report_events;
DROP POLICY IF EXISTS runtime_events_select ON public.report_events;
DROP POLICY IF EXISTS runtime_events_insert ON public.report_events;
CREATE POLICY runtime_events_select
  ON public.report_events FOR SELECT TO haimechar_runtime USING (true);
CREATE POLICY runtime_events_insert
  ON public.report_events FOR INSERT TO haimechar_runtime WITH CHECK (true);
REVOKE UPDATE, DELETE ON TABLE public.report_events FROM haimechar_runtime;
GRANT SELECT, INSERT ON TABLE public.report_events TO haimechar_runtime;
GRANT USAGE, SELECT ON SEQUENCE public.report_events_id_seq TO haimechar_runtime;

-- Upload capabilities can be inspected and advanced, but never deleted by runtime.
DROP POLICY IF EXISTS runtime_report_upload_sessions ON public.report_upload_sessions;
DROP POLICY IF EXISTS runtime_report_upload_sessions_select ON public.report_upload_sessions;
DROP POLICY IF EXISTS runtime_report_upload_sessions_insert ON public.report_upload_sessions;
DROP POLICY IF EXISTS runtime_report_upload_sessions_update ON public.report_upload_sessions;
CREATE POLICY runtime_report_upload_sessions_select
  ON public.report_upload_sessions FOR SELECT TO haimechar_runtime USING (true);
CREATE POLICY runtime_report_upload_sessions_insert
  ON public.report_upload_sessions FOR INSERT TO haimechar_runtime WITH CHECK (true);
CREATE POLICY runtime_report_upload_sessions_update
  ON public.report_upload_sessions FOR UPDATE TO haimechar_runtime
  USING (true) WITH CHECK (true);
REVOKE DELETE ON TABLE public.report_upload_sessions FROM haimechar_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE public.report_upload_sessions TO haimechar_runtime;

-- Runtime must never alter public publication output directly.
REVOKE INSERT, UPDATE, DELETE ON TABLE public.public_verified_reports FROM haimechar_runtime;
GRANT SELECT ON TABLE public.public_verified_reports TO haimechar_runtime;

-- Admin review and controlled evidence deletion permissions.
GRANT USAGE ON SCHEMA public TO haimechar_admin;
GRANT SELECT, UPDATE ON TABLE public.reports TO haimechar_admin;
GRANT SELECT, INSERT ON TABLE public.report_events TO haimechar_admin;
GRANT SELECT, DELETE ON TABLE public.evidence_files TO haimechar_admin;
GRANT SELECT ON TABLE public.public_verified_reports TO haimechar_admin;
GRANT SELECT, INSERT, DELETE ON TABLE public.admin_login_attempts TO haimechar_admin;
GRANT USAGE, SELECT ON SEQUENCE public.admin_login_attempts_id_seq TO haimechar_admin;
GRANT USAGE, SELECT ON SEQUENCE public.report_events_id_seq TO haimechar_admin;

ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evidence_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_upload_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_intake_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_login_attempts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS admin_reports_select ON public.reports;
DROP POLICY IF EXISTS admin_reports_update ON public.reports;
CREATE POLICY admin_reports_select
  ON public.reports FOR SELECT TO haimechar_admin USING (true);
CREATE POLICY admin_reports_update
  ON public.reports FOR UPDATE TO haimechar_admin USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS admin_events_select ON public.report_events;
DROP POLICY IF EXISTS admin_events_insert ON public.report_events;
CREATE POLICY admin_events_select
  ON public.report_events FOR SELECT TO haimechar_admin USING (true);
CREATE POLICY admin_events_insert
  ON public.report_events FOR INSERT TO haimechar_admin WITH CHECK (true);

DROP POLICY IF EXISTS admin_evidence_metadata_select ON public.evidence_files;
DROP POLICY IF EXISTS admin_evidence_metadata_delete ON public.evidence_files;
CREATE POLICY admin_evidence_metadata_select
  ON public.evidence_files FOR SELECT TO haimechar_admin USING (true);
CREATE POLICY admin_evidence_metadata_delete
  ON public.evidence_files FOR DELETE TO haimechar_admin USING (true);

DROP POLICY IF EXISTS admin_login_attempts_select ON public.admin_login_attempts;
DROP POLICY IF EXISTS admin_login_attempts_insert ON public.admin_login_attempts;
DROP POLICY IF EXISTS admin_login_attempts_delete ON public.admin_login_attempts;
CREATE POLICY admin_login_attempts_select
  ON public.admin_login_attempts FOR SELECT TO haimechar_admin USING (true);
CREATE POLICY admin_login_attempts_insert
  ON public.admin_login_attempts FOR INSERT TO haimechar_admin WITH CHECK (true);
CREATE POLICY admin_login_attempts_delete
  ON public.admin_login_attempts FOR DELETE TO haimechar_admin USING (true);

-- Keep private intake/session state inaccessible to the admin DB role.
REVOKE ALL PRIVILEGES ON TABLE public.report_intake_rate_limits FROM haimechar_admin;
REVOKE ALL PRIVILEGES ON TABLE public.report_upload_sessions FROM haimechar_admin;
