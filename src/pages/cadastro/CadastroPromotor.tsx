import { useState, type FormEvent } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { Loader2, Megaphone } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { normalizeBrPhone, maskBrPhone, validateWhatsappForAccount } from "@/lib/phone";
import { callDivulgadorAuth } from "@/lib/divulgadorAuth";
import { ROUTES } from "@/routes/config";

const PASSWORD_MISMATCH = "As senhas não coincidem";

export default function CadastroPromotor({ forDivulgador = false }: { forDivulgador?: boolean }) {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const next = params.get("redirect") || "";
  const redirect = /^\/(?![\/\\])/.test(next) && !/[\\\x00-\x1f]/.test(next) && !next.startsWith("/cadastro") && !next.startsWith("/auth")
    ? next : forDivulgador ? ROUTES.DIVULGADOR_STATUS : ROUTES.AGENDA;
  const loginPath = `${ROUTES.AUTH}?redirect=${encodeURIComponent(redirect)}`;
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [registration, setRegistration] = useState<"signing-in" | "login-required" | null>(null);
  const mismatch = Boolean(confirmation && password !== confirmation);
  const canSubmit = Boolean(name.trim() && phone && password && confirmation && !mismatch);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || registration || !canSubmit) return;
    const issue = validateWhatsappForAccount(phone)
      || (name.trim().length < 2 ? "Informe seu nome (pelo menos 2 caracteres)." : "")
      || (Array.from(password).length < 6 ? "A senha precisa de pelo menos 6 caracteres." : "")
      || (new TextEncoder().encode(password).length > 72 ? "Use uma senha mais curta." : "");
    if (issue) {
      setError(issue);
      return;
    }
    setError("");
    setBusy(true);
    try {
      const result = await callDivulgadorAuth({ action: "register", name: name.trim(),
        phone: normalizeBrPhone(phone), password, accepted: true });
      setRegistration(result.signedIn ? "signing-in" : "login-required");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível concluir o cadastro. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }

  if (user && !busy) return <Navigate to={redirect} replace />;
  if (registration === "signing-in") return (
    <main className="mx-auto max-w-md px-4 py-14">
      <p role="status" className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Entrando na sua conta…
      </p>
    </main>
  );
  if (registration === "login-required") return (
    <main className="mx-auto max-w-md px-4 py-14">
      <Card className="space-y-4 p-6">
        <h1 className="font-display text-2xl font-bold">Conta criada!</h1>
        <p className="text-sm text-muted-foreground">Não conseguimos entrar automaticamente. Use o celular e a senha que você acabou de cadastrar.</p>
        <Button asChild className="w-full"><Link to={loginPath}>Voltar para o login</Link></Button>
      </Card>
    </main>
  );

  return (
    <main className="mx-auto max-w-lg space-y-6 px-4 py-10 sm:py-14">
      <header className="space-y-3 text-center">
        <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground"><Megaphone className="h-7 w-7" aria-hidden="true" /></div>
        <h1 className="font-display text-3xl font-black">Criar conta</h1>
        <p className="text-muted-foreground">Crie sua conta com nome, celular e senha. Não precisa receber código nem esperar aprovação.</p>
        <p className="text-sm text-muted-foreground">Se quiser divulgar eventos, você pode pedir acesso de divulgador depois de entrar. Só esse pedido passa pela aprovação da equipe.</p>
        <p className="text-sm text-muted-foreground">
          Só quer acompanhar a programação? <a href={`${ROUTES.LANDING}#canal-vip`} className="font-semibold text-primary underline">Entre no Canal VIP</a> só com seu WhatsApp, sem criar conta.
        </p>
      </header>
      <Card className="p-5 sm:p-6">
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2"><Label htmlFor="reg-name">Nome</Label><Input id="reg-name" name="name" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" required maxLength={120} /></div>
          <div className="space-y-2"><Label htmlFor="reg-phone">Celular</Label>
            <Input id="reg-phone" name="phone" type="tel" autoComplete="tel" required value={phone} onChange={(event) => setPhone(maskBrPhone(event.target.value))} placeholder="(21) 98765-4321" aria-describedby="reg-phone-hint" />
            <p id="reg-phone-hint" className="text-sm text-muted-foreground">Use este número para entrar. Você não precisa receber um código para criar a conta.</p>
          </div>
          <div className="space-y-2"><Label htmlFor="reg-password">Senha</Label>
            <PasswordInput id="reg-password" name="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} required maxLength={72} aria-describedby="reg-password-hint" />
            <p id="reg-password-hint" className="text-sm text-muted-foreground">Use pelo menos 6 caracteres. Não precisa misturar letras maiúsculas, minúsculas ou símbolos.</p>
          </div>
          <div className="space-y-2"><Label htmlFor="reg-password-confirmation">Confirme a senha</Label>
            <PasswordInput id="reg-password-confirmation" name="passwordConfirmation" autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required maxLength={72}
              aria-invalid={mismatch || undefined} aria-describedby={mismatch ? "reg-mismatch" : undefined} />
            {mismatch && <p id="reg-mismatch" role="alert" className="text-sm text-destructive">{PASSWORD_MISMATCH}</p>}
          </div>
          <p className="text-sm text-muted-foreground">Ao criar a conta, você concorda com os <Link to={ROUTES.TERMOS} target="_blank" rel="noopener noreferrer" className="text-primary underline">termos de uso (abre em nova aba)</Link> e assume a responsabilidade pelo que divulgar.</p>
          {!mismatch && error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button type="submit" disabled={busy || !canSubmit} className="w-full">
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}{busy ? "Criando conta…" : "Criar Conta"}
          </Button>
        </form>
      </Card>
      <p className="text-center text-sm text-muted-foreground"><Link to={loginPath} className="font-semibold text-primary hover:underline">Voltar para o login</Link></p>
    </main>
  );
}
