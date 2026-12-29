-- One-time citizen email verification and password-reset capabilities.
-- Apply only to an isolated acceptance database; never auto-apply to production.
CREATE TABLE IF NOT EXISTS public.citizen_email_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  citizen_id uuid NOT NULL REFERENCES public.citizen_accounts(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('verify_email','reset_password')),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS citizen_email_tokens_owner_recent_idx
  ON public.citizen_email_tokens(citizen_id,purpose,created_at DESC);
ALTER TABLE public.citizen_email_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON public.citizen_email_tokens FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON public.citizen_email_tokens TO haimechar_runtime;
DROP POLICY IF EXISTS citizen_email_tokens_runtime ON public.citizen_email_tokens;
CREATE POLICY citizen_email_tokens_runtime ON public.citizen_email_tokens
  TO haimechar_runtime USING (true) WITH CHECK (true);


-- Serialize issuance per account and cap each purpose at three messages per day.
CREATE OR REPLACE FUNCTION public.issue_citizen_email_token(
  p_citizen_id uuid,
  p_purpose text,
  p_token_hash text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $
DECLARE
  v_count integer;
  v_id uuid;
BEGIN
  IF p_purpose NOT IN ('verify_email','reset_password')
     OR p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}, only to the
-- account's own registered address. It cannot read or write the outbox table.
CREATE OR REPLACE FUNCTION public.enqueue_citizen_auth_email(
  p_citizen_id uuid,
  p_message_type text,
  p_subject text,
  p_text_body text,
  p_idempotency_key text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_recipient text;
  v_id uuid;
  v_token_id uuid;
BEGIN
  IF p_message_type NOT IN ('citizen_verification','citizen_password_reset')
     OR p_subject IS NULL OR char_length(p_subject) NOT BETWEEN 1 AND 200
     OR p_text_body IS NULL OR char_length(p_text_body) NOT BETWEEN 1 AND 20000
     OR p_idempotency_key IS NULL
     OR p_idempotency_key !~ '^citizen-(verify|reset):[0-9a-f-]{36}$' THEN
    RAISE EXCEPTION 'Invalid citizen email request';
  END IF;

  v_token_id := substring(p_idempotency_key from '([0-9a-f-]{36})
  IF v_recipient IS NULL THEN
    RAISE EXCEPTION 'Citizen account unavailable';
  END IF;

  INSERT INTO public.email_outbox
    (recipient,message_type,subject,text_body,idempotency_key)
  VALUES
    (lower(btrim(v_recipient)),p_message_type,p_subject,p_text_body,p_idempotency_key)
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM public.email_outbox
      WHERE idempotency_key = p_idempotency_key;
  END IF;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.enqueue_citizen_auth_email(uuid,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enqueue_citizen_auth_email(uuid,text,text,text,text) TO haimechar_runtime;
 THEN
    RAISE EXCEPTION 'Invalid citizen token request';
  END IF;

  PERFORM 1 FROM public.citizen_accounts
    WHERE id = p_citizen_id AND status = 'active' FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT count(*)::integer INTO v_count
    FROM public.citizen_email_tokens
    WHERE citizen_id = p_citizen_id AND purpose = p_purpose
      AND created_at > now() - interval '24 hours';
  IF v_count >= 3 THEN RETURN NULL; END IF;

  UPDATE public.citizen_email_tokens SET consumed_at = now()
    WHERE citizen_id = p_citizen_id AND purpose = p_purpose
      AND consumed_at IS NULL;

  INSERT INTO public.citizen_email_tokens
    (citizen_id,purpose,token_hash,expires_at)
  VALUES
    (p_citizen_id,p_purpose,p_token_hash,
     now() + CASE WHEN p_purpose = 'verify_email' THEN interval '24 hours' ELSE interval '30 minutes' END)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$;
REVOKE ALL ON FUNCTION public.issue_citizen_email_token(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.issue_citizen_email_token(uuid,text,text) TO haimechar_runtime;

-- The public runtime can enqueue only citizen-auth messages, only to the
-- account's own registered address. It cannot read or write the outbox table.
CREATE OR REPLACE FUNCTION public.enqueue_citizen_auth_email(
  p_citizen_id uuid,
  p_message_type text,
  p_subject text,
  p_text_body text,
  p_idempotency_key text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_recipient text;
  v_id uuid;
BEGIN
  IF p_message_type NOT IN ('citizen_verification','citizen_password_reset')
     OR p_subject IS NULL OR char_length(p_subject) NOT BETWEEN 1 AND 200
     OR p_text_body IS NULL OR char_length(p_text_body) NOT BETWEEN 1 AND 20000
     OR p_idempotency_key IS NULL
     OR p_idempotency_key !~ '^citizen-(verify|reset):[0-9a-f-]{36}$' THEN
    RAISE EXCEPTION 'Invalid citizen email request';
  END IF;

  SELECT email INTO v_recipient
    FROM public.citizen_accounts
    WHERE id = p_citizen_id AND status = 'active';
  IF v_recipient IS NULL THEN
    RAISE EXCEPTION 'Citizen account unavailable';
  END IF;

  INSERT INTO public.email_outbox
    (recipient,message_type,subject,text_body,idempotency_key)
  VALUES
    (lower(btrim(v_recipient)),p_message_type,p_subject,p_text_body,p_idempotency_key)
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM public.email_outbox
      WHERE idempotency_key = p_idempotency_key;
  END IF;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.enqueue_citizen_auth_email(uuid,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enqueue_citizen_auth_email(uuid,text,text,text,text) TO haimechar_runtime;
)::uuid;
  IF NOT EXISTS (
    SELECT 1 FROM public.citizen_email_tokens
    WHERE id = v_token_id AND citizen_id = p_citizen_id
      AND consumed_at IS NULL AND expires_at > now()
      AND ((p_message_type = 'citizen_verification' AND purpose = 'verify_email')
        OR (p_message_type = 'citizen_password_reset' AND purpose = 'reset_password'))
  ) THEN
    RAISE EXCEPTION 'Citizen email token unavailable';
  END IF;

  SELECT email INTO v_recipient
    FROM public.citizen_accounts
    WHERE id = p_citizen_id AND status = 'active';
  IF v_recipient IS NULL THEN
    RAISE EXCEPTION 'Citizen account unavailable';
  END IF;

  INSERT INTO public.email_outbox
    (recipient,message_type,subject,text_body,idempotency_key)
  VALUES
    (lower(btrim(v_recipient)),p_message_type,p_subject,p_text_body,p_idempotency_key)
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM public.email_outbox
      WHERE idempotency_key = p_idempotency_key;
  END IF;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.enqueue_citizen_auth_email(uuid,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enqueue_citizen_auth_email(uuid,text,text,text,text) TO haimechar_runtime;
 THEN
    RAISE EXCEPTION 'Invalid citizen token request';
  END IF;

  PERFORM 1 FROM public.citizen_accounts
    WHERE id = p_citizen_id AND status = 'active' FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT count(*)::integer INTO v_count
    FROM public.citizen_email_tokens
    WHERE citizen_id = p_citizen_id AND purpose = p_purpose
      AND created_at > now() - interval '24 hours';
  IF v_count >= 3 THEN RETURN NULL; END IF;

  UPDATE public.citizen_email_tokens SET consumed_at = now()
    WHERE citizen_id = p_citizen_id AND purpose = p_purpose
      AND consumed_at IS NULL;

  INSERT INTO public.citizen_email_tokens
    (citizen_id,purpose,token_hash,expires_at)
  VALUES
    (p_citizen_id,p_purpose,p_token_hash,
     now() + CASE WHEN p_purpose = 'verify_email' THEN interval '24 hours' ELSE interval '30 minutes' END)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$;
REVOKE ALL ON FUNCTION public.issue_citizen_email_token(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.issue_citizen_email_token(uuid,text,text) TO haimechar_runtime;

-- The public runtime can enqueue only citizen-auth messages, only to the
-- account's own registered address. It cannot read or write the outbox table.
CREATE OR REPLACE FUNCTION public.enqueue_citizen_auth_email(
  p_citizen_id uuid,
  p_message_type text,
  p_subject text,
  p_text_body text,
  p_idempotency_key text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_recipient text;
  v_id uuid;
BEGIN
  IF p_message_type NOT IN ('citizen_verification','citizen_password_reset')
     OR p_subject IS NULL OR char_length(p_subject) NOT BETWEEN 1 AND 200
     OR p_text_body IS NULL OR char_length(p_text_body) NOT BETWEEN 1 AND 20000
     OR p_idempotency_key IS NULL
     OR p_idempotency_key !~ '^citizen-(verify|reset):[0-9a-f-]{36}$' THEN
    RAISE EXCEPTION 'Invalid citizen email request';
  END IF;

  SELECT email INTO v_recipient
    FROM public.citizen_accounts
    WHERE id = p_citizen_id AND status = 'active';
  IF v_recipient IS NULL THEN
    RAISE EXCEPTION 'Citizen account unavailable';
  END IF;

  INSERT INTO public.email_outbox
    (recipient,message_type,subject,text_body,idempotency_key)
  VALUES
    (lower(btrim(v_recipient)),p_message_type,p_subject,p_text_body,p_idempotency_key)
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM public.email_outbox
      WHERE idempotency_key = p_idempotency_key;
  END IF;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.enqueue_citizen_auth_email(uuid,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enqueue_citizen_auth_email(uuid,text,text,text,text) TO haimechar_runtime;
