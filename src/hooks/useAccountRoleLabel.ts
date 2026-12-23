import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";

const ROLE_LABELS: Readonly<Partial<Record<string, string>>> = {
  master: "Master",
  senior: "Sênior",
  admin: "Administrador",
  curadoria: "Admin · Curadoria",
  financeiro: "Admin · Financeiro",
  marketing: "Admin · MKT",
  divulgador: "Divulgador",
};

/** Rótulo da própria conta, independente das permissões de navegação. */
export function useAccountRoleLabel(): string | null {
  const { user } = useAuth();
  const userId = user?.id;
  const { data } = useQuery({
    queryKey: ["account-role-label", userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data: role, error } = await supabase.rpc("get_my_account_display_role");
      if (error) throw error;
      return role ? ROLE_LABELS[role] ?? null : null;
    },
    staleTime: 0,
    // As tabelas de papéis não fazem parte do Realtime. Atualiza também em
    // sessões já abertas, sem depender de logout ou recarregar a página.
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });

  return userId ? data ?? null : null;
}
