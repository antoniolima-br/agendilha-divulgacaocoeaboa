import { useState, type FormEvent } from "react";
import { UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { callEdge } from "@/lib/edge";
import { getErrorMessage } from "@/lib/error-handler";

const profiles = [
  { value: "admin", label: "Administrador" },
  { value: "comercial", label: "Comercial" },
  { value: "curadoria", label: "Curadoria" },
  { value: "divulgador", label: "Divulgador" },
];

export function CreateUserDialog({ onCreated }: { onCreated: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("");
  const [pending, setPending] = useState(false);
  const [tempPassword, setTempPassword] = useState<string | null>(null);

  function changeOpen(next: boolean) {
    if (pending) return;
    setOpen(next);
    if (!next) {
      setName("");
      setEmail("");
      setRole("");
      setTempPassword(null);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !role) return;
    setPending(true);
    try {
      const result = await callEdge<{ tempPassword: string }>("manage-senior-users", {
        action: "create", name: name.trim(), email: email.trim().toLowerCase(), role,
      });
      setTempPassword(result.tempPassword);
      toast.success("Usuário criado.");
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível criar o usuário."));
      return;
    } finally {
      setPending(false);
    }
    await onCreated().catch(() => toast.error("A conta foi criada, mas não foi possível atualizar a lista."));
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild><Button size="sm" className="gap-2"><UserPlus className="h-4 w-4" />Novo usuário</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{tempPassword ? "Usuário criado" : "Novo usuário"}</DialogTitle>
          <DialogDescription>
            {tempPassword ? "Compartilhe a senha temporária em particular. A pessoa terá que trocá-la no primeiro acesso." : "Preencha os dados e escolha o perfil. Você receberá uma senha temporária para repassar à pessoa; nenhum e-mail será enviado automaticamente."}
          </DialogDescription>
        </DialogHeader>
        {tempPassword ? (
          <div className="space-y-4">
            <p className="break-all text-sm">E-mail: <strong>{email.trim().toLowerCase()}</strong></p>
            <div className="space-y-2">
              <Label htmlFor="new-user-password">Senha temporária</Label>
              <Input id="new-user-password" value={tempPassword} readOnly autoComplete="off" />
            </div>
            <DialogFooter><Button onClick={() => changeOpen(false)} disabled={pending}>Concluir</Button></DialogFooter>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="new-user-name">Nome</Label>
              <Input id="new-user-name" autoComplete="off" required minLength={2} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} disabled={pending} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-user-email">E-mail</Label>
              <Input id="new-user-email" autoComplete="off" required type="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} disabled={pending} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-user-role">Perfil</Label>
              <select id="new-user-role" required className="block w-full rounded-md border border-input bg-background px-3 py-2" value={role} onChange={(e) => setRole(e.target.value)} disabled={pending}>
                <option value="" disabled>Selecione o perfil</option>
                {profiles.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => changeOpen(false)} disabled={pending}>Cancelar</Button>
              <Button type="submit" disabled={pending || !role}>{pending ? "Criando…" : "Criar usuário"}</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
