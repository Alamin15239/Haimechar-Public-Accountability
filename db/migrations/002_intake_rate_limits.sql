-- Privacy-preserving submission throttling.
-- Stores only an HMAC-SHA256 digest of the visitor address, never the raw address.
CREATE TABLE IF NOT EXISTS public.report_intake_rate_limits (
  address_digest text PRIMARY KEY CHECK (address_digest ~ '^[0-9a-f]{64}$'),
  window_started_at timestamptz NOT NULL DEFAULT now(),
  request_count integer NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS report_intake_rate_limits_last_seen_idx
  ON public.report_intake_rate_limits(last_seen_at);

ALTER TABLE public.report_intake_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_intake_rate_limits FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS runtime_report_intake_rate_limits ON public.report_intake_rate_limits;
CREATE POLICY runtime_report_intake_rate_limits
  ON public.report_intake_rate_limits
  FOR ALL TO haimechar_runtime
  USING (true)
  WITH CHECK (true);

REVOKE ALL ON public.report_intake_rate_limits FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO haimechar_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.report_intake_rate_limits TO haimechar_runtime;
