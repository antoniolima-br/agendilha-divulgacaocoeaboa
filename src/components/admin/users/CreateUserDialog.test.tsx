import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CreateUserDialog } from "./CreateUserDialog";
import { callEdge } from "@/lib/edge";

vi.mock("@/lib/edge", () => ({ callEdge: vi.fn() }));

describe("CreateUserDialog", () => {
  it("exige um perfil e cria a conta com o perfil selecionado", async () => {
    const onCreated = vi.fn().mockResolvedValue(undefined);
    vi.mocked(callEdge).mockResolvedValue({ tempPassword: "TesteTemporario1!" });
    render(<CreateUserDialog onCreated={onCreated} />);

    fireEvent.click(screen.getByRole("button", { name: "Novo usuário" }));
    const submit = screen.getByRole("button", { name: "Criar usuário" });
    expect(submit).toBeDisabled();
    const profile = screen.getByRole("combobox", { name: "Perfil" });
    expect(screen.queryByRole("option", { name: "Admin · Comercial" })).not.toBeInTheDocument();
    for (const label of ["Admin · Curadoria", "Admin · Financeiro", "Admin · MKT", "Divulgador"]) {
      expect(screen.getByRole("option", { name: label })).toBeInTheDocument();
    }
    expect(screen.queryByRole("option", { name: "Master" })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Sênior" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "  Ana Sousa  " } });
    fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "ANA@example.com" } });
    fireEvent.change(profile, { target: { value: "curadoria" } });
    fireEvent.click(submit);

    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
    expect(callEdge).toHaveBeenCalledWith("manage-senior-users", {
      action: "create", name: "Ana Sousa", email: "ana@example.com", role: "curadoria",
    });
    expect(screen.getByLabelText("Senha temporária")).toHaveValue("TesteTemporario1!");
  });
});
