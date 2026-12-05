import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useAdPlans, formatDurationDays } from "@/data/useAdPlans";
import { useAdHighlightCreditPackages, useAdHighlightQuote, useRequestAdHighlightCredits, useSubmitAdHighlight, type HighlightPlanChoice, type HighlightQuote } from "@/data/useAdHighlightBalance";
import { creditMoney } from "@/data/useCreditAccount";
import { ROUTES } from "@/routes/config";

export function SeletorPlanoAnuncio({ value, onChange, disabled = false }: { value: HighlightPlanChoice | null; onChange: (plan: HighlightPlanChoice | null) => void; disabled?: boolean }) {
  const plans = useAdPlans();
  const available = plans.data?.filter(plan => plan.price_cents > 0) ?? [];
  const selectedIsCurrent = value && available.some(plan => plan.id === value.id && plan.updated_at === value.updated_at && plan.price_cents === value.price_cents);
  return <div className="space-y-2">
    <Label htmlFor="plano-destaque-anuncio">Plano de destaque</Label>
    <select id="plano-destaque-anuncio" className="w-full rounded-md border bg-background p-2 text-sm" value={selectedIsCurrent ? value.id : ""} onChange={e => onChange(available.find(plan => plan.id === e.target.value) ?? null)} disabled={disabled || plans.isLoading || plans.isError}>
      <option value="">Selecione um plano</option>
      {available.map(plan => <option key={plan.id} value={plan.id}>{plan.name} · {creditMoney(plan.price_cents)} · {formatDurationDays(plan.duration_days)}</option>)}
    </select>
    {value && <p className="text-sm text-muted-foreground">Seleção a confirmar: {value.name} · {creditMoney(value.price_cents)}.</p>}
    {plans.isLoading && <p role="status" className="text-sm">Carregando planos…</p>}
    {plans.isError && <Button type="button" variant="outline" onClick={() => void plans.refetch()}>Recarregar planos</Button>}
    {!plans.isLoading && !plans.isError && !plans.data?.some(plan => plan.price_cents > 0) && <p className="text-sm text-muted-foreground">Não há planos disponíveis no momento.</p>}
  </div>;
}

export function ModalSaldoAnuncio({ quote, userId, onClose, onBack }: { quote: HighlightQuote | null; userId: string; onClose: () => void; onBack: () => void }) {
  const packages = useAdHighlightCreditPackages(quote?.outcome === "waiting");
  const request = useRequestAdHighlightCredits(userId);
  const lock = useRef(false);
  async function buy(packageId: string, price: number) {
    if (!quote || lock.current) return;
    lock.current = true;
    try { await request.mutateAsync({ quote, packageId, price }); }
    catch { void packages.refetch(); }
    finally { lock.current = false; }
  }
  function close() { if (!lock.current) onClose(); }
  return <Dialog open={!!quote} onOpenChange={(open) => { if (!open) close(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>{request.data ? "Pedido de créditos" : "Saldo para o destaque"}</DialogTitle>
        <DialogDescription>Seu anúncio foi salvo e não foi publicado. A compra de créditos não envia nem publica o anúncio.</DialogDescription>
      </DialogHeader>
      {quote && <dl className="grid grid-cols-[1fr_auto] gap-2 rounded-lg border p-3 text-sm">
        <dt>Plano escolhido</dt><dd className="text-right font-semibold">{quote.plan_name}</dd>
        <dt>Custo do destaque</dt><dd>{creditMoney(quote.cost_cents)}</dd>
        <dt>Créditos disponíveis</dt><dd>{creditMoney(quote.credit_cents)}</dd>
        <dt>Bônus disponível</dt><dd>{creditMoney(quote.bonus_cents)}</dd>
        <dt className="font-semibold">Valor faltante</dt><dd className="font-semibold">{creditMoney(quote.missing_cents)}</dd>
      </dl>}
      {request.data ? <div className="space-y-2">
        <p role="status" className="font-semibold">Pedido criado. Seu saldo será atualizado após a conciliação do pagamento.</p>
        <p className="break-all text-xs text-muted-foreground">Pedido {request.data}</p>
      </div> : <section className="space-y-2">
        <h3 className="font-semibold">Pacotes de créditos disponíveis</h3>
        <p className="text-sm text-muted-foreground">Criar o pedido não cobra nenhum valor. Acompanhe o pagamento manual pela Conta Corrente.</p>
        {packages.isFetching && !packages.data && <p role="status" className="text-sm">Carregando pacotes…</p>}
        {packages.isError && <Button type="button" variant="outline" onClick={() => void packages.refetch()}>Tentar carregar pacotes novamente</Button>}
        {packages.data?.length === 0 && <p className="text-sm">Nenhum pacote disponível no momento.</p>}
        {packages.data?.map(pkg => <div className="space-y-2 rounded-lg border p-3 text-sm" key={pkg.id}>
          <p className="font-semibold">{pkg.name} · A pagar: {creditMoney(pkg.price_cents)}</p>
          <p>Créditos recebidos: {creditMoney(pkg.credit_cents)}</p>
          <p className="text-muted-foreground">Bônus de 10%: {creditMoney(pkg.bonus_cents)}, válido por {pkg.bonus_days} dias após a conciliação.</p>
          <Button type="button" size="sm" disabled={request.isPending} onClick={() => void buy(pkg.id, pkg.price_cents)}>Comprar {creditMoney(pkg.price_cents)} em créditos</Button>
        </div>)}
        {request.isError && <p role="alert" className="text-sm text-destructive">Não foi possível obter o pedido. Confira o valor atualizado do pacote e tente novamente.</p>}
      </section>}
      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" disabled={request.isPending} onClick={onBack}>Voltar ao meu anúncio</Button>
        {request.data && <Button asChild><Link to={`${ROUTES.PROMOTOR_CONTA_CORRENTE}#pedido-${request.data}`}>Acompanhar pedido</Link></Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

export function RetomarDestaqueAnuncio({ adId, userId }: { adId: string; userId: string }) {
  const quote = useAdHighlightQuote(userId, adId);
  const plans = useAdPlans();
  const submit = useSubmitAdHighlight(userId);
  const [buying, setBuying] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [selected, setSelected] = useState<HighlightPlanChoice | null>(null);
  const lock = useRef(false);
  const current = quote.data;
  const selectionCurrent = selected && plans.data?.some(plan => plan.id === selected.id && plan.updated_at === selected.updated_at && plan.price_cents === selected.price_cents);

  async function submitAgain(plan?: HighlightPlanChoice) {
    if (!current || lock.current) return;
    lock.current = true;
    try {
      const result = await submit.mutateAsync({ id: adId, cycle: current.cycle, plan });
      setConfirming(result.outcome === "confirm_plan");
      if (result.outcome === "waiting") setBuying(true);
      if (result.outcome === "confirm_plan") { setSelected(null); void plans.refetch(); }
      if (result.outcome === "submitted") toast.success("Anúncio enviado à Curadoria. Ele ainda não foi publicado.");
    } catch { toast.error("Não foi possível reenviar. Atualize a situação do anúncio antes de tentar novamente."); }
    finally { lock.current = false; }
  }

  if (quote.isError) return <div className="px-3 text-sm"><p role="alert">Não foi possível consultar o saldo do destaque.</p><Button variant="link" onClick={() => void quote.refetch()}>Atualizar situação</Button></div>;
  if (!current) return <p role="status" className="px-3 text-sm">Consultando saldo do destaque…</p>;
  if (current.outcome === "submitted") return null;

  return <div className="space-y-2 px-3 pb-2 text-sm">
    {current.outcome === "confirm_plan" ? <p>Seu anúncio foi salvo e não foi publicado. O plano mudou ou não está mais disponível. Escolha e confirme um plano para continuar.</p> : current.missing_cents > 0 ? <p>Seu anúncio foi salvo e não foi publicado. Faltam {creditMoney(current.missing_cents)} para enviar o destaque à Curadoria.</p> : <p>Seu anúncio foi salvo e não foi publicado. O saldo já é suficiente; tente enviar o destaque à Curadoria quando quiser.</p>}
    <div className="flex flex-wrap gap-2">
      {current.outcome === "waiting" && <Button size="sm" variant="outline" disabled={submit.isPending} onClick={() => setBuying(true)}>Comprar créditos</Button>}
      <Button size="sm" disabled={submit.isPending} onClick={() => void submitAgain()}>Tentar enviar novamente</Button>
    </div>
    <Dialog open={confirming && current.outcome === "confirm_plan"} onOpenChange={(open) => { if (!lock.current) setConfirming(open); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Confirme o plano de destaque</DialogTitle><DialogDescription>O plano escolhido mudou ou foi desativado. Nenhum valor foi debitado. Selecione um plano e confira o novo custo antes de confirmar o envio.</DialogDescription></DialogHeader>
        <SeletorPlanoAnuncio value={selected} onChange={setSelected} disabled={submit.isPending} />
        <DialogFooter><Button disabled={!selectionCurrent || submit.isPending} onClick={() => { if (selected && selectionCurrent) void submitAgain(selected); }}>Confirmar plano e tentar enviar</Button></DialogFooter>
      </DialogContent>
    </Dialog>
    {buying && <ModalSaldoAnuncio quote={current.outcome === "waiting" ? current : null} userId={userId} onClose={() => setBuying(false)} onBack={() => setBuying(false)} />}
  </div>;
}
