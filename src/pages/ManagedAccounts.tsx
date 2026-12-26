import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { Download, Search, Users } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { useAdminAreaAccess } from "@/hooks/useAdminAreaAccess";
import { supabase } from "@/integrations/supabase/client";
import { exportRowsToCsv } from "@/lib/csv";
import { getErrorMessage } from "@/lib/error-handler";
import { ROUTES } from "@/routes/config";
import { CreateUserDialog } from "@/components/admin/users/CreateUserDialog";
import { AccountActionDialog, AccountHistoryDialog } from "@/components/admin/users/CentralAccountDialogs";
import { RejectRegistrationDialog } from "@/components/admin/users/RejectRegistrationDialog";
import { DeleteAccountDialog } from "@/components/admin/users/DeleteAccountDialog";
import { callEdge } from "@/lib/edge";
import { accountName, accountProfile, accountStatuses, accountSubprofile, accountTabs, bulkLabels, canBulkChange, canChangeAccount, canRejectRegistration, formatAccountDate, inAccountTab, isPendingRegistration, normalizeAccountSearch, type Account, type AccountAction, type AccountTab, type BulkAction } from "@/components/admin/users/centralAccounts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/LoadingState";
import { PageContainer } from "@/components/ui/PageContainer";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

const pageSize = 20;
const columns = ["Nome", "Contato", "Perfil", "Subperfil", "Status", "Tags", "Origem", "Cadastro", "Último acesso"];
const bulkActions: BulkAction[] = ["approve", "suspend", "vip_add", "vip_remove"];
const safeCsv = (value: string) => /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(value) ? `'${value}` : value;

export default function ManagedAccounts() {
  const { user, loading: authLoading } = useAuth();
  const access = useAdminAreaAccess();
  const allowed = !access.isError && (access.data?.includes("usuarios") ?? false);
  const leadership = allowed && (access.data?.includes("governanca") ?? false);
  const master = leadership && (access.data?.includes("tecnica") ?? false);
  const senior = leadership && !master;
  const curator = allowed && (access.data?.includes("curadoria") ?? false);
  const actorId = user?.id ?? "";
  const qc = useQueryClient();
  const accounts = useQuery({
    queryKey: ["rbac-managed-users", actorId], enabled: !!actorId && !authLoading && allowed, retry: false, gcTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("rbac_list_users");
      if (error) throw error;
      if (!Array.isArray(data)) throw new Error("Lista indisponível.");
      return data as unknown as Account[];
    },
  });
  const [params, setParams] = useSearchParams();
  const requestedTab = params.get("tab");
  const tab: AccountTab = requestedTab && Object.prototype.hasOwnProperty.call(accountTabs, requestedTab) ? requestedTab as AccountTab : "all";
  const pendingOnly = tab === "registered" && params.get("pending") === "1";
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState({ status: "", profile: "", subprofile: "", source: "" });
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [action, setAction] = useState<{ account: Account; kind: AccountAction } | null>(null);
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [bulk, setBulk] = useState<BulkAction | null>(null);
  const [busy, setBusy] = useState(false);
  const all = accounts.data ?? [];
  const query = normalizeAccountSearch(search);
  const phoneQuery = /^[\d\s()+.-]+$/.test(query) ? query.replace(/\D/g, "") : "";
  const filtered = all.filter((a) => inAccountTab(a, tab) && (!pendingOnly || isPendingRegistration(a)) &&
    (!filters.status || (a.access_state === "archived" ? "inactive" : a.access_state) === filters.status) &&
    (!filters.profile || accountProfile(a) === filters.profile) && (!filters.subprofile || accountSubprofile(a) === filters.subprofile) &&
    (!filters.source || a.source === filters.source) && (
      normalizeAccountSearch([a.responsible_name, a.email, a.phone, accountProfile(a), accountSubprofile(a)].join(" ")).includes(query) ||
      (!!phoneQuery && (a.phone ?? "").replace(/\D/g, "").includes(phoneQuery))
    ));
  const lastPage = Math.max(0, Math.ceil(filtered.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  const rows = filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const picked = filtered.filter((a) => selected.includes(a.id));
  const detail = all.find((a) => a.id === detailId);
  const rejectionTarget = tab === "registered" ? all.find((a) => a.id === rejectId && canRejectRegistration(a, actorId, leadership || curator)) : undefined;
  const canSelect = leadership || curator;
  const canSelectAccount = (a: Account) => leadership || canBulkChange(a, "approve", actorId, false, false, curator);
  const selectableRows = rows.filter(canSelectAccount);
  const activeMasters = all.filter((a) => a.is_master && a.access_state === "active").length;
  const lastMaster = (a: Account) => a.is_master && a.access_state === "active" && activeMasters <= 1;
  const allowedBulk = (a: Account, kind: BulkAction) => canBulkChange(a, kind, actorId, leadership, master, curator) && (kind !== "suspend" || !lastMaster(a));
  const resetPage = () => { setPage(0); setSelected([]); };
  const reload = async () => {
    await qc.invalidateQueries({ queryKey: ["rbac-central-history", actorId] });
    await accounts.refetch();
  };

  // Preserve the existing protections on Master and other Senior accounts.
  const canDelete = (a: Account) => senior && a.id !== actorId && !a.is_master &&
    !a.system_roles.some((role) => ["master", "master_admin", "senior"].includes(role));
  const deleteTarget = all.find((a) => a.id === deleteId && canDelete(a));

  async function deleteAccount() {
    if (busy || !deleteTarget) return;
    const id = deleteTarget.id;
    setBusy(true);
    try {
      const result = await callEdge<{ deleted?: boolean }>("delete-user", { user_id: id, action: "delete", confirmed: true });
      if (result?.deleted !== true) throw new Error("A exclusão não foi confirmada pelo servidor.");
      setDeleteId(null);
      setSelected((ids) => ids.filter((value) => value !== id));
      qc.setQueryData<Account[]>(["rbac-managed-users", actorId], (list) => list?.filter((a) => a.id !== id));
      toast.success("Usuário excluído.");
      await Promise.all([reload(), qc.invalidateQueries({ queryKey: ["divulgador-requests"] }), qc.invalidateQueries({ queryKey: ["commercial-promoters"] })]);
    } catch (error) { toast.error(getErrorMessage(error, "Não foi possível excluir o usuário.")); }
    finally { setBusy(false); }
  }

  async function runBulk(kind: BulkAction) {
    const targets = picked.filter((a) => allowedBulk(a, kind));
    if (busy || !targets.length || targets.length > 100) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc("rbac_central_change", { p_ids: targets.map((a) => a.id), p_action: kind });
      if (error) throw error;
      toast.success(`Alteração registrada em ${data ?? 0} conta(s).`);
      setBulk(null); setSelected([]); await reload();
    } catch (error) { toast.error(getErrorMessage(error, "Não foi possível concluir a ação em massa.")); }
    finally { setBusy(false); }
  }

  async function rejectRegistration(account: Account, reason: string) {
    if (busy || account.id !== rejectionTarget?.id) return;
    setBusy(true);
    try {
      const { error } = await supabase.rpc("rbac_reject_registration", { p_target: account.id, p_reason: reason, p_confirmed: true });
      if (error) throw error;
      setRejectId(null);
      setSelected((ids) => ids.filter((id) => id !== account.id));
      toast.success("Cadastro recusado. A conta ficou inativa.");
      await Promise.all([reload(), qc.invalidateQueries({ queryKey: ["divulgador-requests"] }), qc.invalidateQueries({ queryKey: ["commercial-promoters"] })]);
    } catch (error) { toast.error(getErrorMessage(error, "Não foi possível recusar o cadastro.")); }
    finally { setBusy(false); }
  }

  async function exportAccounts() {
    const targets = picked.length ? picked : filtered;
    if (busy || !leadership || !targets.length) return;
    setBusy(true);
    try {
      const { error } = await supabase.rpc("rbac_central_export", { p_ids: targets.map((a) => a.id) });
      if (error) throw error;
      exportRowsToCsv("central-de-usuarios.csv", columns, targets.map((a) => [accountName(a), [a.email, a.phone].filter(Boolean).join(" / "), accountProfile(a), accountSubprofile(a), accountStatuses[a.access_state], a.vip ? "VIP" : "", a.source, formatAccountDate(a.created_at), formatAccountDate(a.last_sign_in_at)].map(safeCsv)));
      toast.success("Exportação registrada.");
      void qc.invalidateQueries({ queryKey: ["rbac-central-history", actorId] });
    } catch (error) { toast.error(getErrorMessage(error, "Não foi possível exportar a lista.")); }
    finally { setBusy(false); }
  }

  if (authLoading || (user && (access.isPending || (allowed && accounts.isPending)))) return <LoadingState fullPage message="Verificando acesso…" />;
  if (!user) return <Navigate to="/" replace />;
  if (!allowed && !access.isError) return <PageContainer><section role="alert"><SectionHeader title="Acesso negado" subtitle="Sua conta não tem acesso à Central de Usuários." /></section></PageContainer>;
  if (access.isError || accounts.isError || !accounts.data) return <PageContainer><SectionHeader title="Central de Usuários" subtitle="Não foi possível carregar a central." /><Button variant="outline" onClick={() => { void (access.isError ? access.refetch() : accounts.refetch()); }}>Tentar novamente</Button></PageContainer>;

  return <PageContainer className="space-y-6" maxWidth="7xl">
    <SectionHeader title="Central de Usuários" subtitle="Consulte cadastros, perfis de acesso e o histórico de cada conta." rightElement={<div className="flex flex-wrap gap-2">
      {leadership && <><Button asChild variant="outline" size="sm"><Link to={ROUTES.ADMIN_AUDIT}>Logs de Auditoria</Link></Button><CreateUserDialog key={actorId} isMaster={master} onCreated={reload} /></>}
    </div>} />
    {curator && !leadership && <p className="rounded-lg border bg-muted/50 px-4 py-3 text-sm text-muted-foreground">Na aba Cadastrados, selecione as contas para aprovar ou clique em Recusar na linha de um cadastro pendente.</p>}
    <section className="space-y-4 rounded-xl border bg-card p-4" aria-label="Filtros da Central de Usuários">
      {pendingOnly && <div className="flex items-center gap-3"><Badge variant="secondary">Cadastros pendentes</Badge><Button variant="ghost" size="sm" onClick={() => { setParams({ tab: "registered" }); resetPage(); }}>Mostrar todos os cadastrados</Button></div>}
      <Tabs value={tab} onValueChange={(value) => { setParams(value === "all" ? {} : { tab: value }); resetPage(); }}>
        <TabsList aria-label="Categorias de usuários" className="h-auto flex-wrap justify-start">
          {Object.entries(accountTabs).map(([key, label]) => <TabsTrigger key={key} value={key}>{label}</TabsTrigger>)}
        </TabsList>
      </Tabs>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <div className="space-y-1.5"><Label htmlFor="central-search">Buscar</Label><div className="relative"><Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><Input id="central-search" className="pl-9" placeholder="Nome, e-mail ou telefone" value={search} onChange={(e) => { setSearch(e.target.value); resetPage(); }} /></div></div>
        {([
          ["status", "Status", Object.entries(accountStatuses).filter(([key]) => key !== "archived")],
          ["profile", "Perfil", uniqueOptions(all.map(accountProfile))],
          ["subprofile", "Subperfil", uniqueOptions(all.map(accountSubprofile))],
          ["source", "Origem", uniqueOptions(all.map((a) => a.source))],
        ] as const).map(([key, label, options]) => <div key={key} className="space-y-1.5"><Label htmlFor={`central-${key}`}>{label}</Label><select id={`central-${key}`} className="h-10 w-full rounded-md border border-input bg-background px-2 text-sm" value={filters[key]} onChange={(e) => { setFilters((f) => ({ ...f, [key]: e.target.value })); resetPage(); }}><option value="">Qualquer</option>{options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></div>)}
      </div>
    </section>
    <section className="space-y-3" aria-label="Tabela de usuários">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite"><Users className="h-4 w-4" />{filtered.length} conta(s){picked.length ? ` · ${picked.length} selecionada(s)` : ""}{!canSelect ? " · Somente leitura" : ""}</p>
        <div className="flex flex-wrap gap-2">
          {picked.length > 0 && bulkActions.filter((kind) => leadership || (kind === "approve" && curator)).map((kind) => <Button key={kind} variant="outline" size="sm" disabled={busy || !picked.some((a) => allowedBulk(a, kind)) || picked.filter((a) => allowedBulk(a, kind)).length > 100} onClick={() => setBulk(kind)}>{bulkLabels[kind]}</Button>)}
          {leadership && <Button variant="outline" size="sm" className="gap-2" disabled={!filtered.length || busy} onClick={() => void exportAccounts()}><Download className="h-4 w-4" />{picked.length ? "Exportar seleção" : "Exportar resultados"}</Button>}
        </div>
      </div>
      <div className="rounded-xl border bg-card"><Table>
        <TableHeader className="bg-muted/40"><TableRow>{canSelect && <TableHead><Checkbox aria-label="Selecionar usuários elegíveis desta página" disabled={!selectableRows.length} checked={selectableRows.length > 0 && (selectableRows.every((a) => selected.includes(a.id)) || (selectableRows.some((a) => selected.includes(a.id)) && "indeterminate"))} onCheckedChange={(checked) => setSelected((ids) => checked === true ? [...new Set([...ids, ...selectableRows.map((a) => a.id)])] : ids.filter((id) => !selectableRows.some((a) => a.id === id)))} /></TableHead>}{columns.map((column) => <TableHead key={column} className="whitespace-nowrap">{column}</TableHead>)}<TableHead>Ações</TableHead></TableRow></TableHeader>
        <TableBody>{rows.length === 0 && <TableRow><TableCell className="py-12 text-center text-muted-foreground" colSpan={columns.length + (canSelect ? 2 : 1)}>Nenhum usuário encontrado.</TableCell></TableRow>}{rows.map((a) => <TableRow key={a.id}>
          {canSelect && <TableCell>{canSelectAccount(a) && <Checkbox aria-label={`Selecionar ${accountName(a)}`} checked={selected.includes(a.id)} onCheckedChange={(checked) => setSelected((ids) => checked === true ? [...ids, a.id] : ids.filter((id) => id !== a.id))} />}</TableCell>}
          <TableCell className="min-w-36 font-medium">{accountName(a)}</TableCell><TableCell className="min-w-36 break-all"><p>{a.email || "—"}</p>{a.phone && <p className="text-xs text-muted-foreground">{a.phone}</p>}</TableCell><TableCell>{accountProfile(a)}</TableCell><TableCell>{accountSubprofile(a) || "—"}</TableCell>
          <TableCell><Badge variant={a.access_state === "active" ? "default" : "outline"}>{accountStatuses[a.access_state]}</Badge></TableCell><TableCell>{a.vip ? <Badge variant="secondary">VIP</Badge> : "—"}</TableCell><TableCell className="whitespace-nowrap">{a.source}</TableCell><TableCell className="whitespace-nowrap">{formatAccountDate(a.created_at)}</TableCell><TableCell className="whitespace-nowrap">{formatAccountDate(a.last_sign_in_at)}</TableCell>
          <TableCell><div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setDetailId(a.id)}>Abrir ficha</Button>
            {canDelete(a) && <Button size="sm" variant="destructive" disabled={busy} onClick={() => setDeleteId(a.id)}>Excluir usuário</Button>}
            {tab === "registered" && canRejectRegistration(a, actorId, leadership || curator) && <Button size="sm" variant="outline" disabled={busy} onClick={() => setRejectId(a.id)}>Recusar</Button>}
          </div></TableCell>
        </TableRow>)}</TableBody>
      </Table></div>
      {lastPage > 0 && <div className="flex items-center justify-end gap-3 text-sm"><Button size="sm" variant="outline" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>Anterior</Button><span>{currentPage + 1} de {lastPage + 1}</span><Button size="sm" variant="outline" disabled={currentPage >= lastPage} onClick={() => setPage(currentPage + 1)}>Próxima</Button></div>}
    </section>
    {detail && !action && <AccountHistoryDialog account={detail} actorId={actorId} leadership={leadership} canManage={leadership && canChangeAccount(detail, actorId, master)} lastMaster={lastMaster(detail)} onAction={(kind) => setAction({ account: detail, kind })} onClose={() => setDetailId(null)} />}
    {action && leadership && <AccountActionDialog account={action.account} kind={action.kind} master={master} onClose={() => setAction(null)} onSaved={reload} />}
    {rejectionTarget && <RejectRegistrationDialog key={rejectionTarget.id} name={accountName(rejectionTarget)} busy={busy} onClose={() => setRejectId(null)} onConfirm={(reason) => void rejectRegistration(rejectionTarget, reason)} />}
    {deleteTarget && <DeleteAccountDialog key={deleteTarget.id} account={deleteTarget} busy={busy} onClose={() => setDeleteId(null)} onConfirm={() => void deleteAccount()} />}
    <Dialog open={!!bulk} onOpenChange={(open) => { if (!open && !busy) setBulk(null); }}>
      {bulk && <DialogContent><DialogHeader><DialogTitle>{bulkLabels[bulk]} em massa</DialogTitle><DialogDescription>{picked.filter((a) => allowedBulk(a, bulk)).length} de {picked.length} conta(s) selecionada(s) serão alteradas. As demais não são elegíveis para esta ação.</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" disabled={busy} onClick={() => setBulk(null)}>Cancelar</Button><Button disabled={busy || !picked.some((a) => allowedBulk(a, bulk))} onClick={() => void runBulk(bulk)}>{busy ? "Registrando…" : "Confirmar"}</Button></DialogFooter></DialogContent>}
    </Dialog>
  </PageContainer>;
}

function uniqueOptions(values: (string | null)[]) {
  return [...new Set(values.filter((value): value is string => !!value))].sort((a, b) => a.localeCompare(b, "pt-BR")).map((value) => [value, value] as const);
}
