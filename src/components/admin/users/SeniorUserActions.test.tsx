import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { callEdge } from "@/lib/edge";
import { SeniorUserActions } from "./SeniorUserActions";
import type { UserWithRole } from "./types";

vi.mock("@/lib/edge", () => ({ callEdge: vi.fn() }));

const account: UserWithRole = {
  id: "a9057e10-7c98-4630-833d-d00fe2030c29",
  email: "teste@example.com",
  created_at: "2026-01-01T00:00:00Z",
  is_admin: false,
  responsible_name: "Conta de teste",
  phone: null,
  access_state: "active",
  system_roles: ["user"],
  can_assign_role: true,
};

describe("SeniorUserActions no gerenciamento Master", () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it.each([
    ["user", "senior"],
    ["senior", "user"],
  ])("altera o papel de %s para %s após confirmação", async (currentRole, role) => {
    const onChanged = vi.fn().mockResolvedValue(undefined);
    vi.mocked(callEdge).mockResolvedValue({ ok: true });
    render(<SeniorUserActions account={{ ...account, system_roles: [currentRole] }} onChanged={onChanged} roleOnly />);

    expect(screen.queryByRole("button", { name: "Arquivar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Desativar" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Gerenciar papel sênior" }));
    const submit = screen.getByRole("button", { name: "Alterar papel" });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByRole("combobox", { name: "Papel" }), { target: { value: role } });
    expect(callEdge).not.toHaveBeenCalled();
    fireEvent.click(submit);

    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(callEdge).toHaveBeenCalledWith("manage-senior-users", { action: "assign_role", user_id: account.id, role });
  });

  it("oculta a mudança de papel para contas protegidas", () => {
    render(<SeniorUserActions account={{ ...account, is_master: true, management_block: "master", can_assign_role: false }} onChanged={vi.fn()} roleOnly />);
    expect(screen.queryByRole("button", { name: "Gerenciar papel sênior" })).not.toBeInTheDocument();
  });
});
