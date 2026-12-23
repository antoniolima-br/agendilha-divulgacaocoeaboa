import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Auth from "./Auth";

const { signIn } = vi.hoisted(() => ({ signIn: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: null, loading: false, signIn }),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

function openAuth(path = "/auth") {
  return render(<MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/auth" element={<Auth />} />
      <Route path="/cadastro" element={<h1>Criar conta</h1>} />
    </Routes>
  </MemoryRouter>);
}

describe("Entrada de divulgadores e equipe", () => {
  beforeEach(() => {
    signIn.mockReset().mockResolvedValue({ error: null });
  });

  it.each(["maria@example.com", "(21) 98765-4321"])("envia %s e senha sem pedir código", async (identifier) => {
    openAuth();
    fireEvent.change(screen.getByLabelText("E-mail ou WhatsApp"), { target: { value: identifier } });
    fireEvent.change(screen.getByLabelText("Senha", { exact: true }), { target: { value: "abcdef" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar", exact: true }));
    await waitFor(() => expect(signIn).toHaveBeenCalledWith(identifier, "abcdef"));
    expect(screen.queryByText(/código/i)).toBeNull();
    expect(screen.getByRole("link", { name: "Esqueci minha senha" }).getAttribute("href")).toBe("/forgot-password?tab=senha");
  });

  it.each(["Celular ou senha incorretos.", "Serviço de login indisponível no momento. Tente novamente."])("mostra na tela: %s", async (message) => {
    signIn.mockResolvedValueOnce({ error: new Error(message) });
    openAuth();
    fireEvent.change(screen.getByLabelText("E-mail ou WhatsApp"), { target: { value: "(21) 99855-4322" } });
    fireEvent.change(screen.getByLabelText("Senha", { exact: true }), { target: { value: "abcdef" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar", exact: true }));
    expect((await screen.findByRole("alert")).textContent).toBe(message);
    expect(screen.getByRole("button", { name: "Entrar", exact: true })).toBeEnabled();
  });

  it("oferece a criação de uma conta comum na tela de entrada", () => {
    openAuth();
    expect(screen.getByRole("link", { name: "Criar conta" })).toHaveAttribute("href", "/cadastro");
  });

  it("leva links antigos de cadastro para a tela Criar conta", async () => {
    openAuth("/auth?mode=signup&redirect=%2Fenviar-evento");
    expect(await screen.findByRole("heading", { name: "Criar conta" })).toBeInTheDocument();
  });
});
