-- Durable application-owned outbound mail queue. SMTP delivery is performed by
-- the isolated mail worker; only the admin DB role can read or mutate messages.
CREATE TABLE IF NOT EXISTS public.email_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient text NOT NULL CHECK (char_length(recipient) BETWEEN 3 AND 254),
  message_type text NOT NULL CHECK (message_type IN (
    'citizen_verification','citizen_password_reset','report_status','security_alert'
  )),
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 200),
  text_body text NOT NULL CHECK (char_length(text_body) BETWEEN 1 AND 20000),
  html_body text CHECK (html_body IS NULL OR char_length(html_body) <= 50000),
  idempotency_key text NOT NULL UNIQUE CHECK (char_length(idempotency_key) BETWEEN 16 AND 160),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','sending','sent','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 12),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  last_error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE INDEX IF NOT EXISTS email_outbox_ready_idx
  ON public.email_outbox(next_attempt_at, created_at)
  WHERE status IN ('queued','failed');
CREATE INDEX IF NOT EXISTS email_outbox_lease_idx
  ON public.email_outbox(lease_until) WHERE status='sending';
ALTER TABLE public.email_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON public.email_outbox FROM PUBLIC, haimechar_runtime;
GRANT SELECT, INSERT, UPDATE ON public.email_outbox TO haimechar_admin;
DROP POLICY IF EXISTS email_outbox_admin_select ON public.email_outbox;
DROP POLICY IF EXISTS email_outbox_admin_insert ON public.email_outbox;
DROP POLICY IF EXISTS email_outbox_admin_update ON public.email_outbox;
CREATE POLICY email_outbox_admin_select ON public.email_outbox
  FOR SELECT TO haimechar_admin USING (true);
CREATE POLICY email_outbox_admin_insert ON public.email_outbox
  FOR INSERT TO haimechar_admin WITH CHECK (true);
CREATE POLICY email_outbox_admin_update ON public.email_outbox
  FOR UPDATE TO haimechar_admin USING (true) WITH CHECK (true);
