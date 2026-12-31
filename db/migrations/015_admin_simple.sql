-- 015_admin_simple.sql — PREPARED, NOT APPLIED. Apply only with AL approval,
-- after a Neon backup branch, before deploying the feat/admin-simple code.
-- Rollback: DROP TABLE public.admin_password_reset_tokens,
-- public.admin_credentials, public.admin_audit, public.admin_deletion_audit;
-- DROP FUNCTION public.delete_admin_report(uuid,text,text,integer);
-- restore the email_outbox message_type check without 'admin_password_reset';
-- REVOKE the citizen-token function grants below. Rolling back after a
-- password reset restores the env-var ADMIN_PASSWORD_HASH as the credential.
--
-- Supports the simple admin (Approve / Delete) and admin password reset:
-- 1. admin_credentials: optional DB-stored password hash override. When a row
--    exists it replaces ADMIN_PASSWORD_HASH, so a reset/change takes effect
--    without editing Vercel env vars. No row = env hash (current behavior).
-- 2. admin_password_reset_tokens: hashed, single-use, expiring reset tokens.
-- 3. delete_admin_report: narrowly scoped SECURITY DEFINER deletion (the
--    haimechar_admin role deliberately has no DELETE on public.reports).
-- 4. admin_audit / admin_deletion_audit: hash-only audit trail (no citizen
--    content, no raw references).
-- 5. email_outbox gains the 'admin_password_reset' message type so the reset
--    link body is redacted after delivery like citizen auth mail.
-- 6. haimechar_admin may issue citizen reset tokens (admin-triggered reset).

CREATE TABLE IF NOT EXISTS public.admin_credentials (
  id integer PRIMARY KEY CHECK (id = 1),
  password_hash text NOT NULL CHECK (password_hash ~ '^[0-9a-f]{32,}:[0-9a-f]{128}$'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.admin_credentials ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON public.admin_credentials FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.admin_credentials TO haimechar_admin;
DROP POLICY IF EXISTS admin_credentials_admin ON public.admin_credentials;
CREATE POLICY admin_credentials_admin ON public.admin_credentials
  TO haimechar_admin USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.admin_password_reset_tokens (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);
ALTER TABLE public.admin_password_reset_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON public.admin_password_reset_tokens FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.admin_password_reset_tokens TO haimechar_admin;
DROP POLICY IF EXISTS admin_password_reset_tokens_admin ON public.admin_password_reset_tokens;
CREATE POLICY admin_password_reset_tokens_admin ON public.admin_password_reset_tokens
  TO haimechar_admin USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.admin_audit (
  id bigserial PRIMARY KEY,
  actor_hash text NOT NULL CHECK (actor_hash ~ '^[0-9a-f]{64}$'),
  action text NOT NULL CHECK (action IN (
    'admin_password_reset_requested', 'admin_password_reset_completed',
    'admin_password_changed', 'citizen_password_reset_sent'
  )),
  target_hash text CHECK (target_hash IS NULL OR target_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.admin_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON public.admin_audit FROM PUBLIC;
GRANT SELECT, INSERT ON public.admin_audit TO haimechar_admin;
GRANT USAGE, SELECT ON SEQUENCE public.admin_audit_id_seq TO haimechar_admin;
DROP POLICY IF EXISTS admin_audit_admin ON public.admin_audit;
CREATE POLICY admin_audit_admin ON public.admin_audit
  TO haimechar_admin USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.admin_deletion_audit (
  id bigserial PRIMARY KEY,
  actor_hash text NOT NULL CHECK (actor_hash ~ '^[0-9a-f]{64}$'),
  report_reference_hash text NOT NULL CHECK (report_reference_hash ~ '^[0-9a-f]{64}$'),
  evidence_objects_deleted integer NOT NULL CHECK (evidence_objects_deleted >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.admin_deletion_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON public.admin_deletion_audit FROM PUBLIC;
GRANT SELECT ON public.admin_deletion_audit TO haimechar_admin;
GRANT USAGE, SELECT ON SEQUENCE public.admin_deletion_audit_id_seq TO haimechar_admin;
DROP POLICY IF EXISTS admin_deletion_audit_admin_select ON public.admin_deletion_audit;
CREATE POLICY admin_deletion_audit_admin_select ON public.admin_deletion_audit
  FOR SELECT TO haimechar_admin USING (true);

-- The API confirms both private evidence objects per file are gone before
-- calling this. Dependent rows cascade (evidence, events, verification,
-- upload sessions); citizen notifications for the report are removed so no
-- orphaned message keeps the reference alive.
CREATE OR REPLACE FUNCTION public.delete_admin_report(
  p_report_id uuid,
  p_actor_hash text,
  p_reference_hash text,
  p_evidence_object_count integer
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_actor_hash !~ '^[0-9a-f]{64}$'
     OR p_reference_hash !~ '^[0-9a-f]{64}$'
     OR p_evidence_object_count < 0 THEN
    RAISE EXCEPTION 'Invalid deletion audit input';
  END IF;
  PERFORM 1 FROM public.reports WHERE id = p_report_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  INSERT INTO public.admin_deletion_audit(
    actor_hash, report_reference_hash, evidence_objects_deleted
  ) VALUES (p_actor_hash, p_reference_hash, p_evidence_object_count);
  DELETE FROM public.citizen_notifications WHERE report_id = p_report_id;
  DELETE FROM public.reports WHERE id = p_report_id;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.delete_admin_report(uuid,text,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_admin_report(uuid,text,text,integer) TO haimechar_admin;

ALTER TABLE public.email_outbox
  DROP CONSTRAINT IF EXISTS email_outbox_message_type_check;
ALTER TABLE public.email_outbox
  ADD CONSTRAINT email_outbox_message_type_check CHECK (message_type IN (
    'citizen_verification', 'citizen_password_reset', 'report_status',
    'security_alert', 'admin_password_reset'
  ));

GRANT EXECUTE ON FUNCTION public.issue_citizen_email_token(uuid,text,text) TO haimechar_admin;
GRANT EXECUTE ON FUNCTION public.enqueue_citizen_auth_email(uuid,text,text,text,text) TO haimechar_admin;
