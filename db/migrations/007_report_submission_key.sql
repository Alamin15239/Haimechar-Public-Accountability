-- Replay protection for public report intake.
-- Apply as the database owner after migration 006, BEFORE deploying code that
-- writes the submission_key column. Intake fails closed if the column is absent.
--
-- A browser-generated UUID is stored with the report so that a retried or
-- double-submitted request returns the original receipt instead of creating a
-- second private report and audit trail. The key is random, carries no personal
-- data, and is only ever compared for equality.
--
-- The column and index are nullable/partial so existing reports are untouched.
-- No new grants are required: the runtime role already holds SELECT and INSERT
-- on public.reports, and the existing command-specific RLS policies apply.

ALTER TABLE public.reports
  ADD COLUMN IF NOT EXISTS submission_key uuid;

-- One report per submission key. The partial predicate keeps NULL keys
-- (pre-migration and API clients without a key) unconstrained.
CREATE UNIQUE INDEX IF NOT EXISTS reports_submission_key_idx
  ON public.reports(submission_key)
  WHERE submission_key IS NOT NULL;
