-- Haimchar AI-assisted claim and evidence verification foundation.
-- Apply manually as the Neon database owner after migration 005.
-- This migration creates private review records only; it does not enable intake,
-- upload processing, external AI providers, or automatic report decisions.

CREATE TABLE IF NOT EXISTS public.report_verification_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','running','completed','partial','failed')),
  engine_version text NOT NULL DEFAULT 'rules-v1',
  requested_by text NOT NULL,
  started_at timestamptz,
  completed_at timestamptz,
  summary text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS verification_runs_report_idx
  ON public.report_verification_runs(report_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.report_verification_findings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.report_verification_runs(id) ON DELETE CASCADE,
  report_id uuid NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
  evidence_id uuid REFERENCES public.evidence_files(id) ON DELETE SET NULL,
  finding_type text NOT NULL CHECK (finding_type IN (
    'text_inconsistency','date_mismatch','location_unverified','exact_duplicate',
    'near_duplicate','ocr_observation','face_presence','image_integrity_signal',
    'image_similarity_observation','video_frame_similarity','video_repeated_keyframe_observation',
    'source_match','source_conflict','metadata_missing','metadata_mime_mismatch',
    'metadata_timestamp_order','metadata_dimensions','metadata_location_privacy',
    'manual_review'
  )),
  severity text NOT NULL DEFAULT 'info' CHECK (severity IN ('info','low','medium','high')),
  confidence numeric(5,4) CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 1),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 180),
  details text NOT NULL CHECK (char_length(details) BETWEEN 1 AND 4000),
  source_label text,
  source_url text,
  related_report_id uuid REFERENCES public.reports(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  reviewed_by text,
  reviewer_outcome text CHECK (reviewer_outcome IS NULL OR reviewer_outcome IN (
    'confirmed','dismissed','needs_more_evidence'
  )),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (source_url IS NULL OR source_url LIKE 'https://%')
);
CREATE INDEX IF NOT EXISTS verification_findings_report_idx
  ON public.report_verification_findings(report_id, created_at DESC);
CREATE INDEX IF NOT EXISTS verification_findings_run_idx
  ON public.report_verification_findings(run_id, created_at);

-- One row per evidence item. Store hashes and non-identifying analysis outputs only.
-- Raw OCR text is intentionally not persisted because it may contain personal data.
-- Face identity templates/embeddings are deliberately not supported.
CREATE TABLE IF NOT EXISTS public.evidence_analysis (
  evidence_id uuid PRIMARY KEY REFERENCES public.evidence_files(id) ON DELETE CASCADE,
  sha256_hex text NOT NULL CHECK (sha256_hex ~ '^[a-f0-9]{64}$'),
  perceptual_hash text CHECK (perceptual_hash IS NULL OR perceptual_hash ~ '^[a-f0-9]{16,128}$'),
  mime_detected text,
  width_px integer CHECK (width_px IS NULL OR width_px BETWEEN 1 AND 100000),
  height_px integer CHECK (height_px IS NULL OR height_px BETWEEN 1 AND 100000),
  face_count integer CHECK (face_count IS NULL OR face_count BETWEEN 0 AND 1000),
  ocr_text_sha256 text CHECK (ocr_text_sha256 IS NULL OR ocr_text_sha256 ~ '^[a-f0-9]{64}  metadata_observations jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(metadata_observations) = 'object'),
  manipulation_signals jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(manipulation_signals) = 'array'),
  analyzed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS evidence_analysis_sha_idx ON public.evidence_analysis(sha256_hex);
CREATE INDEX IF NOT EXISTS evidence_analysis_phash_idx ON public.evidence_analysis(perceptual_hash)
  WHERE perceptual_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.verification_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 180),
  base_url text NOT NULL CHECK (base_url LIKE 'https://%'),
  source_type text NOT NULL CHECK (source_type IN ('government','official_notice','reputable_media','other')),
  jurisdiction text,
  enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (base_url)
);

ALTER TABLE public.report_verification_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_verification_findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evidence_analysis ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_sources ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.report_verification_runs, public.report_verification_findings,
  public.evidence_analysis, public.verification_sources FROM PUBLIC, haimechar_runtime;

GRANT SELECT, INSERT, UPDATE ON public.report_verification_runs TO haimechar_admin;
GRANT SELECT, INSERT, UPDATE ON public.report_verification_findings TO haimechar_admin;
GRANT SELECT, INSERT, UPDATE ON public.evidence_analysis TO haimechar_admin;
GRANT SELECT, INSERT, UPDATE ON public.verification_sources TO haimechar_admin;

DROP POLICY IF EXISTS admin_verification_runs ON public.report_verification_runs;
CREATE POLICY admin_verification_runs ON public.report_verification_runs
  FOR ALL TO haimechar_admin USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS admin_verification_findings ON public.report_verification_findings;
CREATE POLICY admin_verification_findings ON public.report_verification_findings
  FOR ALL TO haimechar_admin USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS admin_evidence_analysis ON public.evidence_analysis;
CREATE POLICY admin_evidence_analysis ON public.evidence_analysis
  FOR ALL TO haimechar_admin USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS admin_verification_sources ON public.verification_sources;
CREATE POLICY admin_verification_sources ON public.verification_sources
  FOR ALL TO haimechar_admin USING (true) WITH CHECK (true);
),
  ocr_character_count integer CHECK (ocr_character_count IS NULL OR ocr_character_count BETWEEN 0 AND 20000),
  metadata_observations jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(metadata_observations) = 'object'),
  manipulation_signals jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(manipulation_signals) = 'array'),
  analyzed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS evidence_analysis_sha_idx ON public.evidence_analysis(sha256_hex);
CREATE INDEX IF NOT EXISTS evidence_analysis_phash_idx ON public.evidence_analysis(perceptual_hash)
  WHERE perceptual_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.verification_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 180),
  base_url text NOT NULL CHECK (base_url LIKE 'https://%'),
  source_type text NOT NULL CHECK (source_type IN ('government','official_notice','reputable_media','other')),
  jurisdiction text,
  enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (base_url)
);

ALTER TABLE public.report_verification_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_verification_findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evidence_analysis ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_sources ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.report_verification_runs, public.report_verification_findings,
  public.evidence_analysis, public.verification_sources FROM PUBLIC, haimechar_runtime;

GRANT SELECT, INSERT, UPDATE ON public.report_verification_runs TO haimechar_admin;
GRANT SELECT, INSERT, UPDATE ON public.report_verification_findings TO haimechar_admin;
GRANT SELECT, INSERT, UPDATE ON public.evidence_analysis TO haimechar_admin;
GRANT SELECT, INSERT, UPDATE ON public.verification_sources TO haimechar_admin;

DROP POLICY IF EXISTS admin_verification_runs ON public.report_verification_runs;
CREATE POLICY admin_verification_runs ON public.report_verification_runs
  FOR ALL TO haimechar_admin USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS admin_verification_findings ON public.report_verification_findings;
CREATE POLICY admin_verification_findings ON public.report_verification_findings
  FOR ALL TO haimechar_admin USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS admin_evidence_analysis ON public.evidence_analysis;
CREATE POLICY admin_evidence_analysis ON public.evidence_analysis
  FOR ALL TO haimechar_admin USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS admin_verification_sources ON public.verification_sources;
CREATE POLICY admin_verification_sources ON public.verification_sources
  FOR ALL TO haimechar_admin USING (true) WITH CHECK (true);
