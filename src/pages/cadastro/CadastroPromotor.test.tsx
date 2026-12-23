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

function openForm(path = "/cadastro/divulgador") {
  const page = () => (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/cadastro" element={<CadastroPromotor />} />
        <Route path="/cadastro/divulgador" element={<CadastroPromotor forDivulgador />} />
        <Route path="/divulgar" element={<CadastroPromotor forDivulgador />} />
        <Route path="/agenda" element={<h1>Agenda</h1>} />
        <Route path="/divulgador/status" element={<h1>Status da divulgação</h1>} />
        <Route path="/enviar-evento" element={<h1>Enviar evento</h1>} />
      </Routes>
    </MemoryRouter>
  );
  const view = render(page());
  return () => view.rerender(page());
}

function fillForm(phone = "21987654321", password = "abcdef", confirmation = password) {
  fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "Maria da Silva" } });
  fireEvent.change(screen.getByLabelText("Celular"), { target: { value: phone } });
  fireEvent.change(screen.getByLabelText("Senha", { exact: true }), { target: { value: password } });
  fireEvent.change(screen.getByLabelText("Confirme a senha"), { target: { value: confirmation } });
}

const submitButton = () => screen.getByRole("button", { name: "Criar Conta", exact: true });

describe("Criação de conta sem código nem aprovação", () => {
  beforeEach(() => {
    auth.user = null;
    register.mockReset().mockResolvedValue({ signedIn: true });
  });

  it("mantém o Canal VIP separado e o link de volta para o login", () => {
    openForm("/divulgar");
    expect(screen.getByRole("link", { name: "Entre no Canal VIP" })).toHaveAttribute("href", "/#canal-vip");
    expect(screen.getByRole("link", { name: "Voltar para o login" })).toHaveAttribute("href", "/auth?redirect=%2Fdivulgador%2Fstatus");
    expect(submitButton()).toBeDisabled();
  });

  it.each([
    ["/cadastro", "Agenda"],
    ["/cadastro/divulgador", "Status da divulgação"],
    ["/cadastro/divulgador?redirect=%2Fenviar-evento", "Enviar evento"],
  ])("cria a conta com celular e entra sem código a partir de %s", async (path, heading) => {
    const updateAuth = openForm(path);
    expect(screen.queryByRole("button", { name: /enviar código/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/código|e-mail/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Celular")).toHaveAccessibleDescription(/não precisa receber um código/i);
    expect(screen.getByLabelText("Senha", { exact: true })).toHaveAccessibleDescription(/pelo menos 6 caracteres/i);
    fillForm("+55 (21) 98765-4321", "582049");
    expect(submitButton()).toBeEnabled();
    fireEvent.click(submitButton());
    expect(await screen.findByRole("status")).toHaveTextContent("Entrando na sua conta");
    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith({ action: "register", name: "Maria da Silva", phone: "21987654321", password: "582049", accepted: true });
    expect(screen.queryByLabelText(/código/i)).not.toBeInTheDocument();
    auth.user = { id: "divulgador" };
    updateAuth();
    expect(await screen.findByRole("heading", { name: heading })).toBeInTheDocument();
  });

  it("oferece login com celular e senha se a sessão não abrir automaticamente", async () => {
    register.mockResolvedValueOnce({ signedIn: false });
    openForm();
    fillForm();
    fireEvent.click(submitButton());
    expect(await screen.findByText(/Não conseguimos entrar automaticamente/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Voltar para o login" })).toHaveAttribute("href", "/auth?redirect=%2Fdivulgador%2Fstatus");
  });

  it.each(["abcdef ", "abcdeF"])("bloqueia o envio quando as senhas diferem (%j)", (confirmation) => {
    openForm();
    fillForm("21987654321", "abcdef", confirmation);
    expect(submitButton()).toBeDisabled();
    fireEvent.submit(submitButton().closest("form")!);
    expect(screen.getByRole("alert")).toHaveTextContent("As senhas não coincidem");
    expect(screen.getByLabelText("Confirme a senha")).toHaveAttribute("aria-invalid", "true");
    expect(register).not.toHaveBeenCalled();
  });

  it("bloqueia o envio até preencher a confirmação", () => {
    openForm();
    fillForm("21987654321", "abcdef", "");
    expect(submitButton()).toBeDisabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("valida o formato do celular sem enviar nada para um número inválido", () => {
    openForm();
    fillForm("2133334444");
    fireEvent.click(submitButton());
    expect(screen.getByRole("alert")).toHaveTextContent("Use o celular com 9 na frente");
    expect(register).not.toHaveBeenCalled();
  });

  it("mantém o mínimo de seis caracteres exigido pela autenticação", () => {
    openForm();
    fillForm("21987654321", "abcde");
    fireEvent.click(submitButton());
    expect(screen.getByRole("alert")).toHaveTextContent("A senha precisa de pelo menos 6 caracteres.");
    expect(register).not.toHaveBeenCalled();
  });
});
