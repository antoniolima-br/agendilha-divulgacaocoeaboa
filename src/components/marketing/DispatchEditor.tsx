import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { campaignMessage, channelLabels, marketingRpc, type Campaign, type CampaignInput, type Channel, type Segment } from "@/data/marketingDispatch";

const zone = "America/Sao_Paulo";
function localValue(date: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(date));
  const part = (key: string) => parts.find(x => x.type === key)?.value;
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}
const links = { event_url: "Link do evento", qr_url: "Link do QR Code", media_url: "Link da mídia" } as const;

export function DispatchEditor({ campaign, segments, accountId, onSaved, onCancel }: { campaign?: Campaign; segments: Segment[]; accountId: string; onSaved: (id: string) => Promise<void>; onCancel: () => void }) {
  const [form, setForm] = useState<CampaignInput>({
    name: campaign?.name || "", segment_id: campaign?.segment_id || "", channel: campaign?.channel || "email", message: campaign?.message || "",
    media_url: campaign?.media_url || "", event_url: campaign?.event_url || "", qr_url: campaign?.qr_url || "",
    scheduled_at: campaign?.scheduled_at ? localValue(campaign.scheduled_at) : "",
  });
  const [preview, setPreview] = useState(false);
  function update<K extends keyof CampaignInput>(key: K, value: CampaignInput[K]) { setForm(prev => ({ ...prev, [key]: value })); }
  const segment = segments.find(s => s.id === form.segment_id);
  const audience = useQuery({
    queryKey: ["marketing", accountId, "dispatch-audience", segment?.criteria], enabled: !!segment,
    queryFn: () => marketingRpc<Record<Channel, number>>("audience", { criteria: segment?.criteria }),
  });
  const save = useMutation({
    mutationFn: () => marketingRpc<string>("save_campaign", { ...form, id: campaign?.id, scheduled_at: form.scheduled_at ? `${form.scheduled_at}:00-03:00` : "" }),
    onSuccess: async id => { toast.success("Rascunho salvo."); await onSaved(id); },
    onError: (error: Error) => toast.error(error.message),
  });
  return <Card>
    <CardHeader><CardTitle className="text-lg">{campaign ? "Editar rascunho" : "Novo disparo"}</CardTitle></CardHeader>
    <CardContent>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); save.mutate(); }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5"><Label htmlFor="dispatch-name">Nome da campanha</Label><Input id="dispatch-name" required maxLength={120} value={form.name} onChange={e => update("name", e.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="dispatch-channel">Canal</Label><Select value={form.channel} onValueChange={value => update("channel", value as Channel)}><SelectTrigger id="dispatch-channel"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(channelLabels).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-1.5"><Label htmlFor="dispatch-segment">Segmento</Label><Select value={form.segment_id} onValueChange={value => update("segment_id", value)}><SelectTrigger id="dispatch-segment"><SelectValue placeholder="Selecione o segmento" /></SelectTrigger><SelectContent>{segments.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent></Select>
            {segment && audience.data && <p className="text-xs text-muted-foreground">{audience.data[form.channel]} contatos elegíveis neste canal agora.</p>}
            {segment && audience.isError && <p className="text-xs text-destructive">Não foi possível contar os contatos elegíveis.</p>}
          </div>
          <div className="space-y-1.5"><Label htmlFor="dispatch-schedule">Data e horário (Brasília)</Label><Input id="dispatch-schedule" type="datetime-local" value={form.scheduled_at} onChange={e => update("scheduled_at", e.target.value)} /></div>
          {(Object.entries(links) as [keyof typeof links, string][]).map(([key, label]) => <div className="space-y-1.5" key={key}><Label htmlFor={`dispatch-${key}`}>{label} (opcional)</Label><Input id={`dispatch-${key}`} type="url" maxLength={500} value={form[key]} onChange={e => update(key, e.target.value)} placeholder="https://" /></div>)}
        </div>
        <div className="space-y-1.5"><Label htmlFor="dispatch-message">Mensagem</Label><Textarea id="dispatch-message" required maxLength={3000} rows={6} value={form.message} onChange={e => update("message", e.target.value)} /></div>
        <div className="flex flex-wrap gap-2"><Button type="submit" disabled={save.isPending || !form.segment_id || !form.name.trim() || !form.message.trim()}>Salvar rascunho</Button><Button type="button" variant="outline" aria-expanded={preview} onClick={() => setPreview(!preview)}>{preview ? "Fechar prévia" : "Ver prévia"}</Button><Button type="button" variant="ghost" onClick={onCancel} disabled={save.isPending}>Cancelar</Button></div>
        {preview && <div className="space-y-2 rounded-xl border bg-muted/30 p-4 text-sm"><p className="font-semibold">{channelLabels[form.channel]} · {form.name || "Sem título"}</p><p className="whitespace-pre-wrap break-words">{campaignMessage(form, "[link individual de descadastro]")}</p></div>}
      </form>
    </CardContent>
  </Card>;
}
