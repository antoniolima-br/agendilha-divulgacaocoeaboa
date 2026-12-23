import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import PublicProfile from "@/pages/divulgador/PublicProfile";

const mocks = vi.hoisted(() => ({
  user: null as { id: string } | null,
  from: vi.fn(),
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: mocks.user, loading: false }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: mocks.from } }));
vi.mock("@/components/layout/AppShell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => children }));

afterEach(() => {
  cleanup();
  mocks.from.mockReset();
  mocks.user = null;
});

function openProfile(target: string) {
  render(createElement(QueryClientProvider, { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
    createElement(MemoryRouter, { initialEntries: [`/divulgador/${target}`] },
      createElement(Routes, null,
        createElement(Route, { path: "/divulgador/:userId", element: createElement(PublicProfile) }),
        createElement(Route, { path: "/auth", element: createElement("h1", null, "Entrar") }),
      ),
    ),
  ));
}

describe("Acesso direto ao perfil do divulgador", () => {
  it("pede login sem consultar dados do perfil", async () => {
    openProfile("outro");
    expect(await screen.findByRole("heading", { name: "Entrar" })).toBeTruthy();
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("nega o acesso a outra conta antes de consultar o banco", () => {
    mocks.user = { id: "titular" };
    openProfile("outro");
    expect(screen.getByRole("heading", { name: "Acesso negado" })).toBeTruthy();
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("consulta o próprio perfil e lista apenas eventos da conta autenticada", async () => {
    mocks.user = { id: "titular" };
    const profileEq = vi.fn().mockReturnValue({ single: async () => ({ data: { company_name: "Meu projeto" }, error: null }) });
    const eventsEq = vi.fn().mockReturnValue({ eq: () => ({ order: async () => ({ data: [], error: null }) }) });
    mocks.from.mockImplementation((table: string) => ({ select: () => ({ eq: table === "profiles" ? profileEq : eventsEq }) }));
    openProfile("titular");
    expect(await screen.findByRole("heading", { name: "Meu projeto" })).toBeTruthy();
    expect(profileEq).toHaveBeenCalledWith("user_id", "titular");
    expect(eventsEq).toHaveBeenCalledWith("user_id", "titular");
  });
});
