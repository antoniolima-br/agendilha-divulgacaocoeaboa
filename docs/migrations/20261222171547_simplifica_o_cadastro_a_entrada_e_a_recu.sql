-- Simplifica o cadastro, a entrada e a recuperação de divulgadores
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-22T20:15:47.777Z

CREATE TABLE IF NOT EXISTS public.divulgador_registration_logins (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  phone text NOT NULL UNIQUE CHECK (phone ~ '^[1-9][0-9]9[0-9]{8}$'),
  email text NOT NULL UNIQUE
);
ALTER TABLE public.divulgador_registration_logins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.divulgador_registration_logins FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.finish_divulgador_registration(p_user uuid,p_phone text,p_email text,p_name text,p_kind text,p_project text,p_city text,p_neighborhood text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE prior_setting text := pg_catalog.current_setting('app.whatsapp_verify',true);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=p_user AND u.raw_app_meta_data->'divulgador_registration'='true'::jsonb) THEN
    RAISE EXCEPTION 'Conta incompatível com cadastro de divulgador' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.divulgador_registration_logins(user_id,phone,email) VALUES(p_user,p_phone,p_email);
  PERFORM pg_catalog.set_config('app.whatsapp_verify','on',true);
  UPDATE public.profiles SET email=p_email,phone='55'||p_phone,company_name=p_project,company_type=p_kind,
    address_city=nullif(p_city,''),address_neighborhood=nullif(p_neighborhood,''),onboarding_completed=true,status_conta='ativa'
    WHERE user_id=p_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'Perfil não encontrado'; END IF;
  PERFORM pg_catalog.set_config('app.whatsapp_verify',coalesce(prior_setting,'off'),true);
  INSERT INTO public.divulgador_requests(user_id,nome,whatsapp,tipo_divulgador,motivo)
    VALUES(p_user,p_name,p_phone,p_kind,p_project);
END $$;
REVOKE ALL ON FUNCTION public.finish_divulgador_registration(uuid,text,text,text,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.finish_divulgador_registration(uuid,text,text,text,text,text,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.lookup_divulgador_login_email(p_identifier text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT u.email FROM public.divulgador_registration_logins l JOIN auth.users u ON u.id=l.user_id
  JOIN public.profiles p ON p.user_id=l.user_id
  WHERE (l.phone=p_identifier OR l.email=p_identifier) AND p.status_conta='ativa' LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.lookup_divulgador_login_email(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.lookup_divulgador_login_email(text) TO service_role;

CREATE OR REPLACE FUNCTION public.apply_divulgador_request_approval()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE actor uuid := auth.uid();
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  IF NOT public.can_review_promoter_requests(actor) OR OLD.status <> 'pendente' THEN RAISE EXCEPTION 'Sem permissão para decidir este pedido' USING ERRCODE='42501'; END IF;
  NEW.reviewed_by := actor;
  NEW.reviewed_at := now();
  IF NEW.status = 'aprovado' THEN
    IF NOT public.is_admin_or_master(actor) OR actor = NEW.user_id THEN RAISE EXCEPTION 'Somente um administrador pode liberar outro perfil' USING ERRCODE='42501'; END IF;
    IF (NEW.verification_status IS DISTINCT FROM 'confirmado' OR NEW.identity_verified_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM public.divulgador_registration_logins l WHERE l.user_id=NEW.user_id) THEN
      RAISE EXCEPTION 'Confirmação de identidade pelo WhatsApp pendente';
    END IF;
    UPDATE public.profiles SET user_type='divulgador'
      WHERE user_id=NEW.user_id AND status_conta='ativa' AND lower(coalesce(user_type,'')) IN ('','public','publico','usuario','divulgador','promotor','promoter')
        AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id=NEW.user_id AND r.role::text <> 'user');
    IF NOT FOUND THEN RAISE EXCEPTION 'A conta não está ativa ou não é elegível'; END IF;
    WITH cancelled AS (UPDATE public.divulgador_access_invites SET cancelled_at=now() WHERE user_id=NEW.user_id AND accepted_at IS NULL AND cancelled_at IS NULL RETURNING id)
      INSERT INTO public.divulgador_access_history(user_id,actor_id,action,reference_id) SELECT NEW.user_id,actor,'invite_cancelled',id FROM cancelled;
    INSERT INTO public.divulgador_access_history(user_id,actor_id,action,reference_id) VALUES(NEW.user_id,actor,'approved',NEW.id);
    INSERT INTO public.app_notifications(user_id,type,title,body,link,entity_table,entity_id)
      VALUES(NEW.user_id,'divulgador_request_approved','Boa! Agora você é Divulgador','Já pode cadastrar e divulgar seus eventos.','/meus-eventos','divulgador_requests',NEW.id);
  ELSIF NEW.status = 'recusado' THEN
    INSERT INTO public.divulgador_access_history(user_id,actor_id,action,reference_id) VALUES(NEW.user_id,actor,'rejected',NEW.id);
    INSERT INTO public.app_notifications(user_id,type,title,body,link,entity_table,entity_id)
      VALUES(NEW.user_id,'divulgador_request_rejected','Pedido de Divulgador não aprovado',coalesce(NEW.admin_notes,'Fala com a gente pra entender o próximo passo.'),'/divulgador/status','divulgador_requests',NEW.id);
  ELSE RAISE EXCEPTION 'Decisão inválida';
  END IF;
  RETURN NEW;
END $$;
