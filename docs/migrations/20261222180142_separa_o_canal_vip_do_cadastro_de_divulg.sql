-- Separa o Canal VIP do cadastro de divulgadores
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-22T21:01:42.897Z

CREATE OR REPLACE FUNCTION public.require_eligible_new_account()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
  -- These fields come from Auth app metadata, not from public user metadata.
  IF NEW.raw_app_meta_data -> 'divulgador_registration' = 'true'::jsonb
    OR NEW.raw_app_meta_data ->> 'bonus_invite_hash' IS NOT NULL
    OR NEW.raw_app_meta_data -> 'admin_account_setup' ->> 'profile' IN ('admin', 'divulgador') THEN
    -- The existing provisioning triggers validate and provision these flows.
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Contas novas são exclusivas para administradores e divulgadores.' USING ERRCODE = '42501';
END;
$function$;
CREATE OR REPLACE TRIGGER a_require_eligible_new_account
BEFORE INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.require_eligible_new_account();
