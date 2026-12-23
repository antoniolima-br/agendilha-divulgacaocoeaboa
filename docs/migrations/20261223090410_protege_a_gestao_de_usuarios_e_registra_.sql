-- Protege a gestão de usuários e registra mudanças de acesso na auditoria
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-23T12:04:10.942Z

CREATE OR REPLACE FUNCTION public.rbac_account_active(p_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS (SELECT 1 FROM auth.users u LEFT JOIN public.profiles p ON p.user_id=u.id WHERE u.id=p_id AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now()) AND coalesce(u.raw_app_meta_data->>'senior_access_state','') NOT IN ('inactive','archived') AND coalesce(p.status_conta,'') NOT IN ('suspensa','bloqueada'));
$$;
CREATE OR REPLACE FUNCTION public.rbac_staff(p_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT (p_id=auth.uid() OR auth.role()='service_role') IS TRUE AND public.rbac_account_active(p_id) AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=p_id AND role::text IN ('master','senior'));
$$;
REVOKE ALL ON FUNCTION public.rbac_account_active(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rbac_staff(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbac_staff(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rbac_check_assignment(p_actor uuid,p_profile text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.rbac_account_active(p_actor) OR NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=p_actor AND role::text IN ('master','senior')) THEN RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501'; END IF;
 IF p_profile IS NULL OR p_profile NOT IN ('master','senior','comercial','curadoria','financeiro','marketing','divulgador') THEN RAISE EXCEPTION 'Perfil inválido.' USING ERRCODE='22023'; END IF;
 IF p_profile IN ('master','senior') AND NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=p_actor AND role='master') THEN RAISE EXCEPTION 'Somente Master pode atribuir este perfil.' USING ERRCODE='42501'; END IF;
END; $$;
REVOKE ALL ON FUNCTION public.rbac_check_assignment(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rbac_check_assignment(uuid,text) TO service_role;

CREATE OR REPLACE FUNCTION public.rbac_apply_profile(p_actor uuid,p_id uuid,p_profile text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE had_curadoria boolean;
BEGIN
 SELECT EXISTS(SELECT 1 FROM public.app_user_roles ur JOIN public.app_roles r ON r.id=ur.role_id WHERE ur.user_id=p_id AND r.name='curadoria') INTO had_curadoria;
 DELETE FROM public.user_roles WHERE user_id=p_id AND role::text<>p_profile;
 DELETE FROM public.app_user_roles WHERE user_id=p_id AND (p_profile<>'curadoria' OR role_id NOT IN (SELECT id FROM public.app_roles WHERE name='curadoria'));
 IF p_profile IN ('master','senior','comercial','financeiro','marketing') THEN
   INSERT INTO public.user_roles(user_id,role) VALUES(p_id,p_profile::public.app_role) ON CONFLICT DO NOTHING;
 END IF;
 IF p_profile='curadoria' THEN
   IF NOT EXISTS(SELECT 1 FROM public.app_roles WHERE name='curadoria') THEN RAISE EXCEPTION 'Curadoria não configurada.'; END IF;
   INSERT INTO public.app_user_roles(user_id,role_id,assigned_by) SELECT p_id,id,p_actor FROM public.app_roles WHERE name='curadoria' ON CONFLICT DO NOTHING;
   INSERT INTO public.collaborators(user_id,name,email,role_title,can_submit,can_approve,can_edit,can_delete,is_active)
   SELECT p_id,coalesce(p.responsible_name,u.email,'Curadoria'),coalesce(u.email,''),'Curadoria',false,true,true,false,true FROM auth.users u LEFT JOIN public.profiles p ON p.user_id=u.id WHERE u.id=p_id
   ON CONFLICT(user_id) DO UPDATE SET role_title='Curadoria',can_submit=false,can_approve=true,can_edit=true,can_delete=false,is_active=true;
 ELSE
   UPDATE public.collaborators SET is_active=false,can_submit=false,can_approve=false,can_edit=false,can_delete=false WHERE user_id=p_id AND (had_curadoria OR is_active);
 END IF;
 UPDATE public.profiles SET user_type=CASE WHEN p_profile='divulgador' THEN 'divulgador' ELSE 'usuario' END,
   role=CASE WHEN p_profile<>'divulgador' AND lower(coalesce(role,'')) IN ('divulgador','promotor','promoter') THEN 'public' ELSE role END WHERE user_id=p_id;
END; $$;
REVOKE ALL ON FUNCTION public.rbac_apply_profile(uuid,uuid,text) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.require_eligible_new_account() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.raw_app_meta_data->'divulgador_registration'='true'::jsonb OR NEW.raw_app_meta_data->>'bonus_invite_hash' IS NOT NULL OR NEW.raw_app_meta_data ? 'admin_account_setup' THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'Contas novas são exclusivas para administradores e divulgadores.' USING ERRCODE='42501';
END; $$;
CREATE OR REPLACE FUNCTION public.provision_admin_created_account() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE setup jsonb:=NEW.raw_app_meta_data->'admin_account_setup'; actor uuid; perfil text;
BEGIN
 IF setup IS NULL THEN RETURN NEW; END IF;
 actor:=(setup->>'actor')::uuid; perfil:=setup->>'profile';
 PERFORM pg_advisory_xact_lock(51202323);
 PERFORM public.rbac_check_assignment(actor,perfil);
 PERFORM set_config('app.rbac_actor',actor::text,true);
 PERFORM set_config('app.whatsapp_verify','on',true);
 UPDATE public.profiles SET must_change_password=true,onboarding_completed=true,status_conta='ativa' WHERE user_id=NEW.id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Conta sem cadastro.'; END IF;
 PERFORM public.rbac_apply_profile(actor,NEW.id,perfil);
 INSERT INTO public.audit_logs(actor_id,action,resource_type,resource_id,new_value) VALUES(actor,'account_created','users',NEW.id::text,jsonb_build_object('profile',perfil,'name',NEW.raw_user_meta_data->>'name','email',NEW.email,'access_state','active'));
 RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.rbac_assert_other_master(p_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(51202323);
 IF public.rbac_account_active(p_id) AND EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=p_id AND role='master') AND NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id<>p_id AND role='master' AND public.rbac_account_active(user_id)) THEN
   RAISE EXCEPTION 'Preserve ao menos um Master ativo.' USING ERRCODE='23514';
 END IF;
END; $$;
REVOKE ALL ON FUNCTION public.rbac_assert_other_master(uuid) FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE FUNCTION public.rbac_protect_last_master() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_TABLE_NAME='user_roles' THEN
   IF OLD.role='master' AND (TG_OP='DELETE' OR NEW.role<>OLD.role OR NEW.user_id<>OLD.user_id) THEN PERFORM public.rbac_assert_other_master(OLD.user_id); END IF;
 ELSIF TG_TABLE_NAME='profiles' THEN
   IF TG_OP='UPDATE' AND NEW.status_conta IN ('suspensa','bloqueada') AND NEW.status_conta IS DISTINCT FROM OLD.status_conta THEN PERFORM public.rbac_assert_other_master(OLD.user_id); END IF;
 ELSE
   IF TG_OP='DELETE' THEN
     IF EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=OLD.id AND role='master') THEN RAISE EXCEPTION 'Use a desativação administrativa para preservar o histórico.' USING ERRCODE='42501'; END IF;
   ELSIF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at AND NEW.deleted_at IS NOT NULL THEN
     IF EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=OLD.id AND role='master') THEN RAISE EXCEPTION 'Use a desativação administrativa para preservar o histórico.' USING ERRCODE='42501'; END IF;
   ELSIF NEW.banned_until>now() OR NEW.raw_app_meta_data->>'senior_access_state' IN ('inactive','archived') THEN
     IF EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=OLD.id AND role='master') THEN PERFORM public.rbac_assert_other_master(OLD.id); END IF;
   END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END; $$;
CREATE OR REPLACE TRIGGER rbac_last_master_role BEFORE UPDATE OR DELETE ON public.user_roles FOR EACH ROW EXECUTE FUNCTION public.rbac_protect_last_master();
CREATE OR REPLACE TRIGGER rbac_last_master_profile BEFORE UPDATE OF status_conta ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.rbac_protect_last_master();
CREATE OR REPLACE TRIGGER rbac_last_master_auth BEFORE UPDATE OF banned_until,deleted_at,raw_app_meta_data OR DELETE ON auth.users FOR EACH ROW EXECUTE FUNCTION public.rbac_protect_last_master();

CREATE OR REPLACE FUNCTION public.rbac_manage_user(p_actor uuid,p_action text,p_target uuid,p_role text DEFAULT NULL,p_fields jsonb DEFAULT '{}'::jsonb,p_confirmed boolean DEFAULT false) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u auth.users; p public.profiles; n public.profiles; before_value jsonb; after_value jsonb; before_state text; next_state text; target_roles text[]; old_custom text[]; master_actor boolean; name text; phone text; neighborhood text;
BEGIN
 PERFORM pg_advisory_xact_lock(51202323);
 IF auth.role() IS DISTINCT FROM 'service_role' OR NOT public.rbac_staff(p_actor) OR p_target IS NULL OR p_actor=p_target THEN RAISE EXCEPTION 'Acesso negado. Você não pode alterar a própria conta por aqui.' USING ERRCODE='42501'; END IF;
 SELECT * INTO u FROM auth.users WHERE id=p_target AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Conta não encontrada.' USING ERRCODE='P0002'; END IF;
 SELECT * INTO p FROM public.profiles WHERE user_id=p_target FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Conta sem cadastro.' USING ERRCODE='P0002'; END IF;
 SELECT ARRAY(SELECT role::text FROM public.user_roles WHERE user_id=p_target ORDER BY role::text), ARRAY(SELECT r.name FROM public.app_user_roles ur JOIN public.app_roles r ON r.id=ur.role_id WHERE ur.user_id=p_target ORDER BY r.name) INTO target_roles,old_custom;
 master_actor:=EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=p_actor AND role='master');
 IF NOT master_actor AND (target_roles && ARRAY['master','senior']::text[] OR old_custom && ARRAY['master','senior']::text[]) THEN RAISE EXCEPTION 'Somente Master pode alterar Master ou Sênior.' USING ERRCODE='42501'; END IF;
 before_state:=CASE WHEN u.raw_app_meta_data->>'senior_access_state'='archived' THEN 'archived' WHEN public.rbac_account_active(p_target) THEN 'active' ELSE 'inactive' END;
 IF p_action='reset_password' THEN
   IF before_state<>'active' OR NOT master_actor THEN RAISE EXCEPTION 'Redefinição de senha não autorizada.' USING ERRCODE='42501'; END IF;
   RETURN;
 END IF;
 IF p_action IN ('assign_role','archive') AND p_confirmed IS DISTINCT FROM true THEN RAISE EXCEPTION 'Confirme a ação.' USING ERRCODE='22023'; END IF;
 IF before_state='archived' THEN
   IF p_action='archive' THEN RETURN; END IF;
   RAISE EXCEPTION 'A conta foi removida e seu histórico foi preservado.' USING ERRCODE='23514';
 END IF;
 PERFORM set_config('app.rbac_actor',p_actor::text,true);
 IF p_action='assign_role' THEN
   PERFORM public.rbac_check_assignment(p_actor,p_role);
   IF p_role='master' AND before_state<>'active' THEN RAISE EXCEPTION 'Reative a conta antes de torná-la Master.' USING ERRCODE='23514'; END IF;
   before_value:=jsonb_build_object('roles',target_roles,'custom_roles',old_custom,'user_type',p.user_type);
   PERFORM public.rbac_apply_profile(p_actor,p_target,p_role);
   after_value:=jsonb_build_object('profile',p_role);
 ELSIF p_action='edit' THEN
   name:=btrim(p_fields->>'responsible_name'); phone:=nullif(p_fields->>'phone',''); neighborhood:=nullif(btrim(p_fields->>'address_neighborhood'),'');
   IF name IS NULL OR char_length(name) NOT BETWEEN 2 AND 120 OR (phone IS NOT NULL AND phone !~ '^[0-9]{10,11}$') OR char_length(neighborhood)>120 THEN RAISE EXCEPTION 'Confira o nome, WhatsApp e bairro.' USING ERRCODE='22023'; END IF;
   IF phone IS DISTINCT FROM p.phone AND (p.google_id IS NOT NULL OR right(coalesce(u.email,''),20)='@phone.agendilha.app') THEN RAISE EXCEPTION 'O WhatsApp usado para entrar não muda por esta tela.' USING ERRCODE='23514'; END IF;
   UPDATE public.profiles SET responsible_name=name,phone=rbac_manage_user.phone,address_neighborhood=neighborhood,whatsapp_verificado=CASE WHEN rbac_manage_user.phone IS DISTINCT FROM p.phone THEN false ELSE p.whatsapp_verificado END WHERE user_id=p_target RETURNING * INTO n;
   UPDATE public.collaborators SET name=rbac_manage_user.name WHERE user_id=p_target;
   before_value:=jsonb_build_object('name',p.responsible_name,'phone',p.phone,'neighborhood',p.address_neighborhood);
   after_value:=jsonb_build_object('name',n.responsible_name,'phone',n.phone,'neighborhood',n.address_neighborhood);
 ELSIF p_action IN ('deactivate','reactivate','archive') THEN
   next_state:=CASE p_action WHEN 'reactivate' THEN 'active' WHEN 'archive' THEN 'archived' ELSE 'inactive' END;
   IF next_state=before_state THEN RETURN; END IF;
   IF next_state<>'active' THEN PERFORM public.rbac_assert_other_master(p_target); END IF;
   UPDATE auth.users SET banned_until=CASE WHEN next_state='active' THEN NULL ELSE 'infinity'::timestamptz END, updated_at=now(), raw_app_meta_data=coalesce(raw_app_meta_data,'{}'::jsonb)||jsonb_build_object('senior_access_state',next_state) WHERE id=p_target;
   IF next_state<>'active' THEN DELETE FROM auth.sessions WHERE user_id=p_target; END IF;
   UPDATE public.profiles SET status_conta=CASE next_state WHEN 'active' THEN 'ativa' WHEN 'archived' THEN 'bloqueada' ELSE 'suspensa' END WHERE user_id=p_target;
   before_value:=jsonb_build_object('access_state',before_state); after_value:=jsonb_build_object('access_state',next_state);
 ELSE RAISE EXCEPTION 'Ação inválida.' USING ERRCODE='22023'; END IF;
 IF before_value IS DISTINCT FROM after_value THEN
   INSERT INTO public.audit_logs(actor_id,action,resource_type,resource_id,previous_value,new_value) VALUES(p_actor,'account_'||p_action,'users',p_target::text,before_value,after_value);
 END IF;
END; $$;
REVOKE ALL ON FUNCTION public.rbac_manage_user(uuid,text,uuid,text,jsonb,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rbac_manage_user(uuid,text,uuid,text,jsonb,boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.manage_senior_users(p_actor uuid,p_action text,p_target uuid,p_role text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' OR NOT public.rbac_staff(p_actor) THEN RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501'; END IF;
 IF p_action NOT IN ('reset_password','deactivate') OR p_action IS NULL THEN RAISE EXCEPTION 'Use a gestão de usuários atualizada.' USING ERRCODE='42501'; END IF;
 PERFORM public.rbac_manage_user(p_actor,p_action,p_target,p_role);
END; $$;
REVOKE EXECUTE ON FUNCTION public.admin_save_permissions(uuid,text[],boolean), public.users_audit_change(uuid,text,text) FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.user_roles, public.app_user_roles FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.rbac_audit_permission() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_old jsonb; v_new jsonb; actor uuid; affected text;
BEGIN
 IF TG_OP<>'INSERT' THEN v_old:=to_jsonb(OLD); END IF;
 IF TG_OP<>'DELETE' THEN v_new:=to_jsonb(NEW); END IF;
 IF v_old IS NOT DISTINCT FROM v_new THEN RETURN NULL; END IF;
 actor:=coalesce(auth.uid(),nullif(current_setting('app.rbac_actor',true),'')::uuid,(coalesce(v_new,v_old)->>'assigned_by')::uuid);
 affected:=coalesce(v_new->>'user_id',v_old->>'user_id',v_new->>'role_id',v_old->>'role_id',v_new->>'id',v_old->>'id');
 INSERT INTO public.audit_logs(actor_id,action,resource_type,resource_id,previous_value,new_value) VALUES(actor,'permission_'||lower(TG_OP),TG_TABLE_NAME,affected,v_old,v_new);
 RETURN NULL;
END; $$;
CREATE OR REPLACE TRIGGER audit_admin_roles AFTER INSERT OR UPDATE OR DELETE ON public.user_roles FOR EACH ROW EXECUTE FUNCTION public.rbac_audit_permission();
CREATE OR REPLACE TRIGGER rbac_audit_user_role AFTER INSERT OR UPDATE OR DELETE ON public.app_user_roles FOR EACH ROW EXECUTE FUNCTION public.rbac_audit_permission();
CREATE OR REPLACE TRIGGER rbac_audit_role_permission AFTER INSERT OR UPDATE OR DELETE ON public.app_role_permissions FOR EACH ROW EXECUTE FUNCTION public.rbac_audit_permission();
CREATE OR REPLACE TRIGGER rbac_audit_role_definition AFTER INSERT OR UPDATE OR DELETE ON public.app_roles FOR EACH ROW EXECUTE FUNCTION public.rbac_audit_permission();
CREATE OR REPLACE TRIGGER rbac_audit_permission_definition AFTER INSERT OR UPDATE OR DELETE ON public.app_permissions FOR EACH ROW EXECUTE FUNCTION public.rbac_audit_permission();
REVOKE INSERT, UPDATE, DELETE ON public.audit_logs FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS rbac_audit_staff_only ON public.audit_logs;
CREATE POLICY rbac_audit_staff_only ON public.audit_logs AS RESTRICTIVE FOR SELECT TO anon,authenticated USING (public.rbac_staff(auth.uid()));
DROP POLICY IF EXISTS rbac_audit_staff_read ON public.audit_logs;
CREATE POLICY rbac_audit_staff_read ON public.audit_logs FOR SELECT TO authenticated USING (public.rbac_staff(auth.uid()));

CREATE OR REPLACE FUNCTION public.rbac_list_users() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.rbac_staff(auth.uid()) THEN RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',u.id,'email',u.email,'created_at',u.created_at,'last_sign_in_at',u.last_sign_in_at,'responsible_name',coalesce(nullif(p.responsible_name,''),u.raw_user_meta_data->>'name',u.raw_user_meta_data->>'full_name'),'phone',p.phone,'address_neighborhood',p.address_neighborhood,'user_type',p.user_type,'company_type',p.company_type,'system_roles',r.roles,'is_master','master'=ANY(r.roles),'is_admin',r.roles && ARRAY['master','senior','admin','curadoria','comercial','financeiro','marketing','administracao','desenvolvimento']::text[],'status',CASE WHEN 'master'=ANY(r.roles) THEN 'master' WHEN r.roles && ARRAY['senior','admin','curadoria','comercial','financeiro','marketing','administracao','desenvolvimento']::text[] THEN 'admin' WHEN p.user_type IN ('divulgador','promotor','promoter') THEN 'collaborator' WHEN p.user_type IN ('artista','artist') THEN 'artist' ELSE 'user' END,'access_state',CASE WHEN u.raw_app_meta_data->>'senior_access_state'='archived' THEN 'archived' WHEN public.rbac_account_active(u.id) THEN 'active' ELSE 'inactive' END) ORDER BY u.created_at DESC,u.id),'[]'::jsonb)
 FROM auth.users u LEFT JOIN public.profiles p ON p.user_id=u.id CROSS JOIN LATERAL (SELECT ARRAY(SELECT role::text FROM public.user_roles WHERE user_id=u.id UNION SELECT ar.name FROM public.app_user_roles aur JOIN public.app_roles ar ON ar.id=aur.role_id WHERE aur.user_id=u.id) AS roles) r WHERE u.deleted_at IS NULL);
END; $$;
REVOKE ALL ON FUNCTION public.rbac_list_users() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbac_list_users() TO authenticated;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.audit_logs, public.user_roles, public.app_user_roles FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE ON public.app_roles, public.app_permissions, public.app_role_permissions FROM PUBLIC, anon, authenticated;

-- Ajusta a edição administrativa já instalada, sem reexecutar a migração de gestão.
DO $fix$
DECLARE
  definition text := pg_get_functiondef('public.rbac_manage_user(uuid,text,uuid,text,jsonb,boolean)'::regprocedure);
  previous_fragment constant text := $needle$phone:=nullif(p_fields->>'phone','');$needle$;
  replacement constant text := $patch$phone:=CASE WHEN p_fields ? 'phone' THEN nullif(p_fields->>'phone','') ELSE p.phone END;$patch$;
  previous_validation constant text := $needle$(phone IS NOT NULL AND phone !~ '^[0-9]{10,11}$')$needle$;
  new_validation constant text := $patch$(phone IS DISTINCT FROM p.phone AND phone IS NOT NULL AND phone !~ '^[0-9]{10,11}$')$patch$;
BEGIN
  IF strpos(definition,replacement)>0 AND strpos(definition,new_validation)>0 THEN RETURN; END IF;
  IF strpos(definition,previous_fragment)=0 OR strpos(definition,previous_validation)=0 THEN
    RAISE EXCEPTION 'Versão inesperada da edição administrativa.';
  END IF;
  EXECUTE replace(replace(definition,previous_fragment,replacement),previous_validation,new_validation);
END;
$fix$;
