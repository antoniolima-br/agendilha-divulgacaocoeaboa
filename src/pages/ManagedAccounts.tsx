import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, Navigate } from "react-router-dom";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { callEdge } from "@/lib/edge";
import { getErrorMessage } from "@/lib/error-handler";
import { ROUTES } from "@/routes/config";
import { CreateUserDialog } from "@/components/admin/users/CreateUserDialog";
import { assignableProfiles, managedProfiles } from "@/components/admin/users/managedProfiles";
import type { UserWithRole } from "@/components/admin/users/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/LoadingState";
import { PageContainer } from "@/components/ui/PageContainer";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

type Action = "edit" | "assign_role" | "deactivate" | "reactivate" | "archive";
type Account = UserWithRole & { last_sign_in_at?: string | null };
const labels: Record<Action, string> = { edit: "Editar", assign_role: "Alterar perfil", deactivate: "Desativar", reactivate: "Reativar", archive: "Remover" };
const status = { active: "Ativo", inactive: "Inativo", archived: "Inativo · removido" };
const pageSize = 20;
function profile(account: Account) {
  const roles = account.system_roles ?? [];
  if (account.is_master) return "Master";
  if (roles.includes("senior")) return "Sênior";
  const areas = managedProfiles.filter(({ value }) => !["master", "senior", "divulgador"].includes(value) && roles.includes(value));
  if (areas.length) return areas.map(({ label }) => label).join(", ");
  if (roles.includes("administracao")) return "Admin · Administração (legado)";
  if (account.is_admin) return "Admin · sem subperfil definido";
  return account.status === "collaborator" ? "Divulgador" : account.status === "artist" ? "Artista" : "Público";
}

export default function ManagedAccounts() {
  const { user, loading: authLoading } = useAuth();
  const accounts = useQuery({
    queryKey: ["rbac-managed-users", user?.id], enabled: !!user && !authLoading, retry: false, gcTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("rbac_list_users");
      if (error) throw error;
      if (!Array.isArray(data)) throw new Error("Lista indisponível.");
      return data as unknown as Account[];
    },
  });
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [selection, setSelection] = useState<{ account: Account; action: Action } | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [neighborhood, setNeighborhood] = useState("");
  const [role, setRole] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const isMaster = accounts.data?.some((a) => a.id === user?.id && a.is_master) ?? false;
  const filtered = (accounts.data ?? []).filter((a) => `${a.responsible_name ?? ""} ${a.email ?? ""} ${profile(a)}`.toLocaleLowerCase("pt-BR").includes(search.trim().toLocaleLowerCase("pt-BR")));
  const visiblePage = Math.min(page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1));
  const reload = async () => { await accounts.refetch(); };

  function open(account: Account, action: Action) {
    setName(account.responsible_name ?? "");
    setPhone(account.phone ?? "");
    setNeighborhood(account.address_neighborhood ?? "");
    setRole("");
    setConfirming(false);
    setSelection({ account, action });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!selection || pending || (selection.action === "assign_role" && !role)) return;
    if (selection.action === "assign_role" && !confirming) { setConfirming(true); return; }
    setPending(true);
    try {
      await callEdge("manage-senior-users", {
        action: selection.action,
        user_id: selection.account.id,
        ...(selection.action === "assign_role" ? { role, confirmed: true } : {}),
        ...(selection.action === "archive" ? { confirmed: true } : {}),
        ...(selection.action === "edit" ? { responsible_name: name.trim(), ...(phone === (selection.account.phone ?? "") ? {} : { phone: phone.replace(/\D/g, "") }), address_neighborhood: neighborhood.trim() } : {}),
      });
      toast.success(selection.action === "archive" ? "Conta removida. O histórico foi preservado." : "Alteração registrada.");
      setSelection(null);
      await reload();
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível concluir a alteração."));
    } finally { setPending(false); }
  }

  if (authLoading || (user && accounts.isLoading)) return <LoadingState fullPage message="Verificando acesso…" />;
  if (!user) return <Navigate to="/" replace />;
  if (accounts.isError || !accounts.data) return <PageContainer><SectionHeader title={accounts.error && "code" in accounts.error && accounts.error.code === "42501" ? "Acesso negado" : "Lista indisponível"} subtitle="A gestão de usuários é exclusiva de Master e Sênior." /></PageContainer>;

  const activeMasters = accounts.data.filter((a) => a.is_master && a.access_state === "active").length;
  return <PageContainer className="space-y-6" maxWidth="5xl">
    <SectionHeader title="Gestão de Usuários" subtitle="Gerencie perfis e acessos sem apagar o histórico." rightElement={<div className="flex flex-wrap gap-2"><CreateUserDialog isMaster={isMaster} onCreated={reload} /><Button asChild variant="outline" size="sm"><Link to={ROUTES.ADMIN_AUDIT}>Auditoria</Link></Button></div>} />
    <div className="max-w-md space-y-2"><Label htmlFor="account-search">Buscar por nome, e-mail ou perfil</Label><Input id="account-search" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} /></div>
    <div className="rounded-lg border bg-card"><Table>
      <TableHeader><TableRow><TableHead>Nome / e-mail</TableHead><TableHead>Perfil / subperfil</TableHead><TableHead>Status</TableHead><TableHead>Último acesso</TableHead><TableHead>Ações</TableHead></TableRow></TableHeader>
      <TableBody>{!filtered.length && <TableRow><TableCell colSpan={5}>Nenhum usuário encontrado.</TableCell></TableRow>}{filtered.slice(visiblePage * pageSize, (visiblePage + 1) * pageSize).map((account) => {
        const state = account.access_state ?? "inactive";
        const canManage = account.id !== user.id && state !== "archived" && (isMaster || (!account.is_master && !account.system_roles?.includes("senior")));
        const lastMaster = account.is_master && state === "active" && activeMasters <= 1;
        return <TableRow key={account.id}>
          <TableCell className="min-w-44"><p className="font-medium">{account.responsible_name || "Sem nome"}</p><p className="break-all text-xs text-muted-foreground">{account.email || "Sem e-mail"}</p></TableCell>
          <TableCell>{profile(account)}</TableCell><TableCell>{status[state]}</TableCell>
          <TableCell className="whitespace-nowrap">{account.last_sign_in_at ? new Date(account.last_sign_in_at).toLocaleString("pt-BR") : "—"}</TableCell>
          <TableCell>{canManage ? <div className="flex min-w-44 flex-wrap gap-1">
            <Button variant="ghost" size="sm" onClick={() => open(account, "edit")}>Editar</Button>
            {!lastMaster && <Button variant="ghost" size="sm" onClick={() => open(account, "assign_role")}>Alterar perfil</Button>}
            {!lastMaster && <Button variant="ghost" size="sm" onClick={() => open(account, state === "active" ? "deactivate" : "reactivate")}>{state === "active" ? "Desativar" : "Reativar"}</Button>}
            {!lastMaster && <Button variant="ghost" size="sm" onClick={() => open(account, "archive")}>Remover</Button>}
          </div> : "—"}</TableCell>
        </TableRow>;
      })}</TableBody>
    </Table></div>
    {filtered.length > pageSize && <div className="flex items-center justify-center gap-3"><Button variant="outline" size="sm" disabled={!visiblePage} onClick={() => setPage(visiblePage - 1)}>Anterior</Button><span className="text-sm">{visiblePage + 1} / {Math.ceil(filtered.length / pageSize)}</span><Button variant="outline" size="sm" disabled={(visiblePage + 1) * pageSize >= filtered.length} onClick={() => setPage(visiblePage + 1)}>Próxima</Button></div>}
    <Dialog open={!!selection} onOpenChange={(open) => { if (!open && !pending) setSelection(null); }}>
      {selection && <DialogContent>
        <DialogHeader><DialogTitle>{labels[selection.action]}</DialogTitle><DialogDescription>{selection.account.responsible_name || selection.account.email || "Conta selecionada"}</DialogDescription></DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          {selection.action === "edit" && <>
            <div className="space-y-2"><Label htmlFor="edit-account-name">Nome</Label><Input id="edit-account-name" value={name} required minLength={2} maxLength={120} onChange={(e) => setName(e.target.value)} disabled={pending} /></div>
            <div className="space-y-2"><Label htmlFor="edit-account-phone">WhatsApp</Label><Input id="edit-account-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} disabled={pending} /></div>
            <div className="space-y-2"><Label htmlFor="edit-account-neighborhood">Bairro</Label><Input id="edit-account-neighborhood" value={neighborhood} maxLength={120} onChange={(e) => setNeighborhood(e.target.value)} disabled={pending} /></div>
          </>}
          {selection.action === "assign_role" && (confirming ? <p className="text-sm">Confirma a mudança de <strong>{profile(selection.account)}</strong> para <strong>{managedProfiles.find((item) => item.value === role)?.label}</strong>?</p> : <div className="space-y-2"><Label htmlFor="edit-account-role">Novo perfil</Label><select id="edit-account-role" className="w-full rounded-md border bg-background p-2 text-sm" required value={role} onChange={(e) => setRole(e.target.value)}><option value="">Selecione</option>{assignableProfiles(isMaster).filter(({ value }) => value !== "master" || selection.account.access_state === "active").map(({ value, label }) => <option value={value} key={value}>{label}</option>)}</select></div>)}
          {selection.action === "archive" && <p className="text-sm">Confirma a remoção? O acesso será bloqueado e o histórico de comissões, pagamentos e atividades será preservado.</p>}
          {selection.action === "deactivate" && <p className="text-sm">A conta perderá o acesso até ser reativada.</p>}
          {selection.action === "reactivate" && <p className="text-sm">A conta voltará a ter acesso com o perfil atual.</p>}
          <DialogFooter><Button type="button" variant="outline" disabled={pending} onClick={() => confirming ? setConfirming(false) : setSelection(null)}>{confirming ? "Voltar" : "Cancelar"}</Button><Button type="submit" disabled={pending} variant={selection.action === "archive" ? "destructive" : "default"}>{pending ? "Salvando…" : selection.action === "edit" ? "Salvar" : selection.action === "assign_role" && !confirming ? "Revisar mudança" : "Confirmar"}</Button></DialogFooter>
        </form>
      </DialogContent>}
    </Dialog>
  </PageContainer>;
}
