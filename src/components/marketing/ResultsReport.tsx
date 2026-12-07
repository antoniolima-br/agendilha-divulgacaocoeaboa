import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Minus, Trophy } from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  addValues, channelNames, costPerResult, formatValue, metricLabels, metrics, NO_METRICS, outcomes,
  targetKey, weeklySeries, type Metric, type MetricRow, type Range, type Target, type Values,
} from "@/data/marketingResults";

export const displayDay = (date: string) => date.split("-").reverse().join("/");
const number = new Intl.NumberFormat("pt-BR");
const percent = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const trend = [
  { key: "alcance", title: "Alcance", color: "hsl(var(--primary))" },
  { key: "interacoes", title: "Interações", color: "#a855f7" },
  { key: "cliques", title: "Cliques", color: "#0891b2" },
  { key: "leads", title: "Leads", color: "#d97706" },
] as const;
const comparisons = [...metrics, "conversoes", "custo"] as const;
type Measure = typeof comparisons[number];
const label = (key: Measure) => key === "conversoes" ? "Leads + RSVPs" : key === "custo" ? "Custo por resultado" : metricLabels[key];
const value = (data: Values, key: Measure) => key === "conversoes" ? outcomes(data) : key === "custo" ? costPerResult(data) : data[key];
const show = (amount: number | undefined, key: Measure) => formatValue(amount, key === "investimento_centavos" || key === "custo");
const showRange = (range: Range) => `${displayDay(range.start)} a ${displayDay(range.end)}`;

type ReportProps = { rows: MetricRow[]; targets: Target[]; range: Range; previous: Range; totals: Values; previousTotals: Values };
type Group = { key: string; label: string; values: Values };
type Groups = { events: Group[]; campaigns: Group[]; styles: Group[]; channels: Group[] };
function group(rows: MetricRow[], targets: Target[]): Groups {
  const map = new Map(targets.map(item => [targetKey(item), item]));
  const events = new Map<string, Group>();
  const campaigns = new Map<string, Group>();
  const styles = new Map<string, Group>();
  const channels = new Map<string, Group>();
  const put = (bucket: Map<string, Group>, key: string, label: string, values: Values) => {
    const entry = bucket.get(key) ?? { key, label, values: {} };
    addValues(entry.values, values); bucket.set(key, entry);
  };
  for (const row of rows) {
    const key = targetKey(row), target = map.get(key);
    if (!target) continue;
    const name = target.event_day ? `${target.title} · ${displayDay(target.event_day)}` : target.title;
    put(target.kind === "evento" ? events : campaigns, key, name, row.values);
    put(channels, row.channel, channelNames[row.channel], row.values);
    const style = target.style || "Não informado";
    if (target.kind === "evento") put(styles, style.toLocaleLowerCase("pt-BR"), style, row.values);
  }
  return { events: [...events.values()], campaigns: [...campaigns.values()], styles: [...styles.values()], channels: [...channels.values()] };
}
function ranking(groups: Group[], metric: Measure, ascending = false) {
  return groups.filter(entry => value(entry.values, metric) !== undefined).sort((a, b) => {
    const order = (value(b.values, metric) ?? 0) - (value(a.values, metric) ?? 0);
    return (ascending ? -order : order) || a.label.localeCompare(b.label, "pt-BR");
  });
}
function Change({ current, previous }: { current?: number; previous?: number }) {
  if (current === undefined || previous === undefined) return <span className="text-muted-foreground">{NO_METRICS}</span>;
  if (previous === 0 && current !== 0) return <span className="text-muted-foreground">Base anterior zero</span>;
  const delta = previous ? (current - previous) / previous * 100 : 0;
  const Icon = delta > 0 ? ArrowUp : delta < 0 ? ArrowDown : Minus;
  return <span className="inline-flex items-center gap-1"><Icon className="h-3.5 w-3.5" aria-hidden />{delta > 0 ? "+" : ""}{percent.format(delta)}%</span>;
}

export function ResultsReport({ rows, targets, range, previous, totals, previousTotals }: ReportProps) {
  const [measure, setMeasure] = useState<Measure>("cliques");
  const [dimension, setDimension] = useState<keyof Groups>("events");
  const [limit, setLimit] = useState(10);
  const groups = useMemo(() => group(rows, targets), [rows, targets]);
  const chart = useMemo(() => weeklySeries(rows, range).map(({ week, values }) => ({
    week, label: displayDay(week).slice(0, 5), ...Object.fromEntries(trend.map(({ key }) => [key, values[key] ?? null])),
  })), [rows, range]);
  const listed = ranking(groups[dimension], measure, measure === "custo");
  const campaignClicks = ranking(groups.campaigns, "cliques")[0];
  const campaignLeads = ranking(groups.campaigns, "conversoes")[0];
  const lowest = ranking(groups.events, "cliques", true).slice(0, 5);
  const dimensions = { events: "Evento", channels: "Canal", styles: "Estilo musical", campaigns: "Campanha" } as const;
  const changeHeaders = ["Indicador", "Período atual", "Período anterior", "Variação"];
  return <div className="space-y-4">
    <Card><CardHeader><CardTitle className="text-base">Comparativo entre períodos</CardTitle></CardHeader><CardContent className="space-y-3">
      <p className="text-sm text-muted-foreground">Atual: {showRange(range)}. Anterior: {showRange(previous)} (mesma duração, imediatamente antes).</p>
      <div className="overflow-x-auto"><table className="w-full min-w-[30rem] text-sm">
        <thead className="text-left text-muted-foreground"><tr>{changeHeaders.map(title => <th key={title} scope="col" className="p-2 font-medium">{title}</th>)}</tr></thead>
        <tbody>{comparisons.map(key => <tr className="border-t" key={key}>
          <th scope="row" className="p-2 text-left font-medium">{label(key)}</th><td className="p-2">{show(value(totals, key), key)}</td><td className="p-2">{show(value(previousTotals, key), key)}</td><td className="p-2"><Change current={value(totals, key)} previous={value(previousTotals, key)} /></td>
        </tr>)}</tbody>
      </table></div>
      <p className="text-xs text-muted-foreground">Custo por resultado = investimento ÷ (leads + RSVPs registrados). Não calculado sem investimento ou quando não houve conversões.</p>
    </CardContent></Card>
    <Card><CardHeader><CardTitle className="text-base">Evolução semanal</CardTitle></CardHeader><CardContent className="space-y-3">
      <p className="text-sm text-muted-foreground">Semanas a partir de segunda-feira, somando apenas as datas selecionadas. Lacunas indicam ausência de registro.</p>
      <div className="grid gap-4 sm:grid-cols-2">{trend.map(({ key, title, color }) => <div key={key} className="min-w-0 rounded-lg border p-3">
        <h4 className="mb-2 text-sm font-semibold">{title}</h4>
        {chart.some(point => point[key] !== null) ? <>
          <div className="h-44 w-full" aria-hidden><ResponsiveContainer width="100%" height="100%"><LineChart data={chart} margin={{ top: 8, right: 10, left: 4, bottom: 0 }}>
            <CartesianGrid stroke="hsl(var(--border))" strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} minTickGap={16} />
            <YAxis width={46} allowDecimals={false} tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} tickFormatter={v => Intl.NumberFormat("pt-BR", { notation: "compact" }).format(v)} />
            <Tooltip formatter={v => [number.format(Number(v)), title]} labelFormatter={date => `Semana de ${date}`} contentStyle={{ background: "hsl(var(--popover))", color: "hsl(var(--popover-foreground))", borderColor: "hsl(var(--border))" }} />
            <Line dataKey={key} stroke={color} strokeWidth={2} dot={{ r: 3 }} connectNulls={false} isAnimationActive={false} />
          </LineChart></ResponsiveContainer></div>
          <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Ver valores por semana</summary><ul className="space-y-1 py-2">{chart.map(point => <li key={point.week}>{displayDay(point.week)}: {formatValue(point[key] ?? undefined)}</li>)}</ul></details>
        </> : <p className="text-sm text-muted-foreground">{NO_METRICS}</p>}
      </div>)}</div>
    </CardContent></Card>
    <Card><CardHeader><CardTitle className="text-base">Desempenho por evento, canal, estilo e campanha</CardTitle></CardHeader><CardContent className="space-y-3">
      <div className="flex flex-wrap gap-3">
        <label className="grid gap-1 text-sm font-medium">Agrupar por<select className="h-10 rounded-md border bg-background px-3" value={dimension} onChange={e => { setDimension(e.target.value as keyof Groups); setLimit(10); }}>
          {Object.entries(dimensions).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>
        <label className="grid gap-1 text-sm font-medium">Indicador<select className="h-10 rounded-md border bg-background px-3" value={measure} onChange={e => { setMeasure(e.target.value as Measure); setLimit(10); }}>
          {comparisons.map(key => <option key={key} value={key}>{label(key)}</option>)}
        </select></label>
      </div>
      {listed.length ? <ol className="divide-y">{listed.slice(0, limit).map((entry, i) => <li key={entry.key} className="flex items-start justify-between gap-3 py-2 text-sm"><span className="min-w-0 break-words"><span className="mr-2 text-muted-foreground">{i + 1}.</span>{entry.label}</span><strong className="shrink-0 tabular-nums">{show(value(entry.values, measure), measure)}</strong></li>)}</ol> : <p className="text-sm text-muted-foreground">{NO_METRICS}</p>}
      {listed.length > limit && <button className="text-sm font-medium text-primary underline underline-offset-4" type="button" onClick={() => setLimit(limit + 20)}>Mostrar mais</button>}
    </CardContent></Card>
    <div className="grid gap-4 sm:grid-cols-2">
      <Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><Trophy className="h-4 w-4 text-primary" /> Campanhas campeãs</CardTitle></CardHeader><CardContent className="grid gap-3 text-sm">
        <div><h4 className="font-medium">Mais cliques</h4><p className="text-muted-foreground">{campaignClicks ? `${campaignClicks.label} · ${formatValue(campaignClicks.values.cliques)}` : NO_METRICS}</p></div>
        <div><h4 className="font-medium">Mais leads/RSVPs</h4><p className="text-muted-foreground">{campaignLeads ? `${campaignLeads.label} · ${formatValue(outcomes(campaignLeads.values))}` : NO_METRICS}</p></div>
      </CardContent></Card>
      <Card><CardHeader><CardTitle className="text-base">Eventos com menos cliques</CardTitle></CardHeader><CardContent>
        <p className="mb-2 text-xs text-muted-foreground">Até cinco eventos com os menores totais registrados. Eventos sem medição não entram no ranking.</p>
        {lowest.length ? <ol className="space-y-2">{lowest.map(entry => <li key={entry.key} className="flex justify-between gap-3 text-sm"><span>{entry.label}</span><strong>{formatValue(entry.values.cliques)}</strong></li>)}</ol> : <p className="text-sm text-muted-foreground">{NO_METRICS}</p>}
      </CardContent></Card>
    </div>
  </div>;
}
