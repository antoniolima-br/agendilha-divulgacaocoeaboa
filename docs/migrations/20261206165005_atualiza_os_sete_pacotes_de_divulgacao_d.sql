-- Atualiza os sete pacotes de divulgação de rolês
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-06T19:50:05.480Z

-- Novas ofertas recebem IDs próprios para preservar nomes, preços e prazos de contratações antigas.
INSERT INTO public.highlight_packages (id, name, description, price_cents, duration_days, is_active, display_order, geographic_scope, geographic_target, includes_push, included_highlights, event_scope, allows_short_video)
SELECT v.id::uuid, v.name, v.description, v.cents, v.days, true, v.position, p.geographic_scope, p.geographic_target, p.includes_push, p.included_highlights, p.event_scope, p.allows_short_video
FROM (VALUES
 ('b4600539-efc1-467d-8175-880aa7b91101','Simples – 1 dia','divulgação simples por 1 dia.',1500,1,1,'17be60ca-a747-4968-a3f8-8eba2f0abecf'),
 ('b4600539-efc1-467d-8175-880aa7b91102','Simples – 3 dias','divulgação simples por 3 dias.',4000,3,2,'17be60ca-a747-4968-a3f8-8eba2f0abecf'),
 ('b4600539-efc1-467d-8175-880aa7b91103','Simples + Plus – 5 dias','divulgação simples com recursos Plus por 5 dias.',7000,5,3,'bb0623b0-b9a5-4af9-96ba-d2ea13c3b273'),
 ('b4600539-efc1-467d-8175-880aa7b91104','Combo Master – 5 dias','combo Master por 5 dias.',13000,5,4,'454826ea-b33c-4352-b3ee-7aaee6a318b3'),
 ('b4600539-efc1-467d-8175-880aa7b91105','Combo Master – 10 dias','combo Master por 10 dias.',24000,10,5,'454826ea-b33c-4352-b3ee-7aaee6a318b3'),
 ('b4600539-efc1-467d-8175-880aa7b91106','Combo Master – 15 dias','combo Master por 15 dias.',33000,15,6,'454826ea-b33c-4352-b3ee-7aaee6a318b3'),
 ('b4600539-efc1-467d-8175-880aa7b91107','Combo Master – 30 dias','combo Master por 30 dias.',59000,30,7,'454826ea-b33c-4352-b3ee-7aaee6a318b3')
) AS v(id, name, description, cents, days, position, template_id)
JOIN public.highlight_packages p ON p.id = v.template_id::uuid
ON CONFLICT (id) DO NOTHING;

DO $check$
BEGIN
 IF (SELECT count(*) FROM public.highlight_packages WHERE id IN (
  'b4600539-efc1-467d-8175-880aa7b91101', 'b4600539-efc1-467d-8175-880aa7b91102',
  'b4600539-efc1-467d-8175-880aa7b91103', 'b4600539-efc1-467d-8175-880aa7b91104',
  'b4600539-efc1-467d-8175-880aa7b91105', 'b4600539-efc1-467d-8175-880aa7b91106',
  'b4600539-efc1-467d-8175-880aa7b91107'
 ) AND is_active) <> 7 THEN
  RAISE EXCEPTION 'Os sete novos pacotes de divulgação precisam estar ativos antes de substituir as ofertas anteriores.';
 END IF;
END;
$check$;

UPDATE public.highlight_packages SET is_active = false
WHERE is_active AND id IN (
 '17be60ca-a747-4968-a3f8-8eba2f0abecf','a5dc222b-46db-42b8-abb6-e7368f1f5b81',
 'bb0623b0-b9a5-4af9-96ba-d2ea13c3b273','454826ea-b33c-4352-b3ee-7aaee6a318b3'
);

-- Roda depois da aprovação que publica e ativa o destaque; não altera eventos existentes.
CREATE OR REPLACE FUNCTION public.set_new_event_package_expiration()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE v_days integer;
BEGIN
 IF NEW.highlight_package_id IN (
  'b4600539-efc1-467d-8175-880aa7b91101', 'b4600539-efc1-467d-8175-880aa7b91102',
  'b4600539-efc1-467d-8175-880aa7b91103', 'b4600539-efc1-467d-8175-880aa7b91104',
  'b4600539-efc1-467d-8175-880aa7b91105', 'b4600539-efc1-467d-8175-880aa7b91106',
  'b4600539-efc1-467d-8175-880aa7b91107'
 ) AND OLD.status = 'pendente' AND NEW.status = 'publicado'
   AND NEW.curation_decision = 'aprovado' AND NEW.highlight_grant_type = 'paid' AND NEW.is_highlight THEN
  SELECT duration_days INTO STRICT v_days FROM public.highlight_packages WHERE id = NEW.highlight_package_id;
  NEW.highlight_starts_at := NEW.published_at;
  NEW.highlight_until := NEW.highlight_starts_at + v_days * interval '24 hours';
 END IF;
 RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.set_new_event_package_expiration() FROM PUBLIC, anon, authenticated;

-- Nome ordenado depois de zzzz_sync_curation_decision, inclusive quando a aprovação converte o status.
CREATE OR REPLACE TRIGGER zzzzz_set_new_event_package_expiration
BEFORE UPDATE ON public.submissions
FOR EACH ROW EXECUTE FUNCTION public.set_new_event_package_expiration();
