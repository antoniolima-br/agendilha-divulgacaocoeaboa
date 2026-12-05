import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

export type CreditOrder = { id: string; package_name: string; amount_cents: number; created_at: string };
export type FinanceCreditOrder = CreditOrder & { user_id: string };
export type CreditPackage = { id: string; name: string; price_cents: number; credit_cents: number; bonus_cents: number; bonus_days: number };
type BonusLot = { id: string; remaining_cents: number; expires_at: string | null };
export type CreditEntry = {
  id: string; occurred_at: string; kind: string; description: string; amount_cents: number;
  credit_cents: number; bonus_cents: number; origin: "manual" | "promocional" | "carteira";
  before_cents: number | null; after_cents: number | null;
  reference_type: string | null; reference_id: string | null;
};
type CreditAccount = {
  purchased_balance_cents: number; bonus_balance_cents: number; bonus_lots: BonusLot[];
  pending: CreditOrder[]; entries: CreditEntry[]; has_more: boolean;
};
type PublicSchema = Database["public"];
type WalletDatabase = Omit<Database, "public"> & {
  public: Omit<PublicSchema, "Functions"> & {
    Functions: Omit<PublicSchema["Functions"], "my_credit_account" | "ad_highlight_credit_packages" | "request_credit_package" | "can_write_finance" | "finance_pending_credit_orders" | "finance_settle_credit_package"> & {
      my_credit_account: { Args: { p_offset: number }; Returns: CreditAccount };
      ad_highlight_credit_packages: { Args: Record<never, never>; Returns: CreditPackage[] };
      request_credit_package: { Args: { p_package: string }; Returns: string };
      can_write_finance: { Args: { p_user: string }; Returns: boolean };
      finance_pending_credit_orders: { Args: Record<never, never>; Returns: FinanceCreditOrder[] };
      finance_settle_credit_package: { Args: { p_order: string; p_receipt: string }; Returns: { success: boolean; already_settled?: boolean } };
    };
  };
};
const db = supabase as unknown as SupabaseClient<WalletDatabase>;
const accountKey = (userId: string | undefined) => ["credit-account", userId] as const;
const financeKey = (userId: string | undefined) => ["finance-credit-orders", userId] as const;
const refresh = { refetchInterval: 30_000, refetchOnWindowFocus: true } as const;
export const CREDIT_PAGE_SIZE = 50;

export function useCreditAccount(userId: string | undefined, page: number) {
  return useQuery({ ...refresh, queryKey: [...accountKey(userId), page], enabled: !!userId, queryFn: async () => {
    const { data, error } = await db.rpc("my_credit_account", { p_offset: page * CREDIT_PAGE_SIZE });
    if (error) throw error;
    return data;
  } });
}

export function useCreditPackages(userId: string | undefined, enabled = true) {
  return useQuery({ queryKey: ["credit-packages", userId], enabled: !!userId && enabled, retry: false, queryFn: async () => {
    const { data, error } = await db.rpc("ad_highlight_credit_packages", {});
    if (error) throw error;
    return data ?? [];
  } });
}

export function useRequestCredit(userId: string | undefined) {
  const cache = useQueryClient();
  return useMutation({ mutationFn: async (packageId: string) => {
    const { data, error } = await db.rpc("request_credit_package", { p_package: packageId });
    if (error) throw error;
    return data;
  }, onSuccess: () => cache.invalidateQueries({ queryKey: accountKey(userId) }) });
}

export function useFinanceCreditAccess(userId: string | undefined) {
  return useQuery({ queryKey: ["finance-credit-access", userId], enabled: !!userId, retry: false, refetchOnWindowFocus: true, queryFn: async () => {
    if (!userId) return false;
    const { data, error } = await db.rpc("can_write_finance", { p_user: userId });
    if (error) throw error;
    return data === true;
  } });
}

export function useFinanceCreditOrders(userId: string | undefined) {
  return useQuery({ ...refresh, queryKey: financeKey(userId), enabled: !!userId, retry: false, queryFn: async () => {
    const { data, error } = await db.rpc("finance_pending_credit_orders", {});
    if (error) throw error;
    return data;
  } });
}

export function useSettleCreditOrder(userId: string | undefined) {
  const cache = useQueryClient();
  return useMutation({ mutationFn: async (orderId: string) => {
    const { data, error } = await db.rpc("finance_settle_credit_package", { p_order: orderId, p_receipt: "" });
    if (error) throw error;
    return data;
  }, onSuccess: async () => {
    await Promise.all([
      cache.invalidateQueries({ queryKey: financeKey(userId) }),
      cache.invalidateQueries({ queryKey: ["credit-account"] }),
    ]);
  } });
}

const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const localDateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });
export const creditMoney = (cents: number | null) => cents == null ? "Não registrado" : currency.format(cents / 100);
export const creditDate = (value: string) => localDateTime.format(new Date(value));

export function creditPackageDescription(pkg: Pick<CreditPackage, "price_cents" | "credit_cents" | "bonus_cents" | "bonus_days">) {
  return `Pague ${creditMoney(pkg.price_cents)} e receba ${creditMoney(pkg.credit_cents)} em Créditos + ${creditMoney(pkg.bonus_cents)} em Bônus por ${pkg.bonus_days} dias após a conciliação.`;
}
