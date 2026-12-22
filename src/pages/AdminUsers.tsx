import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Navigate } from "react-router-dom";
import { DivulgadorRequestsPanel } from "@/components/admin/DivulgadorRequestsPanel";
import { Button } from "@/components/ui/button";
import { Users, Download, Share2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { handleError, getErrorMessage } from "@/lib/error-handler";
import { buildTempPasswordMessage, formatPhoneDisplay } from "@/lib/whatsapp";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { LoadingState } from "@/components/ui/LoadingState";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageContainer } from "@/components/ui/PageContainer";
import { callEdge } from "@/lib/edge";
import { exportUsersToPdf } from "@/lib/pdfExportUsers";
import {
  UserKpis,
  type UserKpisData,
} from "@/components/admin/users/UserKpis";
import {
  UserFiltersBar,
  type QuickChip,
} from "@/components/admin/users/UserFiltersBar";
import { UserCard } from "@/components/admin/users/UserCard";
import { SeniorUserActions } from "@/components/admin/users/SeniorUserActions";
import { CreateUserDialog } from "@/components/admin/users/CreateUserDialog";
import { ConfirmUserActionDialogs } from "@/components/admin/users/ConfirmUserActionDialogs";
import { ResetPasswordDialog } from "@/components/admin/users/ResetPasswordDialog";
import type {
  UserWithRole,
  ResetResultState,
} from "@/components/admin/users/types";

function formatPhone(phone: string | null): string {
  if (!phone) return "Não informado";
  return formatPhoneDisplay(phone);
}

/** Agrupa cada conta de acordo com o perfil atribuído. */
export function userGroup(u: Pick<UserWithRole, "status" | "user_type" | "system_roles">): string {
  if (u.status === "admin" || u.status === "master") return "admin";
  if (u.system_roles?.includes("comercial")) return "comercial";
  if (u.system_roles?.includes("curadoria")) return "curadoria";
  if (u.status === "artist" || u.user_type === "artist") return "artist";
  if (u.user_type === "estabelecimento") return "estabelecimento";
  if (u.status === "collaborator" || u.user_type === "divulgador" || u.user_type === "promotor" || u.user_type === "promoter")
    return "divulgador";
  return "usuario";
}

const GROUP_LABELS: Record<string, string> = {
  admin: "Administradores",
  comercial: "Comercial",
  curadoria: "Curadoria",
  divulgador: "Divulgadores",
  artist: "Músicos / Artistas",
  estabelecimento: "Estabelecimentos",
  usuario: "Usuários públicos",
};

const GROUP_ORDER = ["admin", "comercial", "curadoria", "divulgador", "artist", "estabelecimento", "usuario"];

import { useAppPermissions } from "@/hooks/useAppPermissions";

export default function AdminUsers() {
  const { user, isAdmin, loading: authLoading } = useAuth();
  const { isSenior, loading: permissionsLoading } = useAppPermissions();
  const [users, setUsers] = useState<UserWithRole[]>([]);
  const [loading, setLoading] = useState(true);
  const [toggling, setToggling] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [isMaster, setIsMaster] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editNeighborhood, setEditNeighborhood] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [togglingMaster, setTogglingMaster] = useState<string | null>(null);
  const [showAdminConfirm, setShowAdminConfirm] = useState<UserWithRole | null>(null);
  const [showMasterConfirm, setShowMasterConfirm] = useState<UserWithRole | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState<UserWithRole | null>(null);
  const [showResetConfirm, setShowResetConfirm] = useState<UserWithRole | null>(null);
  const [resetting, setResetting] = useState<string | null>(null);
  const [resetResult, setResetResult] = useState<ResetResultState | null>(null);
  const [updatingType, setUpdatingType] = useState<string | null>(null);
  
  // Paginação
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 20;
  
  // Filtros
  const [filterType, setFilterType] = useState<string>("all");
  const [filterStatus, setFilterStatus] = useState<string>("all");
  const [filterSearch, setFilterSearch] = useState<string>("");
  const [filterPeriod, setFilterPeriod] = useState<string>("all"); // all, today, week, month

  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      // Contas Master ficam visíveis apenas para Master e Sênior.
      if (!isMaster && !isSenior && u.status === 'master') return false;

      // Filtro de Busca (Nome ou Email)
      if (filterSearch && !u.responsible_name?.toLowerCase().includes(filterSearch.toLowerCase()) && !u.email?.toLowerCase().includes(filterSearch.toLowerCase())) return false;

      // Filtro de Tipo (grupo): admins ficam separados dos demais
      if (filterType !== "all" && userGroup(u) !== filterType) return false;

      // Filtro de Status
      if (filterStatus !== "all" && u.status !== filterStatus) return false;

      // Filtro de Período
      if (filterPeriod !== "all") {
        const createdAt = new Date(u.created_at);
        const now = new Date();
        if (filterPeriod === "today") {
          if (createdAt.toDateString() !== now.toDateString()) return false;
        } else if (filterPeriod === "week") {
          const weekAgo = new Date();
          weekAgo.setDate(now.getDate() - 7);
          if (createdAt < weekAgo) return false;
        } else if (filterPeriod === "month") {
          const monthAgo = new Date();
          monthAgo.setMonth(now.getMonth() - 1);
          if (createdAt < monthAgo) return false;
        }
      }

    return true;
    });
  }, [users, isMaster, isSenior, filterSearch, filterType, filterStatus, filterPeriod]);

  // KPIs gerais (sobre todos os usuários visíveis para o admin atual)
  const visibleUsers = useMemo(
    () => (isMaster || isSenior ? users : users.filter((u) => u.status !== 'master')),
    [users, isMaster, isSenior]
  );
  const kpis = useMemo(() => ({
    total: visibleUsers.length,
    publico: visibleUsers.filter((u) => userGroup(u) === "usuario").length,
    divulgadores: visibleUsers.filter((u) => userGroup(u) === "divulgador").length,
    artistas: visibleUsers.filter((u) => u.status === 'artist' || u.user_type === 'artist').length,
    admins: visibleUsers.filter((u) => u.status === 'admin' || u.status === 'master').length,
    semBairro: visibleUsers.filter((u) => !u.address_neighborhood).length,
  }), [visibleUsers]);

  // Chips de filtro rápido por status/papel
  const quickStatusChips: Array<{ key: string; label: string; count: number; color: string }> = useMemo(() => {
    const base = [
      { key: 'all', label: 'Todos', count: visibleUsers.length, color: 'bg-muted text-foreground' },
      { key: 'user', label: 'Público', count: visibleUsers.filter((u) => u.status === 'user').length, color: 'bg-blue-500/10 text-blue-700 border-blue-500/30' },
      { key: 'collaborator', label: 'Divulgador', count: visibleUsers.filter((u) => u.status === 'collaborator').length, color: 'bg-emerald-500/10 text-emerald-700 border-emerald-500/30' },
      { key: 'artist', label: 'Artista', count: visibleUsers.filter((u) => u.status === 'artist').length, color: 'bg-purple-500/10 text-purple-700 border-purple-500/30' },
    ];
    if (isMaster) {
      base.push(
        { key: 'admin', label: 'Admin', count: visibleUsers.filter((u) => u.status === 'admin').length, color: 'bg-amber-500/10 text-amber-700 border-amber-500/30' },
        { key: 'master', label: 'Master', count: visibleUsers.filter((u) => u.status === 'master').length, color: 'bg-rose-500/10 text-rose-700 border-rose-500/30' },
      );
    }
    return base;
  }, [visibleUsers, isMaster]);

  // Resetar página ao filtrar
  useEffect(() => {
    setCurrentPage(1);
  }, [filterSearch, filterType, filterStatus, filterPeriod]);

  const paginatedUsers = useMemo(() => {
    const start = (currentPage - 1) * itemsPerPage;
    return filteredUsers.slice(start, start + itemsPerPage);
  }, [filteredUsers, currentPage]);

  const totalPages = Math.ceil(filteredUsers.length / itemsPerPage);

  // Separa em blocos pra não misturar admin com divulgador/público
  const groupedUsers = useMemo(() => {
    return GROUP_ORDER.map((g) => ({
      key: g,
      label: GROUP_LABELS[g],
      users: paginatedUsers.filter((u) => userGroup(u) === g),
    })).filter((g) => g.users.length > 0);
  }, [paginatedUsers]);

  const exportToPDF = useCallback(async () => {
    toast.info("Preparando PDF...");
    try {
      await exportUsersToPdf(filteredUsers);
      toast.success("PDF gerado com sucesso!");
    } catch (error) {
      handleError(error, { context: "AdminUsers.exportPdf", fallback: "Não deu pra gerar o PDF. Tenta de novo." });
    }
  }, [filteredUsers]);

  const shareOnWhatsapp = useCallback(() => {
    const MAX_USERS = 50;
    const selectedUsers = filteredUsers.slice(0, MAX_USERS);
    
    let text = `*Relatório de Usuários Agendilha (${new Date().toLocaleDateString("pt-BR")})*\n`;
    text += `Total filtrado: ${filteredUsers.length} usuários\n\n`;
    
    text += selectedUsers.map((u, index) => 
      `${index + 1}. *${u.responsible_name || u.email}*\n   Tipo: ${u.user_type || 'usuario'}\n   Tel: ${formatPhone(u.phone)}`
    ).join("\n\n");
    
    if (filteredUsers.length > MAX_USERS) {
      text += `\n\n... e mais ${filteredUsers.length - MAX_USERS} usuários (limite de envio atingido).`;
    }
    
    const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
    window.open(url, "_blank");
  }, [filteredUsers]);

  async function updateUserType(targetUser: UserWithRole, newType: string) {
    setUpdatingType(targetUser.id);
    try {
      const { error } = await supabase
        .from("profiles")
        .update({ user_type: newType })
        .eq("user_id", targetUser.id);
      
      if (error) throw error;
      toast.success("Tipo de usuário atualizado");
      await fetchUsers();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, "Erro ao atualizar tipo"));
    }
    setUpdatingType(null);
  }

  useEffect(() => {
    if (!user) return;
    if (isSenior) {
      setIsMaster(true); // Mesma abrangência da lista; as ações não são montadas no modo Sênior.
      return;
    }
    let current = true;
    supabase.rpc("is_master", { _user_id: user.id }).then(({ data }) => {
      if (current) setIsMaster(data === true);
    });
    return () => { current = false; };
  }, [user, isSenior]);

  function startEdit(u: UserWithRole) {
    setEditingId(u.id);
    setEditName(u.responsible_name || "");
    setEditPhone(u.phone || "");
    setEditNeighborhood(u.address_neighborhood || "");
  }

  function cancelEdit() {
    setEditingId(null);
    setEditName("");
    setEditPhone("");
    setEditNeighborhood("");
  }

  async function saveEdit(targetUser: UserWithRole) {
    const trimmed = editName.trim();
    if (trimmed.length < 2) {
      toast.error("Nome muito curto");
      return;
    }
    const phoneDigits = editPhone.replace(/\D/g, "");
    if (phoneDigits.length > 0 && (phoneDigits.length < 10 || phoneDigits.length > 11)) {
      toast.error("WhatsApp inválido — use DDD + número (10 ou 11 dígitos)");
      return;
    }
    setSavingEdit(true);
    try {
      await callEdge("update-user", {
        user_id: targetUser.id,
        responsible_name: trimmed,
        phone: phoneDigits,
        address_neighborhood: editNeighborhood.trim(),
      });
      toast.success("Dados atualizados");
      cancelEdit();
      await fetchUsers();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, "Erro ao atualizar nome"));
    }
    setSavingEdit(false);
  }

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    try {
      const data = await callEdge<UserWithRole[]>("list-users");
      setUsers(data);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, "Erro ao carregar usuários"));
    } finally {
      setLoading(false);
    }
  }, []);

  const userId = user?.id;
  useEffect(() => {
    if (userId && !authLoading && !permissionsLoading && (isAdmin || isSenior)) void fetchUsers();
  }, [userId, authLoading, permissionsLoading, isAdmin, isSenior, fetchUsers]);

  async function toggleAdmin(targetUser: UserWithRole) {
    if (targetUser.id === user?.id) {
      toast.error("Você não pode remover seu próprio papel de admin");
      return;
    }
    setToggling(targetUser.id);
    try {
      if (targetUser.is_admin) {
        const { error } = await supabase
          .from("user_roles")
          .delete()
          .eq("user_id", targetUser.id)
          .eq("role", "admin");
        if (error) throw error;
        toast.success(`Admin removido de ${targetUser.responsible_name || targetUser.email}`);
      } else {
        const { error } = await supabase
          .from("user_roles")
          .insert({ user_id: targetUser.id, role: "admin" });
        if (error) throw error;
        // Admin já tem todos os privilégios: limpa o tipo "divulgador/promotor".
        if (targetUser.user_type === "divulgador" || targetUser.user_type === "promotor") {
          await supabase
            .from("profiles")
            .update({ user_type: "usuario" })
            .eq("user_id", targetUser.id);
        }
        toast.success(`${targetUser.responsible_name || targetUser.email} agora é admin`);
      }
      await fetchUsers();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, "Erro ao alterar papel"));
    }
    setToggling(null);
  }

  async function toggleMaster(targetUser: UserWithRole) {
    if (targetUser.id === user?.id) {
      toast.error("Você não pode alterar seu próprio papel de Master");
      return;
    }
    const isMasterUser = targetUser.status === "master";
    if (isMasterUser) {
      const mastersCount = users.filter((x) => x.status === "master").length;
      if (mastersCount <= 1) {
        toast.error("Deve existir ao menos um Admin Master");
        return;
      }
    }
    setTogglingMaster(targetUser.id);
    try {
      if (isMasterUser) {
        const { error } = await supabase
          .from("user_roles")
          .delete()
          .eq("user_id", targetUser.id)
          .eq("role", "master");
        if (error) throw error;
        toast.success(`Master removido de ${targetUser.responsible_name || targetUser.email}`);
      } else {
        if (!targetUser.is_admin) {
          const { error: errAdmin } = await supabase
            .from("user_roles")
            .insert({ user_id: targetUser.id, role: "admin" });
          if (errAdmin) throw errAdmin;
        }
        const { error } = await supabase
          .from("user_roles")
          .insert({ user_id: targetUser.id, role: "master" });
        if (error) throw error;
        toast.success(`${targetUser.responsible_name || targetUser.email} agora é Admin Master`);
      }
      await fetchUsers();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, "Erro ao alterar Master"));
    }
    setTogglingMaster(null);
  }

  async function deleteUser(targetUser: UserWithRole) {
    if (targetUser.id === user?.id) {
      toast.error("Você não pode desativar a própria conta.");
      return;
    }
    if (targetUser.management_block === "last_admin") {
      toast.error("O último administrador ativo não pode ser desativado.");
      return;
    }
    setDeleting(targetUser.id);
    try {
      await callEdge("manage-senior-users", { action: "deactivate", user_id: targetUser.id });
      toast.success("Conta desativada. O histórico foi preservado.");
      await fetchUsers();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, "Não foi possível desativar a conta."));
    }
    setDeleting(null);
  }

  async function resetPassword(targetUser: UserWithRole) {
    setResetting(targetUser.id);
    try {
      const data = await callEdge<{
        tempPassword: string;
        whatsappUrl: string | null;
        phone: string | null;
        phoneIsValid: boolean;
        recipientName: string | null;
      }>("admin-reset-password", { user_id: targetUser.id });
      const recipientName: string | null =
        data.recipientName ?? targetUser.responsible_name ?? null;
      const message = buildTempPasswordMessage({
        tempPassword: data.tempPassword,
        recipientName,
      });
      setResetResult({
        user: targetUser,
        tempPassword: data.tempPassword,
        whatsappUrl: data.whatsappUrl,
        phone: data.phone ?? null,
        phoneIsValid: !!data.phoneIsValid,
        recipientName,
        customNote: "",
        message,
      });
      toast.success("Senha temporária gerada");
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, "Erro ao resetar senha"));
    }
    setResetting(null);
  }

  if (authLoading || permissionsLoading) return <LoadingState fullPage message="Verificando permissões..." />;
  if (!user || (!isAdmin && !isSenior)) return <Navigate to="/" replace />;

  if (isSenior) return (
    <PageContainer className="space-y-6" maxWidth="5xl">
      <SectionHeader
        title="Gestão de Usuários"
        subtitle="Gerencie os papéis e o acesso das contas existentes. Novas contas são exclusivas para administradores e divulgadores."
        rightElement={<Button variant="outline" size="sm" onClick={exportToPDF}>Exportar PDF</Button>}
      />
      <UserKpis kpis={kpis as UserKpisData} />
      <label className="block space-y-2 text-sm font-medium">
        <span>Buscar usuários</span>
        <input value={filterSearch} onChange={(event) => { setFilterSearch(event.target.value); setCurrentPage(1); }} className="block w-full rounded-md border border-input bg-background px-3 py-2" />
      </label>
      {loading ? <LoadingState message="Carregando lista de usuários..." /> : filteredUsers.length === 0 ? (
        <EmptyState icon={Users} title="Nenhum usuário encontrado" />
      ) : (
        <ul className="divide-y rounded-lg border border-border bg-card">
          {filteredUsers.map((account) => (
            <li key={account.id} className="space-y-1 p-4">
              <p className="font-semibold">{account.responsible_name || account.email || "Sem nome"}</p>
              <p className="text-sm text-muted-foreground break-words">{account.email} · {formatPhone(account.phone)}</p>
              <p className="text-sm text-muted-foreground">{GROUP_LABELS[userGroup(account)]}</p>
              <SeniorUserActions account={account} onChanged={fetchUsers} />
            </li>
          ))}
        </ul>
      )}
    </PageContainer>
  );

  return (
    <PageContainer className="space-y-8" maxWidth="5xl">
      <SectionHeader 
        title="Gestão de Usuários" 
        subtitle="Controle de acessos, papéis administrativos e moderação da comunidade."
        rightElement={
          <div className="flex items-center gap-2 flex-wrap">
            <CreateUserDialog onCreated={fetchUsers} />
            <Button
              variant="outline"
              size="sm"
              aria-label="Exportar PDF"
              className="rounded-full gap-2 border-primary/20 hover:border-primary/50 px-3 sm:px-4"
              onClick={exportToPDF}
            >
              <Download className="h-4 w-4" />
              <span className="hidden sm:inline">PDF</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              aria-label="Compartilhar no WhatsApp"
              className="rounded-full gap-2 border-emerald-500/20 hover:border-emerald-500/50 text-emerald-600 px-3 sm:px-4"
              onClick={shareOnWhatsapp}
            >
              <Share2 className="h-4 w-4" />
              <span className="hidden sm:inline">WhatsApp</span>
            </Button>
            <div className="flex items-center gap-2 px-3 sm:px-4 py-2 bg-muted/50 rounded-full border border-border">
              <Users className="h-4 w-4 text-primary shrink-0" />
              <span className="text-sm font-bold whitespace-nowrap">
                {users.length}
                <span className="hidden sm:inline"> usuários</span>
              </span>
            </div>
          </div>
        }
      />

      <DivulgadorRequestsPanel />

      {/* KPIs */}
      <UserKpis kpis={kpis as UserKpisData} />

      <UserFiltersBar
        isMaster={isMaster}
        chips={quickStatusChips as QuickChip[]}
        filterSearch={filterSearch}
        setFilterSearch={setFilterSearch}
        filterType={filterType}
        setFilterType={setFilterType}
        filterStatus={filterStatus}
        setFilterStatus={setFilterStatus}
        filterPeriod={filterPeriod}
        setFilterPeriod={setFilterPeriod}
      />

      {loading ? (
        <LoadingState message="Carregando lista de usuários..." />
      ) : filteredUsers.length === 0 ? (
        <EmptyState 
          icon={Users}
          title="Nenhum usuário encontrado"
          description={filterSearch || filterType !== "all" || filterStatus !== "all" || filterPeriod !== "all" 
            ? "Tente ajustar os filtros para encontrar o que procura." 
            : "Ainda não há usuários cadastrados ou houve um erro na busca."}
          actionLabel="Limpar Filtros"
          onAction={() => {
            setFilterSearch("");
            setFilterType("all");
            setFilterStatus("all");
            setFilterPeriod("all");
          }}
        />
      ) : (
        <div className="space-y-6">
          {groupedUsers.map((group) => (
          <section key={group.key} className="space-y-3">
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-bold uppercase tracking-widest text-muted-foreground">
                {group.label}
              </h2>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-muted text-foreground/70">
                {group.users.length}
              </span>
              <div className="flex-1 h-px bg-border" />
            </div>
          <div className="grid grid-cols-1 gap-4">
            {group.users.map((u) => (
              <UserCard
                key={u.id}
                u={u}
                currentUserId={user?.id}
                isMaster={isMaster}
                editingId={editingId}
                editName={editName}
                editPhone={editPhone}
                editNeighborhood={editNeighborhood}
                savingEdit={savingEdit}
                setEditName={setEditName}
                setEditPhone={setEditPhone}
                setEditNeighborhood={setEditNeighborhood}
                onStartEdit={startEdit}
                onCancelEdit={cancelEdit}
                onSaveEdit={saveEdit}
                toggling={toggling}
                togglingMaster={togglingMaster}
                deleting={deleting}
                resetting={resetting}
                updatingType={updatingType}
                onUpdateType={updateUserType}
                onAskToggleAdmin={setShowAdminConfirm}
                onAskToggleMaster={setShowMasterConfirm}
                onAskDelete={setShowDeleteConfirm}
                onAskReset={setShowResetConfirm}
              />
            ))}
          </div>
          </section>
          ))}
          
          {/* Paginação */}
          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-2 pt-4">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                disabled={currentPage === 1}
              >
                Anterior
              </Button>
              <div className="flex items-center gap-1">
                {Array.from({ length: totalPages }, (_, i) => i + 1)
                  .filter(p => p === 1 || p === totalPages || Math.abs(p - currentPage) <= 1)
                  .map((p, i, arr) => (
                    <div key={p} className="flex items-center">
                      {i > 0 && arr[i-1] !== p - 1 && <span className="px-1">...</span>}
                      <Button
                        variant={currentPage === p ? "default" : "outline"}
                        size="sm"
                        className="h-8 w-8 p-0"
                        onClick={() => setCurrentPage(p)}
                      >
                        {p}
                      </Button>
                    </div>
                  ))}
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                disabled={currentPage === totalPages}
              >
                Próxima
              </Button>
            </div>
          )}
        </div>
      )}

      <ConfirmUserActionDialogs
        adminTarget={showAdminConfirm}
        setAdminTarget={setShowAdminConfirm}
        onConfirmAdmin={toggleAdmin}
        masterTarget={showMasterConfirm}
        setMasterTarget={setShowMasterConfirm}
        onConfirmMaster={toggleMaster}
        deleteTarget={showDeleteConfirm}
        setDeleteTarget={setShowDeleteConfirm}
        onConfirmDelete={deleteUser}
        resetTarget={showResetConfirm}
        setResetTarget={setShowResetConfirm}
        onConfirmReset={resetPassword}
      />

      <ResetPasswordDialog
        resetResult={resetResult}
        setResetResult={setResetResult}
      />
    </PageContainer>
  );
}
