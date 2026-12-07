import { describe, expect, it, vi } from "vitest";
import { campaignMessage, composeLink, listValues, type Campaign } from "./marketingDispatch";
import { routeExists } from "@/routes/config";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

const campaign: Campaign = {
  id: "campaign", segment_id: "segment", name: "Samba & Feira", channel: "email", status: "scheduled",
  message: "Chega mais!", event_url: "https://example.org/evento", media_url: "", qr_url: "",
  scheduled_at: "2027-01-01T20:00:00-03:00", total: 1, sent: 0, skipped: 0, delivered: null,
  read: null, clicked: null, replied: null, unsubscribed: 0,
};
const origin = "https://example.org";
const token = "00000000-0000-4000-8000-000000000001";
const unsubscribe = `${origin}/marketing/descadastro/${token}`;

describe("Marketing: segmentos e mensagens", () => {
  it("ignora valores vazios e repetidos sem alterar a grafia das tags", () => {
    expect(listValues(" Samba, , Música ao vivo, Samba ")).toEqual(["Samba", "Música ao vivo"]);
  });

  it("inclui link do evento e descadastro na prévia, sem campos vazios", () => {
    expect(campaignMessage(campaign, unsubscribe)).toBe(`Chega mais!\n\nEvento: https://example.org/evento\n\nNão quer mais receber pelo canal? ${unsubscribe}`);
    expect(routeExists(new URL(unsubscribe).pathname)).toBe(true);
  });

  it("prepara um e-mail individual e codifica assunto e mensagem", () => {
    const link = new URL(composeLink(campaign, { address: "ana+vip@example.org", token }, origin));
    expect(link.protocol).toBe("mailto:");
    expect(decodeURIComponent(link.pathname)).toBe("ana+vip@example.org");
    expect(link.searchParams.get("subject")).toBe(campaign.name);
    expect(link.searchParams.get("body")).toContain(unsubscribe);
  });

  it("prepara o WhatsApp individual com o mesmo caminho de descadastro", () => {
    const link = new URL(composeLink({ ...campaign, channel: "whatsapp" }, { address: "5521999990000", token }, origin));
    expect(link.origin).toBe("https://wa.me");
    expect(link.pathname).toBe("/5521999990000");
    expect(link.searchParams.get("text")).toContain(unsubscribe);
  });
});
