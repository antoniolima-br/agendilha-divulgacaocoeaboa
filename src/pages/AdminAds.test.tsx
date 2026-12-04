import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAdModerationAccess, useAllAds } from "@/data/useAds";
import { ROUTES } from "@/routes/config";
import AdminAds from "./AdminAds";

vi.mock("@/data/useAds", () => ({
  useAdModerationAccess: vi.fn(),
  useAllAds: vi.fn(),
  useAdModerationHistory: vi.fn(),
  useModerateAd: vi.fn(),
}));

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

  it("carrega a fila quando o servidor autoriza", () => {
    vi.mocked(useAdModerationAccess).mockReturnValue({ data: true, isPending: false });
    vi.mocked(useAllAds).mockReturnValue(emptyQueue);
    openDirectLink();
    expect(useAllAds).toHaveBeenCalledWith(true);
    expect(screen.getByRole("heading", { name: "Anúncios (Gestão)" })).toBeTruthy();
  });
});
