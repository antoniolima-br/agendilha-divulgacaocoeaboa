import { useMutation } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { unsubscribeMarketing } from "@/data/marketingDispatch";

export default function MarketingUnsubscribe() {
  const { token = "" } = useParams();
  const valid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token);
  const unsubscribe = useMutation({ mutationFn: () => unsubscribeMarketing(token) });
  return <main className="mx-auto max-w-lg px-4 py-12">
    <Card><CardHeader><CardTitle>Descadastro · Coé a Boa?</CardTitle></CardHeader>
      <CardContent className="space-y-4 text-sm">
        {unsubscribe.isSuccess ? <p role="status">Descadastro confirmado. O endereço ou número deste link não receberá novos disparos de Marketing pelo mesmo canal.</p> : !valid ? <p role="alert">Este link de descadastro é inválido.</p> : <>
          <p className="text-muted-foreground">Confirme abaixo para deixar de receber campanhas do Coé a Boa? pelo canal desta mensagem.</p>
          {unsubscribe.isError && <p role="alert" className="text-destructive">{unsubscribe.error.message}</p>}
          <Button disabled={unsubscribe.isPending} onClick={() => unsubscribe.mutate()}>{unsubscribe.isPending ? "Confirmando…" : "Confirmar descadastro"}</Button>
        </>}
      </CardContent>
    </Card>
  </main>;
}
