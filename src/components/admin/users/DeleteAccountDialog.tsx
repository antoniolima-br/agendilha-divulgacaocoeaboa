import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { accountName, type Account } from "./centralAccounts";

interface Props {
  account: Account;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export function DeleteAccountDialog({ account, busy, onClose, onConfirm }: Props) {
  return (
    <AlertDialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <AlertDialogContent onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }}>
        <AlertDialogHeader>
          <AlertDialogTitle>Excluir usuário</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              <p><strong>{accountName(account)}</strong><br />{account.email || "Sem e-mail cadastrado"}</p>
              <p>A conta perderá o acesso, e os dados do cadastro serão removidos ou anonimizados. O histórico necessário será preservado. Esta ação é irreversível.</p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel>
          <Button type="button" variant="destructive" disabled={busy} onClick={onConfirm}>
            {busy ? "Excluindo…" : "Excluir usuário"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
