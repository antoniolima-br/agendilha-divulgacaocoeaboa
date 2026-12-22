import { useState } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConfirmUserActionDialogs } from "./ConfirmUserActionDialogs";
import type { UserWithRole } from "./types";

const account: UserWithRole = {
  id: "account-id",
  email: "ana@example.com",
  responsible_name: "Ana Sousa",
  created_at: "2026-12-22T00:00:00Z",
  is_admin: false,
  phone: null,
};

function Harness({ onDeactivate, onReset }: {
  onDeactivate: (account: UserWithRole) => void;
  onReset: (account: UserWithRole) => void;
}) {
  const [deleteTarget, setDeleteTarget] = useState<UserWithRole | null>(null);
  const [resetTarget, setResetTarget] = useState<UserWithRole | null>(null);
  return (
    <>
      <button onClick={() => setDeleteTarget(account)}>Pedir desativação</button>
      <button onClick={() => setResetTarget(account)}>Pedir redefinição</button>
      <ConfirmUserActionDialogs
        adminTarget={null} setAdminTarget={() => {}} onConfirmAdmin={() => {}}
        masterTarget={null} setMasterTarget={() => {}} onConfirmMaster={() => {}}
        deleteTarget={deleteTarget} setDeleteTarget={setDeleteTarget} onConfirmDelete={onDeactivate}
        resetTarget={resetTarget} setResetTarget={setResetTarget} onConfirmReset={onReset}
      />
    </>
  );
}

describe("Confirmação de ações da conta", () => {
  it("só desativa após confirmar e explica que o histórico é preservado", async () => {
    const onDeactivate = vi.fn();
    render(<Harness onDeactivate={onDeactivate} onReset={vi.fn()} />);

    const openDialog = () => fireEvent.click(screen.getByRole("button", { name: "Pedir desativação" }));
    openDialog();
    const dialog = screen.getByRole("alertdialog", { name: "Desativar conta" });
    expect(dialog).toHaveTextContent("Ana Sousa");
    expect(dialog).toHaveTextContent("eventos já publicados e o histórico serão preservados");
    expect(onDeactivate).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(onDeactivate).not.toHaveBeenCalled();

    openDialog();
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Desativar conta" }));
    expect(onDeactivate).toHaveBeenCalledExactlyOnceWith(account);
  });

  it("pede confirmação antes de gerar a senha temporária", () => {
    const onReset = vi.fn();
    render(<Harness onDeactivate={vi.fn()} onReset={onReset} />);
    fireEvent.click(screen.getByRole("button", { name: "Pedir redefinição" }));
    const dialog = screen.getByRole("alertdialog", { name: "Redefinir senha do usuário" });
    expect(onReset).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Gerar senha temporária" }));
    expect(onReset).toHaveBeenCalledExactlyOnceWith(account);
  });
});
