import { useState } from "react";
import { Navigate } from "react-router-dom";
import { ShoppingBag } from "lucide-react";
import { toast } from "sonner";
import { PageContainer } from "@/components/ui/PageContainer";
import { LoadingState } from "@/components/ui/LoadingState";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { AdCard } from "@/components/anuncios/AdCard";
import { useAllAds, useAdModerationAccess, useAdModerationHistory, useModerateAd, type ModerationAd, type AdModerationAction } from "@/data/useAds";
import { useAdPlans, formatPriceBRL } from "@/data/useAdPlans";
import { handleError } from "@/lib/error-handler";
import { ROUTES } from "@/routes/config";
import { useAppPermissions } from "@/hooks/useAppPermissions";

const statuses = { pendente: "Em análise", ajustes: "Ajustes solicitados", aprovado: "Aprovado", publicado: "Publicado", recusado: "Recusado" };
const actions: Record<AdModerationAction, string> = {
  aprovar: "Aprovar", publicar: "Liberar publicação", recusar: "Recusar",
  pedir_ajustes: "Pedir ajustes", observar: "Registrar observação",
  ativar_destaque: "Ativar destaque", remover_destaque: "Tirar destaque",
};

export default function AdminAds() {
  const { isSenior, loading: permissionsLoading } = useAppPermissions();
  const { data: access, isPending } = useAdModerationAccess();
  const canView = access === true || isSenior;
  const { data: ads = [], isLoading, isError } = useAllAds(canView && !permissionsLoading);
  const [filter, setFilter] = useState<keyof typeof statuses | "todos">("pendente");
  if (permissionsLoading || (!isSenior && isPending)) return <LoadingState message="Verificando seu acesso…" fullPage />;
  if (!canView) return <Navigate to={ROUTES.ANUNCIOS} replace />;
  const visible = ads.filter((ad) => filter === "todos" || ad.status === filter);

  return (
    <PageContainer>
      <div className="space-y-6">
        <header className="space-y-2">
          <h1 className="inline-flex items-center gap-2 text-2xl font-black sm:text-3xl"><ShoppingBag className="h-6 w-6 text-primary" /> Anúncios (Gestão)</h1>
          <p className="text-sm text-muted-foreground">{isSenior ? "Consulte os anúncios e o histórico de moderação." : "Analise os anúncios, registre sua decisão e libere a publicação depois da aprovação."}</p>
        </header>
        <label className="block text-sm font-medium">Filtrar por situação
          <select className="ml-2 rounded-md border bg-background px-2 py-1" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
            {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            <option value="todos">Todos</option>
          </select>
        </label>
        {isLoading ? <LoadingState message="Carregando anúncios…" /> : isError ? <p role="alert">Não foi possível carregar os anúncios.</p> : visible.length ? visible.map((ad) => <ModerationCard key={ad.id} ad={ad} readOnly={isSenior} />) : <p>Nenhum anúncio nessa situação.</p>}
      </div>
    </PageContainer>
  );
}

function ModerationCard({ ad, readOnly }: { ad: ModerationAd; readOnly: boolean }) {
  const moderate = useModerateAd();
  const { data: plans = [] } = useAdPlans(!readOnly);
  const [planId, setPlanId] = useState("");
  const [notes, setNotes] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const history = useAdModerationHistory(ad.id, historyOpen);
  async function apply(action: AdModerationAction) {
    if (readOnly) return;
    if (["recusar", "pedir_ajustes", "observar"].includes(action) && notes.trim().length < 5) {
      toast.error("Escreva pelo menos 5 caracteres no campo correspondente.");
      return;
    }
    try {
      await moderate.mutateAsync({ id: ad.id, action, notes: notes.trim() || undefined, planId: action === "ativar_destaque" ? planId : undefined });
      setNotes("");
      toast.success("Ação registrada no histórico.");
    } catch (error) {
      handleError(error, "Não deu pra atualizar o anúncio");
    }
  }
  return (
    <Card className="rounded-2xl"><CardContent className="space-y-4 pt-6">
      <AdCard ad={ad} />
      <p className="text-sm font-semibold">{statuses[ad.status]}</p>
      <p className="whitespace-pre-wrap text-sm text-muted-foreground">{ad.description}</p>
      {ad.curation_note && <p className="whitespace-pre-wrap text-sm">Nota de curadoria (interna): {ad.curation_note}</p>}
      {ad.rejection_reason && ad.rejection_reason !== ad.curation_note && <p className="text-sm">Motivo da recusa: {ad.rejection_reason}</p>}
      {ad.adjustment_request && ad.adjustment_request !== ad.curation_note && <p className="text-sm">Ajustes solicitados: {ad.adjustment_request}</p>}
      {!readOnly && <>
        <label className="block space-y-1 text-sm font-medium">Nota interna da ação
          <Textarea maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Registre aqui uma nota interna sobre sua decisão." />
        </label>
        <div className="flex flex-wrap gap-2">
          {([...(ad.status === "pendente" ? ["aprovar"] : ad.status === "aprovado" ? ["publicar"] : []), "recusar", "pedir_ajustes", "observar"] as AdModerationAction[]).map((action) => (
            <Button key={action} size="sm" variant={action === "recusar" ? "destructive" : "outline"} disabled={moderate.isPending} onClick={() => void apply(action)}>{actions[action]}</Button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!ad.is_highlight && <select aria-label="Plano contratado" className="rounded-md border bg-background px-2 py-1 text-sm" value={planId} onChange={(e) => setPlanId(e.target.value)}>
            <option value="">Escolha o plano contratado</option>
            {plans.map((p) => <option key={p.id} value={p.id}>{p.name} · {formatPriceBRL(p.price_cents)}</option>)}
          </select>}
          <Button size="sm" variant="outline" disabled={moderate.isPending || (!ad.is_highlight && !planId)} onClick={() => void apply(ad.is_highlight ? "remover_destaque" : "ativar_destaque")}>
            {actions[ad.is_highlight ? "remover_destaque" : "ativar_destaque"]}
          </Button>
        </div>
      </>}
      <details onToggle={(e) => setHistoryOpen(e.currentTarget.open)} className="text-sm">
        <summary className="cursor-pointer font-semibold">Histórico de moderação</summary>
        {history.isLoading ? <p>Carregando histórico…</p> : history.isError ? <p role="alert">Não foi possível carregar o histórico.</p> : history.data?.length ? (
          <ul className="mt-2 space-y-2">{history.data.map((entry) => <li key={entry.id} className="rounded-md border p-2">
            <p><strong>{actions[entry.action]}</strong> · {new Date(entry.created_at).toLocaleString("pt-BR")} · {statuses[entry.previous_status]} → {statuses[entry.decision]}</p>
            <p>Responsável: {entry.actor_id}</p>
            {entry.observations && <p className="whitespace-pre-wrap">{entry.observations}</p>}
          </li>)}</ul>
        ) : <p>Nenhuma ação registrada.</p>}
      </details>
    </CardContent></Card>
  );
}
