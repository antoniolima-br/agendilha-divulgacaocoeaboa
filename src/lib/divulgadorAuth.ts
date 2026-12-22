import { supabase } from "@/integrations/supabase/client";

export async function callDivulgadorAuth(body: Record<string, unknown>): Promise<{ signedIn: boolean }> {
  const response = await supabase.functions.invoke<{
    registered?: boolean;
    session?: { access_token: string; refresh_token: string };
  }>("divulgador-auth", { body });
  if (response.error) {
    const detail = await response.error.context?.json?.().catch(() => null);
    throw new Error(typeof detail?.error === "string" ? detail.error : "Não foi possível concluir agora. Tente novamente.");
  }
  if (response.data?.session) {
    try {
      const { error } = await supabase.auth.setSession(response.data.session);
      if (!error) return { signedIn: true };
    } catch {
      // A browser/session failure does not undo a successful registration.
    }
  }
  if (response.data?.registered) return { signedIn: false };
  throw new Error("Não foi possível entrar agora. Tente novamente.");
}
