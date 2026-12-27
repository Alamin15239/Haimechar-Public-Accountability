-- Add an expiring claim lease so only one administrator can rescan a pending file at a time.
ALTER TABLE public.evidence_files
  ADD COLUMN IF NOT EXISTS scan_claim_token uuid,
  ADD COLUMN IF NOT EXISTS scan_claimed_at timestamptz;

-- The dedicated admin role may claim and complete pending scans; runtime remains unable to mutate evidence.
GRANT UPDATE ON TABLE public.evidence_files TO haimechar_admin;

DROP POLICY IF EXISTS admin_evidence_metadata_update ON public.evidence_files;
CREATE POLICY admin_evidence_metadata_update
  ON public.evidence_files FOR UPDATE TO haimechar_admin
  USING (true) WITH CHECK (true);
