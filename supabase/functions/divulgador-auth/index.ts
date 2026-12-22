import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { handleRecovery, limit } from "./recovery.ts";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
  "Content-Type": "application/json",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return reply({ error: "Método inválido." }, 405);

  const startedAt = performance.now();
  let loginStage: "rate_limit" | "input" | "lookup" | "auth" | null = null;
  let loginDeadline: AbortSignal | undefined;
  let traceId: string | undefined;
  // Log only operational metadata, never credentials, identifiers or returned data.
  const logLogin = (event: string, fields: Record<string, string | number | boolean | undefined> = {}) => {
    traceId ??= crypto.randomUUID();
    console.log("divulgador-login", { traceId, event, stage: loginStage, elapsedMs: Math.round(performance.now() - startedAt), ...fields });
  };
  const safeCode = (code: unknown) => typeof code === "string" && /^(?:[0-9A-Z]{5}|PGRST\d{3}|[a-z_]{1,48})$/.test(code) ? code : undefined;
  const replyLogin = (body: unknown, status = 200) => {
    logLogin("response", { status });
    return reply(body, status);
  };
  const loginUnavailable = (status?: number, code?: string) => {
    logLogin("dependency_failed", { status, code, timedOut: loginDeadline?.aborted });
    return replyLogin({ code: "service_unavailable", error: "Serviço de login indisponível no momento. Tente novamente." }, 503);
  };

  try {
    const payload = await request.json();
    if (!payload || !["register", "login", "request-reset", "reset-password"].includes(payload.action)) return reply({ error: "Pedido inválido." }, 400);
    const isLogin = payload.action === "login";
    if (isLogin) {
      loginStage = "rate_limit";
      logLogin("start");
    }
    const url = Deno.env.get("SUPABASE_URL")!;
    // Only bound the login dependencies; leave registration and password recovery unchanged.
    loginDeadline = isLogin ? AbortSignal.timeout(12_000) : undefined;
    const options = {
      auth: { persistSession: false, autoRefreshToken: false },
      ...(loginDeadline ? { global: { fetch: ((input, init) => fetch(input, { ...init, signal: loginDeadline })) as typeof fetch } } : {}),
    };
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, options);
    const client = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, options);
    const ip = (request.headers.get("x-real-ip") || request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "unknown").slice(0, 80);
    if (payload.action === "request-reset" || payload.action === "reset-password") return await handleRecovery(admin, payload, ip, reply);
    if (!await limit(admin, isLogin ? "divulgador_login_ip" : "divulgador_register_ip", ip, isLogin ? 30 : 10, "10 minutes")) {
      return (isLogin ? replyLogin : reply)({ error: "Muitas tentativas. Aguarde alguns minutos." }, 429);
    }
    if (isLogin) {
      logLogin("complete");
      loginStage = "input";
      const invalid = () => replyLogin({ code: "invalid_credentials", error: "Celular ou senha incorretos." }, 401);
      const phoneValid = typeof payload.phone === "string" && /^[1-9][0-9]9[0-9]{8}$/.test(payload.phone);
      logLogin("normalized_phone_checked", { valid: phoneValid });
      if (!phoneValid || typeof payload.password !== "string" || !payload.password ||
          new TextEncoder().encode(payload.password).length > 72) return invalid();
      loginStage = "lookup";
      logLogin("start");
      const { data: email, error, status } = await admin.rpc("lookup_divulgador_login_email", { p_identifier: payload.phone });
      if (error) return loginUnavailable(status, safeCode(error.code));
      logLogin("complete", { status });
      loginStage = "auth";
      logLogin("start");
      // Keep password validation and Auth's rate limits on all attempts, even for unknown phones.
      const { data, error: authError } = await client.auth.signInWithPassword({ email: email || `${payload.phone}@phone.agendilha.app`, password: payload.password });
      if (authError?.status === 429) {
        logLogin("complete", { status: authError.status, code: safeCode(authError.code) });
        return replyLogin({ error: "Muitas tentativas. Aguarde alguns minutos." }, 429);
      }
      if (authError && !["invalid_credentials", "email_not_confirmed", "user_banned"].includes(authError.code ?? "")) {
        return loginUnavailable(authError.status, safeCode(authError.code));
      }
      logLogin("complete", { status: authError?.status, code: safeCode(authError?.code) });
      if (!email || authError) return invalid();
      if (!data.session) return loginUnavailable();
      return replyLogin({ session: { access_token: data.session.access_token, refresh_token: data.session.refresh_token } });
    }
    const text = (key: string) => typeof payload[key] === "string" ? payload[key].trim() : "";
    const name = text("name"), email = text("email").toLowerCase(), phone = text("phone");
    const kind = text("kind"), project = text("project"), city = text("city"), neighborhood = text("neighborhood");
    const password = typeof payload.password === "string" ? payload.password : "";
    if (name.length < 2 || name.length > 120 || !project || project.length > 120 ||
        (!city && !neighborhood) || city.length > 120 || neighborhood.length > 120 ||
        !/^[1-9][0-9]9[0-9]{8}$/.test(phone) || /^(\d)\1+$/.test(phone) ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || email.endsWith("@phone.agendilha.app") ||
        !["produtor", "comercio", "artista"].includes(kind) || payload.accepted !== true) {
      return reply({ error: "Confira o nome, WhatsApp, e-mail, tipo, projeto, localização e aceite dos termos." }, 400);
    }
    if (Array.from(password).length < 6) {
      return reply({ error: "Use uma senha de pelo menos 6 caracteres." }, 400);
    }
    if (new TextEncoder().encode(password).length > 72) {
      return reply({ error: "Use uma senha mais curta." }, 400);
    }

    // Keep the account unable to sign in until its profile and request are saved.
    const { data: created, error } = await admin.auth.admin.createUser({
      email,
      password,
      user_metadata: { name, full_name: name },
      app_metadata: { divulgador_registration: true },
      ban_duration: "876000h",
    });
    if (error || !created.user) {
      if (error?.code === "email_exists" || error?.code === "user_already_exists") {
        return reply({ error: "Não foi possível criar a conta com esse e-mail. Tente entrar ou recuperar a senha." }, 409);
      }
      if (error?.code === "weak_password") return reply({ error: "A configuração atual do site não aceitou esta senha. Tente outra." }, 400);
      return reply({ error: "Não foi possível criar a conta. Tente de novo em instantes." }, 503);
    }
    const { error: profileError } = await admin.rpc("finish_divulgador_registration", {
      p_user: created.user.id, p_phone: phone, p_email: email, p_name: name, p_kind: kind, p_project: project,
      p_city: city, p_neighborhood: neighborhood,
    });
    if (profileError) {
      // Only roll back the newly created account; never touch an existing account.
      await admin.auth.admin.deleteUser(created.user.id);
      return profileError.code === "23505"
        ? reply({ error: "Não foi possível cadastrar esse WhatsApp. Confira o número ou tente entrar." }, 409)
        : reply({ error: "Não foi possível salvar o perfil. Tente novamente em instantes." }, 503);
    }
    // Auth's flag enables login; the profile does not claim the address or phone was verified.
    const { error: activationError } = await admin.auth.admin.updateUserById(created.user.id, { email_confirm: true, ban_duration: "none" });
    if (activationError) {
      await admin.auth.admin.deleteUser(created.user.id);
      return reply({ error: "Não foi possível liberar a conta. Tente novamente em instantes." }, 503);
    }
    const { data } = await client.auth.signInWithPassword({ email, password });
    const session = data.session;
    return reply({ registered: true, session: session ? { access_token: session.access_token, refresh_token: session.refresh_token } : null });
  } catch (failure) {
    if (loginStage) {
      const code = failure && typeof failure === "object" && "code" in failure ? safeCode(failure.code) : undefined;
      return loginUnavailable(undefined, code);
    }
    return reply({ error: "Não foi possível concluir o cadastro agora." }, 400);
  }
});
