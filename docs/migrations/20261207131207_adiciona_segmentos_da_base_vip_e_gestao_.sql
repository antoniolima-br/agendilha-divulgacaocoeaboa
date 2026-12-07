-- Adiciona segmentos da Base VIP e gestão de disparos de Marketing
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-07T16:12:07.021Z

CREATE TABLE IF NOT EXISTS public.marketing_contact_details (
  subscriber_id uuid PRIMARY KEY REFERENCES public.newsletter_subscribers(id) ON DELETE CASCADE,
  styles text[] NOT NULL DEFAULT '{}', age text, frequency text, tags text[] NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS public.marketing_dispatch_segments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120), criteria jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid DEFAULT auth.uid()
);
CREATE TABLE IF NOT EXISTS public.marketing_dispatch_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  segment_id uuid NOT NULL REFERENCES public.marketing_dispatch_segments(id), channel text NOT NULL CHECK (channel IN ('email','whatsapp')),
  message text NOT NULL CHECK (length(btrim(message)) BETWEEN 1 AND 3000), media_url text NOT NULL DEFAULT '', event_url text NOT NULL DEFAULT '', qr_url text NOT NULL DEFAULT '',
  scheduled_at timestamptz, status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','review','scheduled','sent','completed')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), created_by uuid DEFAULT auth.uid()
);
CREATE TABLE IF NOT EXISTS public.marketing_dispatch_recipients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), campaign_id uuid NOT NULL REFERENCES public.marketing_dispatch_campaigns(id),
  subscriber_id uuid REFERENCES public.newsletter_subscribers(id) ON DELETE SET NULL,
  address text NOT NULL, token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','claimed','sent','skipped')),
  claimed_by uuid, claimed_at timestamptz, sent_at timestamptz,
  delivered boolean, "read" boolean, clicked boolean, replied boolean,
  UNIQUE (campaign_id, address)
);
CREATE TABLE IF NOT EXISTS public.marketing_dispatch_optouts (
  channel text NOT NULL CHECK (channel IN ('email','whatsapp')), address text NOT NULL,
  recipient_id uuid REFERENCES public.marketing_dispatch_recipients(id), created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(channel,address)
);
CREATE TABLE IF NOT EXISTS public.marketing_dispatch_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, campaign_id uuid NOT NULL REFERENCES public.marketing_dispatch_campaigns(id),
  recipient_id uuid REFERENCES public.marketing_dispatch_recipients(id), action text NOT NULL,
  actor_id uuid DEFAULT auth.uid(), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS marketing_dispatch_history_campaign_idx ON public.marketing_dispatch_history(campaign_id, id DESC);
CREATE INDEX IF NOT EXISTS marketing_dispatch_recipients_queue_idx ON public.marketing_dispatch_recipients(campaign_id,state,id);
ALTER TABLE public.marketing_contact_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketing_dispatch_segments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketing_dispatch_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketing_dispatch_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketing_dispatch_optouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketing_dispatch_history ENABLE ROW LEVEL SECURITY;
-- No direct table access. The RPCs enforce roles, lifecycle, and public token scope.
REVOKE ALL ON public.marketing_contact_details, public.marketing_dispatch_segments, public.marketing_dispatch_campaigns, public.marketing_dispatch_recipients, public.marketing_dispatch_optouts, public.marketing_dispatch_history FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.marketing_dispatch_allowed() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role::text IN ('master','senior','marketing','admin'));
$$;
CREATE OR REPLACE FUNCTION public.marketing_dispatch_normalize(p_value text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT lower(translate(btrim(p_value), 'ÁÀÃÂÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàãâäéèêëíìîïóòôõöúùûüç', 'AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc'));
$$;
CREATE OR REPLACE FUNCTION public.marketing_dispatch_contacts(p_criteria jsonb)
RETURNS TABLE(id uuid, name text, email text, neighborhood text, source text, styles text[], age text, frequency text, tags text[], email_address text, whatsapp_address text, email_ok boolean, whatsapp_ok boolean)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT s.id, s.name, s.email, s.neighborhood, s.source, coalesce(d.styles,'{}'), d.age, d.frequency, coalesce(d.tags,'{}'), a.email, a.phone,
    (a.email ~ '^[^@\s,;?&#]+@[^@\s,;?&#]+\.[^@\s,;?&#]+$' AND a.email !~ '[[:cntrl:]]' AND NOT EXISTS (SELECT 1 FROM public.marketing_dispatch_optouts WHERE channel='email' AND address=a.email)) IS TRUE,
    (s.whatsapp_consent IS TRUE AND a.phone ~ '^[1-9][0-9]{9,14}$' AND NOT EXISTS (SELECT 1 FROM public.marketing_dispatch_optouts WHERE channel='whatsapp' AND address=a.phone)) IS TRUE
  FROM public.newsletter_subscribers s
  LEFT JOIN public.marketing_contact_details d ON d.subscriber_id=s.id
  CROSS JOIN LATERAL (SELECT lower(btrim(s.email)) AS email, regexp_replace(s.phone, '[^0-9]', '', 'g') AS digits) raw
  CROSS JOIN LATERAL (SELECT raw.email, CASE WHEN length(raw.digits) IN (10,11) THEN '55'||raw.digits ELSE raw.digits END AS phone) a
  WHERE NOT EXISTS (
    SELECT 1 FROM jsonb_each(p_criteria) crit(k,v)
    WHERE jsonb_array_length(v) > 0 AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(v) wanted(value)
      JOIN LATERAL unnest(CASE k
        WHEN 'styles' THEN coalesce(d.styles,'{}')
        WHEN 'neighborhoods' THEN ARRAY[s.neighborhood,s.preferred_neighborhood] || coalesce(s.preferred_neighborhoods,'{}')
        WHEN 'regions' THEN ARRAY[s.preferred_region] || coalesce(s.preferred_regions,'{}')
        WHEN 'cities' THEN ARRAY[s.city]
        WHEN 'ages' THEN ARRAY[d.age]
        WHEN 'interests' THEN coalesce(s.interests,'{}')
        WHEN 'frequencies' THEN ARRAY[d.frequency]
        WHEN 'sources' THEN ARRAY[s.source]
        WHEN 'tags' THEN coalesce(s.tags,'{}') || coalesce(d.tags,'{}')
        ELSE '{}'::text[] END) actual(value) ON public.marketing_dispatch_normalize(wanted.value) = public.marketing_dispatch_normalize(actual.value)
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.marketing_dispatch(p_action text, p_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  c public.marketing_dispatch_campaigns%ROWTYPE;
  r public.marketing_dispatch_recipients%ROWTYPE;
  v_id uuid; v_result jsonb; v_criteria jsonb; v_segment uuid; v_schedule timestamptz; v_next text; v_url text;
BEGIN
  IF NOT public.marketing_dispatch_allowed() THEN RAISE EXCEPTION 'Acesso à Base VIP não autorizado.' USING ERRCODE='42501'; END IF;
  IF p_action = 'workspace' THEN
    RETURN jsonb_build_object(
      'segments', (SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.name), '[]') FROM (SELECT id,name,criteria FROM public.marketing_dispatch_segments) s),
      'campaigns', (SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC), '[]') FROM (
        SELECT x.*, a.*, (SELECT count(*) FROM public.marketing_dispatch_optouts o JOIN public.marketing_dispatch_recipients y ON y.id=o.recipient_id WHERE y.campaign_id=x.id) AS unsubscribed
        FROM public.marketing_dispatch_campaigns x CROSS JOIN LATERAL (
          SELECT count(*) total, count(*) FILTER (WHERE state='sent') sent, count(*) FILTER (WHERE state='skipped') skipped,
            sum(delivered::int) delivered, sum("read"::int) "read", sum(clicked::int) clicked, sum(replied::int) replied
          FROM public.marketing_dispatch_recipients WHERE campaign_id=x.id
        ) a ORDER BY x.created_at DESC LIMIT 300
      ) q), 'total',(SELECT count(*) FROM public.newsletter_subscribers));
  ELSIF p_action IN ('contacts','audience','save_segment') THEN
    v_criteria := coalesce(p_data->'criteria','{}');
    IF jsonb_typeof(v_criteria) <> 'object' THEN RAISE EXCEPTION 'Critérios inválidos.'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_each(v_criteria) f WHERE f.key NOT IN ('styles','neighborhoods','regions','cities','ages','interests','frequencies','sources','tags') OR jsonb_typeof(f.value) <> 'array') THEN RAISE EXCEPTION 'Critérios inválidos.'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_each(v_criteria) f WHERE jsonb_array_length(f.value)>30 OR EXISTS (SELECT 1 FROM jsonb_array_elements(f.value) j WHERE jsonb_typeof(j)<>'string' OR length(j #>> '{}') NOT BETWEEN 1 AND 100)) THEN RAISE EXCEPTION 'Use até 30 valores curtos por critério.'; END IF;
    IF p_action='save_segment' THEN
      v_id := nullif(p_data->>'id','')::uuid;
      IF v_id IS NULL THEN
        INSERT INTO public.marketing_dispatch_segments(name,criteria) VALUES (btrim(p_data->>'name'),v_criteria) RETURNING id INTO v_id;
      ELSE
        UPDATE public.marketing_dispatch_segments SET name=btrim(p_data->>'name'), criteria=v_criteria WHERE id=v_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Segmento não encontrado.'; END IF;
      END IF;
      RETURN to_jsonb(v_id);
    ELSIF p_action='audience' THEN
      RETURN (SELECT jsonb_build_object('total',count(*),'email',count(DISTINCT email_address) FILTER (WHERE email_ok),'whatsapp',count(DISTINCT whatsapp_address) FILTER (WHERE whatsapp_ok)) FROM public.marketing_dispatch_contacts(v_criteria));
    END IF;
    RETURN (SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]') FROM (
      SELECT id,name,email,neighborhood,source,styles,age,frequency,tags,email_ok,whatsapp_ok FROM public.marketing_dispatch_contacts(v_criteria)
      WHERE coalesce(name,'') ILIKE '%'||left(coalesce(p_data->>'search',''),100)||'%' OR email ILIKE '%'||left(coalesce(p_data->>'search',''),100)||'%'
      ORDER BY lower(coalesce(name,email)),id LIMIT 50 OFFSET greatest(0,coalesce((p_data->>'offset')::int,0))
    ) q);
  ELSIF p_action='save_contact' THEN
    v_id := (p_data->>'id')::uuid;
    IF coalesce(length(p_data->>'age'),0)>100 OR coalesce(length(p_data->>'frequency'),0)>100 THEN RAISE EXCEPTION 'Preencha os dados com até 100 caracteres.'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_each(p_data) f WHERE f.key IN ('styles','tags') AND jsonb_typeof(f.value)<>'array') THEN RAISE EXCEPTION 'Use listas de estilos e tags.'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_each(p_data) f WHERE f.key IN ('styles','tags') AND (jsonb_array_length(CASE WHEN jsonb_typeof(f.value)='array' THEN f.value ELSE '[]'::jsonb END)>30 OR EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(f.value)='array' THEN f.value ELSE '[]'::jsonb END) j WHERE jsonb_typeof(j)<>'string' OR length(j #>> '{}') NOT BETWEEN 1 AND 100))) THEN RAISE EXCEPTION 'Use até 30 estilos e tags curtos.'; END IF;
    INSERT INTO public.marketing_contact_details(subscriber_id,styles,age,frequency,tags)
      VALUES (v_id, ARRAY(SELECT jsonb_array_elements_text(coalesce(p_data->'styles','[]'))), nullif(btrim(p_data->>'age'),''), nullif(btrim(p_data->>'frequency'),''), ARRAY(SELECT jsonb_array_elements_text(coalesce(p_data->'tags','[]'))))
      ON CONFLICT (subscriber_id) DO UPDATE SET styles=EXCLUDED.styles,age=EXCLUDED.age,frequency=EXCLUDED.frequency,tags=EXCLUDED.tags;
    RETURN 'true';
  END IF;

  IF p_action='save_campaign' THEN
    v_id := nullif(p_data->>'id','')::uuid;
    v_segment := (p_data->>'segment_id')::uuid;
    v_schedule := nullif(p_data->>'scheduled_at','')::timestamptz;
    FOREACH v_url IN ARRAY ARRAY[p_data->>'media_url',p_data->>'event_url',p_data->>'qr_url'] LOOP
      IF coalesce(v_url,'')<>'' AND (v_url !~* '^https?://[^[:space:]]+$' OR length(v_url)>500) THEN RAISE EXCEPTION 'Use links HTTP ou HTTPS, com até 500 caracteres.'; END IF;
    END LOOP;
    IF v_id IS NULL THEN
      INSERT INTO public.marketing_dispatch_campaigns(name,segment_id,channel,message,media_url,event_url,qr_url,scheduled_at)
      VALUES (btrim(p_data->>'name'),v_segment,p_data->>'channel',btrim(p_data->>'message'),coalesce(p_data->>'media_url',''),coalesce(p_data->>'event_url',''),coalesce(p_data->>'qr_url',''),v_schedule) RETURNING id INTO v_id;
    ELSE
      UPDATE public.marketing_dispatch_campaigns SET name=btrim(p_data->>'name'),segment_id=v_segment,channel=p_data->>'channel',message=btrim(p_data->>'message'),media_url=coalesce(p_data->>'media_url',''),event_url=coalesce(p_data->>'event_url',''),qr_url=coalesce(p_data->>'qr_url',''),scheduled_at=v_schedule,updated_at=now() WHERE id=v_id AND status='draft';
      IF NOT FOUND THEN RAISE EXCEPTION 'Apenas rascunhos podem ser editados.'; END IF;
    END IF;
    INSERT INTO public.marketing_dispatch_history(campaign_id,action) VALUES (v_id,'Rascunho salvo');
    RETURN to_jsonb(v_id);
  END IF;

  SELECT * INTO c FROM public.marketing_dispatch_campaigns WHERE id=(p_data->>'id')::uuid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Campanha não encontrada.'; END IF;
  IF p_action='detail' THEN
    RETURN jsonb_build_object('history',(SELECT coalesce(jsonb_agg(to_jsonb(h)),'[]') FROM (SELECT id,action,created_at FROM public.marketing_dispatch_history WHERE campaign_id=c.id ORDER BY id DESC LIMIT 100) h),
      'recipients',(SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]') FROM (
        SELECT rr.id,s.name,rr.state,rr.delivered,rr."read",rr.clicked,rr.replied,rr.claimed_by=auth.uid() AS mine,
          EXISTS(SELECT 1 FROM public.marketing_dispatch_optouts o WHERE o.channel=c.channel AND o.address=rr.address) AS unsubscribed
        FROM public.marketing_dispatch_recipients rr LEFT JOIN public.newsletter_subscribers s ON s.id=rr.subscriber_id
        WHERE rr.campaign_id=c.id ORDER BY CASE rr.state WHEN 'pending' THEN 0 WHEN 'claimed' THEN 1 ELSE 2 END, rr.id LIMIT 50 OFFSET greatest(0,coalesce((p_data->>'offset')::int,0))
      ) q));
  ELSIF p_action='transition' THEN
    v_next := p_data->>'status';
    IF c.status='draft' AND v_next='review' THEN
      NULL;
    ELSIF c.status='review' AND v_next='draft' THEN
      NULL;
    ELSIF c.status='review' AND v_next='scheduled' THEN
      IF c.scheduled_at IS NULL THEN RAISE EXCEPTION 'Informe a data e o horário no rascunho.'; END IF;
      SELECT criteria INTO v_criteria FROM public.marketing_dispatch_segments WHERE id=c.segment_id;
      INSERT INTO public.marketing_dispatch_recipients(campaign_id,subscriber_id,address)
      SELECT DISTINCT ON (q.address) c.id,q.id,q.address FROM (
        SELECT k.id, CASE WHEN c.channel='email' THEN k.email_address ELSE k.whatsapp_address END AS address FROM public.marketing_dispatch_contacts(v_criteria) k
        WHERE CASE WHEN c.channel='email' THEN k.email_ok ELSE k.whatsapp_ok END
      ) q ORDER BY q.address,q.id ON CONFLICT (campaign_id,address) DO NOTHING;
      IF NOT FOUND THEN RAISE EXCEPTION 'Nenhum contato elegível para o canal neste segmento.'; END IF;
    ELSIF c.status='scheduled' AND v_next='sent' THEN
      IF NOT EXISTS(SELECT 1 FROM public.marketing_dispatch_recipients WHERE campaign_id=c.id AND state='sent') OR EXISTS(SELECT 1 FROM public.marketing_dispatch_recipients WHERE campaign_id=c.id AND state IN ('pending','claimed')) THEN RAISE EXCEPTION 'Confirme pelo menos um envio e resolva todos os contatos que faltam.'; END IF;
    ELSIF (c.status='sent' OR (c.status='scheduled' AND NOT EXISTS(SELECT 1 FROM public.marketing_dispatch_recipients WHERE campaign_id=c.id AND state<>'skipped'))) AND v_next='completed' THEN
      NULL;
    ELSE RAISE EXCEPTION 'Essa mudança de status não é permitida.';
    END IF;
    UPDATE public.marketing_dispatch_campaigns SET status=v_next,updated_at=now() WHERE id=c.id;
    INSERT INTO public.marketing_dispatch_history(campaign_id,action) VALUES(c.id,CASE v_next WHEN 'review' THEN 'Enviada para aprovação' WHEN 'draft' THEN 'Devolvida ao rascunho' WHEN 'scheduled' THEN 'Aprovada e agendada' WHEN 'sent' THEN 'Envios finalizados' ELSE 'Campanha concluída' END);
    RETURN 'true';
  END IF;

  SELECT * INTO r FROM public.marketing_dispatch_recipients WHERE campaign_id=c.id AND id=(p_data->>'recipient_id')::uuid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Destinatário não encontrado.'; END IF;
  IF p_action='claim' THEN
    IF c.status<>'scheduled' OR now()<c.scheduled_at OR r.state<>'pending' THEN RAISE EXCEPTION 'Destinatário já reservado, processado ou ainda fora do horário.'; END IF;
    -- Synchronize the final eligibility check with the public opt-out for the same address.
    PERFORM pg_advisory_xact_lock(hashtextextended(c.channel||':'||r.address,0));
    IF NOT EXISTS (SELECT 1 FROM public.newsletter_subscribers s
      WHERE s.id=r.subscriber_id AND CASE WHEN c.channel='email' THEN lower(btrim(s.email))=r.address
      ELSE s.whatsapp_consent IS TRUE AND (SELECT CASE WHEN length(d) IN (10,11) THEN '55'||d ELSE d END FROM (SELECT regexp_replace(s.phone,'[^0-9]','','g') d) n)=r.address END)
      OR EXISTS (SELECT 1 FROM public.marketing_dispatch_optouts WHERE channel=c.channel AND address=r.address) THEN
      UPDATE public.marketing_dispatch_recipients SET state='skipped' WHERE id=r.id;
      INSERT INTO public.marketing_dispatch_history(campaign_id,recipient_id,action) VALUES(c.id,r.id,'Contato inelegível: não enviado');
      RETURN 'null';
    END IF;
    UPDATE public.marketing_dispatch_recipients SET state='claimed',claimed_by=auth.uid(),claimed_at=now() WHERE id=r.id;
    INSERT INTO public.marketing_dispatch_history(campaign_id,recipient_id,action) VALUES(c.id,r.id,'Contato reservado para envio');
    RETURN jsonb_build_object('address',r.address,'token',r.token);
  ELSIF p_action='skip' AND c.status='scheduled' AND r.state IN ('pending','claimed') THEN
    UPDATE public.marketing_dispatch_recipients SET state='skipped' WHERE id=r.id;
    INSERT INTO public.marketing_dispatch_history(campaign_id,recipient_id,action) VALUES(c.id,r.id,'Contato marcado como não enviado');
  ELSIF p_action='confirm' AND c.status='scheduled' AND r.state='claimed' AND r.claimed_by=auth.uid() THEN
    UPDATE public.marketing_dispatch_recipients SET state='sent',sent_at=now() WHERE id=r.id;
    INSERT INTO public.marketing_dispatch_history(campaign_id,recipient_id,action) VALUES(c.id,r.id,'Envio manual confirmado');
  ELSIF p_action='metrics' AND r.state='sent' AND c.status IN ('scheduled','sent','completed') THEN
    UPDATE public.marketing_dispatch_recipients SET delivered=(p_data->>'delivered')::boolean,"read"=(p_data->>'read')::boolean,clicked=(p_data->>'clicked')::boolean,replied=(p_data->>'replied')::boolean WHERE id=r.id;
    INSERT INTO public.marketing_dispatch_history(campaign_id,recipient_id,action) VALUES(c.id,r.id,'Indicadores de envio atualizados');
  ELSE RAISE EXCEPTION 'Ação indisponível para este contato.';
  END IF;
  RETURN 'true';
END;
$$;

CREATE OR REPLACE FUNCTION public.marketing_unsubscribe(p_token uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_campaign uuid; v_recipient uuid; v_channel text; v_address text;
BEGIN
  SELECT c.id,r.id,c.channel,r.address INTO v_campaign,v_recipient,v_channel,v_address FROM public.marketing_dispatch_recipients r
  JOIN public.marketing_dispatch_campaigns c ON c.id=r.campaign_id WHERE r.token=p_token AND r.claimed_at IS NOT NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_channel||':'||v_address,0));
  INSERT INTO public.marketing_dispatch_optouts(channel,address,recipient_id) VALUES(v_channel,v_address,v_recipient) ON CONFLICT DO NOTHING;
  IF FOUND THEN INSERT INTO public.marketing_dispatch_history(campaign_id,recipient_id,action,actor_id) VALUES(v_campaign,v_recipient,'Descadastro pelo link do canal',NULL); END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.marketing_dispatch_allowed(), public.marketing_dispatch_normalize(text), public.marketing_dispatch_contacts(jsonb), public.marketing_dispatch(text,jsonb), public.marketing_unsubscribe(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.marketing_dispatch(text,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.marketing_unsubscribe(uuid) TO anon, authenticated;

-- All six tables are private. No client role has table grants; only the
-- trusted backend may access them, and clients use the checked functions.
DROP POLICY IF EXISTS marketing_details_backend ON public.marketing_contact_details;
CREATE POLICY marketing_details_backend ON public.marketing_contact_details FOR ALL TO postgres USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS marketing_segments_backend ON public.marketing_dispatch_segments;
CREATE POLICY marketing_segments_backend ON public.marketing_dispatch_segments FOR ALL TO postgres USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS marketing_campaigns_backend ON public.marketing_dispatch_campaigns;
CREATE POLICY marketing_campaigns_backend ON public.marketing_dispatch_campaigns FOR ALL TO postgres USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS marketing_recipients_backend ON public.marketing_dispatch_recipients;
CREATE POLICY marketing_recipients_backend ON public.marketing_dispatch_recipients FOR ALL TO postgres USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS marketing_optouts_backend ON public.marketing_dispatch_optouts;
CREATE POLICY marketing_optouts_backend ON public.marketing_dispatch_optouts FOR ALL TO postgres USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS marketing_history_backend ON public.marketing_dispatch_history;
CREATE POLICY marketing_history_backend ON public.marketing_dispatch_history FOR ALL TO postgres USING (true) WITH CHECK (true);
GRANT EXECUTE ON FUNCTION public.marketing_dispatch_allowed() TO authenticated;
