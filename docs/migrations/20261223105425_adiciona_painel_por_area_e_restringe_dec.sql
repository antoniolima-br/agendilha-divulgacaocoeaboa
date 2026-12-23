-- Adiciona painel por área e restringe decisões de cadastro na Curadoria
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-23T13:54:25.719Z

CREATE OR REPLACE FUNCTION public.rbac_guard_own_access_fields() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user IN ('authenticated','anon') AND OLD.user_id = auth.uid() AND (
    NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.role IS DISTINCT FROM OLD.role OR
    NEW.user_type IS DISTINCT FROM OLD.user_type OR NEW.status_conta IS DISTINCT FROM OLD.status_conta
  ) THEN RAISE EXCEPTION 'Você não pode alterar o próprio perfil de acesso.' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.rbac_guard_own_access_fields() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER rbac_guard_own_access_fields BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.rbac_guard_own_access_fields();

DROP POLICY IF EXISTS rbac_private_submission_area ON public.submissions;
CREATE POLICY rbac_private_submission_area ON public.submissions AS RESTRICTIVE FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()) OR (SELECT public.has_admin_area('curadoria')));

CREATE OR REPLACE FUNCTION public.rbac_audit_auth_access_changes() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE previous jsonb; next_value jsonb;
BEGIN
  previous := jsonb_build_object('vip', coalesce(OLD.raw_app_meta_data->>'central_vip'='true',false), 'access_state', OLD.raw_app_meta_data->>'senior_access_state', 'operation_access', OLD.raw_app_meta_data->>'operation_access', 'banned_until', OLD.banned_until);
  next_value := jsonb_build_object('vip', coalesce(NEW.raw_app_meta_data->>'central_vip'='true',false), 'access_state', NEW.raw_app_meta_data->>'senior_access_state', 'operation_access', NEW.raw_app_meta_data->>'operation_access', 'banned_until', NEW.banned_until);
  IF previous IS DISTINCT FROM next_value THEN
    INSERT INTO public.audit_logs (actor_id, action, resource_type, resource_id, previous_value, new_value)
    VALUES (coalesce(auth.uid(), nullif(current_setting('app.rbac_actor',true),'')::uuid), 'account_auth_access_changed', 'users', NEW.id::text, previous, next_value);
  END IF;
  RETURN NULL;
END; $$;
REVOKE ALL ON FUNCTION public.rbac_audit_auth_access_changes() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER rbac_audit_auth_access_changes AFTER UPDATE OF raw_app_meta_data, banned_until ON auth.users FOR EACH ROW EXECUTE FUNCTION public.rbac_audit_auth_access_changes();

CREATE OR REPLACE FUNCTION public.rbac_central_audit_profile() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid; log_action text; previous jsonb; next_value jsonb;
BEGIN
 IF TG_OP='INSERT' THEN
   SELECT nullif(raw_app_meta_data->'admin_account_setup'->>'actor','')::uuid INTO actor FROM auth.users WHERE id=NEW.user_id;
   IF actor IS NOT NULL THEN RETURN NULL; END IF;
   log_action:='account_created';
   next_value:=jsonb_build_object('name',NEW.responsible_name,'status',NEW.status_conta,'profile',NEW.user_type,'role',NEW.role);
 ELSE
   previous:=jsonb_build_object('status',OLD.status_conta,'profile',OLD.user_type,'role',OLD.role);
   next_value:=jsonb_build_object('status',NEW.status_conta,'profile',NEW.user_type,'role',NEW.role);
   IF previous IS NOT DISTINCT FROM next_value THEN RETURN NULL; END IF;
   log_action:=CASE WHEN OLD.status_conta IS DISTINCT FROM NEW.status_conta THEN 'account_status_changed' ELSE 'account_profile_changed' END;
 END IF;
 INSERT INTO public.audit_logs(actor_id,action,resource_type,resource_id,previous_value,new_value)
 VALUES(coalesce(auth.uid(),nullif(current_setting('app.rbac_actor',true),'')::uuid,NEW.user_id),log_action,'users',NEW.user_id::text,previous,next_value);
 RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER rbac_central_audit_profile AFTER INSERT OR UPDATE OF status_conta, user_type, role ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.rbac_central_audit_profile();

CREATE OR REPLACE FUNCTION public.rbac_audit_registration_decision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF OLD.status IS DISTINCT FROM NEW.status THEN
   INSERT INTO public.audit_logs(actor_id,action,resource_type,resource_id,previous_value,new_value)
   VALUES(coalesce(auth.uid(), NEW.reviewed_by), CASE NEW.status WHEN 'aprovado' THEN 'divulgador_approved' WHEN 'recusado' THEN 'divulgador_rejected' ELSE 'registration_status_changed' END, 'users', NEW.user_id::text,
     jsonb_build_object('request_id',NEW.id,'status',OLD.status),jsonb_build_object('request_id',NEW.id,'status',NEW.status));
 END IF;
 RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.rbac_audit_registration_decision() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER rbac_audit_registration_decision AFTER UPDATE OF status ON public.divulgador_requests FOR EACH ROW EXECUTE FUNCTION public.rbac_audit_registration_decision();

CREATE OR REPLACE FUNCTION public.decide_divulgador_request(p_request uuid, p_status text, p_notes text DEFAULT NULL::text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  target uuid;
  verified_at timestamptz;
  actor uuid := auth.uid();
  target_roles text[];
  leadership boolean;
BEGIN
  IF actor IS NULL OR p_status IS NULL OR p_status NOT IN ('aprovado','recusado') OR NOT public.can_review_promoter_requests(actor) THEN
    RAISE EXCEPTION 'Sem permissão para decidir este pedido' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(51202323);
  leadership := public.has_admin_area('governanca');
  IF NOT public.can_review_promoter_requests(actor) OR (NOT leadership AND p_status <> 'aprovado') THEN
    RAISE EXCEPTION 'Seu perfil só permite aprovar cadastros.' USING ERRCODE='42501';
  END IF;
  SELECT r.user_id INTO target FROM public.divulgador_requests r WHERE r.id=p_request AND r.status='pendente';
  IF target IS NULL THEN RAISE EXCEPTION 'O pedido não está mais pendente'; END IF;
  IF actor=target THEN RAISE EXCEPTION 'Não é possível decidir o próprio cadastro' USING ERRCODE='42501'; END IF;
  target_roles := public.rbac_central_roles(target);
  IF (NOT public.has_admin_area('tecnica') AND target_roles && ARRAY['master','master_admin','senior']) OR
     (NOT leadership AND target_roles && ARRAY['admin','comercial','curadoria','financeiro','marketing','administracao','desenvolvimento']) THEN
    RAISE EXCEPTION 'Sem permissão para alterar esta conta.' USING ERRCODE='42501';
  END IF;
  SELECT CASE WHEN p.whatsapp_verificado AND p.status_conta='ativa' THEN p.whatsapp_confirmado_em END INTO verified_at FROM public.profiles p WHERE p.user_id=target FOR UPDATE;
  UPDATE public.divulgador_requests SET status=p_status,admin_notes=nullif(btrim(left(p_notes,1000)),''),verification_status=CASE WHEN p_status='aprovado' AND verified_at IS NOT NULL THEN 'confirmado' ELSE verification_status END,identity_verified_at=CASE WHEN p_status='aprovado' AND verified_at IS NOT NULL THEN coalesce(identity_verified_at,verified_at) ELSE identity_verified_at END WHERE id=p_request AND user_id=target AND status='pendente';
  IF NOT FOUND THEN RAISE EXCEPTION 'O pedido não está mais pendente'; END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.decide_divulgador_request(uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decide_divulgador_request(uuid,text,text) TO authenticated;
