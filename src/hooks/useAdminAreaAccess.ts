import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { AdminArea } from "@/routes/adminAccess";

export function useAdminAreaAccess(enabled = true) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["admin-area-access", user?.id],
    enabled: enabled && !!user?.id,
    staleTime: 20_000,
    // Atualiza menus e rotas de uma sessão aberta após mudanças de perfil.
    refetchInterval: 30_000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("current_admin_areas");
      if (error) throw error;
      return (data ?? []) as AdminArea[];
    },
  });
}
