-- Grant the private admin email dispatcher the minimum UPDATE permission it
-- needs on citizen_notifications, and nothing more.
--
-- Gap being fixed: admin/api/_lib/email-outbox.js updates citizen_notifications
-- after a report-status email is delivered (email_status, email_attempts,
-- emailed_at, last_error_code) or fails (email_status, email_attempts,
-- last_error_code). Migrations 009 and 012 give haimechar_admin only SELECT
-- and INSERT on this table, with no UPDATE grant and no UPDATE row-level
-- security policy, so both dispatcher updates fail with SQLSTATE 42501 after
-- the email has already been sent or has failed.
--
-- Apply as haimechar_owner, only after migration 012 and only after an
-- isolated schema rehearsal. Migration 012 revokes and restores this table's
-- grants, so applying 012 after this migration would remove the grant below.
-- This migration does not change notification data, enable email delivery or
-- open public intake. It is safe to re-run: the grant is idempotent and the
-- policy is dropped and recreated.

BEGIN;

ALTER TABLE public.citizen_notifications ENABLE ROW LEVEL SECURITY;

-- Remove any broad table-level UPDATE the admin role may have inherited from
-- the old default privileges. Column-level grants are separate in PostgreSQL
-- and are not removed by this statement; the narrow grant below is the only
-- UPDATE permission haimechar_admin receives on this table.
REVOKE UPDATE ON TABLE public.citizen_notifications FROM haimechar_admin;

-- Exactly the four columns the dispatcher writes. In particular this does not
-- permit rewriting the inbox history (citizen_id, report_id, event_type,
-- message, read_at, next_attempt_at, created_at); retry scheduling lives on
-- public.email_outbox, not on the notification row.
GRANT UPDATE (email_status, email_attempts, emailed_at, last_error_code)
  ON TABLE public.citizen_notifications TO haimechar_admin;

-- Only rows still awaiting a delivery outcome may be updated, and only into
-- the two outcomes the dispatcher records: sent (with a delivery timestamp
-- and no error) or failed (with an error code). Rows already sent or skipped
-- cannot be rewritten, and no other email_status value can be produced.
DROP POLICY IF EXISTS citizen_notifications_admin_email_update
  ON public.citizen_notifications;
CREATE POLICY citizen_notifications_admin_email_update
  ON public.citizen_notifications
  FOR UPDATE TO haimechar_admin
  USING (email_status IN ('queued', 'failed'))
  WITH CHECK (
    (email_status = 'sent'
      AND emailed_at IS NOT NULL
      AND last_error_code IS NULL)
    OR (email_status = 'failed'
      AND last_error_code IS NOT NULL)
  );

COMMIT;

-- Rollback (manual, owner only; not run by this migration):
--   BEGIN;
--   DROP POLICY IF EXISTS citizen_notifications_admin_email_update
--     ON public.citizen_notifications;
--   REVOKE UPDATE (email_status, email_attempts, emailed_at, last_error_code)
--     ON TABLE public.citizen_notifications FROM haimechar_admin;
--   COMMIT;
-- Rolling back while email dispatch is enabled restores the original defect:
-- report-status email still sends, but recording the outcome on the
-- notification row fails and the outbox row is retried until it is dead.
-- No data is changed by applying or rolling back this migration.
