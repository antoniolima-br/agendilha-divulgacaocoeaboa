import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BarChart3, FileUp, Plus, Trophy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { LoadingState } from "@/components/ui/LoadingState";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ResultsInput } from "./ResultsInput";
import { displayDay, ResultsReport } from "./ResultsReport";
import {
  addValues, brasiliaToday, fetchResults, formatValue, futureWindow, inRange, isDay, NO_METRICS,
  outcomes, periodRange, previousRange, rangeDays, summarize, targetKey,
  type MetricInput, type MetricRow, type Period, type Range, type Target, type Values,
} from "@/data/marketingResults";

const emptyRows: MetricRow[] = [];
const emptyTargets: Target[] = [];
const periodLabels: Record<Period, string> = { today: "Hoje", week: "Últimos 7 dias", month: "Este mês", custom: "Personalizado" };

function Summary({ totals, targets, range, today }: { totals: Values; targets: Target[]; range: Range; today: string }) {
  const upcoming = futureWindow(today);
  const active = targets.filter(item => item.kind === "evento" && item.active && item.event_day && item.end_day && item.event_day <= range.end && item.end_day >= range.start).length;
  const next = targets.filter(item => item.kind === "evento" && item.active && item.event_day && inRange(item.event_day, upcoming)).length;
  const within = targets.filter(item => item.planning_day && inRange(item.planning_day, range));
  const kpis = [
    { label: "Eventos ativos", value: active, note: "Aprovados ou publicados com data no período" },
    { label: "Eventos próximos", value: next, note: "A partir de hoje, nos próximos 7 dias" },
    { label: "Campanhas em andamento", value: within.filter(item => item.kind === "campanha" && item.ongoing).length, note: "Agendadas ou enviadas, ainda não concluídas" },
    { label: "Publicações e disparos pendentes", value: within.filter(item => item.pending).length, note: "Na fila editorial ou de disparo" },
    { label: "Alcance total", value: totals.alcance }, { label: "Interações totais", value: totals.interacoes },
    { label: "Cliques", value: totals.cliques }, { label: "Leads + RSVPs", value: outcomes(totals) },
    { label: "Presença estimada", value: totals.presenca },
  ];
  return <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
    {kpis.map(kpi => <Card key={kpi.label}><CardContent className="space-y-1 p-4">
      <h4 className="text-sm font-medium text-muted-foreground">{kpi.label}</h4>
      <p className={kpi.value === undefined ? "text-sm font-medium" : "text-2xl font-semibold tabular-nums"}>{formatValue(kpi.value)}</p>
      {kpi.note && <p className="text-xs text-muted-foreground">{kpi.note}</p>}
    </CardContent></Card>)}
  </div>;
}

function FlyerHighlight({ rows, targets }: { rows: MetricRow[]; targets: Target[] }) {
  const byTarget = new Map<string, Values>();
  for (const row of rows) {
    const key = targetKey(row);
    byTarget.set(key, addValues(byTarget.get(key) ?? {}, row.values));
  }
  const flyer = targets.flatMap(item => {
    const clicks = byTarget.get(targetKey(item))?.cliques;
    return item.flyer && clicks !== undefined ? [{ item, clicks, url: safeImageUrl(item.flyer) }] : [];
  }).sort((a, b) => b.clicks - a.clicks || a.item.title.localeCompare(b.item.title, "pt-BR"))[0];
  return <Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><Trophy className="h-4 w-4 text-primary" /> Destaques do período</CardTitle></CardHeader>
      <CardContent><div className="flex flex-wrap items-center gap-4">
        {flyer?.url && <img className="h-24 w-24 rounded-md border object-contain" src={flyer.url} alt={`Flyer de ${flyer.item.title}`} loading="lazy" referrerPolicy="no-referrer" />}
        <div className="min-w-0"><h4 className="text-sm font-semibold">Flyer campeão</h4><p className="break-words text-sm text-muted-foreground">{flyer ? `${flyer.item.title} · ${formatValue(flyer.clicks)} cliques registrados` : NO_METRICS}</p></div>
      </div><p className="mt-3 text-xs text-muted-foreground">Ranking pelos cliques do evento ou campanha vinculada ao flyer.</p></CardContent>
    </Card>;
}

function safeImageUrl(raw: string) {
  try {
    const url = new URL(raw, window.location.origin);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
  } catch { return undefined; }
}

export function MarketingResults({ accountId, initialView = "summary", readOnly = false }: { accountId: string; initialView?: "summary" | "results"; readOnly?: boolean }) {
  const today = brasiliaToday();
  const [view, setView] = useState<string>(initialView);
  const [period, setPeriod] = useState<Period>("week");
  const [custom, setCustom] = useState<Range>(() => periodRange("week", today, { start: today, end: today }));
  const [mode, setMode] = useState<"manual" | "csv" | null>(null);
  const range = useMemo(() => periodRange(period, today, custom), [period, today, custom]);
  const days = rangeDays(range);
  const valid = days >= 1 && days <= 366;
  const previous = useMemo(() => valid ? previousRange(range) : range, [range, valid]);
  const queryClient = useQueryClient();
  const key = ["marketing-results", accountId];
  const query = useQuery({
    queryKey: [...key, previous.start, range.end], enabled: valid,
    retry: false, staleTime: 30_000, queryFn: () => fetchResults({ start: previous.start, end: range.end }),
  });
  const allRows = query.data?.rows ?? emptyRows;
  const targets = query.data?.targets ?? emptyTargets;
  const rows = useMemo(() => allRows.filter(row => inRange(row.day, range)), [allRows, range]);
  const previousTotals = useMemo(() => summarize(allRows.filter(row => inRange(row.day, previous))), [allRows, previous]);
  const totals = useMemo(() => summarize(rows), [rows]);
  function saved(newRows: MetricInput[]) {
    setMode(null);
    const outside = newRows.some(row => !inRange(row.day, range));
    const message = mode === "csv" ? (newRows.length === 1 ? "1 registro importado." : `${newRows.length} registros importados.`) : "Métricas registradas.";
    toast.success(message, outside ? { description: "Há registros fora do período selecionado. Ajuste o filtro para vê-los." } : undefined);
    void queryClient.invalidateQueries({ queryKey: key });
  }

  return <section className="space-y-4" aria-label="Painel e resultados de Marketing">
    <Card><CardContent className="space-y-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1"><h3 className="flex items-center gap-2 font-bold"><BarChart3 className="h-5 w-5 text-primary" /> Painel do período</h3>
          <p className="text-sm text-muted-foreground">Acompanhe a divulgação com os dados registrados pela equipe. O alcance é a soma informada pelos canais, não uma contagem de pessoas únicas.</p></div>
        {!readOnly && <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={!targets.length} onClick={() => setMode("manual")}><Plus className="mr-1.5 h-4 w-4" /> Registrar métricas</Button>
          <Button size="sm" variant="outline" disabled={!targets.length} onClick={() => setMode("csv")}><FileUp className="mr-1.5 h-4 w-4" /> Importar CSV</Button>
        </div>}
      </div>
      {query.isSuccess && !targets.length && <p className="text-sm text-muted-foreground">Cadastre um evento ou campanha para começar a registrar métricas.</p>}
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm font-medium">Período<select className="h-10 rounded-md border border-input bg-background px-3" value={period} onChange={e => setPeriod(e.target.value as Period)}>
          {Object.entries(periodLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        {period === "custom" && <>
          <label className="grid gap-1 text-sm font-medium">De<Input type="date" min="1900-01-01" max={isDay(custom.end) ? custom.end : undefined} value={custom.start} onChange={e => setCustom({ ...custom, start: e.target.value })} /></label>
          <label className="grid gap-1 text-sm font-medium">Até<Input type="date" min={isDay(custom.start) ? custom.start : "1900-01-01"} max="9998-12-31" value={custom.end} onChange={e => setCustom({ ...custom, end: e.target.value })} /></label>
        </>}
        {valid && <p className="pb-2 text-sm text-muted-foreground">{displayDay(range.start)} a {displayDay(range.end)} · horário de Brasília</p>}
      </div>
      {!valid && <p role="alert" className="text-sm text-destructive">Informe um intervalo válido de até 366 dias.</p>}
    </CardContent></Card>
    {valid && (query.isPending ? <LoadingState message="Carregando indicadores…" /> : query.isError ?
      <Card><CardContent className="space-y-3 p-5">
        <p role="alert" className="text-sm text-muted-foreground">{query.error.message.includes("muitos registros") ? "Há muitos registros. Selecione um período menor." : "Não foi possível carregar os resultados."}</p>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()}>Tentar novamente</Button>
      </CardContent></Card> : <Tabs value={view} onValueChange={setView} className="space-y-4">
        <TabsList aria-label="Visões de Marketing"><TabsTrigger value="summary">Visão geral</TabsTrigger><TabsTrigger value="results">Resultados</TabsTrigger></TabsList>
        <TabsContent value="summary" className="space-y-4"><Summary totals={totals} targets={targets} range={range} today={today} /><FlyerHighlight rows={rows} targets={targets} /></TabsContent>
        <TabsContent value="results" className="space-y-4"><FlyerHighlight rows={rows} targets={targets} /><ResultsReport rows={rows} targets={targets} range={range} previous={previous} totals={totals} previousTotals={previousTotals} /></TabsContent>
      </Tabs>)}
    {mode && <ResultsInput key={mode} mode={mode} targets={targets} today={today} onClose={() => setMode(null)} onSaved={saved} />}
  </section>;
}
