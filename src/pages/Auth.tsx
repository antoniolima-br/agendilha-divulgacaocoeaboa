import { useState, type FormEvent } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { Loader2, Lock, KeyRound, LogIn } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { handleError } from "@/lib/error-handler";
import { supabase } from "@/integrations/supabase/client";
import { ROUTES } from "@/routes/config";
import { LOGIN_UNAVAILABLE } from "@/lib/passwordLogin";

export default function Auth() {
  const { user, loading, signIn } = useAuth();
  const [searchParams] = useSearchParams();
  const rawRedirect = searchParams.get("redirect") || "/";
  const redirect = /^\/(?![\/\\])/.test(rawRedirect) && !/[\\\x00-\x1f]/.test(rawRedirect) ? rawRedirect : "/";
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }
  if (user) return <Navigate to={redirect} replace />;
  const signup = searchParams.get("redirect") && redirect !== "/"
    ? `${ROUTES.CADASTRO_DIVULGADOR}?redirect=${encodeURIComponent(redirect)}`
    : ROUTES.CADASTRO_DIVULGADOR;
  if (searchParams.get("mode") === "signup") return <Navigate to={signup} replace />;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setLoginError(null);
    try {
      const { error } = await signIn(identifier, password);
      if (error) setLoginError(error.message);
    } catch {
      setLoginError(LOGIN_UNAVAILABLE);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex items-center justify-center min-h-[calc(100vh-8rem)] bg-background px-4 py-8">
      <div className="w-full max-w-sm rounded-2xl bg-card shadow-elevated p-6 sm:p-8 space-y-6">
        <div className="text-center">
          <h1 className="font-display text-2xl font-black text-primary tracking-tight">Entrar no Coé a Boa?</h1>
          <p className="text-sm text-muted-foreground mt-2">Acesso para divulgadores e equipe. Para acompanhar os rolês, você não precisa de conta.</p>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="login-identifier">E-mail ou WhatsApp</Label>
            <Input id="login-identifier" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
              value={identifier} onChange={(event) => setIdentifier(event.target.value)} required maxLength={254}
              placeholder="E-mail ou WhatsApp com DDD" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Senha</Label>
            <PasswordInput id="password" name="password" autoComplete="current-password"
              value={password} onChange={(event) => setPassword(event.target.value)} required />
          </div>
          {loginError && <p role="alert" className="text-sm text-destructive">{loginError}</p>}
          <Button type="submit" disabled={submitting} className="w-full gradient-sunset text-primary-foreground font-display font-semibold">
            {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <LogIn className="mr-2 h-4 w-4" />}
            {submitting ? "Entrando…" : "Entrar"}
          </Button>
          <div className="flex flex-wrap justify-center gap-x-4 gap-y-2 text-sm">
            <Link to={`${ROUTES.FORGOT_PASSWORD}?tab=senha`} className="inline-flex items-center gap-1.5 text-primary hover:underline"><Lock className="h-3.5 w-3.5" /> Esqueci minha senha</Link>
            <Link to={`${ROUTES.FORGOT_PASSWORD}?tab=pin`} className="inline-flex items-center gap-1.5 text-primary hover:underline"><KeyRound className="h-3.5 w-3.5" /> Esqueci meu PIN</Link>
          </div>
        </form>
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">Recebi um convite por e-mail</summary>
          <form className="mt-3 space-y-2" onSubmit={async (event) => {
            event.preventDefault();
            if (submitting) return;
            const email = String(new FormData(event.currentTarget).get("inviteEmail") ?? "").trim();
            setSubmitting(true);
            try {
              await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
              toast.info("Se houver uma conta convidada neste e-mail, você receberá um link para entrar.");
            } catch (error) {
              handleError(error, "Não foi possível solicitar o link de acesso");
            } finally {
              setSubmitting(false);
            }
          }}>
            <Label htmlFor="invite-email">E-mail do convite</Label>
            <Input id="invite-email" name="inviteEmail" type="email" autoComplete="email" required maxLength={254} />
            <Button type="submit" variant="outline" disabled={submitting}>Enviar link de acesso</Button>
          </form>
        </details>
        <p className="text-center text-sm text-muted-foreground">
          Quer divulgar eventos ou comércios?{" "}
          <Link to={signup} className="text-primary font-medium hover:underline">Cadastre-se como divulgador</Link>
        </p>
      </div>
    </div>
  );
}
