import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GoogleLogin from "./GoogleLogin";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), setSession: vi.fn(), consume: vi.fn(), redirect: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: mocks.invoke }, auth: { setSession: mocks.setSession } } }));
vi.mock("@/lib/googleAuth", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/googleAuth")>(),
  consumeGoogleAttempt: mocks.consume,
  redirectToGoogle: mocks.redirect,
}));

const googleState = "a".repeat(64);

function callback() {
  window.history.replaceState(null, "", `/auth?code=google-code&state=${googleState}`);
  const onRedirect = vi.fn();
  render(<GoogleLogin redirect="/" onRedirect={onRedirect} disabled={false} />);
  return onRedirect;
}

beforeEach(() => {
  vi.resetAllMocks();
  window.history.replaceState(null, "", "/auth");
  mocks.consume.mockReturnValue({ verifier: "verifier", nonce: "nonce", redirect: "/agenda" });
  mocks.setSession.mockResolvedValue({ data: { session: {} }, error: null });
});
afterEach(cleanup);

describe("Entrar com Google", () => {
  it("inicia a autenticação Google mantendo o destino solicitado", async () => {
    mocks.invoke.mockResolvedValue({ data: { status: "ready", clientId: "web-client.apps.googleusercontent.com" } });
    render(<GoogleLogin redirect="/meus-eventos" onRedirect={vi.fn()} disabled={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Entrar com Google" }));
    await waitFor(() => expect(mocks.redirect).toHaveBeenCalledWith("web-client.apps.googleusercontent.com", "/meus-eventos"));
    expect(mocks.setSession).not.toHaveBeenCalled();
  });

  it("mostra mensagem amigável se a integração não está disponível", async () => {
    mocks.invoke.mockResolvedValue({ data: { status: "not_configured" } });
    render(<GoogleLogin redirect="/agenda" onRedirect={vi.fn()} disabled={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Entrar com Google" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("ainda não está disponível");
    expect(mocks.invoke).toHaveBeenCalledWith("google-login", { body: { action: "start" } });
  });

  it("usa a sessão existente e restaura o destino original", async () => {
    mocks.invoke.mockResolvedValue({ data: { status: "signed_in", access_token: "access", refresh_token: "refresh" } });
    const onRedirect = callback();
    expect(onRedirect).toHaveBeenCalledWith("/agenda");
    expect(mocks.consume).toHaveBeenCalledWith(googleState);
    expect(window.location.search).not.toContain("code=");
    await waitFor(() => expect(mocks.setSession).toHaveBeenCalledWith({ access_token: "access", refresh_token: "refresh" }));
    expect(screen.queryByText("Criar uma conta com Google?")).toBeNull();
  });

  it("só solicita a criação quando o usuário confirma e informa o número", async () => {
    mocks.invoke.mockResolvedValueOnce({ data: { status: "confirm", email: "novo@gmail.com", ticket: "ticket" } });
    mocks.invoke.mockResolvedValueOnce({ data: { status: "signed_in", access_token: "access", refresh_token: "refresh" } });
    callback();
    const phone = await screen.findByLabelText("WhatsApp com DDD");
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(mocks.setSession).not.toHaveBeenCalled();
    fireEvent.change(phone, { target: { value: "21987654321" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar e criar conta" }));
    expect(mocks.invoke).toHaveBeenLastCalledWith("google-login", { body: { action: "confirm", confirmed: true, phone: "(21) 98765-4321", ticket: "ticket" } });
    await waitFor(() => expect(mocks.setSession).toHaveBeenCalledTimes(1));
  });

  it("não cria conta nem inicia sessão se a pessoa cancelar o cadastro", async () => {
    mocks.invoke.mockResolvedValue({ data: { status: "confirm", email: "novo@gmail.com", ticket: "ticket" } });
    callback();
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }));
    expect(screen.queryByLabelText("WhatsApp com DDD")).not.toBeInTheDocument();
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(mocks.setSession).not.toHaveBeenCalled();
  });

  it("explica o conflito de WhatsApp sem iniciar sessão", async () => {
    mocks.invoke.mockResolvedValueOnce({ data: { status: "confirm", email: "novo@gmail.com", ticket: "ticket" } });
    mocks.invoke.mockResolvedValueOnce({ data: { status: "conflict" } });
    callback();
    const phone = await screen.findByLabelText("WhatsApp com DDD");
    fireEvent.change(phone, { target: { value: "21987654321" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar e criar conta" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Entre pelo método que você já usa ou fale com o suporte");
    expect(mocks.setSession).not.toHaveBeenCalled();
  });

  it("trata o cancelamento no Google sem criar conta nem iniciar sessão", () => {
    window.history.replaceState(null, "", `/auth?error=access_denied&state=${googleState}`);
    render(<GoogleLogin redirect="/" onRedirect={vi.fn()} disabled={false} />);
    expect(screen.getByRole("alert")).toHaveTextContent("O acesso com Google foi cancelado");
    expect(window.location.search).not.toContain("error=");
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(mocks.setSession).not.toHaveBeenCalled();
  });

  it("ignora um retorno que não corresponde à tentativa iniciada", () => {
    mocks.consume.mockReturnValue(null);
    callback();
    expect(screen.getByRole("alert")).toHaveTextContent("expirou");
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
});
