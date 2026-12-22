import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { callEdge } from "@/lib/edge";
import { getErrorMessage } from "@/lib/error-handler";
import type { UserWithRole } from "./types";

const roleLabels: Record<string, string> = {
  user: "Usuário", senior: "Administrador Sênior", admin: "Administrador", master: "Master",
  financeiro: "Financeiro", comercial: "Comercial", marketing: "Marketing",
  administracao: "Administração", desenvolvimento: "Desenvolvimento",
};
const blockLabels = {
  self: "Você não pode alterar o papel, desativar ou arquivar a própria conta.",
  master: "A conta Master está protegida.",
  last_admin: "Não é possível desativar ou arquivar o último administrador ativo.",
};
const actionLabels = { invite: "Criar usuário", assign_role: "Alterar papel", deactivate: "Desativar conta", archive: "Arquivar conta" };
type Action = keyof typeof actionLabels;

export function SeniorUserActions({ account, onChanged, roleOnly = false }: {
  account?: UserWithRole;
  onChanged: () => Promise<void>;
  roleOnly?: boolean;
}) {
  const [action, setAction] = useState<Action | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("user");
  const [pending, setPending] = useState(false);
  const state = account?.access_state;
  const block = account?.management_block;
  const currentRole = account?.system_roles?.includes("senior") ? "senior" : "user";

  if (roleOnly && !account?.can_assign_role) return null;

  function open(next: Action) {
    setRole(currentRole);
    setName("");
    setEmail("");
    setAction(next);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!action || pending) return;
    setPending(true);
    try {
      await callEdge("manage-senior-users", action === "invite"
        ? { action, name, email }
        : { action, user_id: account?.id, ...(action === "assign_role" ? { role } : {}) });
      toast.success({ invite: "Convite enviado por e-mail.", assign_role: "Papel atualizado.", deactivate: "Conta desativada.", archive: "Conta arquivada." }[action]);
      setAction(null);
      await onChanged();
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível concluir a ação."));
    } finally {
      setPending(false);
    }
  }

  return <>
    {!account ? <Button size="sm" onClick={() => open("invite")}>Criar usuário</Button> : (
      <div className="space-y-2 text-sm">
        {!roleOnly && (
          <p className="text-muted-foreground">
            {account.is_master ? "Master" : (account.system_roles?.length ? account.system_roles.map((item) => roleLabels[item] ?? item).join(", ") : "Usuário")}
            {state && <> · {state === "active" ? "Acesso liberado" : state === "inactive" ? "Desativada" : "Arquivada"}</>}
          </p>
        )}
        {block ? <p className="text-muted-foreground">{blockLabels[block]}</p> : state && (
          <div className="flex flex-wrap gap-2">
            {account.can_assign_role && <Button size="sm" variant="outline" onClick={() => open("assign_role")}>{roleOnly ? "Gerenciar papel sênior" : "Alterar papel"}</Button>}
            {!roleOnly && state === "active" && <Button size="sm" variant="outline" onClick={() => open("deactivate")}>Desativar</Button>}
            {!roleOnly && state !== "archived" && <Button size="sm" variant="outline" onClick={() => open("archive")}>Arquivar</Button>}
          </div>
        )}
        {!roleOnly && !block && state === "active" && !account.can_assign_role && (
          <p className="text-muted-foreground">Seu perfil permite visualizar, mas não alterar configurações do sistema.</p>
        )}
      </div>
    )}
    <Dialog open={!!action} onOpenChange={(isOpen) => { if (!isOpen && !pending) setAction(null); }}>
      {action && <DialogContent>
        <DialogHeader>
          <DialogTitle>{actionLabels[action]}</DialogTitle>
          <DialogDescription>
            {action === "invite" ? "A pessoa receberá um convite por e-mail para acessar a conta." : action === "assign_role"
              ? `Escolha um papel existente para ${account?.responsible_name || account?.email}. As permissões do papel não serão modificadas.`
              : `O acesso de ${account?.responsible_name || account?.email} será bloqueado e as sessões encerradas. Os dados da conta serão preservados.`}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={submit}>
          {action === "invite" && <>
            <Label className="block space-y-2"><span>Nome</span><Input required minLength={2} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} disabled={pending} /></Label>
            <Label className="block space-y-2"><span>E-mail</span><Input required type="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} disabled={pending} /></Label>
          </>}
          {action === "assign_role" && <Label className="block space-y-2">
            <span>Papel</span>
            <select className="block w-full rounded-md border border-input bg-background px-3 py-2" value={role} onChange={(e) => setRole(e.target.value)} disabled={pending}>
              <option value="user">Usuário</option><option value="senior">Administrador Sênior</option>
            </select>
          </Label>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={() => setAction(null)}>Cancelar</Button>
            <Button type="submit" variant={action === "archive" || action === "deactivate" ? "destructive" : "default"}
              disabled={pending || (action === "assign_role" && role === currentRole)}>
              {pending ? "Salvando…" : action === "invite" ? "Enviar convite" : actionLabels[action]}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>}
    </Dialog>
  </>;
}
