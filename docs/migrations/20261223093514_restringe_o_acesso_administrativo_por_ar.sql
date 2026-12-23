-- Restringe o acesso administrativo por área e protege configurações técnicas
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-23T12:35:14.153Z

CREATE OR REPLACE FUNCTION public.current_admin_areas() RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$
 SELECT CASE WHEN NOT public.rbac_account_active(auth.uid()) THEN ARRAY[]::text[]
 WHEN 'master'=ANY(roles) THEN ARRAY['comercial','curadoria','financeiro','marketing','governanca','tecnica']
 WHEN 'senior'=ANY(roles) THEN ARRAY['comercial','curadoria','financeiro','marketing','governanca']
 WHEN cardinality(areas)=1 THEN areas ELSE ARRAY[]::text[] END
 FROM (SELECT ARRAY(SELECT DISTINCT role::text FROM public.user_roles WHERE user_id=auth.uid()) roles,
 ARRAY(SELECT DISTINCT area FROM (
 SELECT CASE role::text WHEN 'administracao' THEN 'curadoria' ELSE role::text END area FROM public.user_roles WHERE user_id=auth.uid() AND role::text IN ('comercial','financeiro','marketing','administracao')
 UNION ALL SELECT 'curadoria' FROM public.app_user_roles ur JOIN public.app_roles r ON r.id=ur.role_id WHERE ur.user_id=auth.uid() AND r.name='curadoria'
 ) a ORDER BY area) areas) s;
$f$;
REVOKE ALL ON FUNCTION public.current_admin_areas() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_admin_areas() TO authenticated;
CREATE OR REPLACE FUNCTION public.has_admin_area(p_area text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$ SELECT coalesce(p_area=ANY(public.current_admin_areas()),false); $f$;
CREATE OR REPLACE FUNCTION public.is_admin_or_master(p_user_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$ SELECT public.rbac_staff(p_user_id); $f$;
CREATE OR REPLACE FUNCTION public.intranet_can_view() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$ SELECT public.has_admin_area('governanca'); $f$;
CREATE OR REPLACE FUNCTION public.intranet_can_access(p_sector text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$ SELECT public.has_admin_area(CASE p_sector WHEN 'administracao' THEN 'curadoria' WHEN 'desenvolvimento' THEN 'tecnica' WHEN 'comercial' THEN 'comercial' WHEN 'financeiro' THEN 'financeiro' WHEN 'marketing' THEN 'marketing' END); $f$;
CREATE OR REPLACE FUNCTION public.intranet_can_edit_sector(p_sector text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$ SELECT public.intranet_can_access(p_sector); $f$;
CREATE OR REPLACE FUNCTION public.can_read_finance(p_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$ SELECT p_user IS NOT NULL AND p_user=auth.uid() AND public.has_admin_area('financeiro'); $f$;
CREATE OR REPLACE FUNCTION public.can_write_finance(p_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$ SELECT public.can_read_finance(p_user); $f$;
CREATE OR REPLACE FUNCTION public.marketing_dispatch_allowed() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$ SELECT public.has_admin_area('marketing'); $f$;
CREATE OR REPLACE FUNCTION public.can_manage_divulgadores(p_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$ SELECT p_user IS NOT NULL AND p_user=auth.uid() AND public.has_admin_area('comercial'); $f$;
CREATE OR REPLACE FUNCTION public.can_review_promoter_requests(p_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$ SELECT p_user IS NOT NULL AND p_user=auth.uid() AND public.has_admin_area('curadoria'); $f$;
CREATE OR REPLACE FUNCTION public.can_manage_known_event_locations() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$ SELECT public.has_admin_area('curadoria') OR public.has_admin_area('comercial'); $f$;
CREATE OR REPLACE FUNCTION public.can_curate_content(p_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$ SELECT p_user IS NOT NULL AND p_user=auth.uid() AND public.has_admin_area('curadoria'); $f$;
CREATE OR REPLACE FUNCTION public.can_remove_curation_content(p_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$ SELECT public.can_curate_content(p_user); $f$;
CREATE OR REPLACE FUNCTION public.can_manage_all_events(p_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$ SELECT public.can_curate_content(p_user); $f$;
CREATE OR REPLACE FUNCTION public.can_moderate_ads() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$ SELECT public.has_admin_area('curadoria'); $f$;
CREATE OR REPLACE FUNCTION public.can_release_ads(_user_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$ SELECT public.can_curate_content(_user_id); $f$;
CREATE OR REPLACE FUNCTION public.curation_reports_allowed() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $f$ SELECT public.has_admin_area('curadoria'); $f$;

-- Apply restrictions in addition to existing permissive policies; public/owner paths stay intact unless explicitly administrative.
DO $do$ DECLARE r record; g text; BEGIN
 FOR r IN SELECT * FROM (VALUES
 ('intranet_campaigns','marketing'),('intranet_campaign_daily','marketing'),('marketing_contact_details','marketing'),('marketing_daily_results','marketing'),('marketing_dispatch_campaigns','marketing'),('marketing_dispatch_history','marketing'),('marketing_dispatch_recipients','marketing'),('marketing_dispatch_segments','marketing'),('newsletter_subscribers','marketing'),('whatsapp_templates','marketing'),
 ('intranet_leads','comercial'),('intranet_event_guests','curadoria'),('intranet_investments','financeiro'),('finance_workflow','financeiro'),('finance_contracts','financeiro'),('finance_expenses','financeiro'),('finance_history','financeiro'),('finance_event_archives','financeiro'),
 ('intranet_kpi_targets','governanca'),('audit_logs','governanca'),('event_audit_log','governanca'),('user_activity_logs','governanca'),('intranet_health_samples','tecnica'),('system_telemetry','tecnica')
 ) AS x(tbl,area) LOOP
 g := format('(SELECT public.has_admin_area(%L))',r.area);
 EXECUTE format('DROP POLICY IF EXISTS rbac_area_select ON public.%I',r.tbl);
 EXECUTE format('CREATE POLICY rbac_area_select ON public.%I AS RESTRICTIVE FOR SELECT USING (%s)',r.tbl,g);
 EXECUTE format('DROP POLICY IF EXISTS rbac_area_select_allowed ON public.%I',r.tbl);
 EXECUTE format('CREATE POLICY rbac_area_select_allowed ON public.%I FOR SELECT TO authenticated USING (%s)',r.tbl,g);
 IF r.tbl NOT IN ('audit_logs','event_audit_log','user_activity_logs','system_telemetry') THEN
 EXECUTE format('DROP POLICY IF EXISTS rbac_area_update ON public.%I',r.tbl);
 EXECUTE format('CREATE POLICY rbac_area_update ON public.%I AS RESTRICTIVE FOR UPDATE USING (%s) WITH CHECK (%s)',r.tbl,g,g);
 EXECUTE format('DROP POLICY IF EXISTS rbac_area_delete ON public.%I',r.tbl);
 EXECUTE format('CREATE POLICY rbac_area_delete ON public.%I AS RESTRICTIVE FOR DELETE USING (%s)',r.tbl,g);
 END IF;
 END LOOP;
END $do$;
DROP POLICY IF EXISTS rbac_sector_read ON public.intranet_operations;
CREATE POLICY rbac_sector_read ON public.intranet_operations FOR SELECT TO authenticated USING (public.intranet_can_access(sector));
DROP POLICY IF EXISTS rbac_sector_scope ON public.intranet_operations;
CREATE POLICY rbac_sector_scope ON public.intranet_operations AS RESTRICTIVE FOR SELECT USING (public.intranet_can_access(sector));
DROP POLICY IF EXISTS rbac_curadoria_requests_read ON public.divulgador_requests;
CREATE POLICY rbac_curadoria_requests_read ON public.divulgador_requests FOR SELECT TO authenticated USING (public.can_review_promoter_requests(auth.uid()));
ALTER POLICY own_select ON public.divulgador_requests USING (user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS senior_panel_read ON public.app_settings;
DROP POLICY IF EXISTS rbac_master_settings_read ON public.app_settings;
CREATE POLICY rbac_master_settings_read ON public.app_settings FOR SELECT TO authenticated USING ((SELECT public.has_admin_area('tecnica')));
DO $do$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['app_settings','collaborators','intranet_edit_grants','event_day_limits','portal_locations'] LOOP
 EXECUTE format('DROP POLICY IF EXISTS rbac_technical_insert ON public.%I',t);
 EXECUTE format('DROP POLICY IF EXISTS rbac_technical_update ON public.%I',t);
 EXECUTE format('DROP POLICY IF EXISTS rbac_technical_delete ON public.%I',t);
 -- Collaborator rows are maintained by the protected account-management routines.
 EXECUTE format('CREATE POLICY rbac_technical_insert ON public.%I AS RESTRICTIVE FOR INSERT WITH CHECK ((SELECT public.has_admin_area(''tecnica'')))',t);
 EXECUTE format('CREATE POLICY rbac_technical_update ON public.%I AS RESTRICTIVE FOR UPDATE USING ((SELECT public.has_admin_area(''tecnica''))) WITH CHECK ((SELECT public.has_admin_area(''tecnica'')))',t);
 EXECUTE format('CREATE POLICY rbac_technical_delete ON public.%I AS RESTRICTIVE FOR DELETE USING ((SELECT public.has_admin_area(''tecnica'')))',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['app_settings','collaborators','intranet_edit_grants','event_day_limits','portal_locations'] LOOP
 EXECUTE format('DROP POLICY IF EXISTS rbac_technical_select ON public.%I',t);
 IF t IN ('intranet_edit_grants','event_day_limits','portal_locations') THEN
 EXECUTE format('CREATE POLICY rbac_technical_select ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.has_admin_area(''tecnica'')))',t);
 END IF;
 END LOOP;
END $do$;

DROP POLICY IF EXISTS rbac_marketing_newsletter_delete ON public.newsletter_subscribers;
CREATE POLICY rbac_marketing_newsletter_delete ON public.newsletter_subscribers FOR DELETE TO authenticated USING ((SELECT public.has_admin_area('marketing')));
DROP POLICY IF EXISTS rbac_commercial_plans_read ON public.ad_plans;
CREATE POLICY rbac_commercial_plans_read ON public.ad_plans FOR SELECT TO authenticated USING ((SELECT public.has_admin_area('comercial')));
DO $do$ DECLARE t text; a text; BEGIN
 FOR t,a IN SELECT * FROM (VALUES ('ad_plans','comercial'),('whatsapp_templates','marketing'),('marketing_dispatch_segments','marketing'),('segmentos_notificacao','marketing')) s LOOP
 EXECUTE format('DROP POLICY IF EXISTS senior_panel_no_insert ON public.%I',t);
 EXECUTE format('DROP POLICY IF EXISTS senior_panel_no_update ON public.%I',t);
 EXECUTE format('DROP POLICY IF EXISTS senior_panel_no_delete ON public.%I',t);
 EXECUTE format('DROP POLICY IF EXISTS senior_no_insert ON public.%I',t);
 EXECUTE format('DROP POLICY IF EXISTS senior_no_update ON public.%I',t);
 EXECUTE format('DROP POLICY IF EXISTS senior_no_delete ON public.%I',t);
 EXECUTE format('DROP POLICY IF EXISTS rbac_ops_write ON public.%I',t);
 EXECUTE format('CREATE POLICY rbac_ops_write ON public.%I FOR ALL TO authenticated USING ((SELECT public.has_admin_area(%L))) WITH CHECK ((SELECT public.has_admin_area(%L)))',t,a,a);
 END LOOP;
END $do$;
CREATE OR REPLACE FUNCTION public.block_senior_admin_write() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
BEGIN
 IF TG_TABLE_NAME IN ('app_settings','app_permissions','app_roles','app_role_permissions','app_user_roles','user_roles','intranet_edit_grants','event_day_limits','portal_locations') AND public.is_restricted_senior(auth.uid()) THEN
   RAISE EXCEPTION 'Somente Master pode alterar configurações do sistema.' USING ERRCODE='42501';
 END IF;
 RETURN NULL;
END;
$f$;
-- Keep existing workflow validation; remove only the old blanket Sênior read-only check on operational RPCs.
DO $do$ DECLARE p record; definition text; next_definition text; BEGIN
 FOR p IN SELECT oid,proname FROM pg_proc WHERE pronamespace='public'::regnamespace AND prosrc LIKE '%senior_admin_readonly_guard%' AND proname IN ('marketing_dispatch','marketing_results','moderate_ad','moderate_product_ad') LOOP
 definition:=pg_get_functiondef(p.oid);
 next_definition:=regexp_replace(definition,'-- senior_admin_readonly_guard[[:space:]]+IF public\.is_restricted_senior\(auth\.uid\(\)\)[^;]*;[[:space:]]*END IF;','');
 IF next_definition=definition THEN RAISE EXCEPTION 'Não foi possível atualizar a regra de %',p.proname; END IF;
 EXECUTE next_definition;
 END LOOP;
END $do$;
-- Commercial records are operational. Account state and deletion remain in the protected governance flow.
DO $do$ DECLARE original text; patched text; BEGIN
 original := pg_get_functiondef('public.manage_commercial_promoter(uuid,text,text,text)'::regprocedure);
 IF position('p_action NOT IN (''edit'',''suspend'',''remove'')' in original)>0 THEN
 patched:=replace(original,'p_action NOT IN (''edit'',''suspend'',''remove'')','(p_action <> ''edit'' AND NOT public.rbac_staff(actor)) OR p_action NOT IN (''edit'',''suspend'',''remove'')');
 EXECUTE patched;
 END IF;
END $do$;

-- Completa as permissões operacionais sem reabrir acesso técnico ou auditoria.
DO $rbac$
DECLARE t text; p record;
BEGIN
  FOR p IN SELECT tablename, policyname FROM pg_policies WHERE schemaname='public' AND tablename IN ('ad_plans','highlight_packages') AND policyname IN ('senior_no_update','senior_no_insert','senior_no_delete','senior_panel_no_update','senior_panel_no_insert','senior_panel_no_delete') LOOP
    IF p.policyname LIKE '%_update' THEN
      EXECUTE format('ALTER POLICY %I ON public.%I USING ((SELECT public.has_admin_area(''comercial''))) WITH CHECK ((SELECT public.has_admin_area(''comercial'')))',p.policyname,p.tablename);
    ELSIF p.policyname LIKE '%_delete' THEN
      EXECUTE format('ALTER POLICY %I ON public.%I USING ((SELECT public.has_admin_area(''comercial'')))',p.policyname,p.tablename);
    ELSE
      EXECUTE format('ALTER POLICY %I ON public.%I WITH CHECK ((SELECT public.has_admin_area(''comercial'')))',p.policyname,p.tablename);
    END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['artist_media','atrativos','estabelecimentos'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=t AND policyname='rbac_curation_catalog') THEN
      EXECUTE format('CREATE POLICY rbac_curation_catalog ON public.%I FOR ALL TO authenticated USING ((SELECT public.has_admin_area(''curadoria''))) WITH CHECK ((SELECT public.has_admin_area(''curadoria'')))',t);
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='artist_profiles' AND policyname='rbac_curation_artist_read') THEN
    CREATE POLICY rbac_curation_artist_read ON public.artist_profiles FOR SELECT TO authenticated USING ((SELECT public.has_admin_area('curadoria')));
  END IF;
END;
$rbac$;
CREATE OR REPLACE FUNCTION public.decide_divulgador_request(p_request uuid,p_status text,p_notes text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $f$
DECLARE target uuid; verified_at timestamptz; actor uuid := auth.uid();
BEGIN
  IF actor IS NULL OR p_status IS NULL OR p_status NOT IN ('aprovado','recusado') OR NOT public.can_review_promoter_requests(actor) THEN
    RAISE EXCEPTION 'Sem permissão para decidir este pedido' USING ERRCODE='42501';
  END IF;
  SELECT r.user_id INTO target FROM public.divulgador_requests r WHERE r.id=p_request AND r.status='pendente';
  IF target IS NULL THEN RAISE EXCEPTION 'O pedido não está mais pendente'; END IF;
  IF p_status='aprovado' AND actor=target THEN RAISE EXCEPTION 'Não é possível aprovar o próprio perfil' USING ERRCODE='42501'; END IF;
  SELECT CASE WHEN p.whatsapp_verificado AND p.status_conta='ativa' THEN p.whatsapp_confirmado_em END INTO verified_at FROM public.profiles p WHERE p.user_id=target FOR UPDATE;
  UPDATE public.divulgador_requests SET status=p_status,admin_notes=nullif(btrim(left(p_notes,1000)),''),verification_status=CASE WHEN p_status='aprovado' AND verified_at IS NOT NULL THEN 'confirmado' ELSE verification_status END,identity_verified_at=CASE WHEN p_status='aprovado' AND verified_at IS NOT NULL THEN coalesce(identity_verified_at,verified_at) ELSE identity_verified_at END WHERE id=p_request AND user_id=target AND status='pendente';
  IF NOT FOUND THEN RAISE EXCEPTION 'O pedido não está mais pendente'; END IF;
END;
$f$;
CREATE OR REPLACE FUNCTION public.apply_divulgador_request_approval() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $f$
DECLARE actor uuid:=auth.uid();
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  IF NOT public.can_review_promoter_requests(actor) OR OLD.status <> 'pendente' THEN RAISE EXCEPTION 'Sem permissão para decidir este pedido' USING ERRCODE='42501'; END IF;
  NEW.reviewed_by:=actor; NEW.reviewed_at:=now();
  IF NEW.status='aprovado' THEN
    IF actor=NEW.user_id THEN RAISE EXCEPTION 'Não é possível aprovar o próprio perfil' USING ERRCODE='42501'; END IF;
    IF (NEW.verification_status IS DISTINCT FROM 'confirmado' OR NEW.identity_verified_at IS NULL) AND NOT EXISTS (SELECT 1 FROM public.divulgador_registration_logins l WHERE l.user_id=NEW.user_id) THEN RAISE EXCEPTION 'Confirmação de identidade pelo WhatsApp pendente'; END IF;
    UPDATE public.profiles SET user_type='divulgador' WHERE user_id=NEW.user_id AND status_conta='ativa' AND lower(coalesce(user_type,'')) IN ('','public','publico','usuario','divulgador','promotor','promoter') AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id=NEW.user_id AND r.role::text<>'user');
    IF NOT FOUND THEN RAISE EXCEPTION 'A conta não está ativa ou não é elegível'; END IF;
    WITH cancelled AS (UPDATE public.divulgador_access_invites SET cancelled_at=now() WHERE user_id=NEW.user_id AND accepted_at IS NULL AND cancelled_at IS NULL RETURNING id) INSERT INTO public.divulgador_access_history(user_id,actor_id,action,reference_id) SELECT NEW.user_id,actor,'invite_cancelled',id FROM cancelled;
    INSERT INTO public.divulgador_access_history(user_id,actor_id,action,reference_id) VALUES(NEW.user_id,actor,'approved',NEW.id);
    INSERT INTO public.app_notifications(user_id,type,title,body,link,entity_table,entity_id) VALUES(NEW.user_id,'divulgador_request_approved','Boa! Agora você é Divulgador','Já pode cadastrar e divulgar seus eventos.','/meus-eventos','divulgador_requests',NEW.id);
  ELSIF NEW.status='recusado' THEN
    INSERT INTO public.divulgador_access_history(user_id,actor_id,action,reference_id) VALUES(NEW.user_id,actor,'rejected',NEW.id);
    INSERT INTO public.app_notifications(user_id,type,title,body,link,entity_table,entity_id) VALUES(NEW.user_id,'divulgador_request_rejected','Pedido de Divulgador não aprovado',coalesce(NEW.admin_notes,'Fala com a gente pra entender o próximo passo.'),'/divulgador/status','divulgador_requests',NEW.id);
  ELSE RAISE EXCEPTION 'Decisão inválida'; END IF;
  RETURN NEW;
END;
$f$;

DO $migration$
DECLARE
  original_body text;
BEGIN
  SELECT p.prosrc INTO STRICT original_body
  FROM pg_catalog.pg_proc p
  WHERE p.oid = 'public.get_admin_dashboard_stats(text,text,text)'::regprocedure;
  IF position('RETURN v_result;' IN original_body) = 0 THEN
    RAISE EXCEPTION 'Não foi possível localizar o retorno das estatísticas do painel';
  END IF;
  IF position('v_result - ''system_health''' IN original_body) = 0 THEN
    EXECUTE pg_catalog.replace(pg_catalog.pg_get_functiondef('public.get_admin_dashboard_stats(text,text,text)'::regprocedure), 'RETURN v_result;', 'RETURN CASE WHEN public.has_admin_area(''tecnica'') THEN v_result ELSE v_result - ''system_health'' END;');
  END IF;
END;
$migration$;
DROP POLICY IF EXISTS rbac_ad_plans_read_boundary ON public.ad_plans;
CREATE POLICY rbac_ad_plans_read_boundary ON public.ad_plans AS RESTRICTIVE FOR SELECT TO authenticated USING (is_active OR (SELECT public.has_admin_area('comercial')));
DROP POLICY IF EXISTS rbac_ad_plans_insert_boundary ON public.ad_plans;
CREATE POLICY rbac_ad_plans_insert_boundary ON public.ad_plans AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.has_admin_area('comercial')));
DROP POLICY IF EXISTS rbac_ad_plans_update_boundary ON public.ad_plans;
CREATE POLICY rbac_ad_plans_update_boundary ON public.ad_plans AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.has_admin_area('comercial'))) WITH CHECK ((SELECT public.has_admin_area('comercial')));
DROP POLICY IF EXISTS rbac_ad_plans_delete_boundary ON public.ad_plans;
CREATE POLICY rbac_ad_plans_delete_boundary ON public.ad_plans AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.has_admin_area('comercial')));
DROP POLICY IF EXISTS rbac_curadoria_publication_log_read ON public.event_publication_log;
CREATE POLICY rbac_curadoria_publication_log_read ON public.event_publication_log FOR SELECT TO authenticated USING ((SELECT public.has_admin_area('curadoria')));
DROP POLICY IF EXISTS rbac_curadoria_publication_log_insert ON public.event_publication_log;
CREATE POLICY rbac_curadoria_publication_log_insert ON public.event_publication_log FOR INSERT TO authenticated WITH CHECK (responsible_id = (SELECT auth.uid()) AND (SELECT public.has_admin_area('curadoria')));

-- Complementa o isolamento por área já instalado, sem alterar contas nem dados existentes.
CREATE OR REPLACE FUNCTION public.guard_senior_admin_write() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
BEGIN
 IF public.is_restricted_senior(auth.uid()) AND NOT (
   (TG_TABLE_NAME IN ('ad_plans','highlight_packages','highlight_catalog_revision','business_catalog_prices') AND public.has_admin_area('comercial')) OR
   (TG_TABLE_NAME IN ('finance_contracts','finance_event_archives','finance_expenses','finance_workflow','payment_records','credit_packages') AND public.has_admin_area('financeiro')) OR
   (TG_TABLE_NAME IN ('marketing_contact_details','marketing_daily_results','marketing_dispatch_campaigns','marketing_dispatch_segments','segmentos_notificacao','whatsapp_templates') AND public.has_admin_area('marketing'))
 ) THEN RAISE EXCEPTION 'Seu perfil não pode alterar este recurso.' USING ERRCODE='42501'; END IF;
 IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END;
$f$;

CREATE OR REPLACE FUNCTION public.reject_senior_system_write() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
BEGIN
 IF public.is_restricted_senior(auth.uid()) AND NOT (
   (TG_TABLE_NAME IN ('ad_plans','highlight_packages') AND public.has_admin_area('comercial')) OR
   (TG_TABLE_NAME IN ('finance_contracts','credit_packages') AND public.has_admin_area('financeiro')) OR
   (TG_TABLE_NAME IN ('marketing_dispatch_segments','segmentos_notificacao','whatsapp_templates') AND public.has_admin_area('marketing'))
 ) THEN RAISE EXCEPTION 'Somente Master pode alterar configurações do sistema.' USING ERRCODE='42501'; END IF;
 IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END;
$f$;

DO $rbac$
DECLARE p record; condition text;
BEGIN
 FOR p IN SELECT tablename, policyname, cmd FROM pg_catalog.pg_policies WHERE schemaname='public' AND permissive='RESTRICTIVE' AND policyname IN ('senior_no_delete','senior_no_insert','senior_no_update','senior_panel_no_delete','senior_panel_no_insert','senior_panel_no_update') AND tablename IN ('finance_contracts','finance_event_archives','finance_expenses','finance_workflow','payment_records','credit_packages','highlight_catalog_revision') LOOP
   condition := format('(SELECT public.has_admin_area(%L))', CASE WHEN p.tablename='highlight_catalog_revision' THEN 'comercial' ELSE 'financeiro' END);
   IF p.cmd='INSERT' THEN
     EXECUTE format('ALTER POLICY %I ON public.%I WITH CHECK (%s)',p.policyname,p.tablename,condition);
   ELSIF p.cmd='UPDATE' THEN
     EXECUTE format('ALTER POLICY %I ON public.%I USING (%s) WITH CHECK (%s)',p.policyname,p.tablename,condition,condition);
   ELSIF p.cmd='DELETE' THEN
     EXECUTE format('ALTER POLICY %I ON public.%I USING (%s)',p.policyname,p.tablename,condition);
   END IF;
 END LOOP;
END;
$rbac$;

DROP POLICY IF EXISTS rbac_artist_curation_update ON public.artist_profiles;
CREATE POLICY rbac_artist_curation_update ON public.artist_profiles FOR UPDATE TO authenticated USING ((SELECT public.has_admin_area('curadoria'))) WITH CHECK ((SELECT public.has_admin_area('curadoria')));

DROP POLICY IF EXISTS rbac_commercial_highlight_read ON public.highlight_packages;
CREATE POLICY rbac_commercial_highlight_read ON public.highlight_packages AS RESTRICTIVE FOR SELECT TO authenticated USING (is_active OR (SELECT public.has_admin_area('comercial')));
DROP POLICY IF EXISTS rbac_commercial_highlight_read_all ON public.highlight_packages;
CREATE POLICY rbac_commercial_highlight_read_all ON public.highlight_packages FOR SELECT TO authenticated USING ((SELECT public.has_admin_area('comercial')));

DROP POLICY IF EXISTS rbac_marketing_notification_segments_boundary ON public.segmentos_notificacao;
CREATE POLICY rbac_marketing_notification_segments_boundary ON public.segmentos_notificacao AS RESTRICTIVE FOR ALL TO authenticated USING ((SELECT public.has_admin_area('marketing'))) WITH CHECK ((SELECT public.has_admin_area('marketing')));
-- Preserva a leitura de segmentos ativos usada no cadastro e na inscrição pública.
DROP POLICY rbac_marketing_notification_segments_boundary ON public.segmentos_notificacao;
DROP POLICY IF EXISTS rbac_marketing_notification_segments_insert ON public.segmentos_notificacao;
CREATE POLICY rbac_marketing_notification_segments_insert ON public.segmentos_notificacao AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.has_admin_area('marketing')));
DROP POLICY IF EXISTS rbac_marketing_notification_segments_update ON public.segmentos_notificacao;
CREATE POLICY rbac_marketing_notification_segments_update ON public.segmentos_notificacao AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.has_admin_area('marketing'))) WITH CHECK ((SELECT public.has_admin_area('marketing')));
DROP POLICY IF EXISTS rbac_marketing_notification_segments_delete ON public.segmentos_notificacao;
CREATE POLICY rbac_marketing_notification_segments_delete ON public.segmentos_notificacao AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.has_admin_area('marketing')));
DROP POLICY IF EXISTS rbac_marketing_notification_segments_read ON public.segmentos_notificacao;
CREATE POLICY rbac_marketing_notification_segments_read ON public.segmentos_notificacao AS RESTRICTIVE FOR SELECT TO authenticated USING (ativo OR (SELECT public.has_admin_area('marketing')));

DROP POLICY IF EXISTS rbac_master_collaborators_read ON public.collaborators;
CREATE POLICY rbac_master_collaborators_read ON public.collaborators AS RESTRICTIVE FOR SELECT TO authenticated USING (user_id=(SELECT auth.uid()) OR (SELECT public.has_admin_area('tecnica')));

DROP POLICY IF EXISTS rbac_finance_payment_read ON public.payment_records;
CREATE POLICY rbac_finance_payment_read ON public.payment_records AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.has_admin_area('financeiro')));

CREATE OR REPLACE FUNCTION public.is_senior_readonly(p_user uuid DEFAULT auth.uid())
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $f$
 SELECT (p_user = auth.uid()) IS TRUE
 AND public.has_admin_area('governanca')
 AND NOT public.has_admin_area('tecnica');
$f$;
REVOKE ALL ON FUNCTION public.is_senior_readonly(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_senior_readonly(uuid) TO authenticated, service_role;
