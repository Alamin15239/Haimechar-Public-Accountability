-- Haimechar Public Accountability Portal
-- PostgreSQL 17 / Neon. Apply as the database owner.
-- Private report data is never exposed through a public table endpoint.

CREATE TABLE IF NOT EXISTS public.reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_code text NOT NULL UNIQUE,
  category text NOT NULL CHECK (category IN ('corruption','public_services','land','procurement','education','health','roads','environment','other')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 8 AND 180),
  description text NOT NULL CHECK (char_length(description) BETWEEN 30 AND 12000),
  location_text text,
  incident_date date,
  submitter_name text,
  contact_email text,
  contact_phone text,
  is_anonymous boolean NOT NULL DEFAULT true,
  consent_to_contact boolean NOT NULL DEFAULT false,
  publication_consent boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'received' CHECK (status IN ('received','under_review','verification','referred','resolved','rejected')),
  verification_status text NOT NULL DEFAULT 'unverified' CHECK (verification_status IN ('unverified','in_progress','verified','not_verified')),
  public_summary text,
  public_approved_at timestamptz,
  public_approved_by uuid,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  retention_until timestamptz
);

CREATE INDEX IF NOT EXISTS reports_status_submitted_idx ON public.reports(status, submitted_at DESC);
CREATE INDEX IF NOT EXISTS reports_public_idx ON public.reports(public_approved_at DESC)
  WHERE public_approved_at IS NOT NULL AND publication_consent = true AND verification_status = 'verified';

CREATE TABLE IF NOT EXISTS public.evidence_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
  storage_key text NOT NULL UNIQUE,
  original_filename text,
  content_type text,
  size_bytes bigint CHECK (size_bytes IS NULL OR size_bytes BETWEEN 0 AND 20971520),
  sha256_hex text,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  scanned_at timestamptz,
  scan_status text NOT NULL DEFAULT 'pending' CHECK (scan_status IN ('pending','clean','quarantined','rejected'))
);
CREATE INDEX IF NOT EXISTS evidence_report_id_idx ON public.evidence_files(report_id);

CREATE TABLE IF NOT EXISTS public.report_events (
  id bigserial PRIMARY KEY,
  report_id uuid NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
  actor_id text,
  event_type text NOT NULL,
  from_status text,
  to_status text,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS report_events_report_id_idx ON public.report_events(report_id, created_at DESC);

CREATE OR REPLACE VIEW public.public_verified_reports AS
SELECT reference_code, category, title, public_summary, location_text, incident_date, public_approved_at
FROM public.reports
WHERE publication_consent = true
  AND verification_status = 'verified'
  AND public_approved_at IS NOT NULL
  AND public_summary IS NOT NULL
  AND status IN ('under_review','verification','referred','resolved');

ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evidence_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY runtime_reports_all ON public.reports TO haimechar_runtime USING (true) WITH CHECK (true);
CREATE POLICY runtime_evidence_all ON public.evidence_files TO haimechar_runtime USING (true) WITH CHECK (true);
CREATE POLICY runtime_events_all ON public.report_events TO haimechar_runtime USING (true) WITH CHECK (true);

REVOKE ALL ON public.reports, public.evidence_files, public.report_events FROM PUBLIC;
REVOKE ALL ON public.public_verified_reports FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO haimechar_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.reports, public.evidence_files, public.report_events TO haimechar_runtime;
GRANT USAGE, SELECT ON SEQUENCE public.report_events_id_seq TO haimechar_runtime;
GRANT SELECT ON public.public_verified_reports TO haimechar_runtime;
