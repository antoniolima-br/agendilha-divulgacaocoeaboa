import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import CadastroPromotor from "./CadastroPromotor";

const { register } = vi.hoisted(() => ({ register: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/lib/divulgadorAuth", () => ({ callDivulgadorAuth: register }));

function fillForm() {
  render(<MemoryRouter><CadastroPromotor /></MemoryRouter>);
  fireEvent.change(screen.getByLabelText("Seu nome"), { target: { value: "Maria da Silva" } });
  fireEvent.change(screen.getByLabelText("WhatsApp com DDD"), { target: { value: "21987654321" } });
  fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "maria@example.com" } });
  fireEvent.change(screen.getByLabelText("Tipo de divulgador"), { target: { value: "artista" } });
  fireEvent.change(screen.getByLabelText("Nome do negócio ou projeto"), { target: { value: "Projeto da Maria" } });
  fireEvent.change(screen.getByLabelText("Crie uma senha"), { target: { value: "abcdef" } });
  fireEvent.click(screen.getByRole("checkbox"));
}

function submit() {
  fireEvent.submit(screen.getByRole("button", { name: "Criar conta e entrar" }).closest("form")!);
}

describe("Cadastro de divulgador", () => {
  it("aceita senha de seis letras e mostra a confirmação, sem etapa de código", async () => {
    register.mockReset().mockResolvedValue({ signedIn: true });
    fillForm();
    fireEvent.change(screen.getByLabelText("Bairro"), { target: { value: "Ilha do Governador" } });
    submit();
    expect(await screen.findByRole("heading", { name: "Conta criada!" })).toBeTruthy();
    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith({ action: "register", name: "Maria da Silva", email: "maria@example.com", phone: "21987654321", kind: "artista", project: "Projeto da Maria", city: "", neighborhood: "Ilha do Governador", password: "abcdef", accepted: true });
    expect(screen.getByText("maria@example.com")).toBeTruthy();
    const registeredPassword = screen.getByLabelText<HTMLInputElement>("Senha cadastrada");
    expect(registeredPassword.type).toBe("password");
    expect(registeredPassword.value).toBe("abcdef");
    expect(screen.queryByText(/código/i)).toBeNull();
    expect(screen.getByRole("link", { name: "Continuar para divulgar" }).getAttribute("href")).toBe("/divulgador/status");
  });

  it("pede cidade ou bairro antes de chamar o servidor", () => {
    register.mockClear();
    fillForm();
    submit();
    expect(screen.getByRole("alert").textContent).toBe("Informe sua cidade ou seu bairro.");
    expect(register).not.toHaveBeenCalled();
  });
});
