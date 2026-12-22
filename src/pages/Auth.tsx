import { useState } from "react";
import { cn } from "@/lib/utils";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { handleError } from "@/lib/error-handler";
import { toast } from "sonner";
import { LogIn, UserPlus, Loader2, Phone, MapPin, Sparkles, Lock, KeyRound } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { RegistrationFlow } from "@/components/auth/RegistrationFlow";
import GoogleLogin from "@/components/auth/GoogleLogin";
import { maskBrPhone, validateWhatsappForAccount } from "@/lib/phone";
import { supabase } from "@/integrations/supabase/client";

export default function Auth() {
  const { user, loading } = useAuth();
  const [searchParams] = useSearchParams();
  const rawRedirect = searchParams.get("redirect") || "/";
  // Only allow same-origin relative paths to prevent open-redirect phishing.
  const redirect =
    rawRedirect.startsWith("/") && !rawRedirect.startsWith("//")
      ? rawRedirect
      : "/";

   const [mode, setMode] = useState<"login" | "signup">("login");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [googleRedirect, setGoogleRedirect] = useState<string | null>(null);
  const { signIn } = useAuth();

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (user) return <Navigate to={googleRedirect ?? redirect} replace />;

  function handlePhoneChange(e: React.ChangeEvent<HTMLInputElement>) {
    setPhone(maskBrPhone(e.target.value));
  }


  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    const phoneProblem = validateWhatsappForAccount(phone);
    if (phoneProblem) {
      toast.error("Número inválido", { description: phoneProblem });
      return;
    }

    setSubmitting(true);

    try {
      const { error } = await signIn(phone, password);

      if (error) {
        toast.error("Não deu pra entrar", { description: error.message });
        return;
      }

      // Sem PIN a pessoa fica sem recuperação self-service depois. Avisa na hora.
      const { data: hasPin } = await supabase.rpc("user_pin_status");
      if (hasPin === false) {
        toast.info("Cadastra teu PIN de 4 números", {
          description: "É com ele que você redefine a senha sozinho depois. Vai em Configurações da conta.",
          duration: 8000,
        });
      }
    } catch (err) {
      handleError(err, "Erro no processo de autenticação");
    } finally {
      setSubmitting(false);
    }
  }


  return (
    <div className="flex items-center justify-center min-h-[calc(100vh-8rem)] bg-background px-4 py-8">
      <div className={cn(
        "w-full rounded-2xl bg-card shadow-elevated p-6 sm:p-8 space-y-6 transition-all duration-300",
        mode === "login" ? "max-w-sm" : "max-w-md"
      )}>
        <div className="text-center">
          <div className="flex flex-col items-center mb-4">
            <h1 className="font-display text-2xl font-black text-primary tracking-tight">
              AgendIlha
            </h1>
            <span className="text-[10px] text-secondary font-black uppercase tracking-widest">Coé a Boa?</span>
          </div>
          <p className="text-xs sm:text-sm text-muted-foreground mt-1 max-w-[280px] mx-auto">
            {mode === "login" 
              ? "Use seu WhatsApp para entrar na sua conta e salvar seus favoritos." 
              : "Cadastre-se para receber sugestões personalizadas de eventos baseadas no seu bairro e estilo musical."}
          </p>
        </div>

        {mode === "login" ? (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="phone" className="flex items-center gap-2">
                <Phone className="h-3.5 w-3.5 text-primary" />
                WhatsApp (Identificador da Conta)
              </Label>
              <Input
                id="phone"
                name="tel"
                autoComplete="tel"
                type="tel"
                value={phone}
                onChange={handlePhoneChange}
                required
                placeholder="(21) 98765-4321"
                className="h-11 sm:h-12 bg-muted/30 focus-visible:ring-primary/20"
              />
              <p className="text-[10px] text-muted-foreground">O DDD é obrigatório. Ex: 21 para o Rio. Prefixo +55 opcional.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Senha</Label>
              <PasswordInput
                id="password"
                name="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={6}
                placeholder="Mínimo 6 caracteres"
              />
            </div>
            <Button
              type="submit"
              disabled={submitting}
              className="w-full gradient-sunset text-primary-foreground font-display font-semibold"
            >
              {submitting ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <LogIn className="mr-2 h-4 w-4" />
              )}
              Entrar
            </Button>
            <div className="grid grid-cols-2 gap-2">
              <Button asChild type="button" variant="outline" className="w-full font-display font-semibold text-[11px] sm:text-xs">
                <Link to="/forgot-password?tab=senha">
                  <Lock className="mr-1.5 h-3.5 w-3.5" />
                  Esqueci minha senha
                </Link>
              </Button>
              <Button asChild type="button" variant="outline" className="w-full font-display font-semibold text-[11px] sm:text-xs">
                <Link to="/forgot-password?tab=pin">
                  <KeyRound className="mr-1.5 h-3.5 w-3.5" />
                  Esqueci meu PIN
                </Link>
              </Button>
            </div>
            <p className="text-[10px] text-muted-foreground text-center">
              Redefinição na hora, sem depender de administrador.
            </p>
          </form>
        ) : (
          <RegistrationFlow onComplete={() => setMode("login")} />
        )}

        {mode === "login" && <>
          <GoogleLogin redirect={googleRedirect ?? redirect} onRedirect={setGoogleRedirect} disabled={submitting} />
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
        </>}

        <p className="text-center text-sm text-muted-foreground">
          {mode === "login" ? "Não tem conta?" : "Já tem conta?"}{" "}
          <button
            type="button"
            onClick={() => setMode(mode === "login" ? "signup" : "login")}
            className="text-primary font-medium hover:underline"
          >
            {mode === "login" ? "Cadastre-se" : "Faça login"}
          </button>
        </p>
      </div>
    </div>
  );
}
