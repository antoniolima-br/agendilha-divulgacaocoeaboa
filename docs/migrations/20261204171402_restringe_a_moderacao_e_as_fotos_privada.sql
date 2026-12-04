-- Restringe a moderação e as fotos privadas dos anúncios
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-04T20:14:02.362Z

ALTER TABLE public.ads ADD COLUMN IF NOT EXISTS adjustment_request text;
ALTER TABLE public.ads DROP CONSTRAINT IF EXISTS ads_status_check;
ALTER TABLE public.ads ADD CONSTRAINT ads_status_check CHECK (status IN ('pendente','ajustes','aprovado','publicado','recusado'));
ALTER TABLE public.ads ALTER COLUMN status SET DEFAULT 'pendente';

CREATE TABLE IF NOT EXISTS public.ad_moderation_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ad_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  action text NOT NULL CHECK (action IN ('aprovar','publicar','recusar','pedir_ajustes','observar','ativar_destaque','remover_destaque')),
  observations text,
  previous_status text NOT NULL,
  decision text NOT NULL
);
CREATE INDEX IF NOT EXISTS ad_moderation_history_ad_date_idx ON public.ad_moderation_history (ad_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ads_photos_idx ON public.ads USING gin (photos);
ALTER TABLE public.ad_moderation_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ad_moderation_history FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ad_moderation_history TO authenticated;

-- Registra somente o papel, sem atribuí-lo nem alterar atribuições existentes.
INSERT INTO public.app_roles(name, description) VALUES ('curadoria', 'Moderação de anúncios') ON CONFLICT (name) DO NOTHING;

CREATE OR REPLACE FUNCTION public.can_moderate_ads()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(public.is_master(auth.uid()), false)
     OR EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = auth.uid() AND r.role::text IN ('senior','curadoria'))
     OR EXISTS (SELECT 1 FROM public.app_user_roles ur JOIN public.app_roles r ON r.id = ur.role_id
                WHERE ur.user_id = auth.uid() AND r.name = 'curadoria')
$$;
REVOKE ALL ON FUNCTION public.can_moderate_ads() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_moderate_ads() TO authenticated;

DROP POLICY IF EXISTS ad_moderation_history_select ON public.ad_moderation_history;
CREATE POLICY ad_moderation_history_select ON public.ad_moderation_history FOR SELECT TO authenticated USING (public.can_moderate_ads());
DROP POLICY IF EXISTS ads_select_admin ON public.ads;
DROP POLICY IF EXISTS ads_select_moderator ON public.ads;
CREATE POLICY ads_select_moderator ON public.ads FOR SELECT TO authenticated USING (public.can_moderate_ads());
DROP POLICY IF EXISTS ads_update_admin ON public.ads;
DROP POLICY IF EXISTS ads_delete_admin ON public.ads;
DROP POLICY IF EXISTS ads_delete_master ON public.ads;
CREATE POLICY ads_delete_master ON public.ads FOR DELETE TO authenticated USING (public.is_master(auth.uid()));

DROP POLICY IF EXISTS ads_insert_promotor ON public.ads;
CREATE POLICY ads_insert_promotor ON public.ads FOR INSERT TO authenticated WITH CHECK (
  user_id = auth.uid() AND status = 'pendente' AND rejection_reason IS NULL AND adjustment_request IS NULL
  AND published_at IS NULL AND NOT is_highlight AND highlight_plan_id IS NULL AND highlight_until IS NULL AND views_count = 0
  AND (public.is_promotor(auth.uid()) OR public.is_admin_or_master(auth.uid()) OR public.can_moderate_ads())
);
DROP POLICY IF EXISTS ads_update_own ON public.ads;
CREATE POLICY ads_update_own ON public.ads FOR UPDATE TO authenticated
  USING (user_id = auth.uid() AND status IN ('pendente','ajustes','recusado'))
  WITH CHECK (user_id = auth.uid() AND status IN ('pendente','ajustes','recusado'));
DROP POLICY IF EXISTS ads_delete_own ON public.ads;
CREATE POLICY ads_delete_own ON public.ads FOR DELETE TO authenticated
  USING (user_id = auth.uid() AND status IN ('pendente','ajustes','recusado'));

-- Nenhum cliente autenticado altera identidade, decisão, conciliação ou publicação via REST.
REVOKE INSERT, UPDATE ON public.ads FROM PUBLIC, anon, authenticated;
GRANT INSERT (user_id, title, description, category, price_cents, contact_whatsapp, city, neighborhood, photos) ON public.ads TO authenticated;
GRANT UPDATE (title, description, category, price_cents, contact_whatsapp, city, neighborhood, photos) ON public.ads TO authenticated;
DO $$
DECLARE c text;
BEGIN
  FOREACH c IN ARRAY ARRAY['event_date','ad_type'] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'ads' AND column_name = c) THEN
      EXECUTE format('GRANT INSERT (%I), UPDATE (%I) ON public.ads TO authenticated', c, c);
    END IF;
  END LOOP;
END $$;

-- Usa SECURITY INVOKER para distinguir edição direta de atualizações dos RPCs internos.
CREATE OR REPLACE FUNCTION public.ads_guard_moderation_fields()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.photos IS DISTINCT FROM OLD.photos THEN
    IF EXISTS (SELECT 1 FROM unnest(NEW.photos) AS p(path) WHERE p.path IS NULL OR split_part(p.path, '/', 1) <> NEW.user_id::text) THEN
      RAISE EXCEPTION 'A foto precisa pertencer ao autor do anúncio' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND current_user = 'authenticated' THEN
    IF (NEW.id, NEW.user_id, NEW.status, NEW.rejection_reason, NEW.adjustment_request, NEW.published_at, NEW.is_highlight, NEW.highlight_plan_id, NEW.highlight_until, NEW.views_count, NEW.created_at)
        IS DISTINCT FROM (OLD.id, OLD.user_id, OLD.status, OLD.rejection_reason, OLD.adjustment_request, OLD.published_at, OLD.is_highlight, OLD.highlight_plan_id, OLD.highlight_until, OLD.views_count, OLD.created_at) THEN
      RAISE EXCEPTION 'Campos de moderação são protegidos' USING ERRCODE = '42501';
    END IF;
    IF OLD.status IN ('ajustes','recusado') AND NEW IS DISTINCT FROM OLD THEN
      NEW.status := 'pendente';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.ads_guard_moderation_fields() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS ads_guard_moderation ON public.ads;
CREATE TRIGGER ads_guard_moderation BEFORE INSERT OR UPDATE ON public.ads FOR EACH ROW EXECUTE FUNCTION public.ads_guard_moderation_fields();

CREATE OR REPLACE FUNCTION public.moderate_ad(p_ad_id uuid, p_action text, p_observations text DEFAULT NULL, p_plan_id uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_previous text;
  v_decision text;
  v_notes text := nullif(btrim(p_observations), '');
  v_duration integer;
BEGIN
  IF v_actor IS NULL OR NOT public.can_moderate_ads() THEN
    RAISE EXCEPTION 'Sem acesso à moderação de anúncios' USING ERRCODE = '42501';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('aprovar','publicar','recusar','pedir_ajustes','observar','ativar_destaque','remover_destaque')
     OR length(v_notes) > 2000 OR (p_action IN ('recusar','pedir_ajustes','observar') AND coalesce(length(v_notes), 0) < 5) THEN
    RAISE EXCEPTION 'Ação ou observação inválida' USING ERRCODE = '22023';
  END IF;
  SELECT a.status INTO v_previous FROM public.ads a WHERE a.id = p_ad_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Anúncio não encontrado' USING ERRCODE = 'P0002'; END IF;
  v_decision := v_previous;
  CASE p_action
    WHEN 'aprovar' THEN
      IF v_previous NOT IN ('pendente','ajustes','recusado') THEN RAISE EXCEPTION 'O anúncio não está em análise' USING ERRCODE = '22023'; END IF;
      v_decision := 'aprovado';
      UPDATE public.ads SET status = v_decision, rejection_reason = NULL, adjustment_request = NULL WHERE id = p_ad_id;
    WHEN 'publicar' THEN
      IF v_previous <> 'aprovado' THEN RAISE EXCEPTION 'Aprove o anúncio antes de liberar a publicação' USING ERRCODE = '22023'; END IF;
      v_decision := 'publicado';
      UPDATE public.ads SET status = v_decision, published_at = clock_timestamp(), rejection_reason = NULL, adjustment_request = NULL WHERE id = p_ad_id;
    WHEN 'recusar' THEN
      v_decision := 'recusado';
      UPDATE public.ads SET status = v_decision, published_at = NULL, rejection_reason = v_notes, adjustment_request = NULL WHERE id = p_ad_id;
    WHEN 'pedir_ajustes' THEN
      v_decision := 'ajustes';
      UPDATE public.ads SET status = v_decision, published_at = NULL, adjustment_request = v_notes, rejection_reason = NULL WHERE id = p_ad_id;
    WHEN 'ativar_destaque' THEN
      SELECT p.duration_days INTO v_duration FROM public.ad_plans p WHERE p.id = p_plan_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Escolha um plano válido' USING ERRCODE = '22023'; END IF;
      UPDATE public.ads SET is_highlight = true, highlight_plan_id = p_plan_id, highlight_until = clock_timestamp() + make_interval(days => v_duration) WHERE id = p_ad_id;
    WHEN 'remover_destaque' THEN
      UPDATE public.ads SET is_highlight = false, highlight_plan_id = NULL, highlight_until = NULL WHERE id = p_ad_id;
    WHEN 'observar' THEN NULL;
  END CASE;
  INSERT INTO public.ad_moderation_history(ad_id, actor_id, action, observations, previous_status, decision)
  VALUES (p_ad_id, v_actor, p_action, v_notes, v_previous, v_decision);
END $$;
REVOKE ALL ON FUNCTION public.moderate_ad(uuid,text,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.moderate_ad(uuid,text,text,uuid) TO authenticated;

UPDATE storage.buckets SET public = false WHERE id = 'ad-photos' AND public = true;
CREATE OR REPLACE FUNCTION public.ad_photo_can_read(p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.ads a WHERE a.status = 'publicado' AND a.photos @> ARRAY[p_path])
    OR (auth.uid() IS NOT NULL AND (
      split_part(p_path, '/', 1) = auth.uid()::text
      OR (public.can_moderate_ads() AND EXISTS (SELECT 1 FROM public.ads a WHERE a.photos @> ARRAY[p_path]))
    ))
$$;
REVOKE ALL ON FUNCTION public.ad_photo_can_read(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ad_photo_can_read(text) TO anon, authenticated;
DROP POLICY IF EXISTS ad_photos_public_read ON storage.objects;
DROP POLICY IF EXISTS ad_photos_read ON storage.objects;
CREATE POLICY ad_photos_read ON storage.objects FOR SELECT TO anon, authenticated
  USING (bucket_id = 'ad-photos' AND public.ad_photo_can_read(name));
DROP POLICY IF EXISTS ad_photos_read_boundary ON storage.objects;
CREATE POLICY ad_photos_read_boundary ON storage.objects AS RESTRICTIVE FOR SELECT TO anon, authenticated
  USING (bucket_id <> 'ad-photos' OR public.ad_photo_can_read(name));
DROP POLICY IF EXISTS ad_photos_owner_update ON storage.objects;
DROP POLICY IF EXISTS ad_photos_owner_delete ON storage.objects;
DROP POLICY IF EXISTS ad_photos_immutable_update ON storage.objects;
CREATE POLICY ad_photos_immutable_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO anon, authenticated
  USING (bucket_id <> 'ad-photos') WITH CHECK (bucket_id <> 'ad-photos');
DROP POLICY IF EXISTS ad_photos_immutable_delete ON storage.objects;
CREATE POLICY ad_photos_immutable_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO anon, authenticated USING (bucket_id <> 'ad-photos');

CREATE OR REPLACE FUNCTION public.ad_has_highlight_debit(p_ad uuid, p_cycle integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.promoter_credit_ledger l WHERE l.kind='spend' AND l.item_type='anuncio' AND l.item_id=p_ad AND l.review_cycle=p_cycle);
$$;
REVOKE ALL ON FUNCTION public.ad_has_highlight_debit(uuid,integer) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ad_is_public(p_status text, p_stage text, p_decision text, p_plan uuid, p_ad uuid, p_cycle integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(p_status='publicado' AND p_stage='publicado' AND p_decision='aprovado' AND (p_plan IS NULL OR public.ad_has_highlight_debit(p_ad,p_cycle)),false);
$$;
REVOKE ALL ON FUNCTION public.ad_is_public(text,text,text,uuid,uuid,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ad_is_public(text,text,text,uuid,uuid,integer) TO anon, authenticated;

DROP POLICY IF EXISTS ads_update_curation ON public.ads;
DROP POLICY IF EXISTS ads_finance_insert ON public.ads;
DROP POLICY IF EXISTS ads_finance_update ON public.ads;
DROP POLICY IF EXISTS ads_finance_delete ON public.ads;
REVOKE TRUNCATE, TRIGGER, REFERENCES ON public.ads FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS ads_select_published ON public.ads;
CREATE POLICY ads_select_published ON public.ads FOR SELECT TO anon,authenticated
USING (public.ad_is_public(status,workflow_stage,curation_decision,highlight_plan_id,id,review_cycle));

DROP POLICY IF EXISTS ad_review_history_owner_or_curation_read ON public.ad_review_history;
CREATE POLICY ad_review_history_owner_or_curation_read ON public.ad_review_history FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.ads a WHERE a.id=ad_review_history.ad_id AND a.user_id=(SELECT auth.uid())) OR (SELECT public.can_moderate_ads()) OR public.can_read_finance((SELECT auth.uid())));

CREATE OR REPLACE FUNCTION public.ad_photo_can_read(p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (auth.uid() IS NOT NULL AND split_part(p_path,'/',1)=auth.uid()::text)
    OR EXISTS (SELECT 1 FROM public.ads a WHERE a.photos @> ARRAY[p_path]
      AND (public.ad_is_public(a.status,a.workflow_stage,a.curation_decision,a.highlight_plan_id,a.id,a.review_cycle)
           OR public.can_moderate_ads()));
$$;
DROP POLICY IF EXISTS ad_photos_insert_boundary ON storage.objects;
CREATE POLICY ad_photos_insert_boundary ON storage.objects AS RESTRICTIVE FOR INSERT TO anon,authenticated
WITH CHECK (bucket_id <> 'ad-photos' OR (auth.uid() IS NOT NULL AND (storage.foldername(name))[1]=auth.uid()::text));

CREATE OR REPLACE FUNCTION public.owner_ad_resubmit_allowed(p_id uuid,p_owner uuid,p_status text,p_published timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
 SELECT auth.uid() IS NOT NULL AND auth.uid()=p_owner AND p_status IN ('recusado','ajustes') AND p_published IS NULL AND coalesce(current_setting('app.owner_ad_resubmit',true),'')=p_id::text;
$$;

CREATE OR REPLACE FUNCTION public.ads_guard_moderation_fields()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP='INSERT' OR NEW.photos IS DISTINCT FROM OLD.photos THEN
    IF EXISTS (SELECT 1 FROM unnest(NEW.photos) p(path) WHERE p.path IS NULL OR split_part(p.path,'/',1)<>NEW.user_id::text) THEN
      RAISE EXCEPTION 'A foto precisa pertencer ao autor do anúncio' USING ERRCODE='42501';
    END IF;
  END IF;
  IF TG_OP='UPDATE' THEN
    IF current_user IN ('anon','authenticated') AND (to_jsonb(NEW)-ARRAY['title','description','category','price_cents','contact_whatsapp','city','neighborhood','photos','ad_type','event_date'])
      IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['title','description','category','price_cents','contact_whatsapp','city','neighborhood','photos','ad_type','event_date']) THEN
      RAISE EXCEPTION 'Campos de moderação são protegidos' USING ERRCODE='42501';
    END IF;
    -- A baixa/cancelamento financeiro legado continua registrando seu próprio estado, sem retirar ou republicar anúncios.
    IF auth.uid() IS NOT NULL AND current_user NOT IN ('anon','authenticated') AND public.can_write_finance(auth.uid())
      AND coalesce(current_setting('app.curation_ad_decision',true),'')<>'yes'
      AND coalesce(current_setting('app.ad_workflow_maintenance',true),'')<>'yes'
      AND NOT public.owner_ad_resubmit_allowed(OLD.id,OLD.user_id,OLD.status,OLD.published_at)
      AND NEW.status='pendente' AND NOT NEW.is_highlight
      AND (to_jsonb(NEW)-ARRAY['status','is_highlight'])=(to_jsonb(OLD)-ARRAY['status','is_highlight']) THEN
      RETURN NULL;
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.initialize_ad_workflow()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE moderation boolean; resubmit boolean;
BEGIN
 IF TG_OP='INSERT' THEN
  NEW.status:='pendente'; NEW.published_at:=NULL; NEW.workflow_stage:='aguardando_curadoria';
  NEW.financial_released_at:=NULL; NEW.financial_released_by:=NULL;
  NEW.curation_decision:=NULL; NEW.curation_note:=NULL; NEW.curation_decided_at:=NULL; NEW.curation_decided_by:=NULL;
  NEW.review_cycle:=0; NEW.wallet_price_cents:=NULL; NEW.is_highlight:=false; NEW.highlight_until:=NULL;
  NEW.rejection_reason:=NULL; NEW.adjustment_request:=NULL;
  RETURN NEW;
 END IF;
 moderation:=coalesce(current_setting('app.curation_ad_decision',true),'')='yes' AND public.can_moderate_ads();
 resubmit:=coalesce(public.owner_ad_resubmit_allowed(OLD.id,OLD.user_id,OLD.status,OLD.published_at),false);
 -- A contratação existente pode reenviar o anúncio para análise, mas nunca publicá-lo.
 IF coalesce(current_setting('app.ad_workflow_maintenance',true),'')='yes' AND auth.uid()=OLD.user_id
   AND NEW.status='pendente' AND NEW.published_at IS NULL AND NOT NEW.is_highlight THEN RETURN NEW; END IF;
 IF NOT resubmit THEN
  NEW.financial_released_at:=OLD.financial_released_at; NEW.financial_released_by:=OLD.financial_released_by;
 END IF;
 IF NOT moderation AND NOT resubmit THEN
  IF (NEW.status,NEW.published_at,NEW.rejection_reason,NEW.adjustment_request,NEW.curation_decision,NEW.curation_note,NEW.curation_decided_at,NEW.curation_decided_by)
     IS DISTINCT FROM (OLD.status,OLD.published_at,OLD.rejection_reason,OLD.adjustment_request,OLD.curation_decision,OLD.curation_note,OLD.curation_decided_at,OLD.curation_decided_by) THEN
    RAISE EXCEPTION 'Análise e publicação restritas à Curadoria, Sênior ou Master' USING ERRCODE='42501';
  END IF;
 END IF;
 IF (NEW.status='publicado' OR NEW.published_at IS NOT NULL) AND (OLD.status IS DISTINCT FROM NEW.status OR OLD.published_at IS DISTINCT FROM NEW.published_at) THEN
   IF NOT moderation OR OLD.status<>'aprovado' OR OLD.workflow_stage<>'aguardando_curadoria'
      OR NEW.workflow_stage<>'publicado' OR NEW.curation_decision IS DISTINCT FROM 'aprovado' THEN
    RAISE EXCEPTION 'Publicação exige aprovação da Curadoria' USING ERRCODE='42501';
   END IF;
   IF NEW.highlight_plan_id IS NOT NULL AND NOT public.ad_has_highlight_debit(NEW.id,NEW.review_cycle) THEN
    RAISE EXCEPTION 'Destaque sem débito de créditos válido' USING ERRCODE='42501';
   END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.moderate_ad(p_ad_id uuid,p_action text,p_observations text DEFAULT NULL,p_plan_id uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE a public.ads; v_actor uuid:=auth.uid(); v_notes text:=nullif(btrim(p_observations),''); v_decision text; v_days integer; v_refund integer:=0; v_flag text:=current_setting('app.curation_ad_decision',true);
BEGIN
 IF v_actor IS NULL OR NOT public.can_moderate_ads() THEN RAISE EXCEPTION 'Sem acesso à moderação de anúncios' USING ERRCODE='42501'; END IF;
 IF p_action IS NULL OR p_action NOT IN ('aprovar','publicar','recusar','pedir_ajustes','observar','ativar_destaque','remover_destaque')
   OR length(v_notes)>2000 OR (p_action IN ('recusar','pedir_ajustes','observar') AND coalesce(length(v_notes),0)<5) THEN
   RAISE EXCEPTION 'Ação ou observação inválida' USING ERRCODE='22023';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('anuncio:'||p_ad_id::text,0));
 SELECT * INTO a FROM public.ads WHERE id=p_ad_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Anúncio não encontrado' USING ERRCODE='P0002'; END IF;
 v_decision:=a.status;
 PERFORM set_config('app.curation_ad_decision','yes',true);
 CASE p_action
  WHEN 'aprovar' THEN
   IF a.status<>'pendente' OR a.workflow_stage NOT IN ('aguardando_curadoria','aguardando_conciliacao') THEN RAISE EXCEPTION 'O anúncio não está na fila de análise' USING ERRCODE='22023'; END IF;
   IF a.highlight_plan_id IS NOT NULL AND NOT public.ad_has_highlight_debit(a.id,a.review_cycle) THEN RAISE EXCEPTION 'Destaque sem débito de créditos válido' USING ERRCODE='42501'; END IF;
   IF a.workflow_stage='aguardando_conciliacao' AND a.highlight_plan_id IS NULL AND (a.product_id IS NOT NULL OR a.ad_type='pago') THEN RAISE EXCEPTION 'Anúncio ainda aguarda conciliação' USING ERRCODE='42501'; END IF;
   v_decision:='aprovado';
   UPDATE public.ads SET status=v_decision,workflow_stage='aguardando_curadoria',curation_decision='aprovado',curation_note=v_notes,curation_decided_at=clock_timestamp(),curation_decided_by=v_actor,rejection_reason=NULL,adjustment_request=NULL WHERE id=a.id;
   INSERT INTO public.ad_review_history(ad_id,actor_id,action,note) VALUES (a.id,v_actor,'approve',v_notes);
  WHEN 'publicar' THEN
   IF a.status<>'aprovado' OR a.curation_decision IS DISTINCT FROM 'aprovado' THEN RAISE EXCEPTION 'Aprove o anúncio antes de liberar a publicação' USING ERRCODE='22023'; END IF;
   SELECT duration_days INTO v_days FROM public.ad_plans WHERE id=a.highlight_plan_id;
   v_decision:='publicado';
   UPDATE public.ads SET status=v_decision,workflow_stage='publicado',published_at=clock_timestamp(),is_highlight=(a.highlight_plan_id IS NOT NULL),highlight_until=CASE WHEN v_days IS NOT NULL THEN clock_timestamp()+make_interval(days=>v_days) END WHERE id=a.id;
  WHEN 'recusar','pedir_ajustes' THEN
   v_decision:=CASE WHEN p_action='recusar' THEN 'recusado' ELSE 'ajustes' END;
   UPDATE public.ads SET status=v_decision, workflow_stage='aguardando_ajustes',published_at=NULL,
     is_highlight=false,highlight_until=NULL,curation_decision=CASE WHEN p_action='recusar' THEN 'rejeitado' ELSE 'ajustes' END,
     curation_note=v_notes,curation_decided_at=clock_timestamp(),curation_decided_by=v_actor,
     rejection_reason=CASE WHEN p_action='recusar' THEN v_notes END,adjustment_request=CASE WHEN p_action='pedir_ajustes' THEN v_notes END WHERE id=a.id;
   IF p_action='recusar' THEN v_refund:=public.refund_rejected_wallet_ad(a.id); END IF;
   INSERT INTO public.ad_review_history(ad_id,actor_id,action,note) VALUES (a.id,v_actor,CASE WHEN p_action='recusar' THEN 'reject' ELSE 'adjust' END,v_notes);
   INSERT INTO public.app_notifications(user_id,type,title,body,link,entity_table,entity_id)
   VALUES(a.user_id,CASE WHEN p_action='recusar' THEN 'ad_curation_reject' ELSE 'ad_curation_adjust' END,
     CASE WHEN p_action='recusar' THEN 'Anúncio recusado' ELSE 'Ajustes solicitados' END,v_notes,'/meus-anuncios','ads',a.id);
  WHEN 'ativar_destaque' THEN
   IF a.status<>'publicado' OR p_plan_id IS NULL OR a.highlight_plan_id IS DISTINCT FROM p_plan_id
      OR NOT public.ad_has_highlight_debit(a.id,a.review_cycle) THEN RAISE EXCEPTION 'O destaque exige publicação e plano já contratado' USING ERRCODE='42501'; END IF;
   SELECT duration_days INTO v_days FROM public.ad_plans WHERE id=p_plan_id;
   IF NOT FOUND THEN RAISE EXCEPTION 'Plano não encontrado' USING ERRCODE='22023'; END IF;
   UPDATE public.ads SET is_highlight=true,highlight_until=clock_timestamp()+make_interval(days=>v_days) WHERE id=a.id;
  WHEN 'remover_destaque' THEN
   UPDATE public.ads SET is_highlight=false,highlight_until=NULL WHERE id=a.id;
  WHEN 'observar' THEN NULL;
 END CASE;
 INSERT INTO public.ad_moderation_history(ad_id,actor_id,action,observations,previous_status,decision) VALUES (a.id,v_actor,p_action,v_notes,a.status,v_decision);
 INSERT INTO public.audit_logs(actor_id,action,resource_type,resource_id,new_value) VALUES (v_actor,'ad_moderation_'||p_action,'ads',a.id::text,jsonb_build_object('decision',v_decision,'review_cycle',a.review_cycle,'refunded_cents',v_refund));
 PERFORM set_config('app.curation_ad_decision',coalesce(v_flag,''),true);
END $$;
REVOKE ALL ON FUNCTION public.moderate_ad(uuid,text,text,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.moderate_ad(uuid,text,text,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.curation_decide_ad(p_ad uuid,p_action text,p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE mapped text; a public.ads;
BEGIN
 IF NOT public.can_moderate_ads() THEN RAISE EXCEPTION 'Sem acesso à moderação de anúncios' USING ERRCODE='42501'; END IF;
 mapped:=CASE p_action WHEN 'approve' THEN 'aprovar' WHEN 'reject' THEN 'recusar' WHEN 'adjust' THEN 'pedir_ajustes' ELSE NULL END;
 PERFORM public.moderate_ad(p_ad,mapped,p_note);
 SELECT * INTO a FROM public.ads WHERE id=p_ad;
 RETURN jsonb_build_object('success',true,'id',p_ad,'status',a.status,'workflow_stage',a.workflow_stage);
END $$;

CREATE OR REPLACE FUNCTION public.curation_ad_queue()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'id',a.id,'user_id',a.user_id,'responsible_name',p.responsible_name,'title',a.title,'description',a.description,
  'category',a.category,'photos',a.photos,'status',a.status,'workflow_stage',a.workflow_stage,
  'highlight_plan_id',a.highlight_plan_id,'highlight_label',sp.highlight_label,'debit_cents',coalesce(-sp.amount_cents,0),
  'balance_before_cents',sp.balance_before_cents,'balance_after_cents',sp.balance_after_cents,'debit_created_at',sp.created_at,
  'review_cycle',a.review_cycle,'curation_decision',a.curation_decision,'curation_note',a.curation_note,
  'curation_decided_at',a.curation_decided_at,'created_at',a.created_at) ORDER BY a.created_at),'[]'::jsonb)
 FROM public.ads a LEFT JOIN public.profiles p ON p.id=a.user_id
 LEFT JOIN public.promoter_credit_ledger sp ON sp.kind='spend' AND sp.item_type='anuncio' AND sp.item_id=a.id AND sp.review_cycle=a.review_cycle
 WHERE public.can_moderate_ads() AND a.workflow_stage IN ('aguardando_curadoria','aguardando_ajustes','publicado') AND (a.highlight_plan_id IS NULL OR sp.id IS NOT NULL);
$$;

-- Conserva a lógica de carteira da função de reenvio já instalada, acrescentando o novo estado de ajustes.
DO $migration$
DECLARE original text; patched text;
BEGIN
 SELECT pg_get_functiondef('public.resubmit_my_ad(uuid,jsonb,boolean,boolean)'::regprocedure) INTO original;
 IF strpos(original, 'a.status NOT IN (''recusado'',''ajustes'')')=0 THEN
  patched:=replace(original, 'a.status<>''recusado''', 'a.status NOT IN (''recusado'',''ajustes'')');
  IF patched=original THEN RAISE EXCEPTION 'Função de reenvio diferente da versão verificada'; END IF;
  patched:=replace(patched, 'ELSE ''recusado'' END', 'ELSE a.status END');
  patched:=replace(patched, 'ELSE rejection_reason END,', 'ELSE rejection_reason END,adjustment_request=CASE WHEN p_submit THEN NULL ELSE adjustment_request END,');
  EXECUTE patched;
 END IF;
END $migration$;
