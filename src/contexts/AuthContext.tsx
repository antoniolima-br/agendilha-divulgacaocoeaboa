import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { User, Session } from "@supabase/supabase-js";
import { handleError } from "@/lib/error-handler";
import { loginWithPassword, LOGIN_UNAVAILABLE } from "@/lib/passwordLogin";

interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  isAdmin: boolean;
  mustChangePassword: boolean;
  refreshMustChangePassword: () => Promise<void>;
  signIn: (identifier: string, password: string) => Promise<{ error: Error | null }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [mustChangePassword, setMustChangePassword] = useState(false);

  useEffect(() => {
    let disposed = false;
    let authEventVersion = 0;
    let sessionTimer: ReturnType<typeof setTimeout> | undefined;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      const version = ++authEventVersion;
      clearTimeout(sessionTimer);
      const isCurrent = () => !disposed && version === authEventVersion;

      async function applySession() {
        if (!isCurrent()) return;
        if (event === "SIGNED_OUT" || !session?.user) {
          setIsAdmin(false);
          setMustChangePassword(false);
        } else {
          await Promise.all([
            checkAdmin(session.user.id, isCurrent),
            checkMustChangePassword(session.user.id, isCurrent),
          ]);
        }
        if (!isCurrent()) return;
        setSession(session);
        setUser(session?.user ?? null);
        setLoading(false);
      }

      // Supabase may hold its auth lock while notifying listeners. Run profile
      // queries after the listener returns so sign-in/setSession can complete.
      sessionTimer = setTimeout(() => void applySession(), 0);
    });

    return () => {
      disposed = true;
      clearTimeout(sessionTimer);
      subscription.unsubscribe();
    };
  }, []);

  async function checkAdmin(userId: string, isCurrent = () => true) {
    const { data: roles, error } = await supabase
      .from('user_roles')
      .select('role')
      .eq('user_id', userId);

    if (error) {
      handleError(error, { 
        silent: true, 
        context: "AuthContext:checkAdmin" 
      });
    }

    if (isCurrent()) setIsAdmin(!!roles?.some(({ role }) => role === 'admin' || role === 'master'));
  }

  async function checkMustChangePassword(userId: string, isCurrent = () => true) {
    const { data, error } = await supabase
      .from("profiles")
      .select("must_change_password")
      .eq("user_id", userId)
      .maybeSingle();

    if (error) {
      handleError(error, { 
        silent: true, 
        context: "AuthContext:checkMustChangePassword" 
      });
    }
    if (isCurrent()) setMustChangePassword(!!data?.must_change_password);
  }

  async function refreshMustChangePassword() {
    if (user?.id) await checkMustChangePassword(user.id);
  }

  /**
   * Garante que a pessoa tenha linha em `profiles`. O trigger de signup cria,
   * mas contas antigas (ou signup interrompido) podem ter ficado sem — e sem
   * perfil o app trava em vários gates.
   */
  async function ensureProfile(userId: string) {
    const { data, error: readError } = await supabase.from("profiles").select("user_id").eq("user_id", userId).maybeSingle();
    if (readError) {
      handleError(readError, { silent: true, context: "AuthContext:ensureProfile:read" });
    }
    if (readError || data) return;
    const { error } = await supabase.from("profiles").insert({ user_id: userId });
    if (error) handleError(error, { silent: true, context: "AuthContext:ensureProfile:insert" });
  }

  const signIn = async (identifier: string, password: string) => {
    const result = await loginWithPassword(identifier, password);
    if ("error" in result) return result;

    try {
      // Install the validated session once; network retries must not race session writes.
      const { data, error } = await supabase.auth.setSession(result.session);
      if (error || !data.user) return { error: new Error(LOGIN_UNAVAILABLE) };
      // Repair missing legacy profiles in the background, without delaying sign-in.
      void ensureProfile(data.user.id).catch((failure) => {
        handleError(failure, { silent: true, context: "AuthContext:ensureProfile" });
      });
      return { error: null };
    } catch {
      return { error: new Error(LOGIN_UNAVAILABLE) };
    }
  };

  const signOut = async () => {
    sessionStorage.removeItem("admin_pin_token");
    await supabase.auth.signOut();
  };

  return (
    <AuthContext.Provider value={{ user, session, loading, isAdmin, mustChangePassword, refreshMustChangePassword, signIn, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
