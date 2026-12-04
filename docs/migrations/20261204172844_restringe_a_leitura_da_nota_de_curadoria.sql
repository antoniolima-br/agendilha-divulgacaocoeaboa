-- Restringe a leitura da nota de curadoria dos anúncios
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-04T20:28:44.153Z

-- RLS continues to decide which ads are visible. Column grants decide which
-- fields can be read from those rows through REST, GraphQL or direct SQL.
REVOKE SELECT ON public.ads FROM PUBLIC, anon, authenticated;
REVOKE SELECT (curation_note, rejection_reason, adjustment_request, returned_draft)
  ON public.ads FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, user_id, title, description, category, price_cents, contact_whatsapp,
  city, neighborhood, photos, status, is_highlight, highlight_plan_id,
  highlight_until, views_count, published_at, created_at, updated_at, ad_type,
  event_date, event_location, product_id, destination_url, target_regions,
  workflow_stage, financial_released_at, financial_released_by, curation_decision,
  curation_decided_at, curation_decided_by, review_cycle, wallet_price_cents
) ON public.ads TO anon, authenticated;

-- Only the existing moderation authorization can unlock internal fields.
-- Deliberately return a narrow, explicit projection instead of the table row.
CREATE OR REPLACE FUNCTION public.list_ads_for_moderation()
RETURNS TABLE (
  id uuid, user_id uuid, title text, description text, category text,
  price_cents integer, contact_whatsapp text, city text, neighborhood text,
  photos text[], status text, is_highlight boolean, highlight_plan_id uuid,
  highlight_until timestamptz, event_date timestamptz, ad_type text,
  views_count integer, created_at timestamptz, curation_note text,
  rejection_reason text, adjustment_request text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_moderate_ads() THEN
    RAISE EXCEPTION 'Sem acesso à nota de curadoria dos anúncios' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT
    a.id, a.user_id, a.title, a.description, a.category, a.price_cents,
    a.contact_whatsapp, a.city, a.neighborhood, a.photos, a.status, a.is_highlight,
    a.highlight_plan_id, a.highlight_until, a.event_date, a.ad_type,
    a.views_count, a.created_at, a.curation_note, a.rejection_reason, a.adjustment_request
  FROM public.ads AS a ORDER BY a.created_at DESC, a.id;
END;
$function$;
REVOKE ALL ON FUNCTION public.list_ads_for_moderation() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_ads_for_moderation() TO authenticated;

-- Preserve all history rows. Only entries that can carry the curator's text
-- are subject to this additional rule. Existing ownership/finance rules remain.
DROP POLICY IF EXISTS ad_review_history_private_curation_note ON public.ad_review_history;
CREATE POLICY ad_review_history_private_curation_note ON public.ad_review_history
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN action IN ('approve', 'reject', 'adjust') AND note IS NOT NULL
    THEN (SELECT public.can_moderate_ads()) ELSE true END);

-- Legacy audit snapshots can contain the same text or an entire returned draft.
-- Hide those ads entries from unauthorized readers without rewriting them.
DROP POLICY IF EXISTS audit_logs_private_ad_curation_note ON public.audit_logs;
CREATE POLICY audit_logs_private_ad_curation_note ON public.audit_logs
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN resource_type = 'ads' AND (
      reason IS NOT NULL
      OR previous_value->>'curation_note' IS NOT NULL OR new_value->>'curation_note' IS NOT NULL
      OR previous_value->>'rejection_reason' IS NOT NULL OR new_value->>'rejection_reason' IS NOT NULL
      OR previous_value->>'adjustment_request' IS NOT NULL OR new_value->>'adjustment_request' IS NOT NULL
      OR previous_value->>'returned_draft' IS NOT NULL OR new_value->>'returned_draft' IS NOT NULL
      OR (action IN ('ad_owner_resubmitted', 'ad_owner_draft_saved') AND
          (previous_value->>'reason' IS NOT NULL OR new_value->>'reason' IS NOT NULL))
    ) THEN (SELECT public.can_moderate_ads()) ELSE true END);

-- New advertiser alerts still arrive (including via Realtime), but the
-- private text never reaches the notifications table or the change stream.
CREATE OR REPLACE FUNCTION public.redact_ad_curation_notification()
RETURNS trigger LANGUAGE plpgsql SET search_path TO ''
AS $function$
BEGIN
  NEW.body := NULL;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.redact_ad_curation_notification() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER redact_ad_curation_notification
  BEFORE INSERT ON public.app_notifications FOR EACH ROW
  WHEN (NEW.entity_table = 'ads' AND NEW.type IN ('ad_curation_reject', 'ad_curation_adjust'))
  EXECUTE FUNCTION public.redact_ad_curation_notification();

-- Prevent any older alert carrying a note from being read or reclassified
-- as a normal alert by its recipient. Limits apply only to these ads alerts.
DROP POLICY IF EXISTS app_notifications_private_ad_curation_note ON public.app_notifications;
CREATE POLICY app_notifications_private_ad_curation_note ON public.app_notifications
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (CASE WHEN entity_table = 'ads' AND type IN ('ad_curation_reject', 'ad_curation_adjust') AND body IS NOT NULL
    THEN (SELECT public.can_moderate_ads()) ELSE true END);
DROP POLICY IF EXISTS app_notifications_private_ad_curation_note_update ON public.app_notifications;
CREATE POLICY app_notifications_private_ad_curation_note_update ON public.app_notifications
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (CASE WHEN entity_table = 'ads' AND type IN ('ad_curation_reject', 'ad_curation_adjust') AND body IS NOT NULL
    THEN (SELECT public.can_moderate_ads()) ELSE true END)
  WITH CHECK (CASE WHEN entity_table = 'ads' AND type IN ('ad_curation_reject', 'ad_curation_adjust') AND body IS NOT NULL
    THEN (SELECT public.can_moderate_ads()) ELSE true END);

-- Abort if inherited grants would still expose an internal ads field, or if
-- column grants stopped working for the public catalog.
DO $check$
DECLARE role_name text; col text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH col IN ARRAY ARRAY['curation_note', 'rejection_reason', 'adjustment_request', 'returned_draft'] LOOP
      IF pg_catalog.has_column_privilege(role_name, 'public.ads', col, 'SELECT') THEN
        RAISE EXCEPTION 'Leitura privada ainda permitida: % / %', role_name, col;
      END IF;
    END LOOP;
    IF NOT pg_catalog.has_column_privilege(role_name, 'public.ads', 'title', 'SELECT') THEN
      RAISE EXCEPTION 'O catálogo público perdeu acesso para %', role_name;
    END IF;
  END LOOP;
  IF pg_catalog.has_function_privilege('anon', 'public.list_ads_for_moderation()', 'EXECUTE') THEN
    RAISE EXCEPTION 'A função de curadoria ficou acessível sem sessão';
  END IF;
END;
$check$;
NOTIFY pgrst, 'reload schema';
