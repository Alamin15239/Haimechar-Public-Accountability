-- Citizen accounts, private report ownership, sessions, recovery codes and notification outbox.
-- Apply only after isolated acceptance; do not run against production as part of this change.
CREATE TABLE IF NOT EXISTS public.citizen_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  email_normalized text GENERATED ALWAYS AS (lower(btrim(email))) STORED,
  display_name text,
  password_hash text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  email_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (email_normalized)
);
CREATE INDEX IF NOT EXISTS citizen_accounts_status_idx ON public.citizen_accounts(status);

CREATE TABLE IF NOT EXISTS public.citizen_sessions (
  session_hash text PRIMARY KEY CHECK (session_hash ~ '^[0-9a-f]{64}$'),
  citizen_id uuid NOT NULL REFERENCES public.citizen_accounts(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS citizen_sessions_owner_expiry_idx
  ON public.citizen_sessions(citizen_id, expires_at DESC);

CREATE TABLE IF NOT EXISTS public.citizen_recovery_codes (
  code_hash text PRIMARY KEY CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  citizen_id uuid NOT NULL REFERENCES public.citizen_accounts(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at timestamptz
);
CREATE INDEX IF NOT EXISTS citizen_recovery_codes_owner_idx
  ON public.citizen_recovery_codes(citizen_id);

ALTER TABLE public.reports
  ADD COLUMN IF NOT EXISTS citizen_id uuid
  REFERENCES public.citizen_accounts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS reports_citizen_submitted_idx
  ON public.reports(citizen_id, submitted_at DESC)
  WHERE citizen_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.citizen_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  citizen_id uuid NOT NULL REFERENCES public.citizen_accounts(id) ON DELETE CASCADE,
  report_id uuid REFERENCES public.reports(id) ON DELETE SET NULL,
  event_type text NOT NULL,
  message text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 500),
  read_at timestamptz,
  email_status text NOT NULL DEFAULT 'queued'
    CHECK (email_status IN ('queued','sent','failed','skipped')),
  email_attempts integer NOT NULL DEFAULT 0 CHECK (email_attempts BETWEEN 0 AND 20),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  emailed_at timestamptz
);
CREATE INDEX IF NOT EXISTS citizen_notifications_inbox_idx
  ON public.citizen_notifications(citizen_id, created_at DESC);
CREATE INDEX IF NOT EXISTS citizen_notifications_email_queue_idx
  ON public.citizen_notifications(next_attempt_at)
  WHERE email_status IN ('queued','failed');

CREATE TABLE IF NOT EXISTS public.citizen_deletion_audit (
  id bigserial PRIMARY KEY,
  citizen_id_hash text NOT NULL CHECK (citizen_id_hash ~ '^[0-9a-f]{64}$'),
  report_reference_hash text NOT NULL CHECK (report_reference_hash ~ '^[0-9a-f]{64}$'),
  deleted_at timestamptz NOT NULL DEFAULT now(),
  evidence_objects_deleted integer NOT NULL DEFAULT 0 CHECK (evidence_objects_deleted >= 0)
);

ALTER TABLE public.citizen_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.citizen_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.citizen_recovery_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.citizen_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.citizen_deletion_audit ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON TABLE public.citizen_accounts, public.citizen_sessions,
  public.citizen_recovery_codes, public.citizen_notifications,
  public.citizen_deletion_audit FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO haimechar_runtime;
GRANT SELECT, INSERT, UPDATE ON public.citizen_accounts TO haimechar_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.citizen_sessions TO haimechar_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.citizen_recovery_codes TO haimechar_runtime;
GRANT SELECT, INSERT, UPDATE ON public.citizen_notifications TO haimechar_runtime;
GRANT INSERT ON public.citizen_deletion_audit TO haimechar_runtime;
GRANT SELECT, INSERT, UPDATE ON public.citizen_accounts TO haimechar_admin;
GRANT SELECT ON public.citizen_sessions, public.citizen_notifications TO haimechar_admin;
GRANT INSERT ON public.citizen_notifications TO haimechar_admin;
GRANT USAGE, SELECT ON SEQUENCE public.citizen_deletion_audit_id_seq TO haimechar_runtime;

DROP POLICY IF EXISTS citizen_accounts_runtime ON public.citizen_accounts;
CREATE POLICY citizen_accounts_runtime ON public.citizen_accounts TO haimechar_runtime
  USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS citizen_sessions_runtime ON public.citizen_sessions;
CREATE POLICY citizen_sessions_runtime ON public.citizen_sessions TO haimechar_runtime
  USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS citizen_recovery_codes_runtime ON public.citizen_recovery_codes;
CREATE POLICY citizen_recovery_codes_runtime ON public.citizen_recovery_codes TO haimechar_runtime
  USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS citizen_notifications_runtime ON public.citizen_notifications;
CREATE POLICY citizen_notifications_runtime ON public.citizen_notifications TO haimechar_runtime
  USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS citizen_deletion_audit_runtime ON public.citizen_deletion_audit;
CREATE POLICY citizen_deletion_audit_runtime ON public.citizen_deletion_audit
  FOR INSERT TO haimechar_runtime WITH CHECK (true);

DROP POLICY IF EXISTS citizen_accounts_admin_select ON public.citizen_accounts;
CREATE POLICY citizen_accounts_admin_select ON public.citizen_accounts
  FOR SELECT TO haimechar_admin USING (true);
DROP POLICY IF EXISTS citizen_accounts_admin_update ON public.citizen_accounts;
CREATE POLICY citizen_accounts_admin_update ON public.citizen_accounts
  FOR UPDATE TO haimechar_admin USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS citizen_sessions_admin_select ON public.citizen_sessions;
CREATE POLICY citizen_sessions_admin_select ON public.citizen_sessions
  FOR SELECT TO haimechar_admin USING (true);
DROP POLICY IF EXISTS citizen_notifications_admin_select ON public.citizen_notifications;
CREATE POLICY citizen_notifications_admin_select ON public.citizen_notifications
  FOR SELECT TO haimechar_admin USING (true);

-- Runtime may associate a newly submitted report with the authenticated owner.
GRANT UPDATE (citizen_id) ON public.reports TO haimechar_runtime;
DROP POLICY IF EXISTS runtime_reports_owner_link ON public.reports;
CREATE POLICY runtime_reports_owner_link ON public.reports
  FOR UPDATE TO haimechar_runtime USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.citizen_auth_attempts (
  id bigserial PRIMARY KEY,
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  attempted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS citizen_auth_attempts_fingerprint_time_idx
  ON public.citizen_auth_attempts(fingerprint, attempted_at DESC);
ALTER TABLE public.citizen_auth_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON public.citizen_auth_attempts FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON public.citizen_auth_attempts TO haimechar_runtime;
GRANT USAGE, SELECT ON SEQUENCE public.citizen_auth_attempts_id_seq TO haimechar_runtime;
DROP POLICY IF EXISTS citizen_auth_attempts_runtime ON public.citizen_auth_attempts;
CREATE POLICY citizen_auth_attempts_runtime ON public.citizen_auth_attempts
  TO haimechar_runtime USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS citizen_notifications_admin_insert ON public.citizen_notifications;
CREATE POLICY citizen_notifications_admin_insert ON public.citizen_notifications
  FOR INSERT TO haimechar_admin WITH CHECK (true);

-- A narrowly scoped SECURITY DEFINER function permits a citizen to delete only
-- their own report after the API has confirmed both private evidence objects are gone.
CREATE OR REPLACE FUNCTION public.delete_citizen_report(
  p_report_id uuid,
  p_citizen_id uuid,
  p_citizen_hash text,
  p_reference_hash text,
  p_evidence_object_count integer
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_reference text;
BEGIN
  IF p_citizen_hash !~ '^[0-9a-f]{64}$'
     OR p_reference_hash !~ '^[0-9a-f]{64}$'
     OR p_evidence_object_count < 0 THEN
    RAISE EXCEPTION 'Invalid deletion audit input';
  END IF;
  SELECT reference_code INTO v_reference
    FROM public.reports
    WHERE id = p_report_id AND citizen_id = p_citizen_id
    FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  INSERT INTO public.citizen_deletion_audit(
    citizen_id_hash, report_reference_hash, evidence_objects_deleted
  ) VALUES (
    p_citizen_hash, p_reference_hash, p_evidence_object_count
  );
  DELETE FROM public.reports WHERE id = p_report_id AND citizen_id = p_citizen_id;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.delete_citizen_report(uuid,uuid,text,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_citizen_report(uuid,uuid,text,text,integer) TO haimechar_runtime;
