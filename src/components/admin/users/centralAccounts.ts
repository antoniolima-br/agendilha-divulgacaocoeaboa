import type { Json } from "@/integrations/supabase/types";

export const accountStatuses = { pending: "Pendente", active: "Ativo", suspended: "Suspenso", inactive: "Inativo", archived: "Inativo" } as const;
export type AccountState = keyof typeof accountStatuses;
export const accountTabs = { all: "Todos", administrators: "Administradores", promoters: "Divulgadores", registered: "Cadastrados", vip: "VIP" } as const;
export type AccountTab = keyof typeof accountTabs;
export type Account = {
  id: string;
  email: string | null;
  phone: string | null;
  responsible_name: string | null;
  address_neighborhood: string | null;
  system_roles: string[];
  is_admin: boolean;
  is_master: boolean;
  access_state: AccountState;
  is_registered: boolean;
  pending_request: boolean;
  vip: boolean;
  source: string;
  created_at: string;
  last_sign_in_at: string | null;
};
export type HistoryEntry = { id: string; action: string; created_at: string };
export type AccountHistory = {
  activity: HistoryEntry[];
  changes: (HistoryEntry & { actor_name: string | null; previous_value: Json; new_value: Json })[] | null;
};
export type AccountAction = "edit" | "assign_role" | "deactivate" | "reactivate";
export const rejectionReasonLimit = 500;
export type BulkAction = "approve" | "suspend" | "vip_add" | "vip_remove";
export const bulkLabels: Record<BulkAction, string> = { approve: "Aprovar", suspend: "Suspender", vip_add: "Marcar VIP", vip_remove: "Remover VIP" };
const subprofiles: Record<string, string> = { curadoria: "Curadoria", financeiro: "Financeiro", marketing: "MKT", comercial: "Comercial", administracao: "Administração", desenvolvimento: "Desenvolvimento" };

export function accountProfile(account: Account) {
  if (account.is_master || account.system_roles.includes("master_admin")) return "Master";
  if (account.system_roles.includes("senior")) return "Sênior";
  if (account.is_admin) return "Admin";
  if (account.pending_request || (!account.is_registered && account.system_roles.includes("divulgador"))) return "Divulgador";
  return "Cadastrado";
}
export function accountSubprofile(account: Account) {
  return account.system_roles.map((role) => subprofiles[role]).find(Boolean) ?? "";
}
export function isPendingRegistration(account: Account) {
  return !account.is_admin && !account.is_master && !account.system_roles.includes("senior") &&
    (account.access_state === "pending" || (account.access_state === "active" && account.pending_request));
}
export function inAccountTab(account: Account, tab: AccountTab) {
  return tab === "all" || (tab === "vip" && account.vip) || (tab === "administrators" && account.is_admin) ||
    (tab === "promoters" && accountProfile(account) === "Divulgador") ||
    (tab === "registered" && (accountProfile(account) === "Cadastrado" || isPendingRegistration(account)));
}
export function normalizeAccountSearch(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}
export function formatAccountDate(value: string | null) {
  return value ? new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—";
}
export const accountName = (account: Account) => account.responsible_name || "Sem nome";

export function canChangeAccount(account: Account, actorId: string, master: boolean) {
  return account.id !== actorId && account.access_state !== "archived" && (master || !["Master", "Sênior"].includes(accountProfile(account)));
}
export function canBulkChange(account: Account, action: BulkAction, actorId: string, leadership: boolean, master: boolean, curator: boolean) {
  if (!canChangeAccount(account, actorId, master)) return false;
  if (action === "approve") return leadership
    ? account.access_state === "pending" || (account.access_state === "active" && account.pending_request)
    : curator && isPendingRegistration(account);
  if (!leadership) return false;
  if (action === "suspend") return account.access_state === "pending" || account.access_state === "active";
  return action === "vip_add" ? !account.vip : account.vip;
}

export function canRejectRegistration(account: Account, actorId: string, canReview: boolean) {
  return !!actorId && canReview && account.id !== actorId && isPendingRegistration(account);
}

const activityLabels: Record<string, string> = {
  "cadastro recusado": "Cadastro recusado",
  approved: "Solicitação aprovada", rejected: "Solicitação recusada", invite_cancelled: "Convite cancelado",
  account_created: "Conta criada", account_approve: "Cadastro aprovado", account_edit: "Dados editados",
  account_assign_role: "Perfil alterado", account_suspend: "Conta suspensa", account_deactivate: "Conta desativada",
  account_reactivate: "Conta reativada", account_vip_add: "VIP adicionado", account_vip_remove: "VIP removido",
  account_export: "Dados exportados", account_status_changed: "Status alterado", account_profile_changed: "Perfil atualizado",
  account_auth_access_changed: "Acesso da conta alterado", registration_status_changed: "Status do cadastro alterado",
  permission_insert: "Permissão adicionada", permission_update: "Permissão alterada", permission_delete: "Permissão removida",
  divulgador_approved: "Solicitação de Divulgador aprovada", divulgador_rejected: "Solicitação de Divulgador recusada",
  last_sign_in: "Último acesso registrado",
};
export const accountActivityLabel = (action: string) => activityLabels[action] ?? action.replaceAll("_", " ");
