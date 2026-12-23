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

const credentialCodes = new Set(["invalid_credentials", "email_not_confirmed", "user_banned"]);
const safeDependencyCodes = new Set([
  ...credentialCodes,
  "over_request_rate_limit", "over_email_send_rate_limit", "request_timeout", "unexpected_failure",
  "PGRST000", "PGRST001", "PGRST002", "PGRST003", "PGRST202",
  "08001", "08006", "42501", "57014", "57P01", "57P02", "57P03",
  "invalid_lookup_response", "missing_auth_session",
]);
const safeDependencyCode = (code: unknown) => typeof code === "string" && safeDependencyCodes.has(code)
  ? code : "unexpected_dependency_error";

type LoginStage = "rate_limit" | "input" | "lookup" | "auth";
type LoginErrorCode = "invalid_credentials" | "rate_limited" | "service_unavailable";

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return reply({ error: "Método inválido." }, 405);

  const startedAt = performance.now();
  let stageStartedAt = startedAt;
  let loginStage: LoginStage | undefined;
  let loginDeadline: AbortSignal | undefined;
  let traceId: string | undefined;
  // The fields are operational metadata only. Never log the request, account, error object or session.
  const logLogin = (event: string, fields: { status?: number; code?: string; valid?: boolean } = {}) => {
    traceId ??= crypto.randomUUID();
    const now = performance.now();
    console.log("divulgador-login", {
      traceId, event, stage: loginStage, elapsedMs: Math.round(now - startedAt),
      stageMs: Math.round(now - stageStartedAt), ...fields,
    });
  };
  const startStage = (stage: LoginStage) => {
    loginStage = stage;
    stageStartedAt = performance.now();
    logLogin("start");
  };
  const replyLogin = (body: unknown, status: number, code?: LoginErrorCode) => {
    logLogin("response", { status, code });
    return reply(body, status);
  };
  const loginError = (code: LoginErrorCode, error: string, status: number) => replyLogin({ code, error }, status, code);
  const loginUnavailable = (dependencyCode?: unknown, status?: number) => {
    const code = loginDeadline?.aborted ? "dependency_timeout" : safeDependencyCode(dependencyCode);
    logLogin("dependency_failed", { status, code });
    return loginError("service_unavailable", "Serviço de login indisponível no momento. Tente novamente.", 503);
  };
  const loginLimited = () => loginError("rate_limited", "Muitas tentativas. Aguarde alguns minutos.", 429);

  try {
    const payload = await request.json();
    if (!payload || !["register", "login", "request-reset", "reset-password"].includes(payload.action)) return reply({ error: "Pedido inválido." }, 400);
    const isLogin = payload.action === "login";
    if (isLogin) startStage("rate_limit");
    const url = Deno.env.get("SUPABASE_URL")!;
    // Leave room to return a 503 before the browser's 15-second deadline.
    const deadline = isLogin ? AbortSignal.timeout(12_000) : undefined;
    loginDeadline = deadline;
    const options = {
      auth: { persistSession: false, autoRefreshToken: false },
      ...(deadline ? { global: { fetch: ((input, init) => fetch(input, { ...init, signal: deadline })) as typeof fetch } } : {}),
    };
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, options);
    const client = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, options);
    const ip = (request.headers.get("x-real-ip") || request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "unknown").slice(0, 80);
    if (payload.action === "request-reset" || payload.action === "reset-password") return await handleRecovery(admin, payload, ip, reply);
    const allowed = await limit(admin, isLogin ? "divulgador_login_ip" : "divulgador_register_ip", ip, isLogin ? 30 : 10, "10 minutes");
    if (isLogin && deadline?.aborted) return loginUnavailable();
    if (!allowed) return isLogin ? loginLimited() : reply({ error: "Muitas tentativas. Aguarde alguns minutos." }, 429);
    if (isLogin) {
      logLogin("complete");
      startStage("input");
      const invalid = () => loginError("invalid_credentials", "Celular ou senha incorretos.", 401);
      const phoneValid = typeof payload.phone === "string" && /^[1-9][0-9]9[0-9]{8}$/.test(payload.phone);
      logLogin("normalized_phone_checked", { valid: phoneValid });
      if (!phoneValid || typeof payload.password !== "string" || !payload.password ||
          new TextEncoder().encode(payload.password).length > 72) return invalid();
      startStage("lookup");
      const { data: email, error, status } = await admin.rpc("lookup_divulgador_login_email", { p_identifier: payload.phone });
      if (error || deadline?.aborted) return loginUnavailable(error?.code, status);
      if (email !== null && (typeof email !== "string" || !email)) {
        return loginUnavailable("invalid_lookup_response", status);
      }
      logLogin("complete", { status });
      startStage("auth");
      // Keep password validation and Auth's rate limits on all attempts, even for unknown phones.
      const { data, error: authError } = await client.auth.signInWithPassword({ email: email || `${payload.phone}@phone.agendilha.app`, password: payload.password });
      if (deadline?.aborted) return loginUnavailable(authError?.code, authError?.status);
      if (authError) {
        const { status: authStatus, code } = authError;
        if (authStatus === 429) {
          logLogin("complete", { status: authStatus, code: safeDependencyCode(code) });
          return loginLimited();
        }
        // A dependency failure takes precedence over any credential-like error code.
        const credentialRejection = (authStatus === 400 || authStatus === 401 || authStatus === 403) &&
          credentialCodes.has(code ?? "");
        if (!credentialRejection) return loginUnavailable(code, authStatus);
        logLogin("complete", { status: authStatus, code: safeDependencyCode(code) });
        return invalid();
      }
      if (!data.session?.access_token || !data.session.refresh_token) return loginUnavailable("missing_auth_session");
      logLogin("complete", { status: 200 });
      if (!email) return invalid();
      return replyLogin({ session: { access_token: data.session.access_token, refresh_token: data.session.refresh_token } }, 200);
    }
    const text = (key: string) => typeof payload[key] === "string" ? payload[key].trim() : "";
    const name = text("name"), phone = text("phone");
    const password = typeof payload.password === "string" ? payload.password : "";
    if (name.length < 2 || name.length > 120 || payload.accepted !== true) {
      return reply({ error: "Confira seu nome e os termos de uso." }, 400);
    }
    if (!/^[1-9][0-9]9[0-9]{8}$/.test(phone) || /^(\d)\1+$/.test(phone)) {
      return reply({ error: "Informe um celular válido com DDD." }, 400);
    }
    // Match the existing password login identifier without registering an Auth phone or sending messages.
    const email = `55${phone}@phone.agendilha.app`;
    if (Array.from(password).length < 6) {
      return reply({ error: "Use uma senha de pelo menos 6 caracteres." }, 400);
    }
    if (new TextEncoder().encode(password).length > 72) {
      return reply({ error: "Use uma senha mais curta." }, 400);
    }

    // Keep the account unable to sign in until its public profile is saved. No promoter request is created here.
    const { data: created, error } = await admin.auth.admin.createUser({
      email,
      password,
      user_metadata: { name, full_name: name },
      app_metadata: { divulgador_registration: true },
      ban_duration: "876000h",
    });
    if (error || !created.user) {
      if (error?.code === "email_exists" || error?.code === "user_already_exists") {
        return reply({ error: "Não foi possível cadastrar esse celular. Confira o número ou tente entrar." }, 409);
      }
      if (error?.code === "weak_password") return reply({ error: "A configuração atual do site não aceitou esta senha. Tente outra." }, 400);
      return reply({ error: "Não foi possível criar a conta. Tente de novo em instantes." }, 503);
    }
    // Confirm the temporary lock before saving the profile. The SQL routine requires it,
    // and Auth deployments that do not apply ban_duration on creation can apply it on update.
    const newUser = created.user as typeof created.user & { banned_until?: string | null };
    if (!(newUser.banned_until && Date.parse(newUser.banned_until) > Date.now())) {
      const { error: lockError } = await admin.auth.admin.updateUserById(newUser.id, { ban_duration: "876000h" });
      if (lockError) {
        await admin.auth.admin.deleteUser(newUser.id);
        return reply({ error: "Não foi possível criar a conta. Tente de novo em instantes." }, 503);
      }
    }
    const { error: profileError } = await admin.rpc("finish_divulgador_registration", {
      p_user: newUser.id, p_phone: phone, p_email: email, p_name: name, p_kind: null, p_project: null,
      p_city: "", p_neighborhood: "",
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
      // Keep the account blocked if Auth could not enable password login.
      console.error("public registration activation failed", activationError.code);
      return reply({ error: "Seu cadastro foi salvo, mas o acesso ainda não foi liberado. Entre em contato com o suporte para concluir." }, 503);
    }
    const { data, error: signInError } = await client.auth.signInWithPassword({ email, password });
    const session = data.session;
    if (signInError || !session?.access_token || !session.refresh_token) {
      // The public account is already active. Let the user sign in manually instead of registering again.
      console.warn("public registration automatic sign-in failed", {
        code: signInError ? safeDependencyCode(signInError.code) : "missing_auth_session",
        status: signInError?.status,
      });
      return reply({ registered: true, session: null });
    }
    return reply({ registered: true, session: { access_token: session.access_token, refresh_token: session.refresh_token } });
  } catch (failure) {
    if (loginStage) {
      const code = failure && typeof failure === "object" && "code" in failure ? failure.code : undefined;
      return loginUnavailable(code);
    }
    return reply({ error: "Não foi possível concluir o cadastro agora." }, 400);
  }
});
