import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RejectRegistrationDialog } from "./RejectRegistrationDialog";

describe("Recusa de cadastro", () => {
  it("exige motivo não vazio e só envia quando a recusa é confirmada", () => {
    const onConfirm = vi.fn();
    render(<RejectRegistrationDialog name="Conta de teste" busy={false} onClose={vi.fn()} onConfirm={onConfirm} />);
    const reason = screen.getByRole("textbox", { name: /motivo da recusa/i });
    const confirm = screen.getByRole("button", { name: /confirmar recusa/i });

    expect(confirm).toBeDisabled();
    fireEvent.change(reason, { target: { value: "   " } });
    expect(confirm).toBeDisabled();
    fireEvent.change(reason, { target: { value: "  Cadastro duplicado  " } });
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith("Cadastro duplicado");
  });

  it("cancelar não envia nenhuma decisão", () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    render(<RejectRegistrationDialog name="Conta de teste" busy={false} onClose={onClose} onConfirm={onConfirm} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
