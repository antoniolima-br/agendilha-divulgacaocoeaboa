import { addDays, differenceInCalendarDays, format, parseISO, startOfMonth, startOfWeek, subDays } from "date-fns";
import { supabase } from "@/integrations/supabase/client";

export const NO_METRICS = "Sem dados registrados";
export const metricLabels = {
  alcance: "Alcance", interacoes: "Interações", visualizacoes: "Visualizações", cliques: "Cliques",
  salvamentos: "Salvamentos", compartilhamentos: "Compartilhamentos", respostas: "Respostas",
  leads: "Leads", rsvps: "RSVPs", ingressos: "Ingressos vendidos", presenca: "Presença estimada",
  investimento_centavos: "Investimento (R$)",
} as const;
export type Metric = keyof typeof metricLabels;
export type Values = Partial<Record<Metric, number>>;
export const metrics = Object.keys(metricLabels) as Metric[];
export const channelNames = {
  instagram: "Instagram", facebook: "Facebook", whatsapp: "WhatsApp", email: "E-mail",
  site: "Site", parceiros: "Parcerias", impresso: "Impresso", nao_atribuido: "Sem canal atribuído",
} as const;
export type Channel = keyof typeof channelNames;
export type Target = {
  id: string; kind: "evento" | "campanha"; title: string; style: string | null; flyer: string | null;
  active: boolean; event_day: string | null; end_day: string | null; planning_day: string | null; ongoing: boolean; pending: boolean;
};
export type MetricInput = { day: string; kind: Target["kind"]; id: string; channel: Channel; values: Values };
export type MetricRow = MetricInput;
export type Range = { start: string; end: string };
export type Period = "today" | "week" | "month" | "custom";
export type ResultsWorkspace = { targets: Target[]; rows: MetricRow[] };

const numberFormat = new Intl.NumberFormat("pt-BR");
const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export const dayKey = (date: Date) => format(date, "yyyy-MM-dd");
export const brasiliaToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
export const isDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && day.slice(0, 4) >= "1900" && day.slice(0, 4) <= "9998" && !Number.isNaN(+parseISO(day)) && dayKey(parseISO(day)) === day;
export function periodRange(period: Period, today: string, custom: Range): Range {
  const date = parseISO(today);
  if (period === "custom") return custom;
  return { end: today, start: period === "today" ? today : dayKey(period === "week" ? subDays(date, 6) : startOfMonth(date)) };
}
export function rangeDays(range: Range) {
  return isDay(range.start) && isDay(range.end) ? differenceInCalendarDays(parseISO(range.end), parseISO(range.start)) + 1 : 0;
}
export function previousRange(range: Range): Range {
  const start = parseISO(range.start);
  return { start: dayKey(subDays(start, rangeDays(range))), end: dayKey(subDays(start, 1)) };
}
export const inRange = (day: string, range: Range) => day >= range.start && day <= range.end;
export const futureWindow = (today: string): Range => ({ start: today, end: dayKey(addDays(parseISO(today), 6)) });
export const formatValue = (value?: number, money = false) => value === undefined ? NO_METRICS : money ? currency.format(value / 100) : numberFormat.format(value);
export const outcomes = (values: Values) => values.leads === undefined && values.rsvps === undefined ? undefined : (values.leads ?? 0) + (values.rsvps ?? 0);
export const costPerResult = (values: Values) => {
  const total = outcomes(values);
  return values.investimento_centavos === undefined || !total ? undefined : values.investimento_centavos / total;
};
export function addValues(total: Values, next: Values) {
  for (const key of metrics) if (next[key] !== undefined) total[key] = (total[key] ?? 0) + next[key];
  return total;
}
export const summarize = (rows: MetricRow[]) => rows.reduce((sum, row) => addValues(sum, row.values), {} as Values);
export const targetKey = (target: Pick<MetricInput, "kind" | "id">) => `${target.kind}:${target.id}`;
export const rowKey = (row: MetricInput) => `${targetKey(row)}:${row.day}:${row.channel}`;
export function weeklySeries(rows: MetricRow[], range: Range) {
  const buckets = new Map<string, Values>();
  for (let day = startOfWeek(parseISO(range.start), { weekStartsOn: 1 }); dayKey(day) <= range.end; day = addDays(day, 7)) buckets.set(dayKey(day), {});
  for (const row of rows) {
    if (!inRange(row.day, range)) continue;
    const bucket = buckets.get(dayKey(startOfWeek(parseISO(row.day), { weekStartsOn: 1 })));
    if (bucket) addValues(bucket, row.values);
  }
  return Array.from(buckets, ([week, values]) => ({ week, values }));
}

export function parseMetric(metric: Metric, raw: string): number | undefined {
  const text = raw.trim();
  if (!text) return undefined;
  const money = metric === "investimento_centavos";
  if (!(money ? /^\d+(?:[.,]\d{1,2})?$/ : /^\d+$/).test(text)) throw new Error(`${metricLabels[metric]}: informe ${money ? "um valor em reais com até duas casas decimais" : "um número inteiro"} não negativo, sem separador de milhar.`);
  const number = Number(text.replace(",", "."));
  if (!Number.isFinite(number) || number > 1000000000) throw new Error(`${metricLabels[metric]}: valor acima do limite de 1 bilhão.`);
  return money ? Math.round(number * 100) : number;
}

export const csvColumns = ["data", "tipo", "id", "canal", ...metrics.map(key => key === "investimento_centavos" ? "investimento_reais" : key)];
export const csvSample = (row: MetricInput) => [row.day, row.kind, row.id, row.channel, ...metrics.map(key => {
  const value = row.values[key];
  return value === undefined ? "" : key === "investimento_centavos" ? (value / 100).toFixed(2) : value;
})];

function readCsv(text: string) {
  const source = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const delimiter = source.split("\n", 1)[0].includes(";") ? ";" : ",";
  const result: string[][] = [];
  let row: string[] = [], field = "", state: "plain" | "quoted" | "closed" = "plain";
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (state === "quoted") {
      if (char !== '"') field += char;
      else if (source[index + 1] === '"') { field += '"'; index++; }
      else state = "closed";
    } else if (char === delimiter || char === "\n") {
      row.push(field.trim()); field = ""; state = "plain";
      if (char === "\n") { if (row.some(Boolean)) result.push(row); row = []; }
    } else if (char === '"' && state === "plain" && !field.trim()) {
      field = ""; state = "quoted";
    } else if (char === '"' || (state === "closed" && char.trim())) {
      throw new Error("Aspas inválidas no CSV.");
    } else if (state === "plain") field += char;
  }
  if (state === "quoted") throw new Error("Há aspas não fechadas no CSV.");
  row.push(field.trim()); if (row.some(Boolean)) result.push(row);
  return result;
}

export function parseResultsCsv(text: string, targets: Target[], today: string): MetricInput[] {
  const [headers, ...lines] = readCsv(text);
  if (!headers || new Set(headers).size !== headers.length || headers.some(key => !csvColumns.includes(key)) || !csvColumns.slice(0, 4).every(key => headers.includes(key))) {
    throw new Error("Cabeçalho inválido. Use o modelo CSV e mantenha os nomes das colunas.");
  }
  if (lines.length < 1 || lines.length > 500) throw new Error("O arquivo precisa ter entre 1 e 500 linhas de dados.");
  const known = new Set(targets.map(targetKey));
  const seen = new Set<string>();
  return lines.map((line, index) => {
    try {
      if (line.length !== headers.length) throw new Error("O número de colunas não corresponde ao cabeçalho.");
      const get = (key: string) => line[headers.indexOf(key)] ?? "";
      const day = get("data"), kind = get("tipo"), id = get("id").toLowerCase(), channel = get("canal");
      if (!isDay(day) || day > today) throw new Error("Use uma data válida (AAAA-MM-DD), de hoje ou anterior.");
      if ((kind !== "evento" && kind !== "campanha") || !known.has(targetKey({ kind, id }))) throw new Error("Evento ou campanha não encontrado.");
      if (!Object.prototype.hasOwnProperty.call(channelNames, channel)) throw new Error("Canal inválido. Use um dos códigos indicados na importação.");
      const values: Values = {};
      for (const key of metrics) {
        const value = parseMetric(key, get(key === "investimento_centavos" ? "investimento_reais" : key));
        if (value !== undefined) values[key] = value;
      }
      if (!Object.keys(values).length) throw new Error("Preencha ao menos uma métrica.");
      const result: MetricInput = { day, kind, id, channel: channel as Channel, values };
      if (seen.has(rowKey(result))) throw new Error("O mesmo item, data e canal já aparece neste arquivo.");
      seen.add(rowKey(result));
      return result;
    } catch (error) {
      throw new Error(`Registro ${index + 1}: ${error instanceof Error ? error.message : "dados inválidos"}`);
    }
  });
}

// A função é publicada no banco do Lovable antes da atualização dos tipos gerados.
const api = supabase as unknown as {
  rpc(name: "marketing_results", args: { p_action: "workspace" | "save"; p_data: Range | { rows: MetricInput[] } }): PromiseLike<{ data: unknown; error: { message: string } | null }>;
};
export async function fetchResults(range: Range) {
  const { data, error } = await api.rpc("marketing_results", { p_action: "workspace", p_data: range });
  if (error) throw new Error(error.message);
  return data as ResultsWorkspace;
}
export async function saveResults(rows: MetricInput[]) {
  const { error } = await api.rpc("marketing_results", { p_action: "save", p_data: { rows } });
  if (error) throw new Error(error.message);
}
