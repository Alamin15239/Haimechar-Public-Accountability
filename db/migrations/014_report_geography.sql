-- Jonosartho (জনস্বার্থ) national scope: report geography.
-- PREPARED ONLY — apply to production only with AL's explicit approval,
-- BEFORE deploying code that reads/writes these columns.
-- Existing reports keep NULL geography and display gracefully.
-- Rollback: drop the view columns by recreating the view without them, then
--   ALTER TABLE public.reports DROP COLUMN division, DROP COLUMN district,
--     DROP COLUMN upazila_area;
-- (dropping columns destroys geography data collected after launch).

ALTER TABLE public.reports
  ADD COLUMN IF NOT EXISTS division text
    CHECK (division IS NULL OR division IN
      ('barishal','chattogram','dhaka','khulna','mymensingh','rajshahi','rangpur','sylhet')),
  ADD COLUMN IF NOT EXISTS district text
    CHECK (district IS NULL OR district ~ '^[a-z][a-z-]{1,40}$'),
  ADD COLUMN IF NOT EXISTS upazila_area text
    CHECK (upazila_area IS NULL OR char_length(upazila_area) BETWEEN 1 AND 120);

-- Division and district are chosen together or not at all. The exact
-- district-belongs-to-division pairing is validated in application code
-- (geography-data.js, 64 districts) so the list stays maintainable.
ALTER TABLE public.reports
  DROP CONSTRAINT IF EXISTS reports_geography_pair;
ALTER TABLE public.reports
  ADD CONSTRAINT reports_geography_pair
  CHECK ((division IS NULL) = (district IS NULL));

CREATE INDEX IF NOT EXISTS reports_geography_idx
  ON public.reports(division, district, public_approved_at DESC)
  WHERE public_approved_at IS NOT NULL;

-- Recreate the public view with geography. Publication gates unchanged.
CREATE OR REPLACE VIEW public.public_verified_reports AS
SELECT reference_code, category, title, public_summary, location_text,
       incident_date, public_approved_at, division, district, upazila_area
FROM public.reports
WHERE publication_consent = true
  AND verification_status = 'verified'
  AND public_approved_at IS NOT NULL
  AND public_summary IS NOT NULL
  AND status IN ('under_review','verification','referred','resolved');

-- Table-level grants from migrations 001/004 already cover new columns for
-- haimechar_runtime (SELECT/INSERT) and haimechar_admin (SELECT/UPDATE);
-- view SELECT grants persist across CREATE OR REPLACE VIEW.
