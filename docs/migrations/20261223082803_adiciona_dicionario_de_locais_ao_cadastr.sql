-- Adiciona dicionário de locais ao cadastro de eventos
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-23T11:28:03.529Z

CREATE TABLE IF NOT EXISTS public.known_event_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 120),
  neighborhood text NOT NULL CHECK (length(btrim(neighborhood)) BETWEEN 2 AND 100),
  latitude double precision,
  longitude double precision,
  CONSTRAINT known_event_locations_coordinates CHECK (
    (latitude IS NULL AND longitude IS NULL) OR
    (latitude IS NOT NULL AND longitude IS NOT NULL AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180)
  )
);

CREATE OR REPLACE FUNCTION public.normalize_known_location_name(value text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $$
  SELECT btrim(regexp_replace(translate(lower(value), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc'), '[[:space:]]+', ' ', 'g'));
$$;
CREATE UNIQUE INDEX IF NOT EXISTS known_event_locations_normalized_name_idx
  ON public.known_event_locations (public.normalize_known_location_name(name));

ALTER TABLE public.known_event_locations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.known_event_locations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.known_event_locations TO authenticated;

CREATE OR REPLACE FUNCTION public.can_manage_known_event_locations()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL AND NOT public.is_restricted_senior(auth.uid())
    AND (public.is_admin_or_master(auth.uid()) OR public.has_role(auth.uid(), 'comercial'::text));
$$;
REVOKE ALL ON FUNCTION public.can_manage_known_event_locations() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_known_event_locations() TO authenticated;

DROP POLICY IF EXISTS known_event_locations_read ON public.known_event_locations;
CREATE POLICY known_event_locations_read ON public.known_event_locations FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS known_event_locations_insert ON public.known_event_locations;
CREATE POLICY known_event_locations_insert ON public.known_event_locations FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.can_manage_known_event_locations()) AND latitude IS NOT NULL AND longitude IS NOT NULL);
DROP POLICY IF EXISTS known_event_locations_update ON public.known_event_locations;
CREATE POLICY known_event_locations_update ON public.known_event_locations FOR UPDATE TO authenticated
  USING ((SELECT public.can_manage_known_event_locations()))
  WITH CHECK ((SELECT public.can_manage_known_event_locations()) AND latitude IS NOT NULL AND longitude IS NOT NULL);

INSERT INTO public.known_event_locations (name, neighborhood) VALUES
  ('Praia da Guanabara', 'Freguesia'),
  ('Orla da Praia da Bandeira', 'Praia da Bandeira')
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.apply_known_event_location_on_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  known public.known_event_locations%ROWTYPE;
BEGIN
  SELECT * INTO known FROM public.known_event_locations
    WHERE public.normalize_known_location_name(name) = public.normalize_known_location_name(NEW.location);
  IF FOUND THEN
    NEW.address_neighborhood := known.neighborhood;
    NEW.latitude := known.latitude;
    NEW.longitude := known.longitude;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.apply_known_event_location_on_insert() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a0_apply_known_event_location_on_insert ON public.submissions;
CREATE TRIGGER a0_apply_known_event_location_on_insert BEFORE INSERT ON public.submissions
  FOR EACH ROW EXECUTE FUNCTION public.apply_known_event_location_on_insert();
