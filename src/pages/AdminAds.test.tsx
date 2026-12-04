import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAdModerationAccess, useAdModerationHistory, useAllAds, useModerateAd } from "@/data/useAds";
import { ROUTES } from "@/routes/config";
import AdminAds from "./AdminAds";

vi.mock("@/data/useAds", () => ({
  useAdModerationAccess: vi.fn(),
  useAllAds: vi.fn(),
  useAdModerationHistory: vi.fn(),
  useModerateAd: vi.fn(),
}));
vi.mock("@/data/useAdPlans", () => ({ useAdPlans: () => ({ data: [] }), formatPriceBRL: vi.fn() }));
vi.mock("@/components/anuncios/AdCard", () => ({ AdCard: () => null }));

function openDirectLink() {
  return render(
    <MemoryRouter initialEntries={[ROUTES.ADMIN_ANUNCIOS]}>
      <Routes>
        <Route path={ROUTES.ADMIN_ANUNCIOS} element={<AdminAds />} />
        <Route path={ROUTES.ANUNCIOS} element={<h1>Vitrine de anúncios</h1>} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const emptyQueue = { data: [], isLoading: false, isError: false } as ReturnType<typeof useAllAds>;

describe("acesso direto à gestão de anúncios", () => {
  it("não carrega a fila antes da resposta do servidor", () => {
    vi.mocked(useAdModerationAccess).mockReturnValue({ data: false, isPending: true });
    vi.mocked(useAllAds).mockReturnValue(emptyQueue);
    openDirectLink();
    expect(useAllAds).toHaveBeenCalledWith(false);
    expect(screen.queryByRole("heading", { name: "Anúncios (Gestão)" })).toBeNull();
  });

  it("redireciona para a vitrine quando o servidor não autoriza", () => {
    vi.mocked(useAdModerationAccess).mockReturnValue({ data: false, isPending: false });
    vi.mocked(useAllAds).mockReturnValue(emptyQueue);
    openDirectLink();
    expect(useAllAds).toHaveBeenCalledWith(false);
    expect(screen.getByRole("heading", { name: "Vitrine de anúncios" })).toBeTruthy();
  });

  it("exibe a nota somente na gestão autorizada pelo servidor", () => {
    vi.mocked(useAdModerationAccess).mockReturnValue({ data: true, isPending: false });
    vi.mocked(useModerateAd).mockReturnValue({ isPending: false } as ReturnType<typeof useModerateAd>);
    vi.mocked(useAdModerationHistory).mockReturnValue({ isLoading: false, isError: false } as ReturnType<typeof useAdModerationHistory>);
    vi.mocked(useAllAds).mockReturnValue({ ...emptyQueue, data: [{
      id: "anuncio", user_id: "autor", title: "Anúncio de teste", description: "Descrição", category: "Outros",
      price_cents: null, contact_whatsapp: "", city: null, neighborhood: null, photos: [], status: "pendente",
      is_highlight: false, highlight_plan_id: null, highlight_until: null, event_date: null, ad_type: "gratuito",
      views_count: 0, created_at: "2026-01-01T00:00:00Z", curation_note: "Texto interno de teste",
      rejection_reason: null, adjustment_request: null,
    }] });
    const view = openDirectLink();
    expect(useAllAds).toHaveBeenCalledWith(true);
    expect(screen.getByText("Nota de curadoria (interna): Texto interno de teste")).toBeTruthy();

    view.unmount();
    // Even with the old queue still in the query cache, the access check wins.
    vi.mocked(useAdModerationAccess).mockReturnValue({ data: false, isPending: false });
    openDirectLink();
    expect(useAllAds).toHaveBeenLastCalledWith(false);
    expect(screen.queryByText(/Texto interno de teste/)).toBeNull();
  });
});
