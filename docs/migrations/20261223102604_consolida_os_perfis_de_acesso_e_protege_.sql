-- Consolida os perfis de acesso e protege as contas desativadas
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-23T13:26:04.789Z

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_enum WHERE enumtypid='public.app_role'::regtype AND enumlabel='user') THEN
    ALTER TYPE public.app_role RENAME VALUE 'user' TO 'divulgador';
  END IF;
END $$;
ALTER TABLE public.user_roles ADD COLUMN IF NOT EXISTS subrole text;

-- Preserve explicit leadership and a single unambiguous operating area. Generic or ambiguous legacy grants do not confer admin access.
CREATE TEMP TABLE rbac_normalized_assignments ON COMMIT DROP AS
SELECT u.id,
  CASE WHEN 'master'=ANY(r.roles) THEN 'master' WHEN 'senior'=ANY(r.roles) THEN 'senior'
       WHEN cardinality(a.areas)=1 AND NOT ('comercial'=ANY(r.roles) OR 'desenvolvimento'=ANY(r.roles)) THEN 'admin'
       ELSE 'divulgador' END::public.app_role AS role,
  CASE WHEN 'master'<>ALL(r.roles) AND 'senior'<>ALL(r.roles) AND cardinality(a.areas)=1
             AND NOT ('comercial'=ANY(r.roles) OR 'desenvolvimento'=ANY(r.roles)) THEN a.areas[1] END AS subrole
FROM auth.users u
CROSS JOIN LATERAL (SELECT ARRAY(SELECT ur.role::text FROM public.user_roles ur WHERE ur.user_id=u.id) AS roles) r
CROSS JOIN LATERAL (SELECT ARRAY(
  SELECT 'curadoria' WHERE 'administracao'=ANY(r.roles) OR EXISTS (SELECT 1 FROM public.app_user_roles ar JOIN public.app_roles p ON p.id=ar.role_id WHERE ar.user_id=u.id AND p.name='curadoria') OR EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id=u.id AND ur.role='admin' AND ur.subrole='curadoria')
  UNION SELECT 'financeiro' WHERE 'financeiro'=ANY(r.roles) OR EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id=u.id AND ur.role='admin' AND ur.subrole='financeiro')
  UNION SELECT 'marketing' WHERE 'marketing'=ANY(r.roles) OR EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id=u.id AND ur.role='admin' AND ur.subrole='marketing')
) AS areas) a;
DELETE FROM public.user_roles ur USING pg_temp.rbac_normalized_assignments a WHERE ur.user_id=a.id AND ur.role<>a.role;
INSERT INTO public.user_roles(user_id,role,subrole) SELECT id,role,subrole FROM pg_temp.rbac_normalized_assignments
ON CONFLICT(user_id,role) DO UPDATE SET subrole=EXCLUDED.subrole WHERE public.user_roles.subrole IS DISTINCT FROM EXCLUDED.subrole;
CREATE UNIQUE INDEX IF NOT EXISTS user_roles_one_assignment ON public.user_roles(user_id);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.user_roles'::regclass AND conname='user_roles_valid_assignment') THEN
    ALTER TABLE public.user_roles ADD CONSTRAINT user_roles_valid_assignment CHECK (
      (role='admin' AND subrole IS NOT NULL AND subrole IN ('curadoria','financeiro','marketing')) OR
      (role IN ('master','senior','divulgador') AND subrole IS NULL)
    );
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid,_role text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT public.may_inspect_account_access(_user_id) AND public.rbac_account_active(_user_id)
   AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=_user_id AND role::text=_role);
$$;
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid,_role public.app_role) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT public.has_role(_user_id,_role::text);
$$;
REVOKE EXECUTE ON FUNCTION public.has_role(uuid,text), public.has_role(uuid,public.app_role) FROM PUBLIC;
-- Some existing public/owner policies may evaluate these helpers anonymously; anonymous callers always get false.
GRANT EXECUTE ON FUNCTION public.has_role(uuid,text), public.has_role(uuid,public.app_role) TO anon, authenticated, service_role;
CREATE OR REPLACE FUNCTION public.is_master(_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT public.has_role(_user_id,'master'::text); $$;
CREATE OR REPLACE FUNCTION public.current_admin_areas() RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce((SELECT CASE ur.role
   WHEN 'master' THEN ARRAY['comercial','curadoria','financeiro','marketing','governanca','tecnica','usuarios']
   WHEN 'senior' THEN ARRAY['comercial','curadoria','financeiro','marketing','governanca','usuarios']
   WHEN 'admin' THEN CASE WHEN u.raw_app_meta_data->>'operation_access'='blocked' THEN ARRAY[]::text[] ELSE ARRAY[ur.subrole] END
   ELSE ARRAY[]::text[] END
 FROM public.user_roles ur JOIN auth.users u ON u.id=ur.user_id
 WHERE ur.user_id=auth.uid() AND public.rbac_account_active(ur.user_id)),ARRAY[]::text[]);
$$;
CREATE OR REPLACE FUNCTION public.get_my_account_display_role() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN ur.role='admin' THEN ur.subrole ELSE ur.role::text END
 FROM public.user_roles ur WHERE ur.user_id=auth.uid() AND public.rbac_account_active(ur.user_id);
$$;
CREATE OR REPLACE FUNCTION public.rbac_central_roles(p_user uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT ARRAY(SELECT CASE WHEN role='admin' THEN subrole ELSE role::text END FROM public.user_roles WHERE user_id=p_user);
$$;
CREATE OR REPLACE FUNCTION public.has_permission(_user_id uuid,_permission text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT public.may_inspect_account_access(_user_id) AND public.rbac_account_active(_user_id) AND (
   public.is_master(_user_id)
   OR (_user_id=auth.uid() AND CASE
     WHEN _permission IN ('submit','approve','edit','delete','events.create','events.read','events.update','events.approve','events.cancel','events.delete','ads.manage') THEN public.has_admin_area('curadoria')
     WHEN _permission IN ('finance.read','finance.settle','finance.release') THEN public.has_admin_area('financeiro')
     WHEN _permission IN ('users.read','users.update','users.promote','users.demote','roles.manage','reports.read','audit_logs.read') THEN public.has_admin_area('governanca')
     ELSE false END));
$$;
CREATE OR REPLACE FUNCTION public.can_self_approve_events(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT public.can_curate_content(p_user); $$;
CREATE OR REPLACE FUNCTION public.staff_unlimited_credit_role(p_user uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN public.is_master(p_user) THEN 'master' WHEN public.has_role(p_user,'senior'::text) THEN 'senior'
             WHEN public.can_curate_content(p_user) THEN 'curadoria' END;
$$;
CREATE OR REPLACE FUNCTION public.can_create_events(_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT public.may_inspect_account_access(_user_id) AND public.rbac_account_active(_user_id) AND (
   public.can_curate_content(_user_id) OR (public.has_role(_user_id,'divulgador'::text) AND EXISTS (
     SELECT 1 FROM public.profiles p WHERE p.user_id=_user_id AND p.status_conta='ativa' AND lower(coalesce(p.user_type,'')) IN ('divulgador','promotor','promoter')
   )));
$$;
CREATE OR REPLACE FUNCTION public.can_create_event_ad() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT public.can_create_events(auth.uid()); $$;

CREATE OR REPLACE FUNCTION public.rbac_check_assignment(p_actor uuid,p_profile text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.rbac_staff(p_actor) THEN RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501'; END IF;
 IF p_profile IS NULL OR p_profile NOT IN ('master','senior','curadoria','financeiro','marketing','divulgador') THEN RAISE EXCEPTION 'Perfil inválido.' USING ERRCODE='22023'; END IF;
 IF p_profile IN ('master','senior') AND NOT public.is_master(p_actor) THEN RAISE EXCEPTION 'Somente Master pode atribuir este perfil.' USING ERRCODE='42501'; END IF;
END;
$$;
CREATE OR REPLACE FUNCTION public.rbac_apply_profile(p_actor uuid,p_id uuid,p_profile text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_role public.app_role; v_subrole text;
BEGIN
 PERFORM pg_advisory_xact_lock(51202323);
 PERFORM public.rbac_check_assignment(p_actor,p_profile);
 IF p_actor=p_id OR (NOT public.is_master(p_actor) AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=p_id AND role IN ('master','senior'))) THEN
   RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501';
 END IF;
 IF p_profile IN ('curadoria','financeiro','marketing') THEN v_role:='admin'; v_subrole:=p_profile;
 ELSE v_role:=p_profile::public.app_role; END IF;
 INSERT INTO public.user_roles(user_id,role,subrole) VALUES(p_id,v_role,v_subrole)
 ON CONFLICT(user_id) DO UPDATE SET role=EXCLUDED.role,subrole=EXCLUDED.subrole
 WHERE (user_roles.role,user_roles.subrole) IS DISTINCT FROM (EXCLUDED.role,EXCLUDED.subrole);
 DELETE FROM public.app_user_roles WHERE user_id=p_id;
 UPDATE public.collaborators SET is_active=false,can_submit=false,can_approve=false,can_edit=false,can_delete=false WHERE user_id=p_id AND is_active;
 UPDATE public.profiles SET user_type=CASE WHEN v_role='divulgador' AND status_conta='ativa' THEN 'divulgador' ELSE 'usuario' END,
   role=CASE WHEN lower(coalesce(role,'')) IN ('divulgador','promotor','promoter') THEN 'public' ELSE role END WHERE user_id=p_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.rbac_apply_profile(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE EXECUTE ON FUNCTION public.intranet_assign_sector(uuid,text),public.admin_save_permissions(uuid,text[],boolean) FROM PUBLIC,anon,authenticated,service_role;

-- Assign the default before the existing Master/Senior administrative provisioning trigger.
CREATE OR REPLACE FUNCTION public.rbac_seed_new_account() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE prior text:=current_setting('app.whatsapp_verify',true);
BEGIN
 INSERT INTO public.user_roles(user_id,role) VALUES(NEW.id,'divulgador') ON CONFLICT(user_id) DO NOTHING;
 IF NEW.raw_app_meta_data->>'bonus_invite_hash' IS NOT NULL THEN
   PERFORM set_config('app.whatsapp_verify','on',true);
   UPDATE public.profiles SET status_conta='pendente',user_type='usuario',role='public' WHERE user_id=NEW.id;
   PERFORM set_config('app.whatsapp_verify',coalesce(prior,'off'),true);
   INSERT INTO public.divulgador_requests(user_id,nome,whatsapp) VALUES(NEW.id,NEW.raw_user_meta_data->>'name',NEW.raw_app_meta_data->>'bonus_invite_phone');
 END IF;
 RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.rbac_seed_new_account() FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE TRIGGER p_rbac_seed_account AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.rbac_seed_new_account();

-- Keep the existing registration and approval validation while separating login from approval.
DO $$ DECLARE r record; d text; n text; BEGIN
 FOR r IN SELECT oid,proname FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('manage_divulgador_access','search_divulgador_accounts','list_commercial_promoters','manage_commercial_promoter','apply_divulgador_request_approval','finish_divulgador_registration','lookup_divulgador_login_email','provision_admin_created_account') LOOP
  d:=pg_get_functiondef(r.oid);
  n:=regexp_replace(d, $rx$role::text[[:space:]]*<>[[:space:]]*'user'$rx$, 'role::text<>''divulgador''','g');
  CASE r.proname
   WHEN 'finish_divulgador_registration' THEN n:=replace(n,'onboarding_completed=true,status_conta=''ativa''','onboarding_completed=true,status_conta=''pendente''');
   WHEN 'lookup_divulgador_login_email' THEN n:=replace(n,'p.status_conta=''ativa''','p.status_conta IN (''pendente'',''ativa'') AND public.rbac_account_active(u.id)');
   WHEN 'provision_admin_created_account' THEN n:=replace(n,'onboarding_completed=true,status_conta=''ativa''','onboarding_completed=true,status_conta=CASE WHEN perfil=''divulgador'' THEN ''pendente'' ELSE ''ativa'' END');
   WHEN 'apply_divulgador_request_approval' THEN
     n:=replace(n,'WHERE l.user_id=NEW.user_id) THEN','WHERE l.user_id=NEW.user_id) AND NOT EXISTS (SELECT 1 FROM public.divulgador_bonus_invites i WHERE i.activated_user=NEW.user_id AND i.status=''activated'') THEN');
     n:=replace(n,'UPDATE public.profiles SET user_type=''divulgador'' WHERE user_id=NEW.user_id AND status_conta=''ativa''','PERFORM set_config(''app.whatsapp_verify'',''on'',true); UPDATE public.profiles SET user_type=''divulgador'',status_conta=''ativa'' WHERE user_id=NEW.user_id AND status_conta IN (''pendente'',''ativa'')');
     n:=replace(n,'IF NOT FOUND THEN RAISE EXCEPTION ''A conta não está ativa ou não é elegível''; END IF;','IF NOT FOUND THEN RAISE EXCEPTION ''A conta não está ativa ou não é elegível''; END IF; PERFORM set_config(''app.whatsapp_verify'',coalesce(prior_verify,''off''),true);');
     n:=replace(n,'DECLARE actor uuid:=auth.uid();','DECLARE actor uuid:=auth.uid(); prior_verify text:=current_setting(''app.whatsapp_verify'',true);');
   ELSE NULL;
  END CASE;
  IF n<>d THEN EXECUTE n; END IF;
 END LOOP;
END $$;
CREATE OR REPLACE FUNCTION public.guard_divulgador_insert_proof() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF current_user IN ('authenticated','anon') THEN
   NEW.status:='pendente'; NEW.verification_status:='aguardando_integracao'; NEW.identity_verified_at:=NULL;
   NEW.reviewed_at:=NULL; NEW.reviewed_by:=NULL; NEW.admin_notes:=NULL;
 END IF;
 RETURN NEW;
END;
$$;

-- Authentication deletions are not account-management operations. Permit only cleanup of a never-completed, still-banned signup.
CREATE OR REPLACE FUNCTION public.rbac_preserve_account_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' AND (NEW.deleted_at IS NULL OR NEW.deleted_at IS NOT DISTINCT FROM OLD.deleted_at) THEN RETURN NEW; END IF;
 IF TG_OP='DELETE' AND OLD.last_sign_in_at IS NULL AND OLD.banned_until>now()
   AND OLD.raw_app_meta_data->'divulgador_registration'='true'::jsonb
   AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=OLD.id AND role='divulgador')
   AND NOT EXISTS (SELECT 1 FROM public.divulgador_registration_logins WHERE user_id=OLD.id)
   AND NOT EXISTS (SELECT 1 FROM public.divulgador_requests WHERE user_id=OLD.id)
 THEN RETURN OLD; END IF;
 RAISE EXCEPTION 'Desative a conta para preservar o histórico.' USING ERRCODE='42501';
END;
$$;
REVOKE EXECUTE ON FUNCTION public.rbac_preserve_account_history() FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE TRIGGER rbac_preserve_account_history BEFORE UPDATE OF deleted_at OR DELETE ON auth.users FOR EACH ROW EXECUTE FUNCTION public.rbac_preserve_account_history();

-- Scope legacy generic-admin policies to the area that owns each operation; keep their owner/public clauses.
DO $$ DECLARE r record; q text; c text; old_admin text:=$rx$has_role\(auth\.uid\(\), 'admin'::(public\.)?(app_role|text)\)$rx$; gate text; BEGIN
 FOR r IN SELECT pc.relname tbl,p.polname,pg_get_expr(p.polqual,p.polrelid) AS qual,pg_get_expr(p.polwithcheck,p.polrelid) AS chk,m.area
   FROM pg_policy p JOIN pg_class pc ON pc.oid=p.polrelid
   JOIN (VALUES ('artistas','curadoria'),('atrativos','curadoria'),('business_pages','curadoria'),('business_promotions','curadoria'),('location_requests','curadoria'),('contatos','curadoria'),('usuarios_publicos','curadoria'),('highlight_payment_status','financeiro'),('crm_notification_deliveries','marketing'),('crm_notifications','marketing'),('newsletter_subscribers','marketing'),('segmentos_notificacao','marketing'),('event_audit_log','governanca'),('portal_locations','tecnica')) m(tbl,area) ON pc.relname=m.tbl
   WHERE pc.relnamespace='public'::regnamespace AND concat(pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) ~ old_admin LOOP
   gate:=format('public.has_admin_area(%L)',r.area);
   q:=regexp_replace(r.qual,old_admin,gate,'g'); c:=regexp_replace(r.chk,old_admin,gate,'g');
   EXECUTE format('ALTER POLICY %I ON public.%I %s %s',r.polname,r.tbl,CASE WHEN q IS NOT NULL THEN 'USING ('||q||')' ELSE '' END,CASE WHEN c IS NOT NULL THEN 'WITH CHECK ('||c||')' ELSE '' END);
 END LOOP;
END $$;
DO $$ DECLARE r record; BEGIN
 FOR r IN SELECT n.nspname,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') AND NOT c.relrowsecurity LOOP
   EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY',r.nspname,r.relname);
 END LOOP;
END $$;
REVOKE ALL ON public.user_roles FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.user_roles TO authenticated;
DROP POLICY IF EXISTS rbac_assignment_private ON public.user_roles;
CREATE POLICY rbac_assignment_private ON public.user_roles AS RESTRICTIVE FOR SELECT TO authenticated
 USING ((SELECT public.rbac_staff(auth.uid())) OR (user_id=(SELECT auth.uid()) AND (SELECT public.has_role(auth.uid(),'divulgador'::text) OR cardinality(public.current_admin_areas())>0) OR user_id=(SELECT auth.uid()) AND (SELECT public.has_role(auth.uid(),'admin'::text))));
DROP POLICY IF EXISTS rbac_assignment_read ON public.user_roles;
CREATE POLICY rbac_assignment_read ON public.user_roles FOR SELECT TO authenticated
 USING (user_id=(SELECT auth.uid()) OR (SELECT public.rbac_staff(auth.uid())));
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['audit_logs','event_audit_log','user_activity_logs','moderation_logs','auth_access_log'] LOOP
   EXECUTE format('DROP POLICY IF EXISTS rbac_audit_leadership_only ON public.%I',t);
   EXECUTE format('CREATE POLICY rbac_audit_leadership_only ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.rbac_staff(auth.uid())))',t);
   EXECUTE format('DROP POLICY IF EXISTS rbac_audit_leadership_read ON public.%I',t);
   EXECUTE format('CREATE POLICY rbac_audit_leadership_read ON public.%I FOR SELECT TO authenticated USING ((SELECT public.rbac_staff(auth.uid())))',t);
 END LOOP;
END $$;
NOTIFY pgrst,'reload schema';

CREATE OR REPLACE FUNCTION public.rbac_current_account_active()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$ SELECT coalesce(public.rbac_account_active(auth.uid()), false) $$;

REVOKE ALL ON FUNCTION public.rbac_current_account_active() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rbac_current_account_active() TO authenticated;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.user_roles FROM PUBLIC, anon, authenticated;

DO $$
DECLARE target record;
BEGIN
  FOR target IN SELECT n.nspname AS schema_name, c.relname AS table_name
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p')
  LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY',target.schema_name,target.table_name);
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policies p WHERE p.schemaname=target.schema_name AND p.tablename=target.table_name AND p.policyname='rbac_active_session') THEN
      EXECUTE format('CREATE POLICY rbac_active_session ON %I.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.rbac_current_account_active())) WITH CHECK ((SELECT public.rbac_current_account_active()))',target.schema_name,target.table_name);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.rbac_check_assignment(p_actor uuid, p_profile text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_role public.app_role;
BEGIN
  -- Called by trusted server routines and by the Auth insert trigger; Auth's
  -- database connection does not need to carry the original caller's JWT.
  SELECT ur.role INTO actor_role FROM public.user_roles ur WHERE ur.user_id=p_actor;
  IF actor_role IS NULL OR actor_role NOT IN ('master','senior') OR NOT public.rbac_account_active(p_actor) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501';
  END IF;
  IF p_profile IS NULL OR p_profile NOT IN ('master','senior','curadoria','financeiro','marketing','divulgador') THEN
    RAISE EXCEPTION 'Perfil inválido.' USING ERRCODE='22023';
  END IF;
  IF p_profile IN ('master','senior') AND actor_role<>'master' THEN
    RAISE EXCEPTION 'Somente Master pode atribuir este perfil.' USING ERRCODE='42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.rbac_check_assignment(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rbac_check_assignment(uuid,text) TO service_role;

CREATE OR REPLACE FUNCTION public.rbac_apply_profile(p_actor uuid, p_id uuid, p_profile text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_role public.app_role; v_subrole text;
BEGIN
  PERFORM pg_advisory_xact_lock(51202323);
  PERFORM public.rbac_check_assignment(p_actor,p_profile);
  IF p_actor=p_id OR (
    NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=p_actor AND role='master')
    AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=p_id AND role IN ('master','senior'))
  ) THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501';
  END IF;
  IF p_profile IN ('curadoria','financeiro','marketing') THEN v_role:='admin'; v_subrole:=p_profile;
  ELSE v_role:=p_profile::public.app_role; END IF;
  INSERT INTO public.user_roles(user_id,role,subrole) VALUES(p_id,v_role,v_subrole)
  ON CONFLICT(user_id) DO UPDATE SET role=EXCLUDED.role,subrole=EXCLUDED.subrole
  WHERE (user_roles.role,user_roles.subrole) IS DISTINCT FROM (EXCLUDED.role,EXCLUDED.subrole);
  DELETE FROM public.app_user_roles WHERE user_id=p_id;
  UPDATE public.collaborators SET is_active=false,can_submit=false,can_approve=false,can_edit=false,can_delete=false WHERE user_id=p_id AND is_active;
  UPDATE public.profiles SET user_type=CASE WHEN v_role='divulgador' AND status_conta='ativa' THEN 'divulgador' ELSE 'usuario' END,
    role=CASE WHEN lower(coalesce(role,'')) IN ('divulgador','promotor','promoter') THEN 'public' ELSE role END WHERE user_id=p_id;
END;
$$;
REVOKE ALL ON FUNCTION public.rbac_apply_profile(uuid,uuid,text) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.provision_admin_created_account()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE setup jsonb:=NEW.raw_app_meta_data->'admin_account_setup'; actor uuid; perfil text; initial_state text;
BEGIN
  IF setup IS NULL THEN RETURN NEW; END IF;
  actor:=(setup->>'actor')::uuid; perfil:=setup->>'profile';
  initial_state:=CASE WHEN perfil='divulgador' THEN 'pendente' ELSE 'ativa' END;
  PERFORM pg_advisory_xact_lock(51202323);
  PERFORM public.rbac_check_assignment(actor,perfil);
  PERFORM set_config('app.rbac_actor',actor::text,true);
  PERFORM set_config('app.whatsapp_verify','on',true);
  UPDATE public.profiles SET must_change_password=true,onboarding_completed=true,status_conta=initial_state WHERE user_id=NEW.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conta sem cadastro.'; END IF;
  PERFORM public.rbac_apply_profile(actor,NEW.id,perfil);
  INSERT INTO public.audit_logs(actor_id,action,resource_type,resource_id,new_value)
  VALUES(actor,'account_created','users',NEW.id::text,jsonb_build_object('profile',perfil,'name',NEW.raw_user_meta_data->>'name','email',NEW.email,'access_state',CASE WHEN initial_state='pendente' THEN 'pending' ELSE 'active' END));
  RETURN NEW;
END;
$$;
