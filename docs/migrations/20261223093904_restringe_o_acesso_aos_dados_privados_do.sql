-- Restringe o acesso aos dados privados do Divulgador
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-23T12:39:04.722Z

-- Dados da conta: o titular ou a equipe autorizada pela etapa de acesso por área.
DROP POLICY IF EXISTS profiles_private_account ON public.profiles;
CREATE POLICY profiles_private_account ON public.profiles AS RESTRICTIVE FOR SELECT TO anon, authenticated
USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin_or_master(auth.uid())));

DROP POLICY IF EXISTS promotor_profiles_private_account ON public.promotor_profiles;
CREATE POLICY promotor_profiles_private_account ON public.promotor_profiles AS RESTRICTIVE FOR SELECT TO anon, authenticated
USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin_or_master(auth.uid()) OR public.has_admin_area('comercial')));

DROP POLICY IF EXISTS divulgador_requests_private_account ON public.divulgador_requests;
CREATE POLICY divulgador_requests_private_account ON public.divulgador_requests AS RESTRICTIVE FOR SELECT TO anon, authenticated
USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin_or_master(auth.uid()) OR public.can_review_promoter_requests(auth.uid())));

DROP POLICY IF EXISTS credit_ledger_private_account ON public.promoter_credit_ledger;
CREATE POLICY credit_ledger_private_account ON public.promoter_credit_ledger AS RESTRICTIVE FOR SELECT TO anon, authenticated
USING (user_id = (SELECT auth.uid()) OR (SELECT public.has_admin_area('financeiro')));

DROP POLICY IF EXISTS credit_orders_private_account ON public.credit_purchase_orders;
CREATE POLICY credit_orders_private_account ON public.credit_purchase_orders AS RESTRICTIVE FOR SELECT TO anon, authenticated
USING (user_id = (SELECT auth.uid()) OR (SELECT public.has_admin_area('financeiro')));

-- A agenda pública continua na projeção public_submissions, não na ficha interna.
DROP POLICY IF EXISTS submissions_visitor_public_read ON public.submissions;

-- O checkout de terceiros não é informação pública, mesmo que o evento esteja na agenda.
CREATE OR REPLACE FUNCTION public.event_payment_confirmed(p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT (
    public.has_admin_area('financeiro') OR public.has_admin_area('curadoria') OR
    EXISTS (SELECT 1 FROM public.submissions s WHERE s.id = p_id AND s.user_id = auth.uid())
  ) THEN
    RAISE EXCEPTION 'Sem permissão para consultar o destaque' USING ERRCODE = '42501';
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.promoter_credit_ledger l JOIN public.submissions s ON s.id = l.item_id
    WHERE l.kind = 'spend' AND l.item_type = 'evento' AND s.id = p_id AND l.review_cycle = s.review_cycle
  );
END;
$$;

-- Asserções sem escrita em dados de clientes: usa uma conta comum já existente, quando disponível.
DO $$
DECLARE
  viewer uuid;
  previous_role text := current_setting('role', true);
  previous_claims text := current_setting('request.jwt.claims', true);
  previous_sub text := current_setting('request.jwt.claim.sub', true);
BEGIN
  SELECT p.user_id INTO viewer FROM public.profiles p
  WHERE lower(p.user_type) IN ('divulgador','promotor') AND p.status_conta = 'ativa'
    AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.user_id AND r.role::text NOT IN ('divulgador','promotor','user','publico'))
    AND NOT EXISTS (SELECT 1 FROM public.app_user_roles r WHERE r.user_id = p.user_id)
    AND NOT EXISTS (SELECT 1 FROM public.collaborators c WHERE c.user_id = p.user_id AND c.is_active)
  LIMIT 1;
  IF viewer IS NULL THEN RETURN; END IF;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub',viewer,'role','authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', viewer::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF auth.uid() IS DISTINCT FROM viewer OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE user_id = viewer) THEN
    RAISE EXCEPTION 'O titular não conseguiu consultar o próprio perfil';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE user_id IS DISTINCT FROM viewer)
     OR EXISTS (SELECT 1 FROM public.promotor_profiles WHERE user_id IS DISTINCT FROM viewer)
     OR EXISTS (SELECT 1 FROM public.divulgador_requests WHERE user_id IS DISTINCT FROM viewer)
     OR EXISTS (SELECT 1 FROM public.submissions WHERE user_id IS DISTINCT FROM viewer)
     OR EXISTS (SELECT 1 FROM public.promoter_credit_ledger WHERE user_id IS DISTINCT FROM viewer)
     OR EXISTS (SELECT 1 FROM public.credit_purchase_orders WHERE user_id IS DISTINCT FROM viewer)
     OR EXISTS (SELECT 1 FROM public.my_event_click_metrics() m JOIN public.public_submissions e ON e.id = m.event_id WHERE e.user_id IS DISTINCT FROM viewer) THEN
    RAISE EXCEPTION 'A consulta de um divulgador retornou dados de outra conta';
  END IF;
  EXECUTE format('SET LOCAL ROLE %I', previous_role);
  PERFORM set_config('request.jwt.claims', coalesce(previous_claims,''), true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(previous_sub,''), true);
END;
$$;
