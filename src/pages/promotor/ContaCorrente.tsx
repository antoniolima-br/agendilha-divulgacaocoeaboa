import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { Clock3, Gift, RefreshCw, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { creditDate, creditMoney, creditPackageDescription, useCreditAccount, useCreditPackages, useRequestCredit, useFinanceCreditAccess, useFinanceCreditOrders, useSettleCreditOrder, type CreditEntry, type FinanceCreditOrder } from "@/data/useCreditAccount";
import { settingOr, SETTING_KEYS, useAppSettings } from "@/data/useAppSettings";
import { buildWhatsappUrl } from "@/lib/whatsapp";

const labels: Record<string, string> = {
  purchase: "Compra realizada", bonus: "Bônus recebido", spend: "Débito por destaque", refund: "Estorno",
  bonus_expired: "Vencimento de Bônus", credit_expired: "Vencimento de Créditos", pending: "Pedido pendente", adjust: "Ajuste de Créditos",
};
const references: Record<string, string> = { pedido: "Pedido", evento: "Evento", anuncio: "Anúncio", business_highlight: "Destaque" };

function entryOrigin(e: CreditEntry) {
  if (e.origin === "manual") return "Pagamento manual";
  if (e.origin === "promocional") return e.reference_type === "pedido" ? "Bônus da compra" : "Bônus promocional";
  return [e.credit_cents > 0 && `Créditos · ${creditMoney(e.credit_cents)}`, e.bonus_cents > 0 && `Bônus · ${creditMoney(e.bonus_cents)}`].filter(Boolean).join(" + ") || "Carteira";
}

export default function ContaCorrente({ finance = false, readOnly = false }: { finance?: boolean; readOnly?: boolean }) {
  const { user } = useAuth();
  if (!user) return null;
  if (!finance) return <Account key={user.id} userId={user.id} />;
  return readOnly ? <FinanceOrders key={user.id} userId={user.id} readOnly /> : <Finance key={user.id} userId={user.id} />;
}

function Finance({ userId }: { userId: string }) {
  const access = useFinanceCreditAccess(userId);
  if (access.isPending) return <p className="p-4" role="status">Verificando acesso ao Financeiro…</p>;
  if (access.isError) return <div className="space-y-2 p-4"><p role="alert">Não foi possível verificar seu acesso ao Financeiro.</p><Button size="sm" variant="outline" disabled={access.isFetching} onClick={() => void access.refetch()}>Tentar novamente</Button></div>;
  if (!access.data) return <p className="p-4" role="alert">Esta área é restrita ao Financeiro.</p>;
  return <FinanceOrders userId={userId} />;
}

function FinanceOrders({ userId, readOnly = false }: { userId: string; readOnly?: boolean }) {
  const orders = useFinanceCreditOrders(userId);
  const settle = useSettleCreditOrder(userId);
  const [selected, setSelected] = useState<FinanceCreditOrder | null>(null);
  return <div className="space-y-4 px-4 py-7">
    <h1 className="text-2xl font-bold">Conciliação de Créditos</h1>
    <p className="text-sm text-muted-foreground">{readOnly ? "Consulte os pedidos pendentes de conciliação." : "Confira o recebimento integral pelo canal de pagamento antes de dar a baixa. Conversas no WhatsApp não comprovam recebimento."}</p>
    {orders.isPending && <p role="status">Carregando pedidos…</p>}
    {orders.isError && <div className="flex flex-wrap items-center gap-3"><p role="alert">Não foi possível consultar os pedidos de conciliação.</p><Button variant="outline" size="sm" disabled={orders.isFetching} onClick={() => void orders.refetch()}>Tentar novamente</Button></div>}
    {!orders.isError && orders.data && <section className="rounded-xl border bg-card p-4">
      <h2 className="font-semibold">Pedidos pendentes</h2>
      {!orders.data.length && <p className="mt-2 text-sm text-muted-foreground">Nenhum pedido pendente.</p>}
      <ul className="divide-y">{orders.data.map(order => <li key={order.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"><div><strong>{order.package_name} · {creditMoney(order.amount_cents)}</strong><p className="break-all text-xs text-muted-foreground">{creditDate(order.created_at)} · Pedido {order.id}</p><p className="break-all text-xs text-muted-foreground">Conta do comprador: {order.user_id}</p></div>{!readOnly && <Button variant="outline" size="sm" disabled={settle.isPending} onClick={() => { settle.reset(); setSelected(order); }}>Revisar baixa</Button>}</li>)}</ul>
    </section>}
    {!readOnly && selected && !orders.isError && <section className="space-y-3 rounded-xl border bg-card p-4"><h2 className="font-semibold">Confirmar recebimento manual</h2><p className="text-sm">Confirme que recebeu {creditMoney(selected.amount_cents)} por {selected.package_name}.</p><p className="break-all text-xs text-muted-foreground">Pedido {selected.id}</p><div className="flex flex-wrap gap-2"><Button disabled={settle.isPending} onClick={() => settle.mutate(selected.id, { onSuccess: () => setSelected(null) })}>{settle.isPending ? "Conciliando…" : "Confirmar baixa"}</Button><Button variant="ghost" disabled={settle.isPending} onClick={() => setSelected(null)}>Cancelar</Button></div></section>}
    {settle.isSuccess && <p role="status">{settle.data?.already_settled ? "Este pedido já havia sido conciliado. Nenhum saldo foi duplicado." : "Baixa registrada. Os Créditos e o Bônus foram liberados."}</p>}
    {settle.isError && <p role="alert" className="text-destructive">Não foi possível registrar a baixa. Confira a situação do pedido antes de tentar novamente.</p>}
  </div>;
}

function Account({ userId }: { userId: string }) {
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const account = useCreditAccount(userId, page);
  const packages = useCreditPackages(userId);
  const request = useRequestCredit(userId);
  const settings = useAppSettings();
  const supportUrl = buildWhatsappUrl(settingOr(settings.data, SETTING_KEYS.teamWhatsapp), "Olá! Preciso de ajuda com uma compra de Créditos no Coé a Boa.");
  const data = account.data;
  const { hash } = useLocation();
  const loaded = !!data;
  useEffect(() => {
    if (!loaded || !hash.startsWith("#pedido-")) return;
    const target = document.getElementById(hash.slice(1)) ?? document.getElementById("pedidos-pendentes");
    target?.scrollIntoView({ block: "start" });
  }, [hash, loaded]);
  const expiry = data?.bonus_lots.filter(lot => lot.expires_at && lot.remaining_cents > 0);
  const requestedPackage = packages.data?.find(pkg => pkg.id === selected);

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-7 sm:px-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div><p className="text-sm font-semibold text-primary">Área do Divulgador</p><h1 className="text-3xl font-bold tracking-tight">Conta Corrente</h1><p className="mt-1 text-sm text-muted-foreground">Acompanhe seu saldo, os vencimentos e as movimentações da sua carteira.</p></div>
        <Button variant="outline" size="sm" disabled={account.isFetching} onClick={() => void account.refetch()}><RefreshCw className="mr-2 h-4 w-4" />Atualizar</Button>
      </header>
      {account.isPending && <p role="status">Carregando sua conta corrente…</p>}
      {account.isError && <div role="alert" className="rounded-lg border p-4">Não foi possível atualizar sua conta corrente. Tente novamente. {page > 0 && <Button variant="link" onClick={() => setPage(0)}>Voltar ao início do extrato</Button>}</div>}
      {data && <>
        <div className="grid gap-3 sm:grid-cols-2">
          <section className="rounded-xl border bg-card p-5"><h2 className="flex items-center gap-2 text-sm font-medium"><Wallet className="h-4 w-4 text-primary" />Créditos disponíveis</h2><p className="mt-2 text-3xl font-bold tabular-nums">{creditMoney(data.purchased_balance_cents)}</p></section>
          <section className="rounded-xl border bg-card p-5"><h2 className="flex items-center gap-2 text-sm font-medium"><Gift className="h-4 w-4 text-primary" />Bônus disponíveis</h2><p className="mt-2 text-3xl font-bold tabular-nums">{creditMoney(data.bonus_balance_cents)}</p></section>
        </div>
        <section className="space-y-3 rounded-xl border bg-card p-5">
          <h2 className="flex items-center gap-2 text-lg font-semibold"><Clock3 className="h-4 w-4" />Próximos vencimentos de Bônus</h2>
          <p className="text-sm text-muted-foreground">Datas e horários no fuso deste dispositivo.</p>
          {expiry?.length ? <ul className="divide-y">{expiry.map(lot => lot.expires_at && <li className="flex flex-wrap justify-between gap-2 py-2 text-sm" key={lot.id}><time dateTime={lot.expires_at}>{creditDate(lot.expires_at)}</time><strong>{creditMoney(lot.remaining_cents)}</strong></li>)}</ul> : <p className="text-sm text-muted-foreground">Nenhum Bônus com vencimento próximo.</p>}
        </section>
        <section id="pedidos-pendentes" className="scroll-mt-24 space-y-3 rounded-xl border bg-card p-5">
          <h2 className="text-lg font-semibold">Pedidos pendentes de conciliação</h2>
          <p className="text-sm text-muted-foreground">Estes pedidos não fazem parte do saldo disponível. O saldo só é liberado depois que o Financeiro confere o pagamento e dá a baixa.</p>
          {data.pending.length ? <ul className="divide-y">{data.pending.map(order => <li id={`pedido-${order.id}`} className="scroll-mt-24 py-2 text-sm target:rounded-md target:bg-primary/10" key={order.id}><div className="flex flex-wrap justify-between gap-2"><strong>{order.package_name}</strong><span>{creditMoney(order.amount_cents)}</span></div><p className="break-all text-xs text-muted-foreground">{creditDate(order.created_at)} · Pedido {order.id}</p></li>)}</ul> : <p className="text-sm text-muted-foreground">Nenhum pedido pendente.</p>}
        </section>
        <section className="space-y-3 rounded-xl border bg-card p-5">
          <h2 className="text-lg font-semibold">Comprar Créditos</h2>
          <p className="text-sm text-muted-foreground">Criar um pedido não cobra nenhum valor. O pagamento é feito fora do site e só entra no saldo depois da baixa pelo Financeiro. A compra dá direito a 10% de Bônus, válidos por 30 dias a partir da conciliação.</p>
          <p className="text-sm text-muted-foreground">Use o WhatsApp apenas para tirar dúvidas. Mensagens não confirmam o pagamento.</p>
          {supportUrl && <a className="inline-flex text-sm font-medium text-primary underline" href={supportUrl} target="_blank" rel="noreferrer">Falar com o suporte no WhatsApp</a>}
          {packages.isPending && <p role="status" className="text-sm">Carregando pacotes…</p>}
          {packages.isError && <div className="flex flex-wrap items-center gap-2"><p role="alert" className="text-sm">Não foi possível consultar os pacotes.</p><Button type="button" size="sm" variant="outline" disabled={packages.isFetching} onClick={() => void packages.refetch()}>Tentar carregar pacotes novamente</Button></div>}
          {packages.isSuccess && (packages.data.length ? <ul className="divide-y">{packages.data.map(pkg => <li className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm" key={pkg.id}><div className="space-y-1"><strong>{pkg.name}</strong><p className="text-muted-foreground">{creditPackageDescription(pkg)}</p></div><Button type="button" size="sm" variant="outline" disabled={request.isPending} onClick={() => { request.reset(); setSelected(pkg.id); }}>Selecionar pacote</Button></li>)}</ul> : <p className="text-sm text-muted-foreground">Nenhum pacote disponível no momento.</p>)}
          {requestedPackage && <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3"><p className="w-full text-sm">Criar pedido de {creditMoney(requestedPackage.price_cents)} para {requestedPackage.name}? Nenhum pagamento será feito por aqui.</p><Button size="sm" disabled={request.isPending} onClick={() => request.mutate(requestedPackage.id, { onSuccess: () => { setSelected(null); setPage(0); } })}>{request.isPending ? "Registrando…" : "Criar pedido"}</Button><Button variant="ghost" size="sm" disabled={request.isPending} onClick={() => setSelected(null)}>Cancelar</Button></div>}
          {request.isSuccess && <p role="status" className="break-words text-sm">Pedido registrado: <strong>{request.data}</strong>. Use essa referência ao tirar dúvidas sobre o pagamento manual e acompanhe a baixa em Pedidos pendentes de conciliação.</p>}
          {request.isError && <p role="alert" className="text-sm text-destructive">Não foi possível registrar o pedido. Atualize a página e tente novamente.</p>}
        </section>
        <section className="overflow-hidden rounded-xl border bg-card" aria-labelledby="extrato-title">
          <div className="p-5"><h2 id="extrato-title" className="text-lg font-semibold">Extrato</h2><p className="text-sm text-muted-foreground">Os saldos por lançamento somam Créditos e Bônus. Quando não há um saldo histórico gravado, ele é reconstituído com os lançamentos disponíveis. Pedidos pendentes não movimentam o saldo.</p></div>
          {data.entries.length ? <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Tabela do extrato"><table className="w-full min-w-[900px] text-left text-sm"><thead className="bg-muted/60"><tr>{["Data", "Tipo", "Descrição", "Valor", "Origem", "Saldo anterior", "Saldo final", "Referência"].map(column => <th scope="col" className="px-4 py-3" key={column}>{column}</th>)}</tr></thead><tbody className="divide-y">{data.entries.map(entry => <tr key={entry.id}>
            <td className="whitespace-nowrap px-4 py-3"><time dateTime={entry.occurred_at}>{creditDate(entry.occurred_at)}</time></td><td className="px-4 py-3 font-medium">{labels[entry.kind] ?? "Movimentação"}</td><td className="px-4 py-3">{entry.description}</td><td className="whitespace-nowrap px-4 py-3 tabular-nums">{creditMoney(entry.amount_cents)}</td><td className="px-4 py-3">{entryOrigin(entry)}</td><td className="whitespace-nowrap px-4 py-3">{creditMoney(entry.before_cents)}</td><td className="whitespace-nowrap px-4 py-3">{creditMoney(entry.after_cents)}</td><td className="max-w-36 break-all px-4 py-3 text-xs">{entry.reference_id && entry.reference_type ? `${references[entry.reference_type] ?? "Destaque"} ${entry.reference_id}` : "—"}</td>
          </tr>)}</tbody></table></div> : <p className="px-5 pb-5 text-sm text-muted-foreground">Nenhuma movimentação nesta página.</p>}
          <div className="flex items-center justify-between gap-2 border-t p-4 text-sm"><Button size="sm" variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>Anterior</Button><span>Página {page + 1}</span><Button size="sm" variant="outline" disabled={!data.has_more} onClick={() => setPage(page + 1)}>Próxima</Button></div>
        </section>
      </>}
    </div>
  );
}
