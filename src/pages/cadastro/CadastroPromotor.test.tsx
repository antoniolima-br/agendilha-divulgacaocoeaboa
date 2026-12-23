import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CadastroPromotor from "./CadastroPromotor";

const { register, auth } = vi.hoisted(() => ({
  register: vi.fn(),
  auth: { user: null as { id: string } | null },
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("@/lib/divulgadorAuth", () => ({ callDivulgadorAuth: register }));

function fillForm(path = "/cadastro/divulgador") {
  const page = () => (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/cadastro/divulgador" element={<CadastroPromotor />} />
        <Route path="/divulgar" element={<CadastroPromotor />} />
        <Route path="/divulgador/status" element={<h1>Status da divulgação</h1>} />
        <Route path="/enviar-evento" element={<h1>Enviar evento</h1>} />
      </Routes>
    </MemoryRouter>
  );
  const view = render(page());
  fireEvent.change(screen.getByLabelText("Seu nome"), { target: { value: "Maria da Silva" } });
  fireEvent.change(screen.getByLabelText("WhatsApp com DDD"), { target: { value: "21987654321" } });
  fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "maria@example.com" } });
  fireEvent.change(screen.getByLabelText("Tipo de divulgador"), { target: { value: "artista" } });
  fireEvent.change(screen.getByLabelText("Nome do negócio ou projeto"), { target: { value: "Projeto da Maria" } });
  fireEvent.change(screen.getByLabelText("Crie uma senha"), { target: { value: "abcdef" } });
  fireEvent.change(screen.getByLabelText("Confirme sua senha"), { target: { value: "abcdef" } });
  fireEvent.click(screen.getByRole("checkbox"));
  return () => view.rerender(page());
}

function submit() {
  fireEvent.submit(screen.getByRole("button", { name: "Criar conta e entrar" }).closest("form")!);
}

describe("Cadastro de divulgador", () => {
  beforeEach(() => {
    auth.user = null;
    register.mockReset().mockResolvedValue({ signedIn: true });
  });

  it("explica em /divulgar que o Canal VIP não exige conta", () => {
    fillForm("/divulgar");
    expect(screen.getByText("A conta é só para quem quer divulgar.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Entre no Canal VIP" }).getAttribute("href")).toBe("/#canal-vip");
    expect(screen.getByText(/só com seu WhatsApp, sem criar conta/)).toBeTruthy();
  });

  it.each([
    ["/cadastro/divulgador", "Status da divulgação"],
    ["/cadastro/divulgador?redirect=%2Fenviar-evento", "Enviar evento"],
  ])("aceita senha de seis letras e entra automaticamente a partir de %s", async (path, heading) => {
    const updateAuth = fillForm(path);
    expect(screen.getByText("Use uma senha fácil de lembrar. Mínimo de 6 caracteres.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Bairro"), { target: { value: "Ilha do Governador" } });
    submit();
    expect((await screen.findByRole("status")).textContent).toContain("Entrando na sua conta");
    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith({ action: "register", name: "Maria da Silva", email: "maria@example.com", phone: "21987654321", kind: "artista", project: "Projeto da Maria", city: "", neighborhood: "Ilha do Governador", password: "abcdef", accepted: true });
    expect(screen.queryByLabelText("Senha cadastrada")).toBeNull();
    expect(screen.queryByText(/código/i)).toBeNull();
    expect(screen.queryByText(/(?:verifique|confirme) seu e-mail/i)).toBeNull();
    auth.user = { id: "divulgador" };
    updateAuth();
    expect(await screen.findByRole("heading", { name: heading })).toBeTruthy();
  });

  it("oferece login com senha se não conseguir abrir a sessão automaticamente", async () => {
    register.mockResolvedValueOnce({ signedIn: false });
    fillForm();
    fireEvent.change(screen.getByLabelText("Cidade"), { target: { value: "Rio de Janeiro" } });
    submit();
    expect(await screen.findByText(/Não conseguimos entrar automaticamente/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Entrar" }).getAttribute("href")).toBe("/auth?redirect=%2Fdivulgador%2Fstatus");
    expect(screen.queryByLabelText("Senha cadastrada")).toBeNull();
  });

  it.each(["abcdef ", "abcdeF", ""])("bloqueia o envio quando a confirmação é %j", (confirmation) => {
    fillForm();
    fireEvent.change(screen.getByLabelText("Cidade"), { target: { value: "Rio de Janeiro" } });
    const field = screen.getByLabelText("Confirme sua senha");
    fireEvent.change(field, { target: { value: confirmation } });
    submit();
    expect(screen.getByRole("alert").textContent).toBe("As senhas não coincidem");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(register).not.toHaveBeenCalled();
  });

  it("rejeita uma senha com menos de seis caracteres antes de enviar", () => {
    fillForm();
    fireEvent.change(screen.getByLabelText("Cidade"), { target: { value: "Rio de Janeiro" } });
    fireEvent.change(screen.getByLabelText("Crie uma senha"), { target: { value: "abcde" } });
    fireEvent.change(screen.getByLabelText("Confirme sua senha"), { target: { value: "abcde" } });
    submit();
    expect(screen.getByRole("alert").textContent).toBe("A senha precisa de pelo menos 6 caracteres.");
    expect(register).not.toHaveBeenCalled();
  });

  it("pede cidade ou bairro antes de chamar o servidor", () => {
    register.mockClear();
    fillForm();
    submit();
    expect(screen.getByRole("alert").textContent).toBe("Informe sua cidade ou seu bairro.");
    expect(register).not.toHaveBeenCalled();
  });
});
