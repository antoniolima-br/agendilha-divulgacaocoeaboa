import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

export type KnownLocation = Database["public"]["Tables"]["known_event_locations"]["Row"];
export const knownLocationsKey = ["known-event-locations"] as const;

export function normalizeLocationName(value?: string | null) {
  return (value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .trim().replace(/\s+/g, " ").toLowerCase();
}

export function matchKnownLocation(locations: KnownLocation[] | undefined, name?: string | null) {
  const key = normalizeLocationName(name);
  return key ? locations?.find((location) => normalizeLocationName(location.name) === key) : undefined;
}

export function useKnownLocations(enabled = true) {
  return useQuery({
    queryKey: knownLocationsKey,
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.from("known_event_locations")
        .select("id, name, neighborhood, latitude, longitude").order("name");
      if (error) throw error;
      return data;
    },
  });
}
