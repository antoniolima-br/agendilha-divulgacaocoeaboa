-- Habilita a gestão de administradores sênior para contas Master
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-22T22:34:19.577Z

CREATE OR REPLACE FUNCTION public.manage_senior_users(p_actor uuid, p_action text, p_target uuid, p_role text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  previous_roles text[];
  previous_state text;
  next_state text;
  fallback_master uuid;
  senior_actor boolean;
  master_actor boolean;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Ação não autorizada.' USING ERRCODE = '42501';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('invite','create','assign_role','deactivate','archive','reset_password') THEN
    RAISE EXCEPTION 'Ação inválida.' USING ERRCODE = '22023';
  END IF;
  LOCK TABLE public.user_roles IN SHARE ROW EXCLUSIVE MODE;
  senior_actor := public.is_restricted_senior(p_actor);
  master_actor := public.is_master(p_actor);
  IF NOT (senior_actor OR public.is_admin_or_master(p_actor)) OR NOT EXISTS (
    SELECT 1 FROM auth.users u LEFT JOIN public.profiles p ON p.user_id = u.id
    WHERE u.id = p_actor AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until <= now())
      AND coalesce(p.status_conta,'') NOT IN ('suspensa','bloqueada')
      AND coalesce(u.raw_app_meta_data->>'senior_access_state','') NOT IN ('inactive','archived')
  ) OR (senior_actor AND p_action IN ('create','reset_password'))
    OR (NOT senior_actor AND p_action IN ('invite','archive'))
    OR (p_action = 'assign_role' AND NOT (senior_actor OR master_actor)) THEN
    RAISE EXCEPTION 'Ação não autorizada para este perfil.' USING ERRCODE = '42501';
  END IF;
  IF p_action IN ('invite','create') THEN RETURN; END IF;
  IF p_actor = p_target AND p_action <> 'reset_password' THEN
    RAISE EXCEPTION 'Você não pode alterar o papel, desativar ou arquivar a própria conta.' USING ERRCODE = '42501';
  END IF;

  SELECT CASE WHEN u.raw_app_meta_data->>'senior_access_state' IN ('inactive','archived')
      THEN u.raw_app_meta_data->>'senior_access_state'
      WHEN p.status_conta IN ('bloqueada','suspensa') OR u.banned_until > now() THEN 'inactive'
      ELSE 'active' END
    INTO previous_state
    FROM auth.users u LEFT JOIN public.profiles p ON p.user_id = u.id
    WHERE u.id = p_target AND u.deleted_at IS NULL FOR UPDATE OF u;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conta não encontrada.' USING ERRCODE = 'P0002'; END IF;
  SELECT coalesce(array_agg(role::text ORDER BY role::text), ARRAY[]::text[]) INTO previous_roles
    FROM public.user_roles WHERE user_id = p_target;
  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE role = 'master') THEN
    SELECT user_id INTO fallback_master FROM public.user_roles WHERE role = 'admin' ORDER BY created_at, user_id LIMIT 1;
  END IF;
  IF p_action = 'reset_password' THEN
    IF previous_state <> 'active' THEN
      RAISE EXCEPTION 'Só é possível redefinir a senha de uma conta ativa.' USING ERRCODE = '23514';
    END IF;
    IF p_actor <> p_target AND NOT master_actor AND p_actor IS DISTINCT FROM fallback_master
      AND ('master' = ANY(previous_roles) OR p_target = fallback_master) THEN
      RAISE EXCEPTION 'Apenas um Master pode redefinir a senha desta conta.' USING ERRCODE = '42501';
    END IF;
    RETURN;
  END IF;
  IF 'master' = ANY(previous_roles) OR p_target = fallback_master THEN
    RAISE EXCEPTION 'A conta Master não pode ser alterada, desativada ou arquivada.' USING ERRCODE = '42501';
  END IF;

  IF p_action = 'assign_role' THEN
    IF p_role IS NULL OR p_role NOT IN ('user','senior') OR NOT previous_roles <@ ARRAY['user','senior']::text[]
      OR EXISTS (SELECT 1 FROM public.app_user_roles WHERE user_id = p_target) THEN
      RAISE EXCEPTION 'Não é possível atribuir este papel a esta conta.' USING ERRCODE = '42501';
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

  IF previous_state = 'archived' THEN RETURN; END IF;
  IF previous_state = 'active' AND ('admin' = ANY(previous_roles) OR 'senior' = ANY(previous_roles)) AND NOT EXISTS (
    SELECT 1 FROM auth.users u LEFT JOIN public.profiles p ON p.user_id = u.id
    WHERE u.id <> p_target AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until <= now())
      AND coalesce(p.status_conta,'') NOT IN ('suspensa','bloqueada')
      AND coalesce(u.raw_app_meta_data->>'senior_access_state','') NOT IN ('inactive','archived')
      AND public.is_admin_or_master(u.id) AND NOT public.is_restricted_senior(u.id)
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
    VALUES (p_actor,CASE WHEN p_action = 'archive' THEN 'senior_account_archived' WHEN senior_actor THEN 'senior_account_deactivated' ELSE 'admin_account_deactivated' END,
      'users',p_target::text,jsonb_build_object('access_state',previous_state),jsonb_build_object('access_state',next_state));
END;
$function$;
