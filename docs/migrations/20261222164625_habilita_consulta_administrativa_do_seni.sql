-- Habilita consulta administrativa do Sênior e protege configurações
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-22T19:46:25.354Z

CREATE OR REPLACE FUNCTION public.guard_senior_admin_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF public.is_restricted_senior(auth.uid()) THEN
    RAISE EXCEPTION 'Seu perfil permite visualizar, mas não alterar configurações do sistema.' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_senior_admin_write() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE t text;
BEGIN
  -- O gatilho também protege caminhos de escrita que executam acima da RLS.
  FOREACH t IN ARRAY ARRAY['app_settings','app_permissions','app_roles','app_role_permissions','app_user_roles','user_roles','ad_plans','ad_products','credit_packages','highlight_packages','highlight_catalog_revision','event_day_limits','whatsapp_templates','intranet_edit_grants','intranet_kpi_targets','finance_contracts','finance_workflow','finance_expenses','finance_event_archives','payment_records','segmentos_notificacao','marketing_dispatch_segments','portal_locations','collaborators'] LOOP
    EXECUTE format('CREATE OR REPLACE TRIGGER guard_senior_admin_write BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_senior_admin_write()', t);
  END LOOP;
  -- Paridade de leitura para dados administrativos, sem abrir segredos de autenticação.
  FOREACH t IN ARRAY ARRAY['app_settings','app_permissions','app_roles','app_role_permissions','app_user_roles','ad_plans','ad_products','credit_packages','highlight_packages','event_day_limits','whatsapp_templates','finance_contracts','finance_workflow','finance_expenses','finance_history','finance_event_archives','payment_records','credit_purchase_orders','ads','ad_review_history','ad_moderation_history','collaborators','audit_logs','event_reports','moderation_logs','profiles','user_roles','submissions','submission_atrativos','submission_change_requests','artist_profiles','artist_media','atrativos','estabelecimentos','newsletter_subscribers','portal_locations','segmentos_notificacao'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS senior_panel_read ON public.%I', t);
    EXECUTE format('CREATE POLICY senior_panel_read ON public.%I FOR SELECT TO authenticated USING ((SELECT public.is_restricted_senior(auth.uid()) AND public.may_inspect_account_access(auth.uid())))', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['app_settings','app_permissions','app_roles','app_role_permissions','app_user_roles','user_roles','ad_plans','ad_products','credit_packages','highlight_packages','highlight_catalog_revision','event_day_limits','whatsapp_templates','intranet_edit_grants','intranet_kpi_targets','finance_contracts','finance_workflow','finance_expenses','finance_event_archives','payment_records','segmentos_notificacao','marketing_dispatch_segments','portal_locations','collaborators'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS senior_panel_no_insert ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS senior_panel_no_update ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS senior_panel_no_delete ON public.%I', t);
    EXECUTE format('CREATE POLICY senior_panel_no_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (NOT (SELECT public.is_restricted_senior(auth.uid())))', t);
    EXECUTE format('CREATE POLICY senior_panel_no_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (NOT (SELECT public.is_restricted_senior(auth.uid()))) WITH CHECK (NOT (SELECT public.is_restricted_senior(auth.uid())))', t);
    EXECUTE format('CREATE POLICY senior_panel_no_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (NOT (SELECT public.is_restricted_senior(auth.uid())))', t);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.can_write_finance(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.may_inspect_account_access(p_user) AND NOT public.is_restricted_senior(p_user) AND (
    EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=p_user AND role::text='master')
    OR (EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=p_user AND role::text='financeiro')
      AND NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=p_user AND role::text IN ('comercial','marketing','administracao','desenvolvimento')))
  );
$$;

CREATE OR REPLACE FUNCTION public.guard_senior_admin_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF public.is_restricted_senior(auth.uid()) THEN
    RAISE EXCEPTION 'Seu perfil permite visualizar, mas não alterar configurações do sistema.' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_senior_admin_write() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER guard_senior_admin_write BEFORE INSERT OR UPDATE OR DELETE ON public.business_catalog_prices FOR EACH ROW EXECUTE FUNCTION public.guard_senior_admin_write();
CREATE OR REPLACE TRIGGER guard_senior_admin_write BEFORE INSERT OR UPDATE OR DELETE ON public.marketing_daily_results FOR EACH ROW EXECUTE FUNCTION public.guard_senior_admin_write();
CREATE OR REPLACE TRIGGER guard_senior_admin_write BEFORE INSERT OR UPDATE OR DELETE ON public.marketing_dispatch_campaigns FOR EACH ROW EXECUTE FUNCTION public.guard_senior_admin_write();
CREATE OR REPLACE TRIGGER guard_senior_admin_write BEFORE INSERT OR UPDATE OR DELETE ON public.marketing_contact_details FOR EACH ROW EXECUTE FUNCTION public.guard_senior_admin_write();

DO $$
DECLARE
  target regprocedure;
  function_ddl text;
  marker constant text := E'\nBEGIN\n';
  pos integer;
  blocked text;
  guard text;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'public.marketing_dispatch(text,jsonb)'::regprocedure,
    'public.marketing_results(text,jsonb)'::regprocedure,
    'public.moderate_ad(uuid,text,text,uuid)'::regprocedure,
    'public.review_ad_in_curation(uuid,text,text,timestamp with time zone)'::regprocedure
  ] LOOP
    function_ddl := pg_get_functiondef(target);
    IF strpos(function_ddl,'senior_admin_readonly_guard') > 0 THEN CONTINUE; END IF;
    pos := strpos(function_ddl,marker);
    IF pos = 0 THEN RAISE EXCEPTION 'Não foi possível localizar o início de %', target; END IF;
    blocked := CASE target
      WHEN 'public.marketing_dispatch(text,jsonb)'::regprocedure THEN ' AND (p_action IS NULL OR p_action NOT IN (''workspace'',''contacts'',''audience'',''detail''))'
      WHEN 'public.marketing_results(text,jsonb)'::regprocedure THEN ' AND p_action IS DISTINCT FROM ''workspace'''
      ELSE ''
    END;
    guard := format(E'  -- senior_admin_readonly_guard\n  IF public.is_restricted_senior(auth.uid())%s THEN\n    RAISE EXCEPTION %L USING ERRCODE = ''42501'';\n  END IF;\n', blocked, 'Seu perfil permite visualizar, mas não alterar configurações do sistema.');
    EXECUTE overlay(function_ddl placing guard from pos + length(marker) for 0);
  END LOOP;
END;
$$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='promotor_profiles' AND policyname='senior_panel_read') THEN
    CREATE POLICY senior_panel_read ON public.promotor_profiles FOR SELECT TO authenticated USING ((SELECT public.may_inspect_account_access(auth.uid()) AND public.is_restricted_senior(auth.uid())));
  END IF;
END $$;
