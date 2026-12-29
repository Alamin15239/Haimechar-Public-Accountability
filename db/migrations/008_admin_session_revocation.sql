-- Server-side administrator session registry. The dedicated admin role is the
-- only role permitted to inspect, create, revoke, or clean up session records.
CREATE TABLE IF NOT EXISTS public.admin_sessions (
  session_hash text PRIMARY KEY CHECK (session_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS admin_sessions_expiry_idx ON public.admin_sessions (expires_at);
ALTER TABLE public.admin_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.admin_sessions FROM PUBLIC;
REVOKE ALL PRIVILEGES ON TABLE public.admin_sessions FROM haimechar_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.admin_sessions TO haimechar_admin;
DROP POLICY IF EXISTS admin_sessions_select ON public.admin_sessions;
DROP POLICY IF EXISTS admin_sessions_insert ON public.admin_sessions;
DROP POLICY IF EXISTS admin_sessions_update ON public.admin_sessions;
DROP POLICY IF EXISTS admin_sessions_delete ON public.admin_sessions;
CREATE POLICY admin_sessions_select ON public.admin_sessions FOR SELECT TO haimechar_admin USING (true);
CREATE POLICY admin_sessions_insert ON public.admin_sessions FOR INSERT TO haimechar_admin WITH CHECK (true);
CREATE POLICY admin_sessions_update ON public.admin_sessions FOR UPDATE TO haimechar_admin USING (true) WITH CHECK (true);
CREATE POLICY admin_sessions_delete ON public.admin_sessions FOR DELETE TO haimechar_admin USING (true);
