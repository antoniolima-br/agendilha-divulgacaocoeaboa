import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { ROUTES } from "@/routes/config";

export const segmentFields = {
  styles: "Estilos musicais",
  neighborhoods: "Bairros",
  regions: "Regiões",
  cities: "Cidades",
  ages: "Faixas de idade",
  interests: "Interesses",
  frequencies: "Frequência de participação",
  sources: "Origens do cadastro",
  tags: "Tags",
} as const;

export type Criteria = Partial<Record<keyof typeof segmentFields, string[]>>;
export type Segment = { id: string; name: string; criteria: Criteria };
export type Channel = "email" | "whatsapp";
export type Status = "draft" | "review" | "scheduled" | "sent" | "completed";
export const statusLabels: Record<Status, string> = {
  draft: "Rascunho", review: "Aguardando aprovação", scheduled: "Agendado", sent: "Enviado", completed: "Concluído",
};
export const channelLabels: Record<Channel, string> = { email: "E-mail", whatsapp: "WhatsApp" };
export type Metrics = { delivered: boolean | null; read: boolean | null; clicked: boolean | null; replied: boolean | null };
export const metricLabels: Record<keyof Metrics, string> = { delivered: "Entregas", read: "Leituras", clicked: "Cliques", replied: "Respostas" };
export type CampaignInput = {
  name: string; segment_id: string; channel: Channel; message: string;
  media_url: string; event_url: string; qr_url: string; scheduled_at: string;
};
export type Campaign = Omit<CampaignInput, "scheduled_at"> & {
  id: string; scheduled_at: string | null; status: Status; total: number; sent: number; skipped: number;
  delivered: number | null; read: number | null; clicked: number | null; replied: number | null; unsubscribed: number;
};
export type Contact = {
  id: string; name: string | null; email: string; neighborhood: string | null; source: string | null;
  styles: string[]; age: string | null; frequency: string | null; tags: string[]; email_ok: boolean; whatsapp_ok: boolean;
};
export type Recipient = Metrics & {
  id: string; name: string | null; state: "pending" | "claimed" | "sent" | "skipped"; unsubscribed: boolean;
};
export type Claim = { address: string; token: string };
export type HistoryEntry = { id: number; action: string; created_at: string };
export type Workspace = { segments: Segment[]; campaigns: Campaign[]; total: number };

// These RPCs are deployed in Lovable Cloud before its generated types are refreshed.
const marketing = supabase as unknown as {
  rpc(name: "marketing_dispatch" | "marketing_unsubscribe" | "marketing_dispatch_allowed", args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

export function useMarketingAccess(accountId?: string) {
  return useQuery({
    queryKey: ["marketing-access", accountId], enabled: !!accountId, staleTime: 60_000, retry: false,
    queryFn: async () => {
      const { data, error } = await marketing.rpc("marketing_dispatch_allowed");
      if (error) throw new Error(error.message);
      return data === true;
    },
  });
}

export async function marketingRpc<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await marketing.rpc("marketing_dispatch", { p_action: action, p_data: payload });
  if (error) throw new Error(error.message);
  return data as T;
}
export async function unsubscribeMarketing(token: string) {
  const { data, error } = await marketing.rpc("marketing_unsubscribe", { p_token: token });
  if (error || data !== true) throw new Error("Não foi possível confirmar o descadastro. Confira o link e tente novamente.");
}

export function listValues(value: string) {
  return [...new Set(value.split(",").map(item => item.trim()).filter(Boolean))];
}

export function campaignMessage(campaign: Omit<CampaignInput, "scheduled_at">, unsubscribe: string) {
  return [campaign.message.trim(), campaign.event_url && `Evento: ${campaign.event_url}`,
    campaign.qr_url && `QR Code: ${campaign.qr_url}`, campaign.media_url && `Mídia: ${campaign.media_url}`,
    `Não quer mais receber pelo canal? ${unsubscribe}`].filter(Boolean).join("\n\n");
}

export function composeLink(campaign: Campaign, claim: Claim, origin: string) {
  const token = encodeURIComponent(claim.token);
  const path = ROUTES.MARKETING_UNSUBSCRIBE.replace(":token", token);
  const body = encodeURIComponent(campaignMessage(campaign, new URL(path, origin).href));
  if (campaign.channel === "whatsapp") return `https://wa.me/${claim.address}?text=${body}`;
  const address = encodeURIComponent(claim.address).replace(/%40/g, "@");
  return `mailto:${address}?subject=${encodeURIComponent(campaign.name)}&body=${body}`;
}
