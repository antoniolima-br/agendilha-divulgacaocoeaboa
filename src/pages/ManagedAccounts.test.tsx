import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Account } from "@/components/admin/users/centralAccounts";
import ManagedAccounts from "./ManagedAccounts";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), edge: vi.fn(), areas: [] as string[] }));
vi.mock("@/lib/edge", () => ({ callEdge: mocks.edge }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "actor" }, loading: false }) }));
vi.mock("@/hooks/useAdminAreaAccess", () => ({ useAdminAreaAccess: () => ({ data: mocks.areas }) }));
vi.mock("@/components/admin/users/CreateUserDialog", () => ({ CreateUserDialog: () => <button>Criar usuário</button> }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const pending: Account = {
  id: "target", responsible_name: "Cadastro de teste", access_state: "pending", pending_request: false,
  email: null, phone: null, address_neighborhood: null, system_roles: [], is_admin: false, is_master: false,
  is_registered: true, vip: false, source: "WhatsApp", created_at: "2026-12-23T12:00:00Z", last_sign_in_at: null,
};
const own: Account = { ...pending, id: "actor", responsible_name: "Conta da sessão" };

function renderAccounts(areas: string[]) {
  mocks.areas = areas;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/?tab=registered"]}><ManagedAccounts /></MemoryRouter></QueryClientProvider>);
}

beforeEach(() => {
  let accounts = [pending, own];
  mocks.rpc.mockReset().mockImplementation(async (name: string) => {
    if (name === "rbac_list_users") return { data: accounts, error: null };
    if (name === "rbac_central_history") return { data: { activity: [], changes: null }, error: null };
    if (name === "rbac_reject_registration") {
      accounts = [{ ...pending, access_state: "inactive" }, own];
      return { error: null };
    }
    throw new Error(`Função inesperada: ${name}`);
  });
});
afterEach(cleanup);

describe("Exclusão na Central de Usuários", () => {
  const target = { ...pending, email: "teste@example.com", phone: "21987654321" };
  const senior = { ...own, id: "other-senior", responsible_name: "Outra conta sênior", system_roles: ["senior"] };

  beforeEach(() => { mocks.edge.mockReset(); });

  it("encontra pelo celular, pede confirmação com nome e e-mail e só então chama a exclusão", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: [target, own], error: null });
    mocks.edge.mockResolvedValue({ deleted: true });
    mocks.rpc.mockResolvedValueOnce({ data: [own], error: null });
    renderAccounts(["curadoria", "usuarios", "governanca"]);
    await screen.findByRole("row", { name: /cadastro de teste/i });
    fireEvent.change(screen.getByRole("textbox", { name: "Buscar" }), { target: { value: "(21) 98765-4321" } });
    expect(screen.queryByRole("row", { name: /conta da sessão/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Excluir usuário" }));
    const dialog = screen.getByRole("alertdialog", { name: "Excluir usuário" });
    expect(within(dialog).getByText("Cadastro de teste")).toBeInTheDocument();
    expect(within(dialog).getByText("teste@example.com")).toBeInTheDocument();
    expect(within(dialog).getByText(/irreversível/i)).toBeInTheDocument();
    expect(mocks.edge).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(mocks.edge).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Excluir usuário" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Excluir usuário" }));
    expect(mocks.edge).toHaveBeenCalledWith("delete-user", { user_id: "target", action: "delete", confirmed: true });
    await waitFor(() => expect(screen.queryByRole("row", { name: /cadastro de teste/i })).not.toBeInTheDocument());
  });

  it.each([
    ["Curadoria", ["curadoria", "usuarios"], false],
    ["Master", ["curadoria", "usuarios", "governanca", "tecnica"], false],
    ["Sênior", ["curadoria", "usuarios", "governanca"], true],
  ] as const)("limita o botão para %s sem expor contas protegidas", async (_, areas, allowed) => {
    mocks.rpc.mockResolvedValueOnce({ data: [target, own, senior], error: null });
    renderAccounts([...areas]);
    const row = await screen.findByRole("row", { name: /cadastro de teste/i });
    expect(!!within(row).queryByRole("button", { name: "Excluir usuário" })).toBe(allowed);
    for (const name of [/conta da sessão/i, /outra conta sênior/i]) {
      expect(within(screen.getByRole("row", { name })).queryByRole("button", { name: "Excluir usuário" })).not.toBeInTheDocument();
    }
  });
});

describe("Decisões cadastrais na Central de Usuários", () => {
  it("mostra um novo Divulgador pendente na aba Cadastrados", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: [{
      ...pending, is_registered: false, pending_request: true, system_roles: ["divulgador"], source: "E-mail",
    }], error: null });
    renderAccounts(["curadoria", "usuarios"]);
    const row = await screen.findByRole("row", { name: /cadastro de teste/i });
    expect(within(row).getByText("Divulgador")).toBeInTheDocument();
    expect(within(row).getByText("Pendente")).toBeInTheDocument();
  });

  it.each([
    ["Curadoria", ["curadoria", "usuarios"]],
    ["Sênior", ["curadoria", "usuarios", "governanca"]],
    ["Master", ["curadoria", "usuarios", "governanca", "tecnica"]],
  ] as const)("%s pode confirmar a recusa e a Central exibe o status retornado", async (_, areas) => {
    renderAccounts([...areas]);
    const row = await screen.findByRole("row", { name: /cadastro de teste/i });
    fireEvent.click(within(row).getByRole("button", { name: "Recusar" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox", { name: /motivo/i }), { target: { value: "Cadastro duplicado" } });
    expect(mocks.rpc).not.toHaveBeenCalledWith("rbac_reject_registration", expect.anything());
    fireEvent.click(within(dialog).getByRole("button", { name: /confirmar recusa/i }));
    expect(mocks.rpc).toHaveBeenCalledWith("rbac_reject_registration", { p_target: "target", p_reason: "Cadastro duplicado", p_confirmed: true });
    await waitFor(() => expect(within(row).getByText("Inativo")).toBeInTheDocument());
    expect(within(row).queryByRole("button", { name: "Recusar" })).not.toBeInTheDocument();
  });

  it("não oferece à Curadoria decisões sobre a própria conta nem ações de edição na ficha", async () => {
    renderAccounts(["curadoria", "usuarios"]);
    const ownRow = await screen.findByRole("row", { name: /conta da sessão/i });
    expect(within(ownRow).queryByRole("button", { name: "Recusar" })).not.toBeInTheDocument();
    expect(within(ownRow).queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Criar usuário" })).not.toBeInTheDocument();
    const targetRow = screen.getByRole("row", { name: /cadastro de teste/i });
    fireEvent.click(within(targetRow).getByRole("button", { name: "Abrir ficha" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByRole("button", { name: /editar dados|alterar perfil|permissões/i })).not.toBeInTheDocument();
    expect(await within(dialog).findByText("Nenhuma atividade registrada.")).toBeInTheDocument();
  });

  it.each(["financeiro", "marketing"])("%s tem consulta sem decisões", async (area) => {
    renderAccounts([area, "usuarios"]);
    await screen.findByText("Cadastro de teste");
    expect(screen.queryByRole("button", { name: /aprovar|recusar/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("não dá acesso à Central ao Divulgador", async () => {
    renderAccounts([]);
    expect(await screen.findByText("Acesso negado")).toBeInTheDocument();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
