-- Adiciona Conta Corrente do Divulgador e conciliação manual de créditos
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-05T05:44:51.382Z

CREATE OR REPLACE FUNCTION public.finance_settle_credit_package(p_order uuid, p_receipt text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE o public.credit_purchase_orders%ROWTYPE; v_bonus integer; v_settled timestamptz := now();
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_write_finance(auth.uid()) THEN
    RAISE EXCEPTION 'Somente o Financeiro pode dar baixa' USING ERRCODE='42501';
  END IF;
  SELECT * INTO o FROM public.credit_purchase_orders WHERE id=p_order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido não encontrado'; END IF;
  IF o.status='paid' THEN RETURN jsonb_build_object('success',true,'already_settled',true); END IF;
  IF o.status<>'pending' THEN RAISE EXCEPTION 'Pedido cancelado'; END IF;
  IF nullif(btrim(p_receipt),'') IS NOT NULL AND (p_receipt NOT LIKE 'credit_package/'||o.id::text||'/%' OR NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id='payment-receipts' AND name=p_receipt)) THEN
    RAISE EXCEPTION 'Anexe o comprovante do pagamento';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('credits:'||o.user_id::text));
  v_bonus := round(o.amount_cents::numeric / 10)::integer;
  UPDATE public.credit_purchase_orders SET expires_at=CASE WHEN o.validity_days IS NULL THEN NULL ELSE v_settled+make_interval(days=>o.validity_days) END WHERE id=o.id;
  INSERT INTO public.payment_records(item_type,item_id,amount_cents,receipt_path,settled_by) VALUES('credit_package',o.id,o.amount_cents,nullif(btrim(p_receipt),''),auth.uid());
  INSERT INTO public.promoter_credit_ledger(user_id,amount_cents,kind,purchase_order_id,note,created_by) VALUES(o.user_id,o.amount_cents,'purchase',o.id,o.package_name,auth.uid());
  -- O gatilho existente da carteira fixa o vencimento do lote em now() + 30 dias.
  IF v_bonus>0 THEN
    INSERT INTO public.promoter_credit_ledger(user_id,amount_cents,kind,purchase_order_id,note,created_by) VALUES(o.user_id,v_bonus,'bonus',o.id,'Bônus de 10% · '||o.package_name,auth.uid());
  END IF;
  UPDATE public.credit_purchase_orders SET status='paid',settled_at=v_settled,settled_by=auth.uid(),bonus_cents=v_bonus WHERE id=o.id;
  RETURN jsonb_build_object('success',true,'purchase_cents',o.amount_cents,'bonus_cents',v_bonus);
END $function$;

CREATE OR REPLACE FUNCTION public.finance_pending_credit_orders()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_write_finance(auth.uid()) THEN
    RAISE EXCEPTION 'Somente o Financeiro pode conciliar compras' USING ERRCODE='42501';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'package_name',package_name,'amount_cents',amount_cents,'created_at',created_at,'user_id',user_id) ORDER BY created_at,id),'[]'::jsonb) FROM public.credit_purchase_orders WHERE status='pending');
END $function$;
REVOKE ALL ON FUNCTION public.finance_pending_credit_orders() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finance_pending_credit_orders() TO authenticated;

CREATE OR REPLACE FUNCTION public.my_credit_account(p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE owner_id uuid := auth.uid(); summary jsonb; result jsonb;
BEGIN
  IF owner_id IS NULL THEN RAISE EXCEPTION 'Entre na sua conta' USING ERRCODE='42501'; END IF;
  summary := public.my_credit_statement(0);
  WITH ledger AS MATERIALIZED (
    SELECT l.* FROM public.promoter_credit_ledger l WHERE l.user_id=owner_id
  ), orders AS MATERIALIZED (
    SELECT o.id,o.package_name,o.amount_cents,o.created_at FROM public.credit_purchase_orders o WHERE o.user_id=owner_id AND o.status='pending'
  ), refunds AS (
    SELECT l.* FROM ledger l WHERE l.item_type='wallet_refund'
  ), movement AS MATERIALIZED (
    SELECT m.lot_id,m.spend_id,m.amount_cents,false AS is_bonus FROM public.promoter_credit_movements m JOIN ledger s ON s.id=m.spend_id WHERE m.user_id=owner_id
    UNION ALL
    SELECT m.lot_id,m.spend_id,m.amount_cents,true FROM public.promoter_bonus_movements m JOIN ledger s ON s.id=m.spend_id WHERE m.user_id=owner_id
  ), debit AS (
    SELECT spend_id, sum(amount_cents) FILTER(WHERE NOT is_bonus) AS credits, sum(amount_cents) FILTER(WHERE is_bonus) AS bonus FROM movement GROUP BY spend_id
  ), credit_change AS MATERIALIZED (
    SELECT m.lot_id,s.created_at,-m.amount_cents AS delta,s.id AS entry_id FROM movement m JOIN ledger s ON s.id=m.spend_id
    UNION ALL
    SELECT m.lot_id,r.created_at,m.amount_cents,r.id FROM movement m JOIN refunds r ON r.item_id=m.spend_id
  ), refund_live AS (
    SELECT c.entry_id,sum(c.delta) FILTER(WHERE lot.expires_at IS NULL OR lot.expires_at>c.created_at) AS restored
    FROM credit_change c JOIN ledger lot ON lot.id=c.lot_id WHERE c.delta>0 GROUP BY c.entry_id
  ), expired AS (
    SELECT l.*,greatest(l.amount_cents + CASE WHEN l.item_type='wallet_refund' THEN -coalesce(d.credits,0)-coalesce(d.bonus,0) ELSE 0 END + coalesce(ch.delta,0),0) AS lost
    FROM ledger l LEFT JOIN debit d ON d.spend_id=l.item_id AND l.item_type='wallet_refund'
    LEFT JOIN LATERAL (SELECT sum(c.delta) AS delta FROM credit_change c WHERE c.lot_id=l.id AND c.created_at<l.expires_at) ch ON true
    WHERE l.kind IN ('purchase','bonus','adjust') AND l.expires_at<=now() AND l.created_at<l.expires_at
  ), line AS (
    SELECT l.id::text AS id,l.created_at AS occurred_at,
      CASE WHEN l.item_type='wallet_refund' THEN 'refund' ELSE l.kind END AS kind,
      CASE WHEN l.item_type='wallet_refund' THEN 'Devolução de saldo de destaque'
        WHEN l.kind='purchase' THEN 'Compra de Créditos' WHEN l.kind='bonus' AND l.purchase_order_id IS NOT NULL THEN 'Bônus da compra de Créditos'
        WHEN l.kind='bonus' THEN 'Bônus promocional' WHEN l.kind='spend' THEN 'Uso de saldo para destaque' ELSE 'Ajuste de saldo' END AS description,
      l.amount_cents::bigint AS amount_cents,
      CASE WHEN l.kind='purchase' THEN l.amount_cents WHEN l.kind='adjust' AND l.item_type IS DISTINCT FROM 'wallet_refund' THEN greatest(l.amount_cents,0) ELSE coalesce(l.purchased_credit_cents,d.credits,0) END AS credit_cents,
      CASE WHEN l.kind='bonus' THEN l.amount_cents ELSE coalesce(l.promotional_bonus_cents,d.bonus,0) END AS bonus_cents,
      CASE WHEN l.kind='purchase' THEN 'manual' WHEN l.kind='bonus' THEN 'promocional' ELSE 'carteira' END AS origin,
      CASE WHEN l.purchase_order_id IS NOT NULL THEN 'pedido' WHEN l.item_type='wallet_refund' THEN coalesce(s.item_type,CASE WHEN l.submission_id IS NOT NULL THEN 'evento' END) WHEN l.item_type IN ('evento','anuncio','business_highlight') THEN l.item_type WHEN l.submission_id IS NOT NULL THEN 'evento' END AS reference_type,
      coalesce(l.purchase_order_id,CASE WHEN l.item_type='wallet_refund' THEN coalesce(s.item_id,s.submission_id,l.submission_id) WHEN l.item_type IN ('evento','anuncio','business_highlight') THEN coalesce(l.item_id,l.submission_id) ELSE l.submission_id END) AS reference_id,
      CASE WHEN l.item_type='wallet_refund' THEN coalesce(r.restored,0) + CASE WHEN l.expires_at IS NULL OR l.expires_at>l.created_at THEN greatest(l.amount_cents-coalesce(d.credits,0)-coalesce(d.bonus,0),0) ELSE 0 END
           WHEN l.kind<>'spend' AND l.expires_at<=l.created_at THEN 0 ELSE l.amount_cents END AS delta,
      CASE WHEN l.kind='purchase' THEN 1 WHEN l.kind='bonus' THEN 2 WHEN l.kind='spend' THEN 3 ELSE 4 END AS rank,
      CASE WHEN l.item_type IS DISTINCT FROM 'wallet_refund' THEN l.balance_before_cents END AS saved_before,
      CASE WHEN l.item_type IS DISTINCT FROM 'wallet_refund' THEN l.balance_after_cents END AS saved_after
    FROM ledger l LEFT JOIN ledger s ON l.item_type='wallet_refund' AND s.id=l.item_id
    LEFT JOIN debit d ON d.spend_id=coalesce(s.id,CASE WHEN l.kind='spend' THEN l.id END)
    LEFT JOIN refund_live r ON r.entry_id=l.id
    UNION ALL
    SELECT 'expiry:'||e.id::text,e.expires_at,CASE WHEN e.kind='bonus' THEN 'bonus_expired' ELSE 'credit_expired' END,
      CASE WHEN e.kind='bonus' THEN 'Saldo de Bônus não utilizado até o vencimento' ELSE 'Saldo de Créditos não utilizado até o vencimento' END,
      -e.lost,CASE WHEN e.kind<>'bonus' THEN e.lost ELSE 0 END,CASE WHEN e.kind='bonus' THEN e.lost ELSE 0 END,'carteira',
      CASE WHEN e.purchase_order_id IS NOT NULL THEN 'pedido' END,e.purchase_order_id,-e.lost,0,NULL,NULL FROM expired e WHERE e.lost>0
    UNION ALL
    SELECT 'pending:'||o.id::text,o.created_at,'pending',o.package_name||' · aguardando conciliação',o.amount_cents,0,0,'manual','pedido',o.id,0,5,NULL,NULL FROM orders o
  ), timeline AS (
    SELECT line.*,sum(delta) OVER (ORDER BY occurred_at,rank,id ROWS UNBOUNDED PRECEDING) AS total FROM line
  ), page AS (
    SELECT id,occurred_at,kind,description,amount_cents,credit_cents,bonus_cents,origin,reference_type,reference_id,
      coalesce(saved_before,total-delta) AS before_cents,coalesce(saved_after,total) AS after_cents,rank
    FROM timeline ORDER BY occurred_at DESC,rank DESC,id DESC LIMIT 51 OFFSET greatest(coalesce(p_offset,0),0)
  )
  SELECT jsonb_build_object(
    'purchased_balance_cents',summary->'purchased_balance_cents','bonus_balance_cents',summary->'bonus_balance_cents','bonus_lots',summary->'bonus_lots',
    'pending',(SELECT coalesce(jsonb_agg(to_jsonb(o) ORDER BY o.created_at DESC,o.id),'[]'::jsonb) FROM orders o),
    'packages',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'price_cents',p.price_cents) ORDER BY p.price_cents,p.id),'[]'::jsonb) FROM public.credit_packages p WHERE p.is_active),
    'entries',(SELECT coalesce(jsonb_agg(to_jsonb(e)-'rank' ORDER BY occurred_at DESC,rank DESC,id DESC),'[]'::jsonb) FROM (SELECT * FROM page ORDER BY occurred_at DESC,rank DESC,id DESC LIMIT 50) e),
    'has_more',(SELECT count(*)>50 FROM page)
  ) INTO result;
  RETURN result;
END $function$;
REVOKE ALL ON FUNCTION public.my_credit_account(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_credit_account(integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.sync_finance_payment_workflow()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  -- Credit packages are reconciled on credit_purchase_orders by finance_settle_credit_package.
  IF NEW.item_type = 'credit_package' THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.finance_workflow(item_type,item_id,status) VALUES(NEW.item_type,NEW.item_id,'paid') ON CONFLICT(item_type,item_id) DO UPDATE SET status=CASE WHEN finance_workflow.status='pending' THEN 'paid' ELSE finance_workflow.status END,updated_at=now();
  RETURN NEW;
END
$function$;
