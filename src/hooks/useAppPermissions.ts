import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { handleError } from "@/lib/error-handler";
import { useAdminAreaAccess } from "@/hooks/useAdminAreaAccess";

const ADMIN_PERMISSIONS: PermissionName[] = [
  "events.create",
  "events.read",
  "events.update",
  "events.approve",
  "events.cancel",
  "events.delete",
  "users.read",
  "users.update",
  "users.promote",
  "users.demote",
  "admins.invite",
  "admins.remove",
  "roles.manage",
  "audit_logs.read",
];

const collaboratorPermissionMap: Array<[keyof CollaboratorPermissions, PermissionName]> = [
  ["can_submit", "events.create"],
  ["can_approve", "events.approve"],
  ["can_edit", "events.update"],
  ["can_delete", "events.delete"],
];

type CollaboratorPermissions = {
  can_submit: boolean;
  can_approve: boolean;
  can_edit: boolean;
  can_delete: boolean;
  is_active: boolean;
};

export type PermissionName =
  | "events.create"
  | "events.read"
  | "events.update"
  | "events.approve"
  | "events.cancel"
  | "events.delete"
  | "users.read"
  | "users.update"
  | "users.promote"
  | "users.demote"
  | "admins.invite"
  | "admins.remove"
  | "roles.manage"
  | "audit_logs.read";

const PROMOTER_ALIASES = ["promoter", "promotor", "divulgador"];

/**
 * Pura: dado o resultado das 3 queries (roles, colaborador, profile),
 * devolve o conjunto final de roles e permissões. Extraído para testes.
 */
export function computePermissions(input: {
  roleNames: string[];
  collaborator: CollaboratorPermissions | null;
  profileRole: string | null;
}): { roles: string[]; permissions: Set<PermissionName> } {
  const roleNames = [...input.roleNames];
  const permissions = new Set<PermissionName>();
  // Um vínculo Master explícito mantém as permissões integrais. O vínculo
  // Sênior, por si só ou junto de papéis operacionais, não concede escrita.
  if (roleNames.includes("senior") && !roleNames.includes("master")) {
    return { roles: roleNames, permissions: new Set<PermissionName>(["events.read", "users.read", "audit_logs.read"]) };
  }

  const isAdminRole = roleNames.includes("admin") || roleNames.includes("master");

  if (isAdminRole) {
    ADMIN_PERMISSIONS.forEach((p) => permissions.add(p));
  }

  const collaborator = input.collaborator;
  if (collaborator?.is_active) {
    if (!roleNames.includes("collaborator")) roleNames.push("collaborator");
    permissions.add("events.read");
    collaboratorPermissionMap.forEach(([field, permission]) => {
      if (collaborator[field]) permissions.add(permission);
    });
  }

  // Normaliza os apelidos legados ("promotor"/"divulgador") para "promoter",
  // senão quem é Divulgador ficava sem permissão de criar evento.
  const profileRole = (input.profileRole ?? "").toLowerCase();
  const normalizedRole = PROMOTER_ALIASES.includes(profileRole) ? "promoter" : profileRole;
  if (normalizedRole && !roleNames.includes(normalizedRole)) {
    roleNames.push(normalizedRole);
  }
  if (normalizedRole === "promoter") {
    permissions.add("events.create");
  }

  return { roles: roleNames, permissions };
}

export function useDivulgadorManagementAccess() {
  const { user } = useAuth();
  const userId = user?.id;
  return useQuery({
    queryKey: ["divulgador-management-access", userId],
    enabled: !!userId,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("can_manage_divulgadores", { p_user: userId! });
      if (error) throw error;
      return data === true;
    },
  });
}

export function useAppPermissions() {
  const { user } = useAuth();
  const userId = user?.id ?? null;

  const { data, isLoading } = useQuery({
    queryKey: ["app-permissions", userId],
    enabled: !!userId,
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchOnMount: false,
    queryFn: async () => {
      const [rolesResponse, collaboratorResponse, profileResponse] = await Promise.all([
        supabase.from("user_roles").select("role").eq("user_id", userId!),
        supabase
          .from("collaborators")
          .select("can_submit, can_approve, can_edit, can_delete, is_active")
          .eq("user_id", userId!)
          .maybeSingle(),
        supabase.from("profiles").select("role, user_type").eq("user_id", userId!).maybeSingle(),
      ]);

      if (rolesResponse.error) {
        handleError(rolesResponse.error, { 
          silent: true, 
          context: "useAppPermissions:roles" 
        });
      }
      if (collaboratorResponse.error) {
        handleError(collaboratorResponse.error, { 
          silent: true, 
          context: "useAppPermissions:collab" 
        });
      }
      if (profileResponse.error) {
        handleError(profileResponse.error, { 
          silent: true, 
          context: "useAppPermissions:profile" 
        });
      }

      const roleNames: string[] = rolesResponse.data?.map((r) => r.role).filter(Boolean) || [];
      const profileData = profileResponse.data as { role?: string | null; user_type?: string | null } | null;
      // `role` é a fonte principal; `user_type` cobre perfis antigos sem `role`.
      const profileRole =
        profileData?.role ??
        (PROMOTER_ALIASES.includes((profileData?.user_type ?? "").toLowerCase()) ? "promoter" : null);
      return computePermissions({
        roleNames,
        collaborator: collaboratorResponse.data as CollaboratorPermissions | null,
        profileRole,
      });
    },
  });

  const areaAccess = useAdminAreaAccess();
  const areas = areaAccess.isError ? [] : areaAccess.data ?? [];
  const permissions = new Set(data?.permissions);
  if (areas.includes("curadoria")) {
    ADMIN_PERMISSIONS.filter((permission) => permission.startsWith("events.")).forEach((permission) => permissions.add(permission));
  }
  const roles = data?.roles ?? [];
  // Considera "loading" apenas enquanto não temos a primeira resposta.
  // Não bloquear por refetches em background — isso causava "flicker" e
  // intermitências no acesso ao Painel Master.
  const loading = !!userId && isLoading && !data;

  const hasArea = (area: (typeof areas)[number]) => areas.includes(area);
  const isMaster = hasArea("tecnica");
  const isSenior = hasArea("governanca") && !isMaster;
  const isAdmin = !isSenior && hasArea("curadoria");
  const hasPermission = (permission: PermissionName) =>
    (permission.startsWith("events.") ? permissions.has(permission) && (hasArea("curadoria") || (!roles.includes("admin") && !roles.includes("master") && !roles.includes("senior"))) : hasArea("governanca"));
  const hasRole = (role: string) => roles.includes(role);
  const isPromoter = !isSenior && roles.includes("promoter");
  const isCollaborator = !isSenior && (roles.includes("collaborator") || isAdmin);

  return {
    permissions,
    roles,
    loading: loading || (!!userId && areaAccess.isPending),
    hasPermission,
    hasArea,
    hasRole,
    isMaster,
    isSenior,
    isAdmin,
    isPromoter,
    isCollaborator,
    // Explicit capability mappings from legacy usePermissions
    canSubmit: isPromoter || isCollaborator || hasPermission("events.create"),
    canApprove: isAdmin || hasPermission("events.approve"),
    canEdit: isAdmin || isPromoter || hasPermission("events.update"),
    canDelete: isAdmin || hasPermission("events.delete"),
    loaded: !loading,
  };
}
