import { beforeEach, describe, expect, it, vi } from "vitest";
import { callDivulgadorAuth } from "./divulgadorAuth";

const { invoke, setSession } = vi.hoisted(() => ({ invoke: vi.fn(), setSession: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke }, auth: { setSession } },
}));

const registration = {
  action: "register", name: "Conta de teste", phone: "21987654321", password: "abcdef", accepted: true,
};
const session = { access_token: "test-access", refresh_token: "test-refresh" };

beforeEach(() => {
  invoke.mockReset();
  setSession.mockReset();
});

describe("Sessão após o cadastro de divulgador", () => {
  it("abre a sessão devolvida pelo cadastro, sem uma segunda chamada à função", async () => {
    invoke.mockResolvedValueOnce({ data: { registered: true, session }, error: null });
    setSession.mockResolvedValueOnce({ error: null });

    await expect(callDivulgadorAuth(registration)).resolves.toEqual({ signedIn: true });
    expect(invoke).toHaveBeenCalledExactlyOnceWith("divulgador-auth", { body: registration });
    expect(setSession).toHaveBeenCalledExactlyOnceWith(session);
  });

  it("mantém a conta criada quando a função não devolve uma sessão", async () => {
    invoke.mockResolvedValueOnce({ data: { registered: true, session: null }, error: null });

    await expect(callDivulgadorAuth(registration)).resolves.toEqual({ signedIn: false });
    expect(setSession).not.toHaveBeenCalled();
  });
});
