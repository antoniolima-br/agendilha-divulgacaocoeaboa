-- Transfere a gestão de divulgadores para o Comercial
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-22T21:27:39.102Z

CREATE OR REPLACE FUNCTION public.can_manage_divulgadores(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT p_user IS NOT NULL AND p_user = auth.uid()
    AND public.may_inspect_account_access(p_user)
    AND NOT public.is_restricted_senior(p_user)
    AND (public.is_master(p_user) OR public.has_role(p_user, 'comercial'::text)
      OR (public.is_admin_or_master(p_user) AND NOT EXISTS (
        SELECT 1 FROM public.app_user_roles ur JOIN public.app_roles r ON r.id=ur.role_id
        WHERE ur.user_id=p_user AND r.name='curadoria'
      )));
$$;
REVOKE ALL ON FUNCTION public.can_manage_divulgadores(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_divulgadores(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.can_review_promoter_requests(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT public.can_manage_divulgadores(p_user);
$$;

DROP POLICY IF EXISTS own_select ON public.divulgador_requests;
CREATE POLICY own_select ON public.divulgador_requests FOR SELECT TO authenticated
USING (user_id=(SELECT auth.uid()) OR (SELECT public.can_manage_divulgadores(auth.uid())));
DROP POLICY IF EXISTS "Admins manage divulgadores" ON public.divulgadores;
CREATE POLICY "Admins manage divulgadores" ON public.divulgadores FOR ALL TO authenticated
USING ((SELECT public.can_manage_divulgadores(auth.uid())))
WITH CHECK ((SELECT public.can_manage_divulgadores(auth.uid())));
DROP POLICY IF EXISTS divulgador_access_history_admin_read ON public.divulgador_access_history;
CREATE POLICY divulgador_access_history_admin_read ON public.divulgador_access_history FOR SELECT TO authenticated
USING ((SELECT public.can_manage_divulgadores(auth.uid())));
DROP POLICY IF EXISTS "Owner can view own promotor profile" ON public.promotor_profiles;
CREATE POLICY "Owner can view own promotor profile" ON public.promotor_profiles FOR SELECT TO authenticated
USING (user_id=(SELECT auth.uid()) OR (SELECT public.can_manage_divulgadores(auth.uid())));
DROP POLICY IF EXISTS "Owner can insert own promotor profile" ON public.promotor_profiles;
CREATE POLICY "Owner can insert own promotor profile" ON public.promotor_profiles FOR INSERT TO authenticated
WITH CHECK (user_id=(SELECT auth.uid()));
DROP POLICY IF EXISTS "Owner or admin can update promotor profile" ON public.promotor_profiles;
CREATE POLICY "Owner or admin can update promotor profile" ON public.promotor_profiles FOR UPDATE TO authenticated
USING (user_id=(SELECT auth.uid())) WITH CHECK (user_id=(SELECT auth.uid()));
DROP POLICY IF EXISTS "Admin can delete promotor profile" ON public.promotor_profiles;

-- Keep the existing verification, invite, history and notification behavior;
-- change only the authorization predicates in these established flows.
DO $$
DECLARE entry record; def text;
BEGIN
  FOR entry IN SELECT * FROM (VALUES
    ('public.decide_divulgador_request(uuid,text,text)', 'public.is_admin_or_master(actor)', 'public.can_manage_divulgadores(actor)'),
    ('public.apply_divulgador_request_approval()', 'public.is_admin_or_master(actor)', 'public.can_manage_divulgadores(actor)'),
    ('public.manage_divulgador_access(uuid,text)', 'public.is_admin_or_master(actor)', 'public.can_manage_divulgadores(actor)'),
    ('public.search_divulgador_accounts(text)', 'public.is_admin_or_master(auth.uid())', 'public.can_manage_divulgadores(auth.uid())')
  ) AS v(signature, old_guard, new_guard) LOOP
    SELECT pg_catalog.pg_get_functiondef(entry.signature::regprocedure) INTO def;
    IF strpos(def,entry.old_guard)=0 AND strpos(def,entry.new_guard)=0 THEN
      RAISE EXCEPTION 'Regra de acesso não encontrada: %', entry.signature;
    END IF;
    EXECUTE replace(replace(def,entry.old_guard,entry.new_guard),
      'Somente um administrador pode liberar outro perfil', 'Não é possível aprovar o próprio perfil');
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.decide_divulgador_request(uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decide_divulgador_request(uuid,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.notify_admins_on_divulgador_request()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  INSERT INTO public.app_notifications(user_id,type,title,body,link,entity_table,entity_id)
  SELECT DISTINCT r.user_id, 'divulgador_request_new', 'Novo pedido pra virar Divulgador',
    coalesce(NEW.nome,'Alguém') || ' quer divulgar eventos', '/comercial/divulgadores', 'divulgador_requests', NEW.id
  FROM public.user_roles r JOIN auth.users u ON u.id=r.user_id
  LEFT JOIN public.profiles p ON p.user_id=r.user_id
  WHERE r.role::text='comercial' AND r.user_id<>NEW.user_id AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until<=now())
    AND coalesce(p.status_conta,'') NOT IN ('suspensa','bloqueada')
    AND NOT public.is_restricted_senior(r.user_id);
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.list_commercial_promoters(p_search text DEFAULT '', p_offset integer DEFAULT 0)
RETURNS TABLE(user_id uuid, name text, project text, phone text, account_status text, highlight_until timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  IF NOT public.can_manage_divulgadores(auth.uid()) THEN RAISE EXCEPTION 'Acesso negado.' USING ERRCODE='42501'; END IF;
  RETURN QUERY
  WITH page AS MATERIALIZED (
    SELECT p.user_id, coalesce(nullif(p.responsible_name,''),nullif(pp.promotor_nome,''),nullif(p.nick_name,'')) AS display_name,
      p.company_name, coalesce(nullif(p.whatsapp_phone,''),nullif(p.phone,''),pp.promotor_whatsapp) AS contact, p.status_conta
    FROM public.profiles p JOIN auth.users u ON u.id=p.user_id
    LEFT JOIN public.promotor_profiles pp ON pp.user_id=p.user_id
    WHERE (lower(coalesce(p.user_type,'')) IN ('divulgador','promotor','promoter') OR lower(coalesce(p.role,'')) IN ('divulgador','promotor','promoter'))
      AND p.user_id<>auth.uid() AND u.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id=p.user_id AND r.role::text <> 'user')
      AND NOT EXISTS (SELECT 1 FROM public.app_user_roles r WHERE r.user_id=p.user_id)
      AND NOT EXISTS (SELECT 1 FROM public.collaborators c WHERE c.user_id=p.user_id AND c.is_active)
      AND strpos(lower(concat_ws(' ',p.responsible_name,pp.promotor_nome,p.nick_name,p.company_name,p.phone,p.whatsapp_phone,pp.promotor_whatsapp)), lower(btrim(left(coalesce(p_search,''),120))))>0
    ORDER BY 2 NULLS LAST,p.user_id LIMIT 21 OFFSET greatest(coalesce(p_offset,0),0)
  )
  SELECT p.user_id,p.display_name,p.company_name,p.contact,p.status_conta,
    greatest(
      (SELECT max(s.highlight_until) FROM public.submissions s WHERE s.user_id=p.user_id AND s.is_highlight AND NOT coalesce(s.highlight_hidden,false) AND s.deleted_at IS NULL AND s.highlight_until>now() AND (s.highlight_starts_at IS NULL OR s.highlight_starts_at<=now())),
      (SELECT max(a.highlight_until) FROM public.ads a WHERE a.user_id=p.user_id AND a.is_highlight AND a.published_at IS NOT NULL AND a.highlight_until>now())
    )
  FROM page p ORDER BY p.display_name NULLS LAST,p.user_id;
END $$;

CREATE OR REPLACE FUNCTION public.manage_commercial_promoter(p_user uuid, p_action text, p_name text DEFAULT NULL, p_project text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE actor uuid := auth.uid(); target public.profiles; previous_verify text;
BEGIN
  IF NOT public.can_manage_divulgadores(actor) OR p_user IS NULL OR p_user=actor
    OR p_action IS NULL OR p_action NOT IN ('edit','suspend','remove') THEN
    RAISE EXCEPTION 'Ação não autorizada.' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM auth.users u WHERE u.id=p_user AND u.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conta não encontrada.' USING ERRCODE='P0002'; END IF;
  SELECT p.* INTO target FROM public.profiles p WHERE p.user_id=p_user FOR UPDATE;
  IF NOT FOUND OR NOT (lower(coalesce(target.user_type,'')) IN ('divulgador','promotor','promoter') OR lower(coalesce(target.role,'')) IN ('divulgador','promotor','promoter'))
    OR EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id=p_user AND r.role::text <> 'user')
    OR EXISTS (SELECT 1 FROM public.app_user_roles r WHERE r.user_id=p_user)
    OR EXISTS (SELECT 1 FROM public.collaborators c WHERE c.user_id=p_user AND c.is_active) THEN
    RAISE EXCEPTION 'Esta conta não pode ser gerenciada pelo painel de divulgadores.' USING ERRCODE='42501';
  END IF;
  IF p_action='edit' THEN
    IF p_name IS NULL OR char_length(btrim(p_name)) NOT BETWEEN 2 AND 120 OR char_length(coalesce(btrim(p_project),''))>120 THEN
      RAISE EXCEPTION 'Informe um nome válido e um projeto de até 120 caracteres.' USING ERRCODE='22023';
    END IF;
    UPDATE public.profiles SET responsible_name=btrim(p_name), company_name=nullif(btrim(p_project),'') WHERE user_id=p_user;
    UPDATE public.promotor_profiles SET promotor_nome=btrim(p_name) WHERE user_id=p_user;
  ELSIF p_action='suspend' THEN
    IF coalesce(target.status_conta,'') IN ('suspensa','bloqueada') THEN RAISE EXCEPTION 'Esta conta já está sem acesso.'; END IF;
    UPDATE auth.users SET banned_until='infinity'::timestamptz, updated_at=now() WHERE id=p_user;
    DELETE FROM auth.sessions WHERE user_id=p_user;
    previous_verify := current_setting('app.whatsapp_verify', true);
    PERFORM set_config('app.whatsapp_verify','on',true);
    UPDATE public.profiles SET status_conta='suspensa' WHERE user_id=p_user;
    PERFORM set_config('app.whatsapp_verify',coalesce(previous_verify,''),true);
  ELSE
    PERFORM public.manage_divulgador_access(p_user,'revoke');
  END IF;
  INSERT INTO public.audit_logs(actor_id,action,resource_type,resource_id,new_value)
  VALUES(actor,'commercial_promoter_' || p_action,'users',p_user::text,jsonb_build_object('action',p_action));
END $$;
REVOKE ALL ON FUNCTION public.list_commercial_promoters(text,integer), public.manage_commercial_promoter(uuid,text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_commercial_promoters(text,integer), public.manage_commercial_promoter(uuid,text,text,text) TO authenticated;
NOTIFY pgrst, 'reload schema';
