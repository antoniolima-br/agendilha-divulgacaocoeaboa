import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import ContaCorrente from "./ContaCorrente";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "conta-teste" } }) }));
vi.mock("@/data/useAppSettings", () => ({
  useAppSettings: () => ({ data: undefined }),
  SETTING_KEYS: { teamWhatsapp: "team_whatsapp" },
  settingOr: () => "(21) 99999-1234",
}));

const createdAt = "2026-12-04T20:00:00Z";
const order = { id: "pedido-teste", user_id: "conta-teste", package_name: "Pacote teste", amount_cents: 12345, created_at: createdAt };
const packageFixture = { id: "pacote-teste", name: order.package_name, price_cents: order.amount_cents, credit_cents: order.amount_cents, bonus_cents: 1235, bonus_days: 30 };
const baseSnapshot = {
  purchased_balance_cents: 0,
  bonus_balance_cents: 0,
  bonus_lots: [],
  pending: [],
  entries: [],
  has_more: false,
};
const entry = {
  occurred_at: createdAt, amount_cents: 12345, credit_cents: 0, bonus_cents: 0,
  before_cents: 0, after_cents: 0, reference_type: "pedido", reference_id: order.id,
};

function showAccount(finance = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter><ContaCorrente finance={finance} /></MemoryRouter></QueryClientProvider>);
}

afterEach(() => { cleanup(); rpc.mockReset(); });

describe("Conta Corrente", () => {
  it("mostra os valores do catálogo retornados pelo servidor sem criar pedidos", async () => {
    rpc.mockImplementation(async (name) => ({ data: name === "ad_highlight_credit_packages" ? [packageFixture] : baseSnapshot, error: null }));
    showAccount();
    expect(await screen.findByText(/Pague R\$\s*123,45 e receba R\$\s*123,45 em Créditos \+ R\$\s*12,35 em Bônus por 30 dias após a conciliação\./)).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledWith("ad_highlight_credit_packages", {});
    expect(rpc.mock.calls.some(([name]) => name === "request_credit_package")).toBe(false);
  });

  it("mantém a mensagem quando o catálogo não tem pacotes ativos", async () => {
    rpc.mockImplementation(async (name) => ({ data: name === "ad_highlight_credit_packages" ? [] : baseSnapshot, error: null }));
    showAccount();
    expect(await screen.findByText("Nenhum pacote disponível no momento.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Selecionar pacote" })).not.toBeInTheDocument();
  });

  it("cria pedido manual por função de servidor e mostra o pedido sem aumentar os saldos", async () => {
    let requested = false;
    rpc.mockImplementation(async (name) => {
      if (name === "ad_highlight_credit_packages") return { data: [packageFixture], error: null };
      if (name === "request_credit_package") {
        requested = true;
        return { data: order.id, error: null };
      }
      return { data: requested ? { ...baseSnapshot, pending: [order], entries: [{ ...entry, id: "linha-pendente", kind: "pending", origin: "manual", description: "Aguardando conciliação" }] } : baseSnapshot, error: null };
    });
    showAccount();
    fireEvent.click(await screen.findByRole("button", { name: "Selecionar pacote" }));
    fireEvent.click(screen.getByRole("button", { name: "Criar pedido" }));
    expect(await screen.findByText("Aguardando conciliação")).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledWith("request_credit_package", { p_package: "pacote-teste" });
    expect(rpc).toHaveBeenCalledWith("my_credit_account", { p_offset: 0 });
    expect(screen.getByRole("link", { name: /suporte no WhatsApp/ }).getAttribute("href")).toContain("https://wa.me/");
    for (const label of ["Créditos disponíveis", "Bônus disponíveis"]) {
      expect(within(screen.getByRole("heading", { name: label }).parentElement!).getByText(/R\$\s*0,00/)).toBeInTheDocument();
    }
    expect(within(screen.getByRole("row", { name: /Pedido pendente/ })).getAllByText(/R\$\s*0,00/)).toHaveLength(2);
  });

  it("exibe Crédito e Bônus da compra separadamente, com referência e vencimento", async () => {
    rpc.mockImplementation(async (name) => ({ data: name === "ad_highlight_credit_packages" ? [packageFixture] : {
      ...baseSnapshot, purchased_balance_cents: 12345, bonus_balance_cents: 1235,
      bonus_lots: [{ id: "lote-teste", expires_at: "2027-01-03T20:00:00Z", remaining_cents: 1235 }],
      entries: [
        { ...entry, id: "bonus", kind: "bonus", origin: "promocional", description: "Bônus da compra de Créditos", amount_cents: 1235, bonus_cents: 1235, before_cents: 12345, after_cents: 13580 },
        { ...entry, id: "compra", kind: "purchase", origin: "manual", description: "Compra de Créditos", credit_cents: 12345, after_cents: 12345 },
      ],
    }, error: null }));
    showAccount();
    expect(await screen.findByRole("row", { name: /Compra realizada.*123,45.*Pagamento manual/ })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: /Bônus recebido.*12,35.*Bônus da compra.*123,45.*135,80.*pedido-teste/ })).toBeInTheDocument();
    expect(document.querySelector('time[datetime="2027-01-03T20:00:00Z"]')).toBeInTheDocument();
    expect(screen.queryByRole("row", { name: /Pedido pendente/ })).not.toBeInTheDocument();
  });

  it("consulta a próxima página do extrato sem enviar um identificador de titular", async () => {
    rpc.mockImplementation(async (name, args) => ({ data: name === "ad_highlight_credit_packages" ? [packageFixture] : args.p_offset === 0 ? {
      ...baseSnapshot, has_more: true, entries: [
        { ...entry, id: "debito", kind: "spend", description: "Uso de saldo para destaque", origin: "carteira", amount_cents: -1000, credit_cents: 200, bonus_cents: 800, before_cents: 1500, after_cents: 500, reference_type: "evento", reference_id: "evento-teste" },
        { ...entry, id: "estorno", kind: "refund", description: "Devolução de saldo de destaque", origin: "carteira", amount_cents: 500, credit_cents: 500, after_cents: 500, reference_type: "anuncio", reference_id: "anuncio-teste" },
      ],
    } : {
      ...baseSnapshot, entries: [{ ...entry, id: "vencimento", kind: "bonus_expired", description: "Saldo não utilizado até o vencimento", origin: "carteira", amount_cents: -500, bonus_cents: 500, before_cents: 500, after_cents: 0 }],
    }, error: null }));
    showAccount();
    expect(await screen.findByRole("row", { name: /Débito por destaque.*Créditos.*2,00.*Bônus.*8,00.*Evento evento-teste/ })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: /Estorno.*Anúncio anuncio-teste/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Próxima" }));
    expect(await screen.findByRole("row", { name: /Vencimento de Bônus.*5,00.*0,00.*Pedido pedido-teste/ })).toBeInTheDocument();
    expect(rpc.mock.calls.filter(([name]) => name === "my_credit_account")).toEqual([["my_credit_account", { p_offset: 0 }], ["my_credit_account", { p_offset: 50 }]]);
    expect(screen.getByRole("button", { name: "Próxima" })).toBeDisabled();
  });

  it("não busca os pedidos de terceiros quando o servidor nega acesso ao Financeiro", async () => {
    rpc.mockResolvedValue({ data: false, error: null });
    showAccount(true);
    expect(await screen.findByRole("alert")).toHaveTextContent("Esta área é restrita");
    expect(rpc.mock.calls).toEqual([["can_write_finance", { p_user: "conta-teste" }]]);
    expect(screen.queryByRole("button", { name: "Confirmar baixa" })).not.toBeInTheDocument();
  });

  it("remove o pedido da fila após a baixa e informa que o saldo foi liberado", async () => {
    let paid = false;
    rpc.mockImplementation(async (name) => {
      if (name === "can_write_finance") return { data: true, error: null };
      if (name === "finance_pending_credit_orders") return { data: paid ? [] : [order], error: null };
      paid = true;
      return { data: { success: true }, error: null };
    });
    showAccount(true);
    fireEvent.click(await screen.findByRole("button", { name: "Revisar baixa" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirmar baixa" }));
    expect(await screen.findByText("Nenhum pedido pendente.")).toBeInTheDocument();
    expect(await screen.findByText(/Os Créditos e o Bônus foram liberados/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Revisar baixa" })).not.toBeInTheDocument();
  });

  it("solicita baixa só após confirmação e informa quando o pedido já estava conciliado", async () => {
    rpc.mockImplementation(async (name) => ({ data: name === "can_write_finance" ? true : name === "finance_pending_credit_orders" ? [order] : { success: true, already_settled: true }, error: null }));
    showAccount(true);
    fireEvent.click(await screen.findByRole("button", { name: "Revisar baixa" }));
    expect(rpc.mock.calls.some(([name]) => name === "finance_settle_credit_package")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Confirmar baixa" }));
    expect(await screen.findByText(/Nenhum saldo foi duplicado/)).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledWith("finance_settle_credit_package", { p_order: order.id, p_receipt: "" });
  });
});
