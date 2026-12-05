import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { Database, Json } from "@/integrations/supabase/types";
import { ADS_KEY, type AdInput } from "@/data/useAds";

export type HighlightQuote = {
  ad_id: string;
  outcome: "waiting" | "confirm_plan" | "submitted";
  plan_id: string;
  plan_name: string;
  plan_version: string | null;
  cycle: number;
  cost_cents: number;
  credit_cents: number;
  bonus_cents: number;
  missing_cents: number;
};
export type HighlightPlanChoice = { id: string; name: string; price_cents: number; updated_at: string };
export type HighlightCreditPackage = { id: string; name: string; price_cents: number; credit_cents: number; bonus_cents: number; bonus_days: number };

type PublicSchema = Database["public"];
type HighlightDatabase = Omit<Database, "public"> & {
  public: Omit<PublicSchema, "Functions"> & { Functions: PublicSchema["Functions"] & {
    my_ad_highlight_quote: { Args: { p_ad: string }; Returns: HighlightQuote };
    submit_my_ad_highlight: { Args: { p_ad: string; p_cycle: number; p_plan?: string; p_version?: string; p_input?: Json }; Returns: HighlightQuote };
    ad_highlight_credit_packages: { Args: Record<never, never>; Returns: HighlightCreditPackage[] };
    request_ad_highlight_credits: { Args: { p_ad: string; p_cycle: number; p_package: string; p_price: number }; Returns: string };
  } };
};
const db = supabase as unknown as SupabaseClient<HighlightDatabase>;
const quoteKey = (userId?: string, adId?: string) => ["ad-highlight-quote", userId, adId] as const;

export function useAdHighlightQuote(userId?: string, adId?: string) {
  return useQuery({ queryKey: quoteKey(userId, adId), enabled: !!userId && !!adId, retry: false, refetchInterval: 30_000, queryFn: async () => {
    const { data, error } = await db.rpc("my_ad_highlight_quote", { p_ad: adId! });
    if (error) throw error;
    return data as HighlightQuote;
  } });
}

export function useSubmitAdHighlight(userId?: string) {
  const cache = useQueryClient();
  return useMutation({ mutationFn: async ({ id, cycle, plan, input }: { id: string; cycle: number; plan?: HighlightPlanChoice; input?: AdInput }) => {
    const { data, error } = await db.rpc("submit_my_ad_highlight", {
      p_ad: id, p_cycle: cycle,
      ...(plan ? { p_plan: plan.id, p_version: plan.updated_at } : {}),
      ...(input ? { p_input: { ...input } } : {}),
    });
    if (error) throw error;
    return data as HighlightQuote;
  }, onSuccess: (quote) => {
    cache.setQueryData(quoteKey(userId, quote.ad_id), quote);
    void cache.invalidateQueries({ queryKey: ADS_KEY });
    void cache.invalidateQueries({ queryKey: ["credit-account", userId] });
  } });
}

export function useAdHighlightCreditPackages(enabled: boolean) {
  return useQuery({ queryKey: ["ad-highlight-credit-packages"], enabled, retry: false, queryFn: async () => {
    const { data, error } = await db.rpc("ad_highlight_credit_packages", {});
    if (error) throw error;
    return data ?? [];
  } });
}

export function useRequestAdHighlightCredits(userId?: string) {
  const cache = useQueryClient();
  return useMutation({ mutationFn: async ({ quote, packageId, price }: { quote: HighlightQuote; packageId: string; price: number }) => {
    const { data, error } = await db.rpc("request_ad_highlight_credits", { p_ad: quote.ad_id, p_cycle: quote.cycle, p_package: packageId, p_price: price });
    if (error) throw error;
    if (!data) throw new Error("Não foi possível obter o pedido.");
    return data;
  }, onSuccess: () => { void cache.invalidateQueries({ queryKey: ["credit-account", userId] }); } });
}
