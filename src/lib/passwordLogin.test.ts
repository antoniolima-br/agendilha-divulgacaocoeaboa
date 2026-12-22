import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loginWithPassword, LOGIN_UNAVAILABLE } from "./passwordLogin";

const password = "abcdef";
const session = { access_token: "access", refresh_token: "refresh" };
const invalid = () => Response.json({ error_code: "invalid_credentials" }, { status: 400 });
const unavailable = () => Response.json({}, { status: 503 });
const fetchMock = vi.fn<typeof fetch>();

function requestAt(index: number) {
  const [url, init] = fetchMock.mock.calls[index];
  return { url: String(url), body: JSON.parse(String(init?.body)) };
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "test-key");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Login com celular e senha", () => {
  it.each(["(21) 99855-4322", "+55 (21) 99855-4322", "21998554322"])("autentica %s diretamente, sem código ou edge", async (phone) => {
    fetchMock.mockResolvedValueOnce(Response.json(session));
    expect(await loginWithPassword(phone, password)).toEqual({ session });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(requestAt(0)).toEqual({
      url: "https://example.supabase.co/auth/v1/token?grant_type=password",
      body: { email: "5521998554322@phone.agendilha.app", password },
    });
  });

  it("preserva o login sintético antigo do DDD 55 mesmo digitando +55", async () => {
    fetchMock.mockResolvedValueOnce(invalid()).mockResolvedValueOnce(Response.json(session));
    expect(await loginWithPassword("+55 (55) 99855-4322", " abcde ")).toEqual({ session });
    expect(requestAt(1).body).toEqual({ email: "55998554322@phone.agendilha.app", password: " abcde " });
  });

  it("usa só o login da edge para resolver contas que têm e-mail real", async () => {
    fetchMock.mockResolvedValueOnce(invalid()).mockResolvedValueOnce(Response.json({ session }));
    expect(await loginWithPassword("(21) 99855-4322", password)).toEqual({ session });
    expect(requestAt(1)).toEqual({
      url: "https://example.supabase.co/functions/v1/divulgador-auth",
      body: { action: "login", phone: "21998554322", password },
    });
  });

  it("informa credenciais inválidas sem repetir a tentativa", async () => {
    fetchMock.mockResolvedValueOnce(invalid())
      .mockResolvedValueOnce(Response.json({ code: "invalid_credentials" }, { status: 401 }));
    expect(await loginWithPassword("(21) 99855-4322", password)).toEqual({ error: new Error("Celular ou senha incorretos.") });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("cancela a requisição após 15 segundos e tenta uma vez antes de falhar", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementationOnce((_url, options) => new Promise((_resolve, reject) => {
      options?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    })).mockResolvedValueOnce(unavailable());
    const pending = loginWithPassword("(21) 99855-4322", password);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toEqual({ error: new Error(LOGIN_UNAVAILABLE) });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  it("recupera de uma falha transitória quando a nova tentativa autentica", async () => {
    fetchMock.mockResolvedValueOnce(unavailable()).mockResolvedValueOnce(Response.json(session));
    expect(await loginWithPassword("(21) 99855-4322", password)).toEqual({ session });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("dá 15 segundos para cada tentativa inteira, mesmo se o corpo da resposta travar", async () => {
    vi.useFakeTimers();
    const stalled = () => new Response(new ReadableStream<Uint8Array>({ start() {} }));
    fetchMock.mockResolvedValueOnce(invalid()).mockResolvedValueOnce(stalled())
      .mockResolvedValueOnce(invalid()).mockResolvedValueOnce(stalled());
    const pending = loginWithPassword("(21) 99855-4322", password);
    const completed = vi.fn();
    void pending.then(completed);

    await vi.advanceTimersByTimeAsync(14_999);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[1][1]?.signal).toBe(fetchMock.mock.calls[0][1]?.signal);
    expect(fetchMock.mock.calls[3][1]?.signal).not.toBe(fetchMock.mock.calls[1][1]?.signal);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(completed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toEqual({ error: new Error(LOGIN_UNAVAILABLE) });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("repete após indisponibilidade da função sem confundir resposta 503 com senha incorreta", async () => {
    fetchMock.mockResolvedValueOnce(invalid())
      .mockResolvedValueOnce(Response.json({ code: "invalid_credentials" }, { status: 503 }))
      .mockResolvedValueOnce(invalid()).mockResolvedValueOnce(Response.json({ session }));
    expect(await loginWithPassword("(21) 99855-4322", password)).toEqual({ session });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("não apresenta um 401 sem código confirmado da função como senha incorreta", async () => {
    fetchMock.mockResolvedValueOnce(invalid()).mockResolvedValueOnce(Response.json({
      error: "WhatsApp ou senha não batem. Confira e tente novamente.",
    }, { status: 401 }));
    expect(await loginWithPassword("(21) 99855-4322", password)).toEqual({ error: new Error(LOGIN_UNAVAILABLE) });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("não repete ao atingir o limite de tentativas do Auth", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({}, { status: 429 }));
    const result = await loginWithPassword("(21) 99855-4322", password);
    expect("error" in result && result.error.message).toMatch(/Muitas tentativas/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
