import { useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { supabase } from "@/integrations/supabase/client";
import { maskBrPhone, normalizeBrPhone, validateWhatsappForAccount } from "@/lib/phone";
import { ROUTES } from "@/routes/config";

export default function WhatsAppPasswordRecovery() {
  const navigate = useNavigate();
  const [phone, setPhone] = useState("");
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const phoneIssue = validateWhatsappForAccount(phone);
    if (phoneIssue) return setError(phoneIssue);
    const values = new FormData(event.currentTarget);
    const password = String(values.get("password") ?? "");
    if (challenge && (Array.from(password).length < 6 || new TextEncoder().encode(password).length > 72)) {
      return setError("Escolha uma senha com pelo menos 6 caracteres. Se ela for muito longa, use uma mais curta.");
    }
    if (challenge && password !== values.get("confirmPassword")) return setError("As senhas não coincidem.");
    setError("");
    setBusy(true);
    try {
      const { data, error: failure } = await supabase.functions.invoke<{ challenge?: string; reset?: boolean }>("divulgador-auth", {
        body: challenge
          ? { action: "reset-password", phone: normalizeBrPhone(phone), challenge, code, password }
          : { action: "request-reset", phone: normalizeBrPhone(phone) },
      });
      if (failure) {
        const detail = await failure.context?.json?.().catch(() => null);
        throw new Error(typeof detail?.error === "string" ? detail.error : "Não foi possível recuperar a senha agora. Tente novamente.");
      }
      if (data?.reset) {
        toast.success("Senha redefinida. Você já pode entrar com a nova senha.");
        navigate(ROUTES.AUTH, { replace: true });
      } else if (data?.challenge) {
        setChallenge(data.challenge);
      } else {
        throw new Error("Não foi possível recuperar a senha agora. Tente novamente.");
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Não foi possível recuperar a senha agora.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="reset-wa-phone">WhatsApp da conta</Label>
        <Input id="reset-wa-phone" type="tel" autoComplete="tel" required disabled={busy || !!challenge}
          value={phone} onChange={(event) => setPhone(maskBrPhone(event.target.value))} placeholder="(21) 98765-4321" />
      </div>
      {challenge && <>
        <p role="status" className="text-sm text-muted-foreground">Se esse número estiver habilitado para recuperação, você vai receber um código de 6 dígitos. Ele vale por 5 minutos.</p>
        <div className="space-y-2">
          <Label htmlFor="reset-wa-code">Código recebido</Label>
          <Input id="reset-wa-code" required autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}"
            value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="reset-wa-password">Nova senha</Label>
          <PasswordInput id="reset-wa-password" name="password" autoComplete="new-password" required minLength={6} maxLength={72} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="reset-wa-confirm">Confirme a nova senha</Label>
          <PasswordInput id="reset-wa-confirm" name="confirmPassword" autoComplete="new-password" required minLength={6} maxLength={72} />
        </div>
      </>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={busy} className="w-full">
        {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        {challenge ? "Redefinir senha" : "Receber código pelo WhatsApp"}
      </Button>
      {challenge && <Button type="button" variant="ghost" disabled={busy} className="w-full"
        onClick={() => { setChallenge(null); setCode(""); setError(""); }}>Pedir outro código ou trocar número</Button>}
    </form>
  );
}
