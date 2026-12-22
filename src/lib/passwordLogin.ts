import { normalizeBrPhone, toAuthEmail, toLegacyAuthEmail, validateWhatsappForAccount } from "@/lib/phone";

const LOGIN_TIMEOUT_MS = 15_000;

export const LOGIN_UNAVAILABLE = "Serviço de login indisponível no momento. Tente novamente.";
const TOO_MANY_ATTEMPTS = "Muitas tentativas de login. Aguarde alguns minutos e tente novamente.";

type LoginSession = { access_token: string; refresh_token: string };
type Result = { session: LoginSession } | { error: Error };

class LoginFailure extends Error {
  constructor(readonly kind: "invalid" | "temporary" | "limited" | "unavailable") {
    super(kind);
  }
}

async function requestSession(path: string, body: Record<string, string>, signal: AbortSignal): Promise<LoginSession> {
  const isEdge = path.startsWith("/functions/");
  const baseUrl = import.meta.env.VITE_SUPABASE_URL;
  const apiKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  let response: Response;
  try {
    response = await fetch(`${baseUrl.replace(/\/$/, "")}${path}`, {
      method: "POST",
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        ...(!isEdge ? { "X-Supabase-Api-Version": "2024-01-01" } : {}),
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch {
    throw new LoginFailure("temporary");
  }

  if (response.status === 429) throw new LoginFailure("limited");
  if (response.status === 408 || response.status >= 500) throw new LoginFailure("temporary");
  const data = await response.json().catch(() => null);
  if (signal.aborted) throw new LoginFailure("temporary");
  if (!response.ok) {
    const code = data?.error_code ?? data?.code;
    if (isEdge) {
      // Only an explicit rejection from the login handler is a credential error.
      // An old handler or the gateway can also return a 401 without this code.
      if (response.status === 401 && code === "invalid_credentials") throw new LoginFailure("invalid");
      if (code === "service_unavailable") throw new LoginFailure("temporary");
    } else if ([400, 401, 403].includes(response.status) &&
        ["invalid_credentials", "email_not_confirmed", "user_banned"].includes(code)) {
      throw new LoginFailure("invalid");
    }
    throw new LoginFailure("unavailable");
  }

  const session = isEdge ? data?.session : data;
  if (typeof session?.access_token !== "string" || !session.access_token ||
      typeof session?.refresh_token !== "string" || !session.refresh_token) {
    throw new LoginFailure("temporary");
  }
  return { access_token: session.access_token, refresh_token: session.refresh_token };
}

export async function loginWithPassword(identifier: string, password: string): Promise<Result> {
  const value = identifier.trim();
  const byEmail = value.includes("@");
  const phone = byEmail ? null : normalizeBrPhone(value);
  if (!byEmail && (!phone || !/^[+\d().\s-]+$/.test(value) || validateWhatsappForAccount(phone))) {
    return { error: new Error("Informe seu e-mail ou celular com DDD.") };
  }
  const invalid = byEmail ? "E-mail ou senha incorretos." : "Celular ou senha incorretos.";
  // Keep both historical synthetic email formats. Do not modify the password:
  // the 6-character rule is applied when creating/changing it, not at sign-in.
  const candidates = byEmail ? [value.toLowerCase()] : [...new Set([toAuthEmail(phone), toLegacyAuthEmail(phone)])];

  async function attempt(signal: AbortSignal) {
    for (const email of candidates) {
      if (!email) continue;
      try {
        return await requestSession("/auth/v1/token?grant_type=password", { email, password }, signal);
      } catch (error) {
        if (!(error instanceof LoginFailure) || error.kind !== "invalid") throw error;
      }
    }
    if (!phone) throw new LoginFailure("invalid");
    // Accounts created with a real email need the private phone-to-email lookup.
    return requestSession("/functions/v1/divulgador-auth", { action: "login", phone, password }, signal);
  }

  for (let tries = 0; tries < 2; tries++) {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new LoginFailure("temporary"));
      }, LOGIN_TIMEOUT_MS);
    });
    try {
      // One deadline covers the entire attempt, including the response body and fallbacks.
      return { session: await Promise.race([attempt(controller.signal), deadline]) };
    } catch (error) {
      if (error instanceof LoginFailure) {
        if (error.kind === "invalid") return { error: new Error(invalid) };
        if (error.kind === "limited") return { error: new Error(TOO_MANY_ATTEMPTS) };
        if (error.kind === "temporary" && tries === 0) continue;
      }
      return { error: new Error(LOGIN_UNAVAILABLE) };
    } finally {
      clearTimeout(timer);
    }
  }
  return { error: new Error(LOGIN_UNAVAILABLE) };
}
