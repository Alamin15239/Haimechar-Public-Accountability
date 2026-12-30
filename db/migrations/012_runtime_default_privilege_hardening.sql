-- Correct inherited default grants that were too broad for application roles.
-- Apply as haimechar_owner only after an isolated schema rehearsal.
-- This migration does not change report/evidence data or enable public intake.

BEGIN;

-- New tables and sequences must receive no automatic grants to application roles.
-- Every future migration must grant only the privileges its route actually needs.
ALTER DEFAULT PRIVILEGES FOR ROLE haimechar_owner IN SCHEMA public
  REVOKE ALL ON TABLES FROM haimechar_runtime, haimechar_admin;
ALTER DEFAULT PRIVILEGES FOR ROLE haimechar_owner IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM haimechar_runtime, haimechar_admin;

-- Remove grants inherited from the old defaults, then restore the explicit
-- privilege matrix defined by migrations 008-011.
REVOKE ALL PRIVILEGES ON TABLE
  public.admin_sessions,
  public.citizen_accounts,
  public.citizen_sessions,
  public.citizen_recovery_codes,
  public.citizen_notifications,
  public.citizen_deletion_audit,
  public.citizen_auth_attempts,
  public.citizen_email_tokens,
  public.email_outbox
FROM haimechar_runtime, haimechar_admin;

-- Administrator session registry: private admin only.
GRANT SELECT, INSERT, UPDATE, DELETE
  ON TABLE public.admin_sessions TO haimechar_admin;

-- Citizen accounts: public API owns the account lifecycle; admin can review
-- account state but does not receive sessions, recovery codes or email tokens.
GRANT SELECT, INSERT, UPDATE
  ON TABLE public.citizen_accounts TO haimechar_runtime;
GRANT SELECT, INSERT, UPDATE
  ON TABLE public.citizen_accounts TO haimechar_admin;

-- Session and recovery-code lifecycle stays with the public API only.
GRANT SELECT, INSERT, UPDATE, DELETE
  ON TABLE public.citizen_sessions TO haimechar_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON TABLE public.citizen_recovery_codes TO haimechar_runtime;

-- Notifications: runtime manages the citizen inbox; admin can read and create
-- status notifications but cannot delete or rewrite existing inbox history.
GRANT SELECT, INSERT, UPDATE
  ON TABLE public.citizen_notifications TO haimechar_runtime;
GRANT SELECT, INSERT
  ON TABLE public.citizen_notifications TO haimechar_admin;

-- Deletion audit is append-only for runtime and unavailable to the admin role.
GRANT INSERT
  ON TABLE public.citizen_deletion_audit TO haimechar_runtime;

-- Authentication throttle fingerprints may be pruned by runtime but not edited.
GRANT SELECT, INSERT, DELETE
  ON TABLE public.citizen_auth_attempts TO haimechar_runtime;

-- One-time email tokens are managed by runtime; no admin or runtime DELETE grant.
GRANT SELECT, INSERT, UPDATE
  ON TABLE public.citizen_email_tokens TO haimechar_runtime;

-- The private admin dispatcher is the only role with outbox access.
GRANT SELECT, INSERT, UPDATE
  ON TABLE public.email_outbox TO haimechar_admin;

-- This sequence belongs to the admin-only login throttle table. It previously
-- inherited the runtime role's default USAGE/SELECT sequence grants.
REVOKE ALL PRIVILEGES ON SEQUENCE public.admin_login_attempts_id_seq
  FROM haimechar_runtime;

COMMIT;
