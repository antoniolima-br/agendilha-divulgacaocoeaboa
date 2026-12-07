-- Adiciona métricas manuais e resultados ao Marketing
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-07T16:18:40.195Z

CREATE TABLE IF NOT EXISTS public.marketing_daily_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  day date NOT NULL CHECK (day >= DATE '1900-01-01' AND day <= DATE '9998-12-31'),
  event_id uuid REFERENCES public.submissions(id) ON DELETE CASCADE,
  campaign_id uuid REFERENCES public.marketing_dispatch_campaigns(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('instagram','facebook','whatsapp','email','site','parceiros','impresso','nao_atribuido')),
  metrics jsonb NOT NULL CHECK (jsonb_typeof(metrics) = 'object' AND metrics <> '{}'::jsonb),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CHECK ((event_id IS NOT NULL) <> (campaign_id IS NOT NULL)),
  UNIQUE (event_id, day, channel),
  UNIQUE (campaign_id, day, channel)
);
CREATE INDEX IF NOT EXISTS marketing_daily_results_day_idx ON public.marketing_daily_results(day);
ALTER TABLE public.marketing_daily_results ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.marketing_daily_results FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.marketing_results(p_action text, p_data jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  today date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  first_day date;
  last_day date;
  current_items jsonb;
  current_rows jsonb;
  line jsonb;
  entity_id uuid;
  metric_day date;
  metric_channel text;
  metric_name text;
  metric_value jsonb;
  stored jsonb;
  touched integer := 0;
BEGIN
  IF NOT public.marketing_dispatch_allowed() THEN
    RAISE EXCEPTION 'Acesso ao Marketing não autorizado.' USING ERRCODE = '42501';
  END IF;

  IF p_action = 'workspace' THEN
    first_day := (p_data->>'start')::date;
    last_day := (p_data->>'end')::date;
    IF first_day IS NULL OR last_day IS NULL OR last_day < first_day OR last_day - first_day > 731 THEN
      RAISE EXCEPTION 'Informe um intervalo válido.';
    END IF;
    WITH events AS (
      SELECT s.*, CASE WHEN s.date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}($|T| )' THEN left(s.date,10)
        WHEN s.date ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$' THEN substring(s.date,7,4)||'-'||substring(s.date,4,2)||'-'||left(s.date,2) END AS event_day
      FROM public.submissions s WHERE s.deleted_at IS NULL AND s.status NOT IN ('rejected','rejeitado')
    ), items AS (
      SELECT jsonb_build_object('kind','evento','id',s.id,'title',s.event_title,'style',nullif(btrim(s.atrativo_style),''),'flyer',s.image_url,
        'event_day',s.event_day,'end_day',coalesce(s.event_end_date::text,s.event_day),
        'active',s.status IN ('approved','aprovado','published','publicado'), 'ongoing',false,
        'pending',s.editorial_status::text IN ('flyer_aprovado','pronto_divulgar','agendado'),
        'planning_day',coalesce((coalesce(s.scheduled_for_at,s.scheduled_at) AT TIME ZONE 'America/Sao_Paulo')::date::text,s.event_day)) AS item FROM events s
      UNION ALL
      SELECT jsonb_build_object('kind','campanha','id',c.id,'title',c.name,'style',NULL::text,
        'flyer',CASE WHEN c.media_url ~* '\.(jpg|jpeg|png|webp|gif|avif)([?#]|$)' THEN c.media_url END,
        'event_day',NULL::text,'end_day',NULL::text,'active',false,'ongoing',c.status IN ('scheduled','sent'),
        'pending',c.status IN ('review','scheduled'),
        'planning_day',(coalesce(c.scheduled_at,c.created_at) AT TIME ZONE 'America/Sao_Paulo')::date) FROM public.marketing_dispatch_campaigns c
    ) SELECT coalesce(jsonb_agg(item ORDER BY item->>'title', item->>'id'),'[]'::jsonb) INTO current_items FROM items;

    SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.day DESC), '[]'::jsonb) INTO current_rows
    FROM (
      SELECT m.day, CASE WHEN m.event_id IS NULL THEN 'campanha' ELSE 'evento' END AS kind,
        coalesce(m.event_id,m.campaign_id) AS id, m.channel, m.metrics AS values
      FROM public.marketing_daily_results m
      LEFT JOIN public.submissions s ON s.id = m.event_id
      WHERE m.day BETWEEN first_day AND last_day AND (m.event_id IS NULL OR (s.deleted_at IS NULL AND s.status NOT IN ('rejected','rejeitado')))
      LIMIT 50001
    ) r;
    IF jsonb_array_length(current_rows) > 50000 THEN RAISE EXCEPTION 'Há muitos registros neste intervalo. Reduza o período.'; END IF;
    RETURN jsonb_build_object('targets',current_items,'rows',current_rows);
  END IF;

  IF p_action <> 'save' OR p_action IS NULL THEN RAISE EXCEPTION 'Ação inválida.'; END IF;
  IF jsonb_typeof(p_data->'rows') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Informe as linhas de métricas.'; END IF;
  IF jsonb_array_length(p_data->'rows') NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Envie de 1 a 500 linhas por vez.'; END IF;
  SET CONSTRAINTS ALL IMMEDIATE;
  FOR line IN SELECT v FROM jsonb_array_elements(p_data->'rows') AS a(v) ORDER BY v->>'kind',v->>'id',v->>'day',v->>'channel' LOOP
    touched := touched + 1;
    entity_id := (line->>'id')::uuid;
    metric_day := (line->>'day')::date;
    metric_channel := line->>'channel';
    stored := line->'values';
    IF metric_day IS NULL OR metric_day < DATE '1900-01-01' OR metric_day > today THEN RAISE EXCEPTION 'A data deve ser hoje ou anterior.'; END IF;
    IF jsonb_typeof(stored) IS DISTINCT FROM 'object' OR stored = '{}'::jsonb THEN RAISE EXCEPTION 'Informe pelo menos uma métrica em cada linha.'; END IF;
    FOR metric_name, metric_value IN SELECT key,value FROM jsonb_each(stored) LOOP
      IF metric_name NOT IN ('alcance','interacoes','visualizacoes','cliques','salvamentos','compartilhamentos','respostas','leads','rsvps','ingressos','presenca','investimento_centavos')
        OR jsonb_typeof(metric_value) <> 'number' OR metric_value::text !~ '^[0-9]+$' THEN RAISE EXCEPTION 'Métrica inválida: %.', metric_name; END IF;
      IF metric_value::text::numeric > (CASE WHEN metric_name = 'investimento_centavos' THEN 100000000000::numeric ELSE 1000000000::numeric END) THEN
        RAISE EXCEPTION 'Valor acima do limite: %.', metric_name;
      END IF;
    END LOOP;
    IF line->>'kind' = 'evento' THEN
      IF NOT EXISTS (SELECT 1 FROM public.submissions WHERE id = entity_id AND deleted_at IS NULL AND status NOT IN ('rejected','rejeitado')) THEN RAISE EXCEPTION 'Evento não encontrado.'; END IF;
      INSERT INTO public.marketing_daily_results AS existing (day,event_id,channel,metrics,updated_by) VALUES (metric_day,entity_id,metric_channel,stored,auth.uid())
      ON CONFLICT (event_id,day,channel) DO UPDATE SET metrics = existing.metrics || excluded.metrics, updated_at = now(), updated_by = excluded.updated_by;
    ELSIF line->>'kind' = 'campanha' THEN
      IF NOT EXISTS (SELECT 1 FROM public.marketing_dispatch_campaigns WHERE id = entity_id) THEN RAISE EXCEPTION 'Campanha não encontrada.'; END IF;
      INSERT INTO public.marketing_daily_results AS existing (day,campaign_id,channel,metrics,updated_by) VALUES (metric_day,entity_id,metric_channel,stored,auth.uid())
      ON CONFLICT (campaign_id,day,channel) DO UPDATE SET metrics = existing.metrics || excluded.metrics, updated_at = now(), updated_by = excluded.updated_by;
    ELSE
      RAISE EXCEPTION 'Vincule cada registro a um evento ou campanha.';
    END IF;
  END LOOP;
  RETURN jsonb_build_object('saved',touched);
END;
$$;
REVOKE ALL ON FUNCTION public.marketing_results(text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.marketing_results(text,jsonb) TO authenticated;

ALTER TABLE public.marketing_daily_results ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS marketing_daily_results_rpc_only ON public.marketing_daily_results;
CREATE POLICY marketing_daily_results_rpc_only ON public.marketing_daily_results AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
