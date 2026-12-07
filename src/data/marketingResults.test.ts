import { describe, expect, it, vi } from "vitest";
import {
  costPerResult, formatValue, NO_METRICS, outcomes, parseResultsCsv, periodRange, previousRange, summarize, weeklySeries,
  type MetricRow, type Target,
} from "./marketingResults";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

const target: Target = {
  id: "00000000-0000-4000-8000-000000000001", kind: "evento", title: "Samba na praça", style: "Samba",
  flyer: null, active: true, event_day: "2026-12-07", end_day: "2026-12-07", planning_day: "2026-12-07", ongoing: false, pending: false,
};
const today = "2026-12-07";
const row: MetricRow = { id: target.id, kind: target.kind, day: today, channel: "site", values: { cliques: 0, leads: 0 } };

describe("Resultados de Marketing", () => {
  it("mantém zeros medidos separados de indicadores sem dados", () => {
    const totals = summarize([row]);
    expect(formatValue(totals.cliques)).toBe("0");
    expect(formatValue(totals.alcance)).toBe(NO_METRICS);
    expect(outcomes(totals)).toBe(0);
    expect(outcomes({})).toBeUndefined();
    expect(costPerResult({ leads: 0, investimento_centavos: 1000 })).toBeUndefined();
    expect(costPerResult({ leads: 2, rsvps: 3, investimento_centavos: 1000 })).toBe(200);
  });

  it("compara intervalos consecutivos de mesma duração e mantém lacunas no gráfico", () => {
    const range = periodRange("month", today, { start: "", end: "" });
    expect(range).toEqual({ start: "2026-12-01", end: today });
    expect(previousRange(range)).toEqual({ start: "2026-11-24", end: "2026-11-30" });
    expect(weeklySeries([row, { ...row, day: "2026-12-08" }], range)).toEqual([
      { week: "2026-11-30", values: {} },
      { week: "2026-12-07", values: { cliques: 0, leads: 0 } },
    ]);
  });

  it("importa vírgula decimal e não interpreta campo vazio como zero", () => {
    const csv = `\uFEFFdata;tipo;id;canal;cliques;leads;investimento_reais\r\n${today};evento;${target.id};site;0;;"12,34"`;
    expect(parseResultsCsv(csv, [target], today)).toEqual([{ ...row, values: { cliques: 0, investimento_centavos: 1234 } }]);
  });

  it("recusa data inválida, métrica negativa e duplicidade no arquivo", () => {
    const line = `${today},evento,${target.id},site,0`;
    const header = "data,tipo,id,canal,cliques";
    expect(() => parseResultsCsv(`${header}\n${line}\n${line}`, [target], today)).toThrow(/já aparece/);
    expect(() => parseResultsCsv(`${header}\n${line.replace(today, "2026-02-30")}`, [target], today)).toThrow(/data válida/);
    expect(() => parseResultsCsv(`${header}\n${line.slice(0, -1)}-1`, [target], today)).toThrow(/não negativo/);
  });
});
