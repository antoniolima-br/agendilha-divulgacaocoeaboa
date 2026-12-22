import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { LoadingState } from "@/components/ui/LoadingState";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DispatchDetail, dispatchDate } from "@/components/marketing/DispatchDetail";
import { DispatchEditor } from "@/components/marketing/DispatchEditor";
import { MarketingResults } from "@/components/marketing/MarketingResults";
import { VipAudience } from "@/components/marketing/VipAudience";
import { channelLabels, marketingRpc, statusLabels, type Workspace } from "@/data/marketingDispatch";
import { ROUTES } from "@/routes/config";
import { useAppPermissions } from "@/hooks/useAppPermissions";

export default function MarketingDispatch() {
  const { user } = useAuth();
  const { isSenior, loading } = useAppPermissions();
  if (loading) return <LoadingState message="Verificando permissões…" />;
  return user ? <WorkspacePanel key={`${user.id}:${isSenior}`} accountId={user.id} readOnly={isSenior} /> : null;
}

function WorkspacePanel({ accountId, readOnly }: { accountId: string; readOnly: boolean }) {
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const requestedTab = params.get("aba");
  const activeTab = requestedTab === "disparos" ? "dispatch" : requestedTab === "resultados" ? "results" : "vip";
  const setActiveTab = (tab: string) => setParams(previous => {
    const next = new URLSearchParams(previous);
    if (tab === "dispatch") next.set("aba", "disparos");
    else if (tab === "results") next.set("aba", "resultados");
    else next.delete("aba");
    return next;
  }, { replace: true });
  const [selectedId, setSelectedId] = useState("");
  const [editor, setEditor] = useState<"new" | "edit" | null>(null);
  const key = ["marketing", accountId, "workspace"];
  const workspace = useQuery({ queryKey: key, queryFn: () => marketingRpc<Workspace>("workspace"), retry: false });
  if (workspace.isPending) return <LoadingState message="Carregando Base VIP e disparos…" />;
  if (workspace.isError) return <Card><CardContent className="space-y-3 p-5">
    <h1 className="text-xl font-bold">Base e Disparos</h1>
    <p role="alert" className="text-sm text-muted-foreground">{workspace.error.message.includes("não autorizado") ? "Sua conta não tem acesso à Base VIP." : "Não foi possível carregar a Base VIP agora."}</p>
    <Button variant="outline" asChild><Link to={`${ROUTES.EVENTOS}?aba=marketing`}>Voltar à divulgação</Link></Button>
  </CardContent></Card>;
  const { campaigns, segments, total } = workspace.data;
  const selected = campaigns.find(campaign => campaign.id === selectedId);

  return <div className="mx-auto max-w-6xl space-y-5 px-3 py-5 sm:px-5">
    <SectionHeader title="Base e Disparos" subtitle={`${total} contatos na Base VIP. Organize segmentos e programe campanhas por e-mail e WhatsApp.`} />
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" asChild><Link to={`${ROUTES.EVENTOS}?aba=marketing`}>Voltar à divulgação</Link></Button>
      <Button size="sm" variant="outline" asChild><Link to={ROUTES.ADMIN_NEWSLETTER}>Gestão de inscritos</Link></Button>
      <Button size="sm" variant="outline" asChild><Link to={ROUTES.ADMIN_EVENTS}>Gerenciar eventos</Link></Button>
    </div>
    <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
      <TabsList className="h-auto flex-wrap justify-start"><TabsTrigger value="vip">Base VIP</TabsTrigger><TabsTrigger value="dispatch">Disparos e envios</TabsTrigger><TabsTrigger value="results">Resultados</TabsTrigger></TabsList>
      <TabsContent value="vip"><VipAudience segments={segments} accountId={accountId} readOnly={readOnly} /></TabsContent>
      <TabsContent value="results"><MarketingResults key={accountId} accountId={accountId} initialView="results" readOnly={readOnly} /></TabsContent>
      <TabsContent value="dispatch" className="space-y-4">
        <p className="rounded-xl border bg-muted/30 p-3 text-sm text-muted-foreground">O horário agendado libera a fila para envio manual, um contato por vez. No WhatsApp, só entram na fila contatos que autorizaram esse canal. O envio automático depende de uma integração com os provedores de e-mail e WhatsApp.</p>
        <div className="flex flex-wrap gap-2">
          {!readOnly && (segments.length > 0 ? <Button disabled={editor !== null} onClick={() => { setEditor("new"); setSelectedId(""); }}>Novo disparo</Button> : <Button variant="outline" onClick={() => setActiveTab("vip")}>Criar primeiro segmento</Button>)}
          {selected && !editor && <Button variant="outline" onClick={() => setSelectedId("")}>Voltar à lista</Button>}
        </div>
        {!readOnly && editor ? <DispatchEditor key={editor === "edit" ? selectedId : "new"} campaign={editor === "edit" ? selected : undefined} segments={segments} accountId={accountId} onCancel={() => setEditor(null)} onSaved={async id => {
          await client.invalidateQueries({ queryKey: key }); setSelectedId(id); setEditor(null);
        }} /> : selected ? <DispatchDetail key={selected.id} accountId={accountId} campaign={selected} onEdit={() => setEditor("edit")} readOnly={readOnly} /> : campaigns.length ? <ul className="space-y-2">
          {campaigns.map(campaign => <li key={campaign.id}><Card><CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0 space-y-1"><p className="break-words font-semibold">{campaign.name}</p><p className="text-sm text-muted-foreground">{channelLabels[campaign.channel]} · {segments.find(segment => segment.id === campaign.segment_id)?.name} · {campaign.scheduled_at ? `${dispatchDate(campaign.scheduled_at)} (Brasília)` : "Sem horário definido"}</p></div>
            <div className="flex flex-wrap items-center gap-2"><Badge variant="secondary">{statusLabels[campaign.status]}</Badge><Button variant="outline" size="sm" onClick={() => setSelectedId(campaign.id)}>Abrir campanha</Button></div>
          </CardContent></Card></li>)}
        </ul> : <Card><CardContent className="p-5 text-sm text-muted-foreground">Nenhuma campanha criada ainda.</CardContent></Card>}
      </TabsContent>
    </Tabs>
  </div>;
}
