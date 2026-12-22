-- Habilita a gestão de pessoas pelo Administrador Sênior
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-22T19:53:05.555Z

CREATE OR REPLACE FUNCTION public.manage_senior_users(p_actor uuid, p_action text, p_target uuid, p_role text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  previous_roles text[];
  previous_state text;
  next_state text;
  fallback_master uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Ação não autorizada.' USING ERRCODE = '42501';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('invite','assign_role','deactivate','archive') THEN
    RAISE EXCEPTION 'Ação inválida.' USING ERRCODE = '22023';
  END IF;
  -- Serializa as alterações de papéis e a contagem que protege o último administrador.
  IF p_action <> 'invite' THEN
    LOCK TABLE public.user_roles IN SHARE ROW EXCLUSIVE MODE;
  END IF;
  IF NOT public.is_restricted_senior(p_actor) OR NOT EXISTS (
    SELECT 1 FROM auth.users u LEFT JOIN public.profiles p ON p.user_id = u.id
    WHERE u.id = p_actor AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until <= now())
      AND coalesce(p.status_conta,'') NOT IN ('suspensa','bloqueada')
      AND coalesce(u.raw_app_meta_data->>'senior_access_state','') NOT IN ('inactive','archived')
  ) THEN
    RAISE EXCEPTION 'Ação disponível apenas para Administrador Sênior ativo.' USING ERRCODE = '42501';
  END IF;
  IF p_action = 'invite' THEN RETURN; END IF;
  IF p_actor = p_target THEN
    RAISE EXCEPTION 'Você não pode alterar o papel, desativar ou arquivar a própria conta.' USING ERRCODE = '42501';
  END IF;

  SELECT CASE WHEN u.raw_app_meta_data->>'senior_access_state' IN ('inactive','archived')
      THEN u.raw_app_meta_data->>'senior_access_state'
      WHEN p.status_conta = 'bloqueada' OR u.banned_until > now() THEN 'inactive'
      WHEN p.status_conta = 'suspensa' THEN 'inactive' ELSE 'active' END
    INTO previous_state
    FROM auth.users u LEFT JOIN public.profiles p ON p.user_id = u.id
    WHERE u.id = p_target AND u.deleted_at IS NULL FOR UPDATE OF u;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conta não encontrada.' USING ERRCODE = 'P0002'; END IF;
  SELECT coalesce(array_agg(role::text ORDER BY role::text), ARRAY[]::text[]) INTO previous_roles
    FROM public.user_roles WHERE user_id = p_target;
  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE role = 'master') THEN
    SELECT user_id INTO fallback_master FROM public.user_roles WHERE role = 'admin' ORDER BY created_at, user_id LIMIT 1;
  END IF;
  IF 'master' = ANY(previous_roles) OR p_target = fallback_master THEN
    RAISE EXCEPTION 'A conta Master não pode ser alterada, desativada ou arquivada.' USING ERRCODE = '42501';
  END IF;

  IF p_action = 'assign_role' THEN
    -- Só é possível delegar o próprio nível de acesso ou um papel sem privilégios administrativos.
    IF p_role IS NULL OR p_role NOT IN ('user','senior') OR NOT previous_roles <@ ARRAY['user','senior']::text[]
      OR EXISTS (SELECT 1 FROM public.app_user_roles WHERE user_id = p_target) THEN
      RAISE EXCEPTION 'Seu perfil permite visualizar, mas não alterar configurações do sistema.' USING ERRCODE = '42501';
    END IF;
    IF previous_state <> 'active' THEN
      RAISE EXCEPTION 'Só é possível alterar o papel de uma conta com acesso liberado.' USING ERRCODE = '23514';
    END IF;
    IF previous_roles = ARRAY[p_role] THEN RETURN; END IF;
    DELETE FROM public.user_roles WHERE user_id = p_target AND role::text IN ('user','senior') AND role::text <> p_role;
    INSERT INTO public.user_roles (user_id,role) VALUES (p_target,p_role::public.app_role) ON CONFLICT (user_id,role) DO NOTHING;
    INSERT INTO public.audit_logs (actor_id,action,resource_type,resource_id,previous_value,new_value)
      VALUES (p_actor,'senior_role_assigned','users',p_target::text,jsonb_build_object('roles',previous_roles),jsonb_build_object('role',p_role));
    RETURN;
  END IF;

  IF previous_state = 'archived' OR (p_action = 'deactivate' AND previous_state = 'inactive') THEN RETURN; END IF;
  IF previous_state = 'active' AND ('admin' = ANY(previous_roles) OR 'senior' = ANY(previous_roles)) AND NOT EXISTS (
    SELECT 1 FROM auth.users u LEFT JOIN public.profiles p ON p.user_id = u.id
    WHERE u.id <> p_target AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until <= now())
      AND coalesce(p.status_conta,'') NOT IN ('suspensa','bloqueada')
      AND coalesce(u.raw_app_meta_data->>'senior_access_state','') NOT IN ('inactive','archived')
      AND (EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = u.id AND r.role = 'master')
        OR (EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = u.id AND r.role = 'admin')
          AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = u.id AND r.role::text IN ('senior','financeiro','comercial','marketing','administracao','desenvolvimento'))))
  ) THEN
    RAISE EXCEPTION 'Não é possível desativar ou arquivar o último administrador ativo.' USING ERRCODE = '23514';
  END IF;

  next_state := CASE WHEN p_action = 'archive' THEN 'archived' ELSE 'inactive' END;
  UPDATE auth.users SET banned_until = 'infinity'::timestamptz, updated_at = now(),
    raw_app_meta_data = coalesce(raw_app_meta_data,'{}'::jsonb) || jsonb_build_object('senior_access_state',next_state)
    WHERE id = p_target;
  DELETE FROM auth.sessions WHERE user_id = p_target;
  UPDATE public.profiles SET status_conta = CASE WHEN next_state = 'archived' THEN 'bloqueada' ELSE 'suspensa' END
    WHERE user_id = p_target;
  INSERT INTO public.audit_logs (actor_id,action,resource_type,resource_id,previous_value,new_value)
    VALUES (p_actor,CASE WHEN next_state = 'archived' THEN 'senior_account_archived' ELSE 'senior_account_deactivated' END,
      'users',p_target::text,jsonb_build_object('access_state',previous_state),jsonb_build_object('access_state',next_state));
END;
$$;
REVOKE ALL ON FUNCTION public.manage_senior_users(uuid,text,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.manage_senior_users(uuid,text,uuid,text) TO service_role;

-- Sessões de contas desativadas não podem continuar usando a API com um JWT ainda não expirado.
CREATE OR REPLACE FUNCTION public.require_unblocked_managed_account()
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM auth.users u WHERE u.id = auth.uid()
      AND u.raw_app_meta_data->>'senior_access_state' IN ('inactive','archived')
  ) THEN
    RAISE EXCEPTION 'O acesso desta conta está bloqueado.' USING ERRCODE = '42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.require_unblocked_managed_account() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.require_unblocked_managed_account() TO anon, authenticated, service_role, authenticator;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_db_role_setting s CROSS JOIN LATERAL unnest(s.setconfig) AS cfg(setting)
     WHERE (s.setrole = 0 OR s.setrole = 'authenticator'::regrole) AND (s.setdatabase = 0 OR s.setdatabase = (SELECT oid FROM pg_catalog.pg_database WHERE datname = current_database()))
       AND cfg.setting LIKE 'pgrst.db_pre_request=%' AND cfg.setting <> 'pgrst.db_pre_request=public.require_unblocked_managed_account') THEN
    RAISE EXCEPTION 'Já existe uma proteção de API que precisa ser preservada.';
  END IF;
END;
$$;
ALTER ROLE authenticator SET pgrst.db_pre_request = 'public.require_unblocked_managed_account';
NOTIFY pgrst, 'reload config';
NOTIFY pgrst, 'reload schema';
