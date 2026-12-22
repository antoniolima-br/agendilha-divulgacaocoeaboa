import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/LoadingState";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { campaignMessage, channelLabels, composeLink, marketingRpc, metricLabels, statusLabels, type Campaign, type Claim, type HistoryEntry, type Metrics, type Recipient, type Status } from "@/data/marketingDispatch";

const recipientLabels = { pending: "Na fila", claimed: "Reservado", sent: "Envio confirmado", skipped: "Não enviado" };
const metrics = Object.entries(metricLabels) as [keyof Metrics, string][];
const formatCount = (value: number | null) => value == null ? "Sem dados registrados" : value.toLocaleString("pt-BR");
export const dispatchDate = (value: string) => new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(new Date(value));
type SendRow = Recipient & { mine: boolean | null };
type Detail = { recipients: SendRow[]; history: HistoryEntry[] };
type Operation = { action: string; payload: Record<string, unknown>; recipient?: SendRow };

export function DispatchDetail({ campaign, accountId, onEdit, readOnly = false }: { campaign: Campaign; accountId: string; onEdit: () => void; readOnly?: boolean }) {
  const client = useQueryClient();
  const [offset, setOffset] = useState(0);
  const [openMessage, setOpenMessage] = useState<{ claim: Claim; recipient: SendRow } | null>(null);
  const [metricForm, setMetricForm] = useState<{ id: string; values: Metrics } | null>(null);
  const [confirm, setConfirm] = useState<{ action: "skip" | "confirm"; recipient: SendRow } | null>(null);
  const detail = useQuery({
    queryKey: ["marketing", accountId, "detail", campaign.id, offset],
    queryFn: () => marketingRpc<Detail>("detail", { id: campaign.id, offset }),
  });
  const isDue = useQuery({
    queryKey: ["marketing", accountId, "due", campaign.id, campaign.scheduled_at],
    enabled: campaign.status === "scheduled" && !!campaign.scheduled_at,
    queryFn: () => !!campaign.scheduled_at && Date.parse(campaign.scheduled_at) <= Date.now(),
    refetchInterval: query => query.state.data ? false : 10_000,
  }).data === true;
  const operation = useMutation({
    mutationFn: (request: Operation) => marketingRpc<Claim | true | null>(request.action, { ...request.payload, id: campaign.id }),
    onSuccess: async (result, request) => {
      if (request.action === "claim" && request.recipient) {
        if (result && result !== true) setOpenMessage({ claim: result, recipient: request.recipient });
        else toast.info("Contato inelegível. Nenhuma mensagem foi aberta.");
      } else {
        setConfirm(null);
        setMetricForm(null);
        toast.success("Campanha atualizada.");
      }
      await client.invalidateQueries({ queryKey: ["marketing", accountId] });
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const changeStatus = (status: Status) => operation.mutate({ action: "transition", payload: { status } });
  const sendAction = (action: string, recipient: SendRow) => operation.mutate({ action, payload: { recipient_id: recipient.id }, recipient });
  const allResolved = campaign.total > 0 && campaign.sent + campaign.skipped === campaign.total;

  return <div className="space-y-4">
    <Card>
      <CardHeader><CardTitle className="text-lg">{campaign.name}</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2"><Badge>{statusLabels[campaign.status]}</Badge><Badge variant="secondary">{channelLabels[campaign.channel]}</Badge><span className="text-sm text-muted-foreground">{campaign.scheduled_at ? `${dispatchDate(campaign.scheduled_at)} (Brasília)` : "Sem horário definido"}</span></div>
        <details className="rounded-xl border bg-muted/30 p-3 text-sm"><summary className="cursor-pointer font-medium">Prévia da mensagem</summary><p className="mt-2 whitespace-pre-wrap break-words">{campaignMessage(campaign, "[link individual de descadastro]")}</p></details>
        {campaign.status === "review" && !campaign.scheduled_at && <p className="text-sm text-muted-foreground">Volte ao rascunho para definir a data e o horário antes de agendar.</p>}
        {campaign.status === "scheduled" && <p className="text-sm text-muted-foreground">{isDue ? "Fila liberada para envio manual. Confirme somente depois de enviar no seu aplicativo." : "A fila ficará disponível no horário agendado. Nenhuma mensagem será enviada automaticamente."}</p>}
        {!readOnly && <div className="flex flex-wrap gap-2">
          {campaign.status === "draft" && <><Button variant="outline" onClick={onEdit}>Editar rascunho</Button><Button onClick={() => changeStatus("review")} disabled={operation.isPending}>Solicitar aprovação</Button></>}
          {campaign.status === "review" && <><Button variant="outline" onClick={() => changeStatus("draft")} disabled={operation.isPending}>Voltar ao rascunho</Button><Button onClick={() => changeStatus("scheduled")} disabled={operation.isPending || !campaign.scheduled_at}>Aprovar e agendar</Button></>}
          {campaign.status === "scheduled" && allResolved && campaign.sent > 0 && <Button disabled={operation.isPending} onClick={() => changeStatus("sent")}>Finalizar envios</Button>}
          {(campaign.status === "sent" || (campaign.status === "scheduled" && allResolved && !campaign.sent)) && <Button disabled={operation.isPending} onClick={() => changeStatus("completed")}>Concluir campanha</Button>}
        </div>}
      </CardContent>
    </Card>
    {campaign.total > 0 && <Card><CardHeader><CardTitle className="text-lg">Indicadores do disparo</CardTitle></CardHeader><CardContent><dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">{[
      ["Na lista de envio", campaign.total], ["Envios confirmados", campaign.sent], ["Não enviados", campaign.skipped],
      ...metrics.map(([key, label]) => [label, campaign[key]] as const), ["Descadastros pelo link", campaign.unsubscribed],
    ].map(([label, value]) => <div key={label} className="rounded-xl border p-3"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-sm font-semibold">{formatCount(value as number | null)}</dd></div>)}</dl></CardContent></Card>}
    {detail.isPending ? <LoadingState message="Carregando histórico…" /> : detail.isError ? <p role="alert" className="text-sm text-destructive">Não foi possível carregar destinatários e histórico.</p> : <>
      {campaign.total > 0 && <Card><CardHeader><CardTitle className="text-lg">Destinatários</CardTitle></CardHeader><CardContent className="space-y-3">
        <ul className="divide-y rounded-xl border px-3">{detail.data.recipients.map(row => <li className="flex flex-wrap items-center justify-between gap-2 py-3" key={row.id}>
          <div className="space-y-1"><p className="text-sm font-medium">{row.name || `Contato ${row.id.slice(0, 8)}`}</p><div className="flex flex-wrap gap-1"><Badge variant="outline">{recipientLabels[row.state]}</Badge>{row.unsubscribed && <Badge variant="secondary">Descadastrado</Badge>}</div></div>
          {!readOnly && <div className="flex flex-wrap gap-2">
            {campaign.status === "scheduled" && row.state === "pending" && !row.unsubscribed && <Button variant="outline" size="sm" onClick={() => sendAction("claim", row)} disabled={!isDue || operation.isPending}>Preparar envio</Button>}
            {campaign.status === "scheduled" && row.state === "claimed" && row.mine && <Button variant="outline" size="sm" onClick={() => setConfirm({ action: "confirm", recipient: row })} disabled={operation.isPending}>Confirmar envio</Button>}
            {campaign.status === "scheduled" && (row.state === "pending" || row.state === "claimed") && <Button variant="ghost" size="sm" onClick={() => setConfirm({ action: "skip", recipient: row })} disabled={operation.isPending}>Não enviado</Button>}
            {row.state === "sent" && <Button variant="outline" size="sm" onClick={() => setMetricForm({ id: row.id, values: { delivered: row.delivered, read: row.read, clicked: row.clicked, replied: row.replied } })}>Registrar métricas</Button>}
          </div>}
        </li>)}</ul>
        {(offset > 0 || detail.data.recipients.length === 50) && <div className="flex gap-2"><Button variant="outline" size="sm" disabled={!offset} onClick={() => setOffset(offset - 50)}>Anterior</Button><Button variant="outline" size="sm" disabled={detail.data.recipients.length !== 50} onClick={() => setOffset(offset + 50)}>Próxima</Button></div>}
      </CardContent></Card>}
      <Card><CardHeader><CardTitle className="text-lg">Histórico de envios e alterações</CardTitle></CardHeader><CardContent>{detail.data.history.length ? <ol className="space-y-2 text-sm">{detail.data.history.map(entry => <li className="flex flex-wrap justify-between gap-1 border-b py-1 last:border-b-0" key={entry.id}><span>{entry.action}</span><span className="text-muted-foreground">{dispatchDate(entry.created_at)}</span></li>)}</ol> : <p className="text-sm text-muted-foreground">Nenhuma ação registrada.</p>}</CardContent></Card>
    </>}
    <Dialog open={!!openMessage} onOpenChange={open => { if (!open) setOpenMessage(null); }}><DialogContent><DialogHeader><DialogTitle>Abrir mensagem em {channelLabels[campaign.channel]}</DialogTitle><DialogDescription>O contato foi reservado e não pode ser aberto novamente nesta campanha. Depois de enviar no seu aplicativo, volte para confirmar. Se não enviar, marque como não enviado.</DialogDescription></DialogHeader>
      {openMessage && <Button asChild><a href={composeLink(campaign, openMessage.claim, window.location.origin)} target={campaign.channel === "whatsapp" ? "_blank" : undefined} rel="noopener noreferrer" onClick={() => setOpenMessage(null)}>Abrir mensagem</a></Button>}
    </DialogContent></Dialog>
    <Dialog open={!!confirm} onOpenChange={open => { if (!open && !operation.isPending) setConfirm(null); }}><DialogContent><DialogHeader><DialogTitle>{confirm?.action === "skip" ? "Marcar como não enviado?" : "Você enviou a mensagem?"}</DialogTitle><DialogDescription>{confirm?.action === "skip" ? "O contato sairá da fila e não poderá ser reaberto nesta campanha." : "Só confirme se a mensagem foi enviada no aplicativo. Abrir a mensagem não conta como envio."}</DialogDescription></DialogHeader>
      {confirm && <Button onClick={() => sendAction(confirm.action, confirm.recipient)} disabled={operation.isPending}>Confirmar</Button>}
    </DialogContent></Dialog>
    <Dialog open={!!metricForm} onOpenChange={open => { if (!open && !operation.isPending) setMetricForm(null); }}><DialogContent><DialogHeader><DialogTitle>Registrar métricas do contato</DialogTitle><DialogDescription>Informe o que foi verificado. Dados desconhecidos não contam como zero.</DialogDescription></DialogHeader>
      {metricForm && <form className="space-y-3" onSubmit={event => { event.preventDefault(); operation.mutate({ action: "metrics", payload: { recipient_id: metricForm.id, ...metricForm.values } }); }}>
        {metrics.map(([key, label]) => <div key={key} className="space-y-1.5"><Label htmlFor={`dispatch-metric-${key}`}>{label}</Label><Select value={String(metricForm.values[key])} onValueChange={value => setMetricForm({ ...metricForm, values: { ...metricForm.values, [key]: value === "null" ? null : value === "true" } })}><SelectTrigger id={`dispatch-metric-${key}`}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="null">Sem dados registrados</SelectItem><SelectItem value="true">Sim</SelectItem><SelectItem value="false">Não</SelectItem></SelectContent></Select></div>)}
        <Button type="submit" disabled={operation.isPending}>Salvar métricas</Button>
      </form>}
    </DialogContent></Dialog>
  </div>;
}
