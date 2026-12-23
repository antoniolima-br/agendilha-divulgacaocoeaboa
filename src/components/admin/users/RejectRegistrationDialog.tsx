import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { rejectionReasonLimit } from "./centralAccounts";

type Props = {
  name: string;
  busy: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void;
  promoterRequest?: boolean;
};

export function RejectRegistrationDialog({ name, busy, onClose, onConfirm, promoterRequest = false }: Props) {
  const reasonId = useId();
  const [reason, setReason] = useState("");
  const trimmedReason = reason.trim();

  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{promoterRequest ? "Recusar pedido de divulgador?" : "Recusar cadastro?"}</DialogTitle>
        <DialogDescription>{promoterRequest
          ? <>O pedido de {name} será recusado. Se a conta comum já estiver ativa, a pessoa continuará podendo entrar.</>
          : <>Ao confirmar, a conta de {name} ficará inativa. O cadastro e o histórico serão preservados.</>}
        </DialogDescription>
      </DialogHeader>
      <form className="space-y-4" onSubmit={(event) => {
        event.preventDefault();
        if (!busy && trimmedReason && trimmedReason.length <= rejectionReasonLimit) onConfirm(trimmedReason);
      }}>
        <div className="space-y-2">
          <Label htmlFor={reasonId}>Motivo da recusa (obrigatório)</Label>
          <Textarea id={reasonId} rows={4} required maxLength={rejectionReasonLimit} disabled={busy} value={reason} onChange={(event) => setReason(event.target.value)} />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="destructive" disabled={busy || !trimmedReason}>{busy ? "Registrando…" : "Confirmar recusa"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
