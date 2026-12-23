import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Navigate } from "react-router-dom";
import { KnownLocationsManager } from "@/components/events-admin/KnownLocationsManager";
import { PageContainer } from "@/components/ui/PageContainer";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { LoadingState } from "@/components/ui/LoadingState";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAppPermissions, useDivulgadorManagementAccess } from "@/hooks/useAppPermissions";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { formatPhoneDisplay } from "@/lib/whatsapp";
import { ROUTES } from "@/routes/config";

type Promoter = Database["public"]["Functions"]["list_commercial_promoters"]["Returns"][number];
type Action = "edit" | "suspend" | "remove";
const PAGE_SIZE = 20;
const titles: Record<Action, string> = { edit: "Editar divulgador", suspend: "Suspender conta", remove: "Remover acesso de divulgador" };

export default function ComercialDivulgadores() {
  const { user } = useAuth();
  const { hasArea } = useAppPermissions();
  const canManageAccounts = hasArea("governanca");
  const access = useDivulgadorManagementAccess();
  const client = useQueryClient();
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<{ promoter: Promoter; action: Action } | null>(null);
  const [name, setName] = useState("");
  const [project, setProject] = useState("");

  const list = useQuery({
    queryKey: ["commercial-promoters", user?.id, search, page],
    enabled: access.data === true,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("list_commercial_promoters", { p_search: search, p_offset: page * PAGE_SIZE });
      if (error) throw error;
      return data ?? [];
    },
  });
  const change = useMutation({
    mutationFn: async ({ promoter, action }: NonNullable<typeof selected>) => {
      const { error } = await supabase.rpc("manage_commercial_promoter", {
        p_user: promoter.user_id, p_action: action,
        ...(action === "edit" ? { p_name: name.trim(), p_project: project.trim() } : {}),
      });
      if (error) throw error;
      return action;
    },
    onSuccess: async (action) => {
      toast.success(action === "edit" ? "Dados atualizados." : action === "suspend" ? "Conta suspensa." : "Acesso de divulgador removido.");
      setSelected(null);
      await client.invalidateQueries({ queryKey: ["commercial-promoters"] });
    },
    onError: (error: { message?: string }) => toast.error(error.message || "Não foi possível concluir a ação."),
  });

  if (access.isLoading) return <LoadingState />;
  if (access.isError) return <PageContainer><p role="alert">Não foi possível verificar seu acesso ao painel Comercial.</p></PageContainer>;
  if (access.data !== true) return <Navigate to={ROUTES.AGENDA} replace />;

  function open(promoter: Promoter, action: Action) {
    setName(promoter.name ?? "");
    setProject(promoter.project ?? "");
    setSelected({ promoter, action });
  }

  return (
    <PageContainer className="space-y-6" maxWidth="5xl">
      <SectionHeader title="Gestão de Divulgadores" subtitle="Comercial · Acompanhe os cadastros e os planos de divulgação." />
      <div className="flex justify-end"><KnownLocationsManager /></div>
      <section className="space-y-4 rounded-2xl border p-4 sm:p-5">
        <h2 className="font-bold">Divulgadores cadastrados</h2>
        <p className="text-sm text-muted-foreground">Destaque indica que há um destaque vigente em um rolê ou anúncio. Sem destaque vigente, o cadastro aparece como Gratuito.</p>
        <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); setPage(0); setSearch(input.trim()); }}>
          <Input className="w-full sm:max-w-sm" aria-label="Buscar divulgadores" placeholder="Busque por nome, projeto ou WhatsApp" maxLength={120} value={input} onChange={(event) => setInput(event.target.value)} />
          <Button type="submit" variant="outline">Buscar</Button>
        </form>
        {list.isLoading ? <LoadingState /> : list.isError ? <p role="alert" className="text-destructive">Não foi possível carregar os divulgadores.</p> : !list.data?.length ? <p className="text-sm text-muted-foreground">Nenhum divulgador encontrado.</p> : (
          <ul className="space-y-3">{list.data.slice(0, PAGE_SIZE).map((promoter) => (
            <li key={promoter.user_id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
              <div className="min-w-0 space-y-1">
                <p className="break-words font-semibold">{promoter.name || promoter.project || "Sem nome"}</p>
                <p className="break-words text-sm text-muted-foreground">{[promoter.project, promoter.phone && formatPhoneDisplay(promoter.phone)].filter(Boolean).join(" · ")}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={promoter.highlight_until ? "default" : "secondary"}>{promoter.highlight_until ? "Destaque" : "Gratuito"}</Badge>
                  <Badge variant="outline">{promoter.account_status === "ativa" ? "Ativa" : promoter.account_status === "suspensa" ? "Suspensa" : promoter.account_status === "bloqueada" ? "Bloqueada" : "Pendente"}</Badge>
                  {promoter.highlight_until && <span className="text-xs text-muted-foreground">Até {new Date(promoter.highlight_until).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}</span>}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => open(promoter, "edit")}>Editar cadastro</Button>
                {canManageAccounts && <>
                  <Button size="sm" variant="outline" disabled={["suspensa", "bloqueada"].includes(promoter.account_status ?? "")} onClick={() => open(promoter, "suspend")}>Suspender</Button>
                  <Button size="sm" variant="ghost" className="text-destructive" onClick={() => open(promoter, "remove")}>Remover acesso</Button>
                </>}
              </div>
            </li>
          ))}</ul>
        )}
        {(page > 0 || (list.data?.length ?? 0) > PAGE_SIZE) && <div className="flex items-center gap-3">
          <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</Button>
          <span className="text-sm">Página {page + 1}</span>
          <Button size="sm" variant="outline" disabled={(list.data?.length ?? 0) <= PAGE_SIZE} onClick={() => setPage(page + 1)}>Próxima</Button>
        </div>}
      </section>
      <Dialog open={!!selected} onOpenChange={(open) => { if (!open && !change.isPending) setSelected(null); }}>
        {selected && <DialogContent>
          <DialogHeader><DialogTitle>{titles[selected.action]}</DialogTitle><DialogDescription>
            {selected.action === "edit" ? "Atualize o nome e o projeto sem alterar os dados de login." : selected.action === "suspend" ? "A pessoa não poderá entrar na conta. Os eventos e o histórico serão preservados." : "A pessoa perde o acesso à Área do Divulgador. A conta, os eventos e o histórico não serão apagados."}
          </DialogDescription></DialogHeader>
          <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); change.mutate(selected); }}>
            {selected.action === "edit" ? <div className="space-y-3">
              <label className="block space-y-1 text-sm">Nome<Input required minLength={2} maxLength={120} value={name} onChange={(event) => setName(event.target.value)} /></label>
              <label className="block space-y-1 text-sm">Projeto<Input maxLength={120} value={project} onChange={(event) => setProject(event.target.value)} /></label>
            </div> : <p className="text-sm font-medium">{selected.promoter.name || selected.promoter.project || "Divulgador sem nome"}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={change.isPending} onClick={() => setSelected(null)}>Cancelar</Button>
              <Button type="submit" variant={selected.action === "edit" ? "default" : "destructive"} disabled={change.isPending}>{selected.action === "edit" ? "Salvar" : "Confirmar"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>}
      </Dialog>
    </PageContainer>
  );
}
