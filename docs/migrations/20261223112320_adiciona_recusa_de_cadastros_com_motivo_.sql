-- Adiciona recusa de cadastros com motivo e auditoria
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-23T14:23:20.460Z

-- Decisions must go through the RPCs, never through direct table updates.
ALTER TABLE public.divulgador_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rbac_no_direct_registration_updates ON public.divulgador_requests;
CREATE POLICY rbac_no_direct_registration_updates ON public.divulgador_requests
  AS RESTRICTIVE FOR UPDATE TO anon, authenticated USING (false) WITH CHECK (false);

CREATE OR REPLACE FUNCTION public.rbac_reject_registration(p_target uuid, p_reason text, p_confirmed boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  actor uuid := auth.uid();
  reason text := regexp_replace(p_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  target_roles text[];
  account auth.users;
  profile_status text;
  old_state text;
  request_id uuid;
BEGIN
  IF NOT public.can_review_promoter_requests(actor) OR p_target IS NULL OR p_target = actor THEN
    RAISE EXCEPTION 'Sem permissão para recusar este cadastro.' USING ERRCODE = '42501';
  END IF;
  IF p_confirmed IS DISTINCT FROM true OR coalesce(char_length(reason), 0) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Informe um motivo de até 500 caracteres e confirme a recusa.' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(51202323);
  IF NOT public.can_review_promoter_requests(actor) THEN
    RAISE EXCEPTION 'Sem permissão para recusar este cadastro.' USING ERRCODE = '42501';
  END IF;
  target_roles := public.rbac_central_roles(p_target);
  IF target_roles && ARRAY['master','master_admin','senior','admin','comercial','curadoria','financeiro','marketing','administracao','desenvolvimento'] THEN
    RAISE EXCEPTION 'Não é possível recusar uma conta administrativa.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO account FROM auth.users WHERE id = p_target AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conta indisponível.' USING ERRCODE = 'P0002'; END IF;
  SELECT status_conta INTO profile_status FROM public.profiles WHERE user_id = p_target FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conta sem cadastro.' USING ERRCODE = 'P0002'; END IF;
  SELECT id INTO request_id FROM public.divulgador_requests WHERE user_id = p_target AND status = 'pendente' FOR UPDATE;
  old_state := public.rbac_central_state(account.raw_app_meta_data, account.banned_until, profile_status);
  IF old_state <> 'pending' AND NOT (old_state = 'active' AND request_id IS NOT NULL) THEN
    RAISE EXCEPTION 'A conta não tem cadastro pendente.' USING ERRCODE = '23514';
  END IF;

  IF request_id IS NOT NULL THEN
    UPDATE public.divulgador_requests SET status = 'recusado', admin_notes = reason WHERE id = request_id;
  END IF;
  UPDATE public.profiles SET status_conta = 'bloqueada' WHERE user_id = p_target;
  UPDATE auth.users SET banned_until = 'infinity'::timestamptz, updated_at = now(),
    raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('senior_access_state', 'inactive')
  WHERE id = p_target;
  DELETE FROM auth.sessions WHERE user_id = p_target;

  INSERT INTO public.audit_logs(actor_id, action, resource_type, resource_id, previous_value, new_value, reason, created_at)
  VALUES (actor, 'cadastro recusado', 'users', p_target::text,
    jsonb_strip_nulls(jsonb_build_object('access_state', old_state, 'request_id', request_id, 'solicitação', CASE WHEN request_id IS NOT NULL THEN 'pendente' END)),
    jsonb_strip_nulls(jsonb_build_object('access_state', 'inactive', 'request_id', request_id, 'solicitação', CASE WHEN request_id IS NOT NULL THEN 'recusado' END)),
    reason, now());
END;
$$;
REVOKE ALL ON FUNCTION public.rbac_reject_registration(uuid,text,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbac_reject_registration(uuid,text,boolean) TO authenticated;

-- Keep the existing approval path (including WhatsApp verification), but remove the
-- legacy rejection path that did not require confirmation or inactivate the account.
CREATE OR REPLACE FUNCTION public.decide_divulgador_request(p_request uuid, p_status text, p_notes text DEFAULT NULL::text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  target uuid;
  verified_at timestamptz;
  actor uuid := auth.uid();
  target_roles text[];
BEGIN
  IF p_status IS DISTINCT FROM 'aprovado' OR NOT public.can_review_promoter_requests(actor) THEN
    RAISE EXCEPTION 'Use a confirmação de recusa para recusar um cadastro.' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(51202323);
  IF NOT public.can_review_promoter_requests(actor) THEN
    RAISE EXCEPTION 'Sem permissão para decidir este pedido.' USING ERRCODE = '42501';
  END IF;
  SELECT r.user_id INTO target FROM public.divulgador_requests r WHERE r.id = p_request AND r.status = 'pendente';
  IF target IS NULL THEN RAISE EXCEPTION 'O pedido não está mais pendente'; END IF;
  IF actor = target THEN RAISE EXCEPTION 'Não é possível decidir o próprio cadastro' USING ERRCODE = '42501'; END IF;
  target_roles := public.rbac_central_roles(target);
  IF (NOT public.has_admin_area('tecnica') AND target_roles && ARRAY['master','master_admin','senior']) OR
     (NOT public.has_admin_area('governanca') AND target_roles && ARRAY['admin','comercial','curadoria','financeiro','marketing','administracao','desenvolvimento']) THEN
    RAISE EXCEPTION 'Sem permissão para alterar esta conta.' USING ERRCODE = '42501';
  END IF;
  SELECT CASE WHEN p.whatsapp_verificado AND p.status_conta = 'ativa' THEN p.whatsapp_confirmado_em END INTO verified_at
    FROM public.profiles p WHERE p.user_id = target FOR UPDATE;
  UPDATE public.divulgador_requests SET status = 'aprovado', admin_notes = nullif(btrim(left(p_notes,1000)),''),
    verification_status = CASE WHEN verified_at IS NOT NULL THEN 'confirmado' ELSE verification_status END,
    identity_verified_at = CASE WHEN verified_at IS NOT NULL THEN coalesce(identity_verified_at,verified_at) ELSE identity_verified_at END
  WHERE id = p_request AND user_id = target AND status = 'pendente';
  IF NOT FOUND THEN RAISE EXCEPTION 'O pedido não está mais pendente'; END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.decide_divulgador_request(uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decide_divulgador_request(uuid,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.rbac_reject_registration(p_target uuid, p_reason text, p_confirmed boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  actor uuid := auth.uid();
  reason text := regexp_replace(p_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  target_roles text[];
  account auth.users;
  profile_status text;
  old_state text;
  request_id uuid;
  prior_verify text := current_setting('app.whatsapp_verify', true);
BEGIN
  IF NOT public.can_review_promoter_requests(actor) OR p_target IS NULL OR p_target = actor THEN
    RAISE EXCEPTION 'Sem permissão para recusar este cadastro.' USING ERRCODE = '42501';
  END IF;
  IF p_confirmed IS DISTINCT FROM true OR coalesce(char_length(reason), 0) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Informe um motivo de até 500 caracteres e confirme a recusa.' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(51202323);
  IF NOT public.can_review_promoter_requests(actor) THEN
    RAISE EXCEPTION 'Sem permissão para recusar este cadastro.' USING ERRCODE = '42501';
  END IF;
  target_roles := public.rbac_central_roles(p_target);
  IF target_roles && ARRAY['master','master_admin','senior','admin','comercial','curadoria','financeiro','marketing','administracao','desenvolvimento'] THEN
    RAISE EXCEPTION 'Não é possível recusar uma conta administrativa.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO account FROM auth.users WHERE id = p_target AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conta indisponível.' USING ERRCODE = 'P0002'; END IF;
  SELECT status_conta INTO profile_status FROM public.profiles WHERE user_id = p_target FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conta sem cadastro.' USING ERRCODE = 'P0002'; END IF;
  SELECT id INTO request_id FROM public.divulgador_requests WHERE user_id = p_target AND status = 'pendente' FOR UPDATE;
  old_state := public.rbac_central_state(account.raw_app_meta_data, account.banned_until, profile_status);
  IF old_state <> 'pending' AND NOT (old_state = 'active' AND request_id IS NOT NULL) THEN
    RAISE EXCEPTION 'A conta não tem cadastro pendente.' USING ERRCODE = '23514';
  END IF;

  IF request_id IS NOT NULL THEN
    UPDATE public.divulgador_requests SET status = 'recusado', admin_notes = reason WHERE id = request_id;
  END IF;
  -- Use the same trusted status-write path as the approval and account-management routines.
  PERFORM set_config('app.whatsapp_verify', 'on', true);
  UPDATE public.profiles SET status_conta = 'bloqueada' WHERE user_id = p_target;
  PERFORM set_config('app.whatsapp_verify', coalesce(prior_verify, 'off'), true);
  UPDATE auth.users SET banned_until = 'infinity'::timestamptz, updated_at = now(),
    raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('senior_access_state', 'inactive')
  WHERE id = p_target;
  DELETE FROM auth.sessions WHERE user_id = p_target;

  INSERT INTO public.audit_logs(actor_id, action, resource_type, resource_id, previous_value, new_value, reason, created_at)
  VALUES (actor, 'cadastro recusado', 'users', p_target::text,
    jsonb_strip_nulls(jsonb_build_object('access_state', old_state, 'request_id', request_id, 'solicitação', CASE WHEN request_id IS NOT NULL THEN 'pendente' END)),
    jsonb_strip_nulls(jsonb_build_object('access_state', 'inactive', 'request_id', request_id, 'solicitação', CASE WHEN request_id IS NOT NULL THEN 'recusado' END)),
    reason, now());
END;
$$;
