-- Preserva anúncios com destaque quando falta saldo
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-05T13:48:44.827Z

ALTER TABLE public.ads ADD COLUMN IF NOT EXISTS waiting_plan_id uuid, ADD COLUMN IF NOT EXISTS waiting_plan_version timestamptz, ADD COLUMN IF NOT EXISTS waiting_plan_name text, ADD COLUMN IF NOT EXISTS waiting_plan_cost integer;

CREATE TABLE IF NOT EXISTS public.ad_highlight_credit_orders (
 ad_id uuid NOT NULL REFERENCES public.ads(id) ON DELETE CASCADE,
 review_cycle integer NOT NULL CHECK (review_cycle >= 0),
 order_id uuid NOT NULL,
 user_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (ad_id, review_cycle, order_id)
);
-- The order ID comes only from request_credit_package. No FK is taken on the order:
-- settlement locks the order before the wallet, whereas request_credit_package locks the wallet first.
ALTER TABLE public.ad_highlight_credit_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ad_highlight_credit_orders FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS ads_waiting_balance_private ON public.ads;
CREATE POLICY ads_waiting_balance_private ON public.ads AS RESTRICTIVE FOR SELECT TO anon, authenticated
 USING (workflow_stage <> 'aguardando_saldo' OR user_id = (SELECT auth.uid()));

CREATE OR REPLACE FUNCTION public.guard_ad_waiting_balance() RETURNS trigger
 LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE managed boolean := current_user NOT IN ('authenticated','anon') AND coalesce(current_setting('app.ad_waiting_balance_write',true),'') = 'yes';
BEGIN
 IF TG_OP = 'INSERT' THEN
  IF NOT managed AND current_user IN ('authenticated','anon') AND (NEW.ad_type='destaque' OR NEW.workflow_stage='aguardando_saldo' OR NEW.waiting_plan_id IS NOT NULL) THEN
   RAISE EXCEPTION 'Use o envio de anúncio com destaque' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
 END IF;
 IF NOT managed AND NEW.workflow_stage='aguardando_saldo' AND OLD.workflow_stage <> 'aguardando_saldo' THEN
  RAISE EXCEPTION 'Use o envio de anúncio com destaque' USING ERRCODE='42501';
 END IF;
 IF OLD.workflow_stage='aguardando_saldo' AND NOT managed THEN
  -- Let the foreign key clear a deleted plan; the retained quote has its own snapshot.
  IF NEW.highlight_plan_id IS NULL AND OLD.highlight_plan_id IS NOT NULL AND
    (to_jsonb(NEW)-ARRAY['highlight_plan_id','updated_at']) = (to_jsonb(OLD)-ARRAY['highlight_plan_id','updated_at']) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Use a opção Tentar enviar novamente em Meus anúncios' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_ad_waiting_balance() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zzzzzz_ad_waiting_balance_guard ON public.ads;
CREATE TRIGGER zzzzzz_ad_waiting_balance_guard BEFORE INSERT OR UPDATE ON public.ads FOR EACH ROW EXECUTE FUNCTION public.guard_ad_waiting_balance();

-- Waiting ads keep the legacy internal status pendente; exclude them from the team's queue.
CREATE OR REPLACE FUNCTION public.list_ads_for_moderation()
 RETURNS TABLE(id uuid, user_id uuid, title text, description text, category text, price_cents integer, contact_whatsapp text, city text, neighborhood text, photos text[], status text, is_highlight boolean, highlight_plan_id uuid, highlight_until timestamptz, event_date timestamptz, ad_type text, views_count integer, created_at timestamptz, curation_note text, rejection_reason text, adjustment_request text)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT public.can_moderate_ads() THEN RAISE EXCEPTION 'Sem acesso à nota de curadoria dos anúncios' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT a.id,a.user_id,a.title,a.description,a.category,a.price_cents,a.contact_whatsapp,a.city,a.neighborhood,a.photos,a.status,a.is_highlight,a.highlight_plan_id,a.highlight_until,a.event_date,a.ad_type,a.views_count,a.created_at,a.curation_note,a.rejection_reason,a.adjustment_request
 FROM public.ads a WHERE a.workflow_stage <> 'aguardando_saldo' ORDER BY a.created_at DESC,a.id;
END $$;

CREATE OR REPLACE FUNCTION public.ad_photo_can_read(p_path text) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
 SELECT (auth.uid() IS NOT NULL AND split_part(p_path,'/',1)=auth.uid()::text)
 OR EXISTS (SELECT 1 FROM public.ads a WHERE a.photos @> ARRAY[p_path] AND a.workflow_stage <> 'aguardando_saldo'
  AND (public.ad_is_public(a.status,a.workflow_stage,a.curation_decision,a.highlight_plan_id,a.id,a.review_cycle) OR public.can_moderate_ads()));
$$;

CREATE OR REPLACE FUNCTION public.my_ad_highlight_quote(p_ad uuid) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE a public.ads; p public.ad_plans; credits bigint; bonus bigint; cost integer; outcome text;
BEGIN
 SELECT * INTO a FROM public.ads WHERE id=p_ad AND user_id=auth.uid() AND waiting_plan_id IS NOT NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Anúncio indisponível para esta conta' USING ERRCODE='42501'; END IF;
 SELECT coalesce(sum(l.remaining_cents) FILTER (WHERE l.kind IN ('purchase','adjust')),0),
        coalesce(sum(l.remaining_cents) FILTER (WHERE l.kind='bonus'),0) INTO credits,bonus
 FROM public.promoter_credit_ledger l WHERE l.user_id=a.user_id AND l.remaining_cents>0 AND (l.expires_at IS NULL OR l.expires_at>now());
 SELECT * INTO p FROM public.ad_plans WHERE id=a.waiting_plan_id AND is_active AND price_cents>0;
 IF a.workflow_stage = 'aguardando_saldo' THEN
  outcome := CASE WHEN p.id IS NOT NULL AND p.updated_at = a.waiting_plan_version AND p.price_cents = a.waiting_plan_cost THEN 'waiting' ELSE 'confirm_plan' END;
  cost := coalesce(p.price_cents,a.waiting_plan_cost,0);
 ELSIF EXISTS (SELECT 1 FROM public.promoter_credit_ledger l WHERE l.user_id=a.user_id AND l.kind='spend' AND l.item_type='anuncio' AND l.item_id=a.id AND l.review_cycle=a.review_cycle AND l.ad_plan_id=a.waiting_plan_id AND l.amount_cents=-a.waiting_plan_cost) THEN
  outcome := 'submitted'; cost := a.waiting_plan_cost;
 ELSE RAISE EXCEPTION 'Anúncio indisponível para envio' USING ERRCODE='42501';
 END IF;
 RETURN jsonb_build_object('ad_id',a.id,'outcome',outcome,'plan_id',a.waiting_plan_id,'plan_name',coalesce(a.waiting_plan_name,'Plano indisponível'),
  'plan_version',a.waiting_plan_version,'cycle',a.review_cycle,'cost_cents',cost,'credit_cents',credits,'bonus_cents',bonus,
  'missing_cents',CASE WHEN outcome='submitted' THEN 0 ELSE greatest(cost-credits-bonus,0) END);
END $$;

CREATE OR REPLACE FUNCTION public.submit_my_ad_highlight(p_ad uuid, p_cycle integer, p_plan uuid DEFAULT NULL, p_version timestamptz DEFAULT NULL, p_input jsonb DEFAULT NULL) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE uid uuid:=auth.uid(); a public.ads; p public.ad_plans; q jsonb; spend uuid;
 old_flag text:=current_setting('app.ad_waiting_balance_write',true);
BEGIN
 IF uid IS NULL OR NOT (public.is_promotor(uid) OR public.is_admin_or_master(uid)) OR p_ad IS NULL OR p_cycle IS NULL OR p_cycle<0 OR (p_plan IS NULL) <> (p_version IS NULL) THEN
  RAISE EXCEPTION 'Envio de anúncio indisponível' USING ERRCODE='42501';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('anuncio:'||p_ad::text,0));
 SELECT * INTO a FROM public.ads WHERE id=p_ad FOR UPDATE;
 IF a.id IS NOT NULL AND (a.user_id<>uid OR a.review_cycle<>p_cycle OR a.waiting_plan_id IS NULL) THEN
  RAISE EXCEPTION 'Anúncio ou ciclo indisponível' USING ERRCODE='42501';
 END IF;
 IF a.id IS NOT NULL AND a.workflow_stage <> 'aguardando_saldo' THEN RETURN public.my_ad_highlight_quote(p_ad); END IF;
 -- Lock the catalog entry before the wallet and hold it through debit.
 SELECT * INTO p FROM public.ad_plans WHERE id=coalesce(p_plan,a.waiting_plan_id) FOR SHARE;
 PERFORM pg_advisory_xact_lock(hashtext('credits:'||uid::text));
 PERFORM set_config('app.ad_waiting_balance_write','yes',true);
 IF a.id IS NULL THEN
  IF p_cycle<>0 OR p_plan IS NULL OR p_input IS NULL OR jsonb_typeof(p_input)<>'object'
    OR (p_input-ARRAY['title','description','category','price_cents','contact_whatsapp','city','neighborhood','photos','event_date','ad_type']) <> '{}'::jsonb THEN
   RAISE EXCEPTION 'Dados de anúncio inválidos' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.ads(id,user_id,title,description,category,price_cents,contact_whatsapp,city,neighborhood,photos,event_date,ad_type,
    waiting_plan_id,waiting_plan_version,waiting_plan_name,waiting_plan_cost)
  VALUES(p_ad,uid,coalesce(p_input->>'title',''),coalesce(p_input->>'description',''),coalesce(p_input->>'category',''),(p_input->>'price_cents')::integer,
    coalesce(p_input->>'contact_whatsapp',''),p_input->>'city',p_input->>'neighborhood',
    ARRAY(SELECT jsonb_array_elements_text(coalesce(p_input->'photos','[]'::jsonb))), (p_input->>'event_date')::timestamptz,'destaque',
    p_plan,p_version,p.name,p.price_cents);
  UPDATE public.ads SET workflow_stage='aguardando_saldo',highlight_plan_id=p.id WHERE id=p_ad RETURNING * INTO a;
 ELSIF p_input IS NULL AND p_plan IS NOT NULL AND p.id IS NOT NULL AND p.is_active AND p.price_cents>0 AND p.updated_at=p_version THEN
  UPDATE public.ads SET highlight_plan_id=p.id,waiting_plan_id=p.id,waiting_plan_version=p.updated_at,waiting_plan_name=p.name,waiting_plan_cost=p.price_cents WHERE id=p_ad RETURNING * INTO a;
 END IF;
 q := public.my_ad_highlight_quote(p_ad);
 -- A replay of creation can recover the quote but never charge a saved draft.
 IF a.workflow_stage='aguardando_saldo' AND p_input IS NOT NULL AND a.id=p_ad AND NOT (p_plan=a.waiting_plan_id AND p_version=a.waiting_plan_version) THEN
  q:=jsonb_set(q,'{outcome}','"confirm_plan"'::jsonb);
 END IF;
 IF p_plan IS NOT NULL AND (p.id IS NULL OR NOT p.is_active OR p.price_cents<=0 OR p.updated_at IS DISTINCT FROM p_version) THEN
  q:=jsonb_set(q,'{outcome}','"confirm_plan"'::jsonb);
 END IF;
 IF q->>'outcome'='waiting' AND (q->>'missing_cents')::bigint=0 AND (p_input IS NULL OR a.id=p_ad AND a.created_at=now()) THEN
  IF a.status <> 'pendente' OR a.curation_decision IS NOT NULL OR a.published_at IS NOT NULL OR a.review_cycle<>p_cycle
     OR a.highlight_plan_id IS DISTINCT FROM p.id OR p.id IS NULL OR NOT p.is_active OR p.updated_at IS DISTINCT FROM a.waiting_plan_version OR p.price_cents IS DISTINCT FROM a.waiting_plan_cost THEN
   RAISE EXCEPTION 'O anúncio ou o plano mudou; confira antes de tentar novamente' USING ERRCODE='22023';
  END IF;
  spend := public.debit_promoter_wallet(uid,'anuncio',a.id,p.price_cents,a.title,p.name,a.review_cycle,p.id);
  IF NOT EXISTS (SELECT 1 FROM public.promoter_credit_ledger l WHERE l.id=spend AND l.user_id=uid AND l.kind='spend' AND l.item_type='anuncio' AND l.item_id=a.id AND l.review_cycle=a.review_cycle AND l.ad_plan_id=p.id AND l.amount_cents=-p.price_cents) THEN
   RAISE EXCEPTION 'Débito do ciclo não corresponde ao plano';
  END IF;
  UPDATE public.ads SET workflow_stage='aguardando_curadoria',wallet_price_cents=p.price_cents WHERE id=a.id;
  INSERT INTO public.ad_review_history(ad_id,actor_id,action,note) VALUES(a.id,uid,'resubmit','Destaque debitado; aguardando Curadoria');
  q:=public.my_ad_highlight_quote(p_ad);
 END IF;
 PERFORM set_config('app.ad_waiting_balance_write',coalesce(old_flag,''),true);
 RETURN q;
END $$;

CREATE OR REPLACE FUNCTION public.ad_highlight_credit_packages() RETURNS TABLE(id uuid,name text,price_cents integer,credit_cents integer,bonus_cents integer,bonus_days integer)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
 SELECT p.id,p.name,p.price_cents,p.price_cents,round(p.price_cents::numeric/10)::integer,30 FROM public.credit_packages p
 WHERE auth.uid() IS NOT NULL AND p.is_active AND p.price_cents>0 ORDER BY p.price_cents,p.id;
$$;

CREATE OR REPLACE FUNCTION public.request_ad_highlight_credits(p_ad uuid,p_cycle integer,p_package uuid,p_price integer) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE uid uuid:=auth.uid(); a public.ads; v_order uuid;
BEGIN
 IF uid IS NULL THEN RAISE EXCEPTION 'Entre na sua conta' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('anuncio:'||p_ad::text,0));
 SELECT * INTO a FROM public.ads WHERE id=p_ad AND user_id=uid AND workflow_stage='aguardando_saldo' AND status='pendente' AND review_cycle=p_cycle FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Anúncio ou ciclo indisponível' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.credit_packages WHERE id=p_package AND is_active AND price_cents=p_price AND price_cents>0 FOR SHARE) THEN RAISE EXCEPTION 'Confira o valor atualizado do pacote'; END IF;
 v_order:=public.request_credit_package(p_package);
 INSERT INTO public.ad_highlight_credit_orders(ad_id,review_cycle,order_id,user_id) VALUES(a.id,a.review_cycle,v_order,uid) ON CONFLICT DO NOTHING;
 RETURN v_order;
END $$;

REVOKE ALL ON FUNCTION public.my_ad_highlight_quote(uuid), public.submit_my_ad_highlight(uuid,integer,uuid,timestamptz,jsonb), public.ad_highlight_credit_packages(), public.request_ad_highlight_credits(uuid,integer,uuid,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.my_ad_highlight_quote(uuid), public.submit_my_ad_highlight(uuid,integer,uuid,timestamptz,jsonb), public.ad_highlight_credit_packages(), public.request_ad_highlight_credits(uuid,integer,uuid,integer) TO authenticated;
