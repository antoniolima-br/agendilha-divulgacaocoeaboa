import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { exportRowsToCsv } from "@/lib/csv";
import {
  channelNames, csvColumns, csvSample, isDay, metricLabels, metrics, parseMetric, parseResultsCsv,
  saveResults, targetKey, type Channel, type Metric, type MetricInput, type Target, type Values,
} from "@/data/marketingResults";

const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const channels = Object.keys(channelNames) as Channel[];
type Props = { mode: "manual" | "csv"; targets: Target[]; today: string; onClose: () => void; onSaved: (rows: MetricInput[]) => void };

export function ResultsInput({ mode, targets, today, onClose, onSaved }: Props) {
  const [targetId, setTargetId] = useState("");
  const [day, setDay] = useState(today);
  const [channel, setChannel] = useState<Channel>("nao_atribuido");
  const [fields, setFields] = useState<Partial<Record<Metric, string>>>({});
  const [preview, setPreview] = useState<MetricInput[]>([]);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const target = targets.find(item => targetKey(item) === targetId);
  function changeTarget(key: string) {
    setTargetId(key);
    setFields({});
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true); setError("");
    try {
      let rows = preview;
      if (mode === "manual") {
        if (!target || !isDay(day) || day > today) throw new Error("Selecione um item e uma data de hoje ou anterior.");
        const values: Values = {};
        for (const key of metrics) {
          const value = parseMetric(key, fields[key] ?? "");
          if (value !== undefined) values[key] = value;
        }
        if (!Object.keys(values).length) throw new Error("Preencha pelo menos uma métrica.");
        rows = [{ id: target.id, kind: target.kind, day, channel, values }];
      }
      await saveResults(rows);
      onSaved(rows);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível salvar as métricas.");
    } finally { setSaving(false); }
  }
  async function readFile(file?: File) {
    setPreview([]); setError("");
    if (!file) return;
    setReading(true);
    try {
      if (file.size > 512 * 1024) throw new Error("O limite do arquivo é 512 KB.");
      setPreview(parseResultsCsv(await file.text(), targets, today));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível ler o arquivo.");
    } finally { setReading(false); }
  }
  function downloadTemplate() {
    if (target) exportRowsToCsv("modelo-metricas-marketing.csv", csvColumns, [csvSample({
      id: target.id, kind: target.kind, day, channel, values: {},
    })]);
  }
  return <Dialog open onOpenChange={open => { if (!open && !saving && !reading) onClose(); }}>
    <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{mode === "manual" ? "Registrar métricas" : "Importar métricas por CSV"}</DialogTitle>
        <DialogDescription>Informe os valores do dia, não os acumulados. Campo vazio mantém o dado anterior; digite 0 quando esse for o valor medido. Para o mesmo item, data e canal, os campos preenchidos substituem os anteriores.</DialogDescription>
      </DialogHeader>
      <form className="space-y-4" onSubmit={submit}>
        <fieldset className="space-y-4" disabled={saving || reading}>
          <div className="space-y-1"><Label htmlFor="results-target">{mode === "manual" ? "Evento ou campanha" : "Evento ou campanha para o modelo"}</Label>
            <select className={selectClass} id="results-target" required={mode === "manual"} value={targetId} onChange={e => changeTarget(e.target.value)}>
              <option value="">Selecione um item</option>
              {(["evento", "campanha"] as const).map(kind => <optgroup key={kind} label={kind === "evento" ? "Eventos" : "Campanhas de disparo"}>
                {targets.filter(item => item.kind === kind).map(item => <option key={targetKey(item)} value={targetKey(item)}>{item.title}{item.event_day ? ` · ${item.event_day.split("-").reverse().join("/")}` : ""}</option>)}
              </optgroup>)}
            </select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1"><Label htmlFor="results-day">Data {mode === "csv" ? "para o modelo" : "do registro"}</Label><Input id="results-day" type="date" value={day} min="1900-01-01" max={today} required={mode === "manual"} onChange={e => { setDay(e.target.value); setFields({}); }} /></div>
            <div className="space-y-1"><Label htmlFor="results-channel">Canal {mode === "csv" ? "para o modelo" : "do registro"}</Label><select id="results-channel" className={selectClass} value={channel} onChange={e => { setChannel(e.target.value as Channel); setFields({}); }}>
              {channels.map(key => <option key={key} value={key}>{channelNames[key]}</option>)}
            </select></div>
          </div>
          {mode === "manual" ? <div className="grid gap-3 sm:grid-cols-3">
            {metrics.map(key => <div className="space-y-1" key={key}><Label htmlFor={`results-field-${key}`}>{metricLabels[key]}</Label>
              <Input id={`results-field-${key}`} inputMode={key === "investimento_centavos" ? "decimal" : "numeric"} maxLength={15} value={fields[key] ?? ""} placeholder="Sem alteração" onChange={e => setFields(old => ({ ...old, [key]: e.target.value }))} />
            </div>)}
          </div> : <div className="space-y-3">
            <Button type="button" size="sm" variant="outline" disabled={!target || !isDay(day) || day > today} onClick={downloadTemplate}>Baixar modelo com o item selecionado</Button>
            <p className="text-sm text-muted-foreground">Use até 500 linhas. Para incluir outros itens, baixe o modelo de cada um e copie as linhas para o mesmo arquivo. Use data no formato AAAA-MM-DD e investimento em reais. Códigos de canal: {channels.join(", ")}.</p>
            <div className="space-y-1"><Label htmlFor="results-csv">Arquivo CSV</Label><Input id="results-csv" type="file" accept=".csv,text/csv" onChange={e => { void readFile(e.currentTarget.files?.[0]); }} /></div>
            {preview.length > 0 && <div role="status" className="rounded-md border p-3 text-sm">
              <p className="font-medium">{preview.length} {preview.length === 1 ? "registro validado" : "registros validados"}. Confirme para salvar.</p>
              <ul className="mt-2 space-y-1 text-muted-foreground">{preview.slice(0, 3).map(row => <li key={`${targetKey(row)}:${row.day}:${row.channel}`}>{targets.find(item => targetKey(item) === targetKey(row))?.title} · {row.day.split("-").reverse().join("/")} · {channelNames[row.channel]}</li>)}</ul>
            </div>}
          </div>}
        </fieldset>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={saving || reading} onClick={onClose}>Cancelar</Button>
          <Button type="submit" disabled={saving || reading || (mode === "csv" && preview.length === 0)}>{saving ? "Salvando…" : reading ? "Validando…" : mode === "manual" ? "Salvar métricas" : "Confirmar importação"}</Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}
