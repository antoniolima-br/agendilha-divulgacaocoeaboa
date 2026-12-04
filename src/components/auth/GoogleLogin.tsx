import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { consumeGoogleAttempt, googleReturnPath, redirectToGoogle } from "@/lib/googleAuth";
import { maskBrPhone, validateWhatsappForAccount } from "@/lib/phone";

const messages: Record<string, string> = {
  not_configured: "Entrar com Google ainda não está disponível. Use WhatsApp e senha ou fale com o suporte.",
  conflict: "Esse e-mail ou WhatsApp já está associado a um cadastro que não pode ser vinculado automaticamente. Entre pelo método que você já usa ou fale com o suporte.",
  unsupported_email: "Para criar uma conta com Google, use um Gmail ou uma conta de trabalho ou escola gerenciada pelo Google. Você também pode se cadastrar com WhatsApp e senha.",
  blocked: "Não foi possível entrar nessa conta. Fale com o suporte para recuperar o acesso.",
  expired: "Essa tentativa de entrar com Google expirou. Clique em “Entrar com Google” para tentar de novo.",
  cancelled: "O acesso com Google foi cancelado. Você pode tentar novamente quando quiser.",
  limited: "Foram muitas tentativas em pouco tempo. Espere alguns minutos e tente de novo.",
  invalid_phone: "Confira seu número de celular com DDD e tente de novo.",
  retry: "Não deu pra entrar com Google agora. Tente de novo ou use WhatsApp e senha.",
};

type Reply = { status: string; clientId?: string; email?: string; ticket?: string; access_token?: string; refresh_token?: string };
async function request(body: Record<string, unknown>): Promise<Reply> {
  const { data, error } = await supabase.functions.invoke<Reply>("google-login", { body });
  if (error?.context instanceof Response && error.context.status === 404) return { status: "not_configured" };
  if (error || !data) return { status: "retry" };
  return data;
}

export default function GoogleLogin({ redirect, onRedirect, disabled }: {
  redirect: string; onRedirect: (path: string) => void; disabled: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState<{ email: string; ticket: string } | null>(null);
  const [phone, setPhone] = useState("");
  const [openInTab, setOpenInTab] = useState(false);

  async function finish(result: Reply) {
    if (result.status === "confirm" && result.email && result.ticket) {
      setPending({ email: result.email, ticket: result.ticket });
      return;
    }
    if (result.status === "signed_in" && result.access_token && result.refresh_token) {
      const { data, error } = await supabase.auth.setSession({ access_token: result.access_token, refresh_token: result.refresh_token });
      if (!error && data.session) {
        setPending(null);
        return;
      }
    }
    if (result.status === "expired") setPending(null);
    setMessage(messages[result.status] ?? messages.retry);
  }

  useEffect(() => {
    const url = new URL(window.location.href);
    const code = url.searchParams.get("code");
    const error = url.searchParams.get("error");
    const state = url.searchParams.get("state");
    // Leave callbacks from other authentication flows alone.
    if ((!code && !error) || !state || !/^[a-f0-9]{64}$/.test(state)) return;
    for (const field of ["code", "state", "error", "error_description", "error_uri", "scope", "authuser", "prompt", "hd", "iss"]) url.searchParams.delete(field);
    let attempt: ReturnType<typeof consumeGoogleAttempt> = null;
    try { attempt = consumeGoogleAttempt(state); } catch { /* Storage unavailable */ }
    if (attempt) {
      url.searchParams.set("redirect", attempt.redirect);
      onRedirect(attempt.redirect);
    }
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    if (!attempt || !code || error) {
      setMessage(messages[error === "access_denied" ? "cancelled" : error ? "retry" : "expired"]);
      return;
    }
    setBusy(true);
    void request({ action: "return", code, verifier: attempt.verifier, nonce: attempt.nonce })
      .then(finish).catch(() => setMessage(messages.retry)).finally(() => setBusy(false));
  }, [onRedirect]);

  async function start() {
    setMessage("");
    if (window.top !== window) {
      setOpenInTab(true);
      return;
    }
    setBusy(true);
    try {
      const result = await request({ action: "start" });
      if (result.status === "ready" && result.clientId) {
        await redirectToGoogle(result.clientId, redirect);
        return;
      }
      setMessage(messages[result.status] ?? messages.retry);
    } catch {
      setMessage(messages.retry);
    }
    setBusy(false);
  }

  async function confirm(event: React.FormEvent) {
    event.preventDefault();
    if (!pending || busy || disabled) return;
    const invalid = validateWhatsappForAccount(phone);
    if (invalid) { setMessage(invalid); return; }
    setBusy(true);
    setMessage("");
    try {
      await finish(await request({ action: "confirm", confirmed: true, phone, ticket: pending.ticket }));
    } catch { setMessage(messages.retry); }
    finally { setBusy(false); }
  }

  return (
    <section aria-label="Acesso com Google" aria-busy={busy} className="space-y-3 border-t pt-4">
      {pending ? (
        <form onSubmit={confirm} className="space-y-3">
          <p className="text-sm font-semibold">Criar uma conta com Google?</p>
          <p className="text-xs text-muted-foreground break-words">Para continuar o cadastro com {pending.email}, informe seu WhatsApp. Vamos conferir se esse número já está cadastrado, sem enviar código.</p>
          <Label htmlFor="google-whatsapp">WhatsApp com DDD</Label>
          <Input id="google-whatsapp" type="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(maskBrPhone(event.target.value))} required />
          <Button type="submit" className="w-full" disabled={busy || disabled}>Confirmar e criar conta</Button>
          <Button type="button" variant="ghost" className="w-full" disabled={busy} onClick={() => { setPending(null); setPhone(""); setMessage(""); }}>Cancelar</Button>
        </form>
      ) : (
        <Button type="button" variant="outline" className="w-full" onClick={start} disabled={busy || disabled}>
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
          {busy ? "Conectando com Google…" : "Entrar com Google"}
        </Button>
      )}
      {openInTab && (
        <p role="status" className="text-sm text-muted-foreground">
          Para continuar com Google, <a className="font-medium text-primary underline" href={`/auth?redirect=${encodeURIComponent(googleReturnPath(redirect))}`} target="_blank" rel="noopener noreferrer">abra o app em outra aba</a> e clique em “Entrar com Google”.
        </p>
      )}
      {message && <p role="alert" className="text-sm text-muted-foreground">{message}</p>}
    </section>
  );
}
