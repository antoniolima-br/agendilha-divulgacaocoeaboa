import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CheckCircle2, Loader2, Megaphone } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { normalizeBrPhone, maskBrPhone, validateWhatsappForAccount } from "@/lib/phone";
import { callDivulgadorAuth } from "@/lib/divulgadorAuth";
import { ROUTES } from "@/routes/config";

export default function CadastroPromotor() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const next = params.get("redirect") || "";
  const redirect = /^\/(?![\/\\])/.test(next) && !/[\\\x00-\x1f]/.test(next) && !next.startsWith("/cadastro") && !next.startsWith("/auth")
    ? next : ROUTES.DIVULGADOR_STATUS;
  const [phone, setPhone] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState<{ email: string; password: string; signedIn: boolean } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    const value = (name: string) => String(values.get(name) ?? "");
    const password = value("password");
    const email = value("email").trim().toLowerCase();
    const city = value("city").trim();
    const neighborhood = value("neighborhood").trim();
    const issue = validateWhatsappForAccount(phone)
      || (value("name").trim().length < 2 ? "Informe seu nome (pelo menos 2 caracteres)." : "")
      || (!value("project").trim() ? "Informe o nome do negócio ou projeto." : "")
      || (!city && !neighborhood ? "Informe sua cidade ou seu bairro." : "")
      || (Array.from(password).length < 6 ? "A senha precisa de pelo menos 6 caracteres." : "")
      || (new TextEncoder().encode(password).length > 72 ? "Use uma senha mais curta." : "")
      || (!accepted ? "Aceite os termos de uso para continuar." : "");
    if (issue) {
      setError(issue);
      return;
    }
    setError("");
    setBusy(true);
    try {
      const result = await callDivulgadorAuth({ action: "register", name: value("name").trim(), email,
        phone: normalizeBrPhone(phone), kind: value("kind"), project: value("project").trim(),
        city, neighborhood, password, accepted });
      setConfirmation({ email, password, signedIn: result.signedIn });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível concluir o cadastro. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }

  if (confirmation || (user && !busy)) return (
    <main className="mx-auto max-w-md px-4 py-14">
      <Card className="space-y-4 p-6">
        <CheckCircle2 className="h-8 w-8 text-primary" />
        <h1 className="font-display text-2xl font-bold">{confirmation ? "Conta criada!" : "Você já entrou"}</h1>
        {confirmation && <p className="break-all text-sm">E-mail: <strong>{confirmation.email}</strong></p>}
        {confirmation && <div className="space-y-2">
          <Label htmlFor="registered-password">Senha cadastrada</Label>
          <PasswordInput id="registered-password" value={confirmation.password} readOnly autoComplete="off" />
          <p className="text-sm text-muted-foreground">A senha fica oculta por padrão e só pode ser vista nesta tela.</p>
        </div>}
        {confirmation && <p className="text-sm text-muted-foreground">Seu pedido de acesso para divulgar foi enviado à equipe. Não é preciso confirmar a conta para entrar.</p>}
        {confirmation && !confirmation.signedIn && !user && <p className="text-sm text-muted-foreground">Não conseguimos abrir a sessão automaticamente. Entre com o e-mail e a senha que você acabou de cadastrar.</p>}
        <Button asChild className="w-full"><Link to={user || confirmation?.signedIn ? redirect : `${ROUTES.AUTH}?redirect=${encodeURIComponent(redirect)}`} onClick={() => setConfirmation(null)}>
          {user || confirmation?.signedIn ? "Continuar para divulgar" : "Entrar"}
        </Link></Button>
      </Card>
    </main>
  );

  return (
    <main className="mx-auto max-w-lg space-y-6 px-4 py-10 sm:py-14">
      <header className="space-y-3 text-center">
        <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground"><Megaphone className="h-7 w-7" /></div>
        <h1 className="font-display text-3xl font-black">Cadastre-se como divulgador</h1>
        <p className="text-muted-foreground">Crie sua conta para divulgar eventos ou comércios no Coé a Boa?</p>
      </header>
      <Card className="p-5 sm:p-6">
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2"><Label htmlFor="reg-name">Seu nome</Label><Input id="reg-name" name="name" autoComplete="name" required maxLength={120} /></div>
          <div className="space-y-2"><Label htmlFor="reg-phone">WhatsApp com DDD</Label><Input id="reg-phone" name="phone" type="tel" autoComplete="tel" required value={phone} onChange={(event) => setPhone(maskBrPhone(event.target.value))} placeholder="(21) 98765-4321" /></div>
          <div className="space-y-2"><Label htmlFor="reg-email">E-mail</Label><Input id="reg-email" name="email" type="email" autoComplete="email" required maxLength={254} /></div>
          <div className="space-y-2"><Label htmlFor="reg-kind">Tipo de divulgador</Label><select id="reg-kind" name="kind" required defaultValue="" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
            <option value="" disabled>Escolha seu tipo</option><option value="produtor">Produtor</option><option value="comercio">Comércio</option><option value="artista">Artista</option>
          </select></div>
          <div className="space-y-2"><Label htmlFor="reg-project">Nome do negócio ou projeto</Label><Input id="reg-project" name="project" autoComplete="organization" required maxLength={120} /></div>
          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-medium">Onde você atua? Preencha pelo menos um.</legend>
            <div className="space-y-2"><Label htmlFor="reg-city">Cidade</Label><Input id="reg-city" name="city" autoComplete="address-level2" maxLength={120} /></div>
            <div className="space-y-2"><Label htmlFor="reg-neighborhood">Bairro</Label><Input id="reg-neighborhood" name="neighborhood" maxLength={120} /></div>
          </fieldset>
          <div className="space-y-2"><Label htmlFor="reg-password">Crie uma senha</Label>
            <PasswordInput id="reg-password" name="password" autoComplete="new-password" minLength={6} maxLength={72} required aria-describedby="reg-password-hint" />
            <p id="reg-password-hint" className="text-sm text-muted-foreground">Use uma senha fácil de lembrar. Mínimo de 6 caracteres.</p>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-start gap-2">
              <Checkbox id="reg-accept" checked={accepted} onCheckedChange={(value) => setAccepted(value === true)} className="mt-0.5" />
              <Label htmlFor="reg-accept" className="text-sm font-normal leading-snug">Li e concordo com os termos de uso e assumo a responsabilidade pelo que divulgar.</Label>
            </div>
            <Link to={ROUTES.TERMOS} target="_blank" rel="noopener noreferrer" className="ml-6 text-sm text-primary underline">Ler os termos de uso (abre em nova aba)</Link>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button type="submit" disabled={busy} className="w-full">
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Criar conta e entrar
          </Button>
        </form>
      </Card>
      <p className="text-center text-sm text-muted-foreground">Já tem conta? <Link to={`${ROUTES.AUTH}?redirect=${encodeURIComponent(redirect)}`} className="font-semibold text-primary hover:underline">Entrar</Link></p>
    </main>
  );
}
