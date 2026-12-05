import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ModalSaldoAnuncio, RetomarDestaqueAnuncio } from "./SaldoDestaqueAnuncio";
import type { HighlightQuote } from "@/data/useAdHighlightBalance";

const quote: HighlightQuote = {
  ad_id: "anuncio-1", outcome: "waiting", plan_id: "plano-1", plan_name: "Destaque semanal",
  plan_version: "2026-01-01T00:00:00Z", cycle: 0, cost_cents: 5000, credit_cents: 1000,
  bonus_cents: 500, missing_cents: 3500,
};
const mocks = vi.hoisted(() => ({
  buy: vi.fn(), submit: vi.fn(), refetch: vi.fn(), useQuote: vi.fn(), usePackages: vi.fn(), orderId: undefined as string | undefined,
}));
vi.mock("@/data/useAdPlans", () => ({
  useAdPlans: () => ({ data: [{ id: "plano-2", name: "Novo plano", price_cents: 6000, updated_at: "2026-01-02T00:00:00Z", duration_days: 7 }], refetch: mocks.refetch }),
  formatDurationDays: () => "7 dias",
}));
vi.mock("@/data/useAdHighlightBalance", () => ({
  useAdHighlightQuote: mocks.useQuote,
  useSubmitAdHighlight: () => ({ mutateAsync: mocks.submit }),
  useRequestAdHighlightCredits: () => ({ mutateAsync: mocks.buy, data: mocks.orderId }),
  useAdHighlightCreditPackages: mocks.usePackages,
}));

function modal(onBack = vi.fn()) {
  return <MemoryRouter><ModalSaldoAnuncio quote={quote} userId="titular" onBack={onBack} onClose={vi.fn()} /></MemoryRouter>;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.useQuote.mockReturnValue({ data: quote, refetch: mocks.refetch });
  mocks.usePackages.mockReturnValue({ data: [{ id: "pacote-1", name: "Pacote básico", price_cents: 4000, credit_cents: 4000, bonus_cents: 400, bonus_days: 30 }], refetch: mocks.refetch });
  mocks.orderId = undefined;
});

describe("destaque de anúncio sem saldo", () => {
  it("mantém a mensagem quando não há pacotes ativos", () => {
    mocks.usePackages.mockReturnValue({ data: [], refetch: mocks.refetch });
    render(modal());
    expect(screen.getByText("Nenhum pacote disponível no momento.")).toBeVisible();
    expect(mocks.buy).not.toHaveBeenCalled();
  });
  it("mostra os valores e trava dois cliques ao criar o mesmo pedido", async () => {
    let complete!: (id: string) => void;
    mocks.buy.mockReturnValue(new Promise<string>(resolve => { complete = resolve; }));
    render(modal());
    expect(screen.getByText("Destaque semanal")).toBeVisible();
    expect(screen.getByText("Valor faltante")).toBeVisible();
    expect(screen.getByText(/Pague R\$\s*40,00 e receba R\$\s*40,00 em Créditos \+ R\$\s*4,00 em Bônus por 30 dias após a conciliação\./)).toBeVisible();
    expect(mocks.buy).not.toHaveBeenCalled();
    const buy = screen.getByRole("button", { name: /comprar R\$\s*40,00 em créditos/i });
    fireEvent.click(buy);
    fireEvent.click(buy);
    expect(mocks.buy).toHaveBeenCalledTimes(1);
    expect(mocks.buy).toHaveBeenCalledWith({ quote, packageId: "pacote-1", price: 4000 });
    await act(async () => { complete("pedido-1"); });
  });

  it("leva o titular ao pedido sem enviar o anúncio", () => {
    mocks.orderId = "pedido-1";
    const back = vi.fn();
    render(modal(back));
    expect(screen.getByText("Pedido criado. Seu saldo será atualizado após a conciliação do pagamento.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Acompanhar pedido" })).toHaveAttribute("href", "/promotor/conta-corrente#pedido-pedido-1");
    fireEvent.click(screen.getByRole("button", { name: "Voltar ao meu anúncio" }));
    expect(back).toHaveBeenCalledOnce();
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it("só retoma com o novo plano depois da confirmação explícita", async () => {
    const changed = { ...quote, outcome: "confirm_plan" };
    mocks.useQuote.mockReturnValue({ data: changed, refetch: mocks.refetch });
    mocks.submit.mockResolvedValueOnce(changed).mockResolvedValueOnce({ ...quote, outcome: "submitted" });
    render(<MemoryRouter><RetomarDestaqueAnuncio adId={quote.ad_id} userId="titular" /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Tentar enviar novamente" }));
    const plan = await screen.findByLabelText("Plano de destaque");
    expect(mocks.submit).toHaveBeenCalledWith({ id: quote.ad_id, cycle: quote.cycle, plan: undefined });
    fireEvent.change(plan, { target: { value: "plano-2" } });
    expect(mocks.submit).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Confirmar plano e tentar enviar" }));
    await waitFor(() => expect(mocks.submit).toHaveBeenLastCalledWith({
      id: quote.ad_id, cycle: quote.cycle, plan: expect.objectContaining({ id: "plano-2", updated_at: "2026-01-02T00:00:00Z" }),
    }));
  });
});
