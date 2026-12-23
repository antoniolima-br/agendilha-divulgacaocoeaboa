-- Exibe a função da conta junto ao avatar
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-23T10:55:25.591Z

CREATE OR REPLACE FUNCTION public.get_my_account_display_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  WITH caller AS (
    SELECT auth.uid() AS id
  ), assigned_roles AS (
    SELECT ur.role::text AS name FROM public.user_roles ur JOIN caller c ON ur.user_id = c.id
  )
  SELECT CASE
    WHEN NOT public.may_inspect_account_access(c.id) THEN NULL
    WHEN EXISTS (SELECT 1 FROM assigned_roles WHERE name = 'master') THEN 'master'
    WHEN EXISTS (SELECT 1 FROM assigned_roles WHERE name = 'senior') THEN 'senior'
    -- Specialized team assignments take precedence over the generic admin row.
    WHEN EXISTS (SELECT 1 FROM assigned_roles WHERE name = 'comercial') THEN 'comercial'
    WHEN EXISTS (
      SELECT 1 FROM public.app_user_roles ur JOIN public.app_roles r ON r.id = ur.role_id
      WHERE ur.user_id = c.id AND r.name = 'curadoria'
    ) THEN 'curadoria'
    WHEN EXISTS (SELECT 1 FROM assigned_roles WHERE name IN ('admin', 'administracao')) THEN 'admin'
    WHEN EXISTS (
      SELECT 1 FROM public.profiles p WHERE p.user_id = c.id
      AND (lower(p.user_type) IN ('divulgador','promotor','promoter') OR lower(p.role) IN ('divulgador','promotor','promoter'))
    ) OR EXISTS (
      SELECT 1 FROM public.collaborators col WHERE col.user_id = c.id AND col.is_active AND col.can_submit
    ) THEN 'divulgador'
    ELSE NULL
  END
  FROM caller c;
$function$;

REVOKE ALL ON FUNCTION public.get_my_account_display_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_account_display_role() TO authenticated;
