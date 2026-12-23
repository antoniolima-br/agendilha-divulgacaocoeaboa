-- Separa o cadastro sem código da aprovação de divulgador
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-23T18:35:20.435Z

CREATE OR REPLACE FUNCTION public.finish_divulgador_registration(p_user uuid, p_phone text, p_email text, p_name text, p_kind text, p_project text, p_city text, p_neighborhood text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE prior_setting text := pg_catalog.current_setting('app.whatsapp_verify', true);
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM auth.users u
    WHERE u.id = p_user AND u.last_sign_in_at IS NULL AND u.banned_until > now()
      AND u.raw_app_meta_data->'divulgador_registration' = 'true'::jsonb
      AND u.email = p_email AND u.email = '55' || p_phone || '@phone.agendilha.app'
  ) THEN
    RAISE EXCEPTION 'Conta incompatível com cadastro público' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.divulgador_registration_logins(user_id, phone, email) VALUES (p_user, p_phone, p_email);
  PERFORM pg_catalog.set_config('app.whatsapp_verify', 'on', true);
  UPDATE public.profiles SET email = p_email, phone = '55' || p_phone,
    onboarding_completed = true, status_conta = 'ativa'
  WHERE user_id = p_user AND status_conta = 'pendente'
    AND lower(coalesce(user_type, '')) IN ('', 'public', 'publico', 'usuario')
    AND role = 'public' AND NOT coalesce(whatsapp_verificado, false);
  IF NOT FOUND THEN RAISE EXCEPTION 'Perfil público inicial não encontrado'; END IF;
  PERFORM pg_catalog.set_config('app.whatsapp_verify', coalesce(prior_setting, 'off'), true);
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.finish_divulgador_registration(uuid,text,text,text,text,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_divulgador_registration(uuid,text,text,text,text,text,text,text) TO service_role;
