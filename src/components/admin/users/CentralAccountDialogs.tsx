import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { callEdge } from "@/lib/edge";
import { getErrorMessage } from "@/lib/error-handler";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { assignableProfiles } from "./managedProfiles";
import { accountActivityLabel, accountName, accountProfile, accountStatuses, accountSubprofile, formatAccountDate, type Account, type AccountAction, type AccountHistory } from "./centralAccounts";

const actionLabels: Record<AccountAction, string> = {
  edit: "Editar dados", assign_role: "Alterar perfil", deactivate: "Desativar", reactivate: "Reativar",
};

export function AccountHistoryDialog({ account, actorId, leadership, canManage, lastMaster, onAction, onClose }: {
  account: Account; actorId: string; leadership: boolean; canManage: boolean; lastMaster: boolean;
  onAction: (action: AccountAction) => void; onClose: () => void;
}) {
  const history = useQuery({
    queryKey: ["rbac-central-history", actorId, account.id, leadership], retry: false, gcTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("rbac_central_history", { p_target: account.id });
      if (error) throw error;
      return data as unknown as AccountHistory;
    },
  });
  const fields = [
    ["Contato", [account.email, account.phone].filter(Boolean).join(" / ")], ["Bairro", account.address_neighborhood],
    ["Perfil", [accountProfile(account), accountSubprofile(account)].filter(Boolean).join(" · ")],
    ["Status", accountStatuses[account.access_state]], ["Tags", account.vip ? "VIP" : ""], ["Origem", account.source],
    ["Cadastro", formatAccountDate(account.created_at)], ["Último acesso", formatAccountDate(account.last_sign_in_at)],
  ];
  const actions: AccountAction[] = ["edit"];
  if (!lastMaster) actions.push("assign_role");
  if (account.access_state === "suspended" || account.access_state === "inactive") actions.push("reactivate");
  if (!lastMaster && account.access_state !== "inactive" && account.access_state !== "archived") actions.push("deactivate");

  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}><DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
    <DialogHeader><DialogTitle>{accountName(account)}</DialogTitle><DialogDescription>Ficha do usuário</DialogDescription></DialogHeader>
    <dl className="grid gap-3 rounded-lg bg-muted/50 p-4 text-sm sm:grid-cols-2">{fields.map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-muted-foreground">{label}</dt><dd className="break-words font-medium">{value || "—"}</dd></div>)}</dl>
    {canManage && <div className="flex flex-wrap gap-2">{actions.map((action) => <Button key={action} size="sm" variant={action === "deactivate" ? "destructive" : "outline"} onClick={() => onAction(action)}>{actionLabels[action]}</Button>)}</div>}
    {history.isPending && <p role="status" className="text-sm text-muted-foreground">Carregando histórico…</p>}
    {history.isError && <div className="flex flex-wrap items-center gap-2 text-sm"><p role="alert">Histórico indisponível.</p><Button size="sm" variant="outline" onClick={() => void history.refetch()}>Tentar novamente</Button></div>}
    {history.data && <>
      <section className="space-y-2"><h3 className="font-semibold">Histórico de atividades</h3>{history.data.activity.length ? <ul className="divide-y rounded-lg border px-3">{history.data.activity.map((entry, idx) => <li key={entry.id ?? idx} className="flex flex-wrap justify-between gap-2 py-2 text-sm"><span>{accountActivityLabel(entry.action)}</span><time dateTime={entry.created_at} className="text-muted-foreground">{formatAccountDate(entry.created_at)}</time></li>)}</ul> : <p className="text-sm text-muted-foreground">Nenhuma atividade registrada.</p>}</section>
      {leadership && history.data.changes && <section className="space-y-2"><h3 className="font-semibold">Log de alterações</h3>{history.data.changes.length ? <div className="space-y-2">{history.data.changes.map((entry) => <details key={entry.id} className="rounded-lg border p-3 text-sm"><summary className="cursor-pointer">{accountActivityLabel(entry.action)} · {entry.actor_name || "Sistema / Autor indisponível"} · {formatAccountDate(entry.created_at)}</summary><div className="mt-2 grid gap-2 sm:grid-cols-2">{([["Antes", entry.previous_value], ["Depois", entry.new_value]] as const).map(([label, value]) => <div key={label} className="min-w-0"><p className="font-medium">{label}</p><pre className="whitespace-pre-wrap break-all rounded bg-muted p-2 text-xs">{value == null ? "—" : JSON.stringify(value, null, 2)}</pre></div>)}</div></details>)}</div> : <p className="text-sm text-muted-foreground">Nenhuma alteração registrada.</p>}</section>}
    </>}
    <DialogFooter><Button variant="outline" onClick={onClose}>Fechar ficha</Button></DialogFooter>
  </DialogContent></Dialog>;
}

export function AccountActionDialog({ account, kind, master, onClose, onSaved }: { account: Account; kind: AccountAction; master: boolean; onClose: () => void; onSaved: () => Promise<void> }) {
  const [name, setName] = useState(account.responsible_name || "");
  const [phone, setPhone] = useState(account.phone || "");
  const [neighborhood, setNeighborhood] = useState(account.address_neighborhood || "");
  const [profile, setProfile] = useState("");
  const [busy, setBusy] = useState(false);
  const descriptions: Record<AccountAction, string> = {
    edit: "Atualize os dados cadastrais. O e-mail de acesso não é alterado por aqui.",
    assign_role: "Confirme o novo perfil. As permissões de acesso serão atualizadas.",
    deactivate: "Confirme a desativação. A pessoa perderá acesso à conta, mas o histórico será preservado.",
    reactivate: "A pessoa poderá voltar a acessar a conta.",
  };
  const phoneChanged = phone !== (account.phone || "");
  const phoneDigits = phone.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  const validPhone = !phoneChanged || !phone.trim() || /^\d{10,11}$/.test(phoneDigits);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (kind === "assign_role" && !profile) || (kind === "edit" && !validPhone)) return;
    setBusy(true);
    try {
      if (kind === "deactivate" || kind === "reactivate") {
        const { error } = await supabase.rpc("rbac_central_change", { p_ids: [account.id], p_action: kind, p_fields: { confirmed: true } });
        if (error) throw error;
      } else {
        await callEdge("manage-senior-users", {
          action: kind, user_id: account.id, confirmed: true,
          ...(kind === "assign_role" ? { role: profile } : {}),
          ...(kind === "edit" ? { responsible_name: name.trim(), address_neighborhood: neighborhood.trim(), ...(phoneChanged ? { phone: phoneDigits } : {}) } : {}),
        });
      }
      toast.success("Alteração registrada.");
      await onSaved();
      onClose();
    } catch (error) { toast.error(getErrorMessage(error, "Não foi possível concluir a ação.")); }
    finally { setBusy(false); }
  }
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}><DialogContent>
    <DialogHeader><DialogTitle>{actionLabels[kind]}: {accountName(account)}</DialogTitle><DialogDescription>{descriptions[kind]}</DialogDescription></DialogHeader>
    <form className="space-y-4" onSubmit={(e) => void submit(e)}>
      {kind === "edit" && <><div className="space-y-1.5"><Label htmlFor="central-edit-name">Nome</Label><Input id="central-edit-name" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={120} disabled={busy} /></div><div className="space-y-1.5"><Label htmlFor="central-edit-phone">WhatsApp</Label><Input id="central-edit-phone" type="tel" maxLength={24} value={phone} onChange={(e) => setPhone(e.target.value)} disabled={busy} aria-invalid={!validPhone} />{!validPhone && <p className="text-sm text-destructive">Informe o número com DDD.</p>}</div><div className="space-y-1.5"><Label htmlFor="central-edit-neighborhood">Bairro</Label><Input id="central-edit-neighborhood" maxLength={120} value={neighborhood} onChange={(e) => setNeighborhood(e.target.value)} disabled={busy} /></div></>}
      {kind === "assign_role" && <div className="space-y-1.5"><Label htmlFor="central-new-profile">Novo perfil</Label><select id="central-new-profile" className="h-10 w-full rounded-md border border-input bg-background px-3" value={profile} onChange={(e) => setProfile(e.target.value)} required disabled={busy}><option value="" disabled>Selecione o perfil</option>{assignableProfiles(master).filter((option) => !account.system_roles.includes(option.value) || (option.value === "divulgador" && accountProfile(account) !== "Divulgador")).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></div>}
      <DialogFooter><Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancelar</Button><Button type="submit" variant={kind === "deactivate" ? "destructive" : "default"} disabled={busy || (kind === "assign_role" && !profile) || (kind === "edit" && !validPhone)}>{busy ? "Registrando…" : kind === "edit" ? "Salvar" : "Confirmar"}</Button></DialogFooter>
    </form>
  </DialogContent></Dialog>;
}
