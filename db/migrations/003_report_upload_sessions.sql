-- Short-lived, single-purpose capabilities for attaching evidence to a report.
-- Apply as the database owner. No plaintext upload token is persisted.
CREATE TABLE IF NOT EXISTS public.report_upload_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  max_uploads smallint NOT NULL DEFAULT 3 CHECK (max_uploads BETWEEN 1 AND 3),
  uploaded_count smallint NOT NULL DEFAULT 0 CHECK (uploaded_count BETWEEN 0 AND max_uploads),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS report_upload_sessions_report_idx
  ON public.report_upload_sessions(report_id, created_at DESC);
CREATE INDEX IF NOT EXISTS report_upload_sessions_expiry_idx
  ON public.report_upload_sessions(expires_at)
  WHERE revoked_at IS NULL;

ALTER TABLE public.report_upload_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_upload_sessions FORCE ROW LEVEL SECURITY;

CREATE POLICY runtime_report_upload_sessions
  ON public.report_upload_sessions
  FOR ALL TO haimechar_runtime
  USING (true)
  WITH CHECK (true);

REVOKE ALL ON public.report_upload_sessions FROM PUBLIC;
REVOKE ALL ON public.report_upload_sessions FROM haimechar_admin;
GRANT USAGE ON SCHEMA public TO haimechar_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.report_upload_sessions TO haimechar_runtime;
