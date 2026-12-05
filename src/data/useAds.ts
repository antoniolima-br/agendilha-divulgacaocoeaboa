import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { useAuth } from "@/contexts/AuthContext";

export type AdStatus = "pendente" | "ajustes" | "aprovado" | "publicado" | "recusado";
export type AdType = "gratuito" | "destaque";
export type AdModerationAction = "aprovar" | "publicar" | "recusar" | "pedir_ajustes" | "observar" | "ativar_destaque" | "remover_destaque";

type HistoryEntry = {
  id: string;
  ad_id: string;
  actor_id: string;
  created_at: string;
  action: AdModerationAction;
  observations: string | null;
  previous_status: AdStatus;
  decision: AdStatus;
};

type PublicSchema = Database["public"];
type CurrentAds = PublicSchema["Tables"]["ads"];
type AdDatabase = Omit<Database, "public"> & {
  public: Omit<PublicSchema, "Tables" | "Functions"> & {
    Tables: Omit<PublicSchema["Tables"], "ads"> & {
      ads: {
        Row: CurrentAds["Row"] & { adjustment_request: string | null; event_date: string | null; ad_type: AdType };
        Insert: CurrentAds["Insert"] & { event_date?: string | null; ad_type?: AdType };
        Update: CurrentAds["Update"] & { event_date?: string | null; ad_type?: AdType };
        Relationships: CurrentAds["Relationships"];
      };
      ad_moderation_history: { Row: HistoryEntry; Insert: never; Update: never; Relationships: [] };
    };
    Functions: PublicSchema["Functions"] & {
      can_moderate_ads: { Args: Record<never, never>; Returns: boolean };
      list_ads_for_moderation: { Args: Record<never, never>; Returns: ModerationAd[] };
      resubmit_my_ad: {
        Args: { p_ad: string; p_patch: Partial<AdInput>; p_free: boolean; p_submit: boolean };
        Returns: unknown;
      };
      moderate_ad: {
        Args: { p_ad_id: string; p_action: AdModerationAction; p_observations?: string; p_plan_id?: string };
        Returns: undefined;
      };
    };
  };
};
const db = supabase as unknown as SupabaseClient<AdDatabase>;

export interface Ad {
  id: string;
  user_id: string;
  title: string;
  description: string;
  category: string;
  price_cents: number | null;
  contact_whatsapp: string;
  city: string | null;
  neighborhood: string | null;
  photos: string[];
  status: AdStatus;
  workflow_stage?: string;
  review_cycle?: number;
  is_highlight: boolean;
  highlight_plan_id: string | null;
  highlight_until: string | null;
  event_date: string | null;
  ad_type: AdType;
  views_count: number;
  created_at: string;
}

export interface ModerationAd extends Ad {
  curation_note: string | null;
  rejection_reason: string | null;
  adjustment_request: string | null;
}

export const AD_CATEGORIES = ["Produtos", "Serviços", "Espaço para eventos", "Equipamentos", "Alimentos e bebidas", "Artesanato", "Vagas e freelas", "Outros"] as const;
const AD_COLUMNS = "id, user_id, title, description, category, price_cents, contact_whatsapp, city, neighborhood, photos, status, is_highlight, highlight_plan_id, highlight_until, event_date, ad_type, views_count, created_at, workflow_stage, review_cycle";
export const AD_WAITING_BALANCE = "aguardando_saldo";
export const ADS_KEY = ["ads"] as const;

export function usePublishedAds() {
  return useQuery({
    queryKey: [...ADS_KEY, "publicados"],
    queryFn: async () => {
      const { data, error } = await db.from("ads").select(AD_COLUMNS).eq("status", "publicado").order("is_highlight", { ascending: false }).order("created_at", { ascending: false });
      if (error) throw error;
      return normalize(data);
    },
    staleTime: 60_000,
  });
}

export function useFreeAds() {
  return useQuery({
    queryKey: [...ADS_KEY, "gratuitos"],
    queryFn: async () => {
      const { data, error } = await db.from("ads").select(AD_COLUMNS).eq("status", "publicado").eq("is_highlight", false)
        .or(`event_date.is.null,event_date.gte.${new Date().toISOString()}`).order("event_date", { ascending: true, nullsFirst: false }).order("created_at", { ascending: false });
      if (error) throw error;
      return normalize(data);
    },
    staleTime: 60_000,
  });
}

export function useMyAds(userId: string | undefined) {
  return useQuery({
    queryKey: [...ADS_KEY, "meus", userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data, error } = await db.from("ads").select(AD_COLUMNS).eq("user_id", userId!).order("created_at", { ascending: false });
      if (error) throw error;
      return normalize(data);
    },
  });
}

export function useAdModerationAccess() {
  const { user, loading } = useAuth();
  const query = useQuery({
    queryKey: ["ad-moderation-access", user?.id],
    enabled: !!user?.id && !loading,
    retry: false,
    queryFn: async () => {
      const { data, error } = await db.rpc("can_moderate_ads");
      if (error) throw error;
      return data === true;
    },
  });
  return { data: !loading && !!user?.id && !query.isError && query.data === true, isPending: loading || (!!user?.id && query.isPending) };
}

export function useAllAds(enabled: boolean) {
  const { user } = useAuth();
  return useQuery({
    queryKey: [...ADS_KEY, "todos", user?.id],
    enabled: enabled && !!user?.id,
    queryFn: async () => {
      const { data, error } = await db.rpc("list_ads_for_moderation");
      if (error) throw error;
      return (data ?? []).map((ad) => ({ ...ad, photos: ad.photos ?? [], ad_type: ad.ad_type ?? "gratuito" }));
    },
  });
}

export function useAd(id: string | undefined) {
  const { user, loading } = useAuth();
  return useQuery({
    queryKey: [...ADS_KEY, "detalhe", id, user?.id],
    enabled: !!id && !loading,
    queryFn: async () => {
      const { data, error } = await db.from("ads").select(AD_COLUMNS).eq("id", id!).maybeSingle();
      if (error) throw error;
      return data ? normalize([data])[0] : null;
    },
  });
}

export interface AdInput {
  title: string;
  description: string;
  category: string;
  price_cents: number | null;
  contact_whatsapp: string;
  city: string | null;
  neighborhood: string | null;
  photos: string[];
  event_date: string | null;
  ad_type?: AdType;
}

export function useCreateAd() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, input }: { userId: string; input: AdInput }) => {
      const { data, error } = await db.from("ads").insert({ ...input, user_id: userId }).select(AD_COLUMNS).single();
      if (error) throw error;
      return normalize([data])[0];
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ADS_KEY }),
  });
}

export function useUpdateAd() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, input, resubmit }: { id: string; input: Partial<AdInput>; resubmit: boolean }) => {
      if (resubmit) {
        const { error } = await db.rpc("resubmit_my_ad", { p_ad: id, p_patch: input, p_free: false, p_submit: true });
        if (error) throw error;
        return;
      }
      const { data, error } = await db.from("ads").update(input).eq("id", id).eq("status", "pendente").select("id").maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("Você não pode editar esse anúncio.");
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ADS_KEY }),
  });
}

export function useModerateAd() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, action, notes, planId }: { id: string; action: AdModerationAction; notes?: string; planId?: string }) => {
      const { error } = await db.rpc("moderate_ad", { p_ad_id: id, p_action: action, p_observations: notes, p_plan_id: planId });
      if (error) throw error;
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ADS_KEY }),
  });
}

export function useAdModerationHistory(id: string, enabled: boolean) {
  const { user } = useAuth();
  return useQuery({
    queryKey: [...ADS_KEY, "histórico", id, user?.id],
    enabled: enabled && !!user?.id,
    queryFn: async () => {
      const { data, error } = await db.from("ad_moderation_history").select("*").eq("ad_id", id).order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useDeleteAd() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await db.from("ads").delete().eq("id", id).select("id").maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("Você não pode remover esse anúncio.");
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ADS_KEY }),
  });
}

function normalize(rows: unknown): Ad[] {
  return ((rows ?? []) as Ad[]).map((r) => ({ ...r, photos: r.photos ?? [], ad_type: r.ad_type ?? "gratuito" }));
}
