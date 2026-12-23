-- Adiciona Central de Usuários com permissões e auditoria
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-23T13:44:22.190Z

CREATE OR REPLACE FUNCTION public.current_admin_areas() RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce((SELECT CASE ur.role
   WHEN 'master' THEN ARRAY['comercial','curadoria','financeiro','marketing','governanca','tecnica','usuarios']
   WHEN 'senior' THEN ARRAY['comercial','curadoria','financeiro','marketing','governanca','usuarios']
   WHEN 'admin' THEN CASE
     WHEN u.raw_app_meta_data->>'operation_access'='blocked' THEN ARRAY[]::text[]
     WHEN ur.subrole IN ('curadoria','financeiro','marketing') THEN ARRAY[ur.subrole,'usuarios']
     ELSE ARRAY[ur.subrole] END
   ELSE ARRAY[]::text[] END
 FROM public.user_roles ur JOIN auth.users u ON u.id=ur.user_id
 WHERE ur.user_id=auth.uid() AND public.rbac_account_active(ur.user_id)),ARRAY[]::text[]);
$$;

CREATE OR REPLACE FUNCTION public.rbac_central_can_read(p_target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT public.has_admin_area('usuarios') AND EXISTS(SELECT 1 FROM auth.users WHERE id=p_target AND deleted_at IS NULL);
$$;

CREATE OR REPLACE FUNCTION public.rbac_list_users() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.has_admin_area('usuarios') THEN RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
 'id',u.id,'email',CASE WHEN split_part(u.email,'@',2)<>'phone.agendilha.app' THEN u.email END,
 'created_at',u.created_at,'last_sign_in_at',u.last_sign_in_at,
 'responsible_name',coalesce(nullif(p.responsible_name,''),u.raw_user_meta_data->>'name',u.raw_user_meta_data->>'full_name'),
 'phone',coalesce(p.phone,p.whatsapp_phone,u.phone),'address_neighborhood',p.address_neighborhood,
 'system_roles',r.roles,'is_master','master'=ANY(r.roles),'is_admin',r.admin,
 'access_state',public.rbac_central_state(u.raw_app_meta_data,u.banned_until,p.status_conta),
 'pending_request',req.pending,
 'is_registered', cardinality(r.roles)=0 OR (NOT r.admin AND NOT req.pending AND p.status_conta='ativa' AND lower(coalesce(p.user_type,'')) NOT IN ('divulgador','promotor','promoter')),
 'vip',coalesce(u.raw_app_meta_data->>'central_vip'='true',false),
 'source',CASE WHEN u.raw_app_meta_data ? 'admin_account_setup' THEN 'Central de Usuários' WHEN u.raw_app_meta_data ? 'bonus_invite_hash' THEN 'Convite' WHEN split_part(u.email,'@',2)='phone.agendilha.app' OR u.email IS NULL AND u.phone IS NOT NULL THEN 'WhatsApp' WHEN u.raw_app_meta_data->>'provider'='google' THEN 'Google' WHEN u.email IS NOT NULL THEN 'E-mail' ELSE 'Não informada' END
 ) ORDER BY u.created_at DESC,u.id),'[]'::jsonb)
 FROM auth.users u LEFT JOIN public.profiles p ON p.user_id=u.id
 CROSS JOIN LATERAL (SELECT rr.roles,rr.roles && ARRAY['master','master_admin','senior','admin','comercial','curadoria','financeiro','marketing','administracao','desenvolvimento'] AS admin FROM (SELECT public.rbac_central_roles(u.id) AS roles) rr) r
 CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM public.divulgador_requests d WHERE d.user_id=u.id AND d.status='pendente') AS pending) req
 WHERE u.deleted_at IS NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.rbac_central_change(p_ids uuid[], p_action text, p_fields jsonb DEFAULT '{}'::jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); target uuid; leadership boolean; master boolean; roles text[]; u auth.users; p public.profiles; old_state text; next_state text; before_value jsonb; after_value jsonb; affected integer:=0; review_id uuid; prior_verify text:=current_setting('app.whatsapp_verify',true);
BEGIN
 IF actor IS NULL OR NOT coalesce(cardinality(p_ids) BETWEEN 1 AND 100,false) THEN RAISE EXCEPTION 'Selecione de 1 a 100 contas.' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(51202323);
 leadership:=public.has_admin_area('governanca'); master:=public.has_admin_area('tecnica');
 IF NOT public.has_admin_area('usuarios') OR p_action IS NULL OR p_action NOT IN ('approve','suspend','vip_add','vip_remove','deactivate','reactivate') OR
 (NOT leadership AND NOT (public.has_admin_area('curadoria') AND p_action='approve')) THEN RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501'; END IF;
 IF p_action='deactivate' AND (p_fields->'confirmed') IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Confirme a desativação.' USING ERRCODE='22023'; END IF;
 FOR target IN SELECT DISTINCT x FROM unnest(p_ids) x ORDER BY x LOOP
   IF target IS NULL OR target=actor OR NOT public.rbac_central_can_read(target) THEN RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501'; END IF;
   roles:=public.rbac_central_roles(target);
   IF (NOT master AND roles && ARRAY['master','master_admin','senior']) OR
      (NOT leadership AND roles && ARRAY['admin','comercial','curadoria','financeiro','marketing','administracao','desenvolvimento']) THEN
     RAISE EXCEPTION 'Sem permissão para alterar esta conta.' USING ERRCODE='42501'; END IF;
   SELECT * INTO u FROM auth.users WHERE id=target AND deleted_at IS NULL FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Conta indisponível.' USING ERRCODE='P0002'; END IF;
   SELECT * INTO p FROM public.profiles WHERE user_id=target FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Conta sem cadastro.' USING ERRCODE='P0002'; END IF;
   old_state:=public.rbac_central_state(u.raw_app_meta_data,u.banned_until,p.status_conta);
   IF old_state='archived' THEN RAISE EXCEPTION 'A conta foi removida.' USING ERRCODE='23514'; END IF;
   IF p_action IN ('vip_add','vip_remove') THEN
     before_value:=jsonb_build_object('vip',coalesce(u.raw_app_meta_data->>'central_vip'='true',false));
     after_value:=jsonb_build_object('vip',p_action='vip_add');
     IF before_value IS DISTINCT FROM after_value THEN UPDATE auth.users SET raw_app_meta_data=coalesce(raw_app_meta_data,'{}'::jsonb)||jsonb_build_object('central_vip',p_action='vip_add') WHERE id=target; END IF;
   ELSE
     review_id:=NULL;
     IF p_action='approve' THEN
       SELECT d.id INTO review_id FROM public.divulgador_requests d WHERE d.user_id=target AND d.status='pendente' ORDER BY d.created_at DESC,d.id LIMIT 1 FOR UPDATE;
       IF old_state<>'pending' AND NOT (old_state='active' AND review_id IS NOT NULL) THEN RAISE EXCEPTION 'A conta não tem cadastro pendente.' USING ERRCODE='23514'; END IF;
     ELSIF (p_action='suspend' AND old_state NOT IN ('pending','active')) OR (p_action='deactivate' AND old_state='inactive') OR (p_action='reactivate' AND old_state NOT IN ('suspended','inactive')) THEN
       RAISE EXCEPTION 'O status da conta não permite esta ação.' USING ERRCODE='23514';
     END IF;
     next_state:=CASE p_action WHEN 'suspend' THEN 'suspended' WHEN 'deactivate' THEN 'inactive' ELSE 'active' END;
     IF next_state<>'active' THEN PERFORM public.rbac_assert_other_master(target); END IF;
     PERFORM set_config('app.whatsapp_verify','on',true);
     IF review_id IS NOT NULL THEN
       UPDATE public.divulgador_requests SET status='aprovado' WHERE id=review_id;
     ELSE
       UPDATE public.profiles SET status_conta=CASE WHEN next_state='active' THEN 'ativa' ELSE 'suspensa' END WHERE user_id=target;
     END IF;
     IF p_action IN ('suspend','deactivate','reactivate') THEN
       UPDATE auth.users SET banned_until=CASE WHEN next_state='active' THEN NULL ELSE 'infinity'::timestamptz END,updated_at=now(),
         raw_app_meta_data=coalesce(raw_app_meta_data,'{}'::jsonb)||jsonb_build_object('senior_access_state',next_state) WHERE id=target;
       IF next_state<>'active' THEN DELETE FROM auth.sessions WHERE user_id=target; END IF;
     END IF;
     PERFORM set_config('app.whatsapp_verify',coalesce(prior_verify,'off'),true);
     before_value:=jsonb_strip_nulls(jsonb_build_object('access_state',old_state,'solicitação',CASE WHEN review_id IS NOT NULL THEN 'pendente' END));
     after_value:=jsonb_strip_nulls(jsonb_build_object('access_state',next_state,'solicitação',CASE WHEN review_id IS NOT NULL THEN 'aprovado' END));
   END IF;
   IF before_value IS DISTINCT FROM after_value THEN
     INSERT INTO public.audit_logs(actor_id,action,resource_type,resource_id,previous_value,new_value) VALUES(actor,'account_'||p_action,'users',target::text,before_value,after_value);
     affected:=affected+1;
   END IF;
 END LOOP;
 RETURN affected;
END;
$$;

CREATE OR REPLACE FUNCTION public.rbac_central_history(p_target uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.rbac_central_can_read(p_target) THEN RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('activity',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.created_at DESC) FROM (
   SELECT id::text,'divulgador_'||action AS action,created_at FROM public.divulgador_access_history WHERE user_id=p_target
   UNION ALL
   SELECT id::text, event, created_at FROM (SELECT id,event,created_at FROM public.auth_access_log WHERE user_id=p_target ORDER BY created_at DESC LIMIT 30) auth_events
   UNION ALL
   SELECT 'last_sign_in', 'last_sign_in', last_sign_in_at FROM auth.users WHERE id=p_target AND last_sign_in_at IS NOT NULL
   ORDER BY created_at DESC LIMIT 30) s),'[]'::jsonb),
 'changes',CASE WHEN public.has_admin_area('governanca') THEN coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.created_at DESC) FROM (
   SELECT a.id,a.action,a.actor_id,p.responsible_name AS actor_name,a.previous_value,a.new_value,a.created_at FROM public.audit_logs a LEFT JOIN public.profiles p ON p.user_id=a.actor_id
   WHERE (a.resource_id=p_target::text AND a.resource_type IN ('users','user','user_roles','app_user_roles','admin_account','admin_permissions','divulgador_requests','divulgador_access_history'))
      OR (a.action='account_export' AND a.resource_type='users_export' AND (a.new_value->'user_ids') ? p_target::text)
   ORDER BY a.created_at DESC LIMIT 50) l),'[]'::jsonb) ELSE NULL END);
END;
$$;

CREATE OR REPLACE FUNCTION public.rbac_central_export(p_ids uuid[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); total integer; unique_ids uuid[];
BEGIN
 IF actor IS NULL OR NOT public.has_admin_area('governanca') THEN RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501'; END IF;
 IF coalesce(cardinality(p_ids),0)=0 OR array_position(p_ids,NULL::uuid) IS NOT NULL THEN RAISE EXCEPTION 'Selecione as contas para exportar.' USING ERRCODE='22023'; END IF;
 SELECT array_agg(u.id ORDER BY u.id), count(*) INTO unique_ids,total FROM auth.users u WHERE u.deleted_at IS NULL AND u.id=ANY(p_ids);
 IF total<>(SELECT count(DISTINCT id) FROM unnest(p_ids) AS requested(id)) THEN RAISE EXCEPTION 'Atualize a lista antes de exportar.' USING ERRCODE='22023'; END IF;
 INSERT INTO public.audit_logs(actor_id,action,resource_type,resource_id,new_value)
 VALUES(actor,'account_export','users_export',actor::text,jsonb_build_object('count',total,'user_ids',unique_ids));
 RETURN total;
END;
$$;
REVOKE ALL ON FUNCTION public.rbac_central_export(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbac_central_export(uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.provision_admin_created_account() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE setup jsonb:=NEW.raw_app_meta_data->'admin_account_setup'; actor uuid; perfil text;
BEGIN
 IF setup IS NULL THEN RETURN NEW; END IF;
 actor:=(setup->>'actor')::uuid; perfil:=setup->>'profile';
 PERFORM pg_advisory_xact_lock(51202323);
 PERFORM public.rbac_check_assignment(actor,perfil);
 PERFORM set_config('app.rbac_actor',actor::text,true);
 PERFORM set_config('app.whatsapp_verify','on',true);
 UPDATE public.profiles SET must_change_password=true,onboarding_completed=true,status_conta='pendente' WHERE user_id=NEW.id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Conta sem cadastro.'; END IF;
 PERFORM public.rbac_apply_profile(actor,NEW.id,perfil);
 INSERT INTO public.audit_logs(actor_id,action,resource_type,resource_id,new_value)
 VALUES(actor,'account_created','users',NEW.id::text,jsonb_build_object('profile',perfil,'name',NEW.raw_user_meta_data->>'name','email',NEW.email,'access_state','pending'));
 RETURN NEW;
END;
$$;
