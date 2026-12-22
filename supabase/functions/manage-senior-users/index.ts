import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { generateTempPassword } from "../_shared/temp-password.ts";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};
const json = (value: object, status = 200) => new Response(JSON.stringify(value), { status, headers });
const blocked = "Seu perfil permite visualizar, mas não alterar configurações do sistema.";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST") return json({ error: "Método não permitido." }, 405);
  try {
    const token = req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) return json({ error: "Sessão inválida." }, 401);
    const url = Deno.env.get("SUPABASE_URL")!;
    const auth = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!);
    const { data: { user }, error: authError } = await auth.auth.getUser(token);
    if (authError || !user) return json({ error: "Sessão inválida." }, 401);

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "Pedido inválido." }, 400);
    const { action } = body;
    if (!["invite", "create", "assign_role", "deactivate", "archive"].includes(action)) {
      return json({ error: "Ação inválida." }, 400);
    }
    const isNewAccount = action === "invite" || action === "create";
    if (!isNewAccount && (typeof body.user_id !== "string" || !uuid.test(body.user_id))) {
      return json({ error: "Conta inválida." }, 400);
    }
    if (action === "assign_role" && body.role !== "user" && body.role !== "senior") {
      return json({ error: blocked }, 403);
    }

    const service = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    // The actor always comes from the verified token, never from the request body.
    const { error } = await service.rpc("manage_senior_users", {
      p_actor: user.id,
      p_action: action,
      p_target: isNewAccount ? null : body.user_id,
      p_role: action === "assign_role" ? body.role : null,
    });
    if (error) {
      const status = ({ "42501": 403, P0002: 404, "23514": 409, "22023": 400 } as Record<string, number>)[error.code];
      if (status) return json({ error: error.message }, status);
      console.error("manage_senior_users failed", error.code);
      return json({ error: "Não foi possível concluir a ação." }, 500);
    }
    if (!isNewAccount) return json({ ok: true });

    const name = typeof body.name === "string" ? body.name.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (name.length < 2 || name.length > 120 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
        || email.endsWith("@phone.agendilha.app")) {
      return json({ error: "Informe um nome e um e-mail válido." }, 400);
    }
    if (action === "create") {
      if (!["admin", "comercial", "curadoria", "divulgador"].includes(body.role)) {
        return json({ error: "Selecione um perfil válido." }, 400);
      }
      const tempPassword = generateTempPassword(12);
      const { error: createError } = await service.auth.admin.createUser({
        email,
        password: tempPassword,
        email_confirm: true,
        user_metadata: { name },
        app_metadata: { admin_account_setup: { actor: user.id, profile: body.role } },
      });
      if (createError) {
        if (["email_exists", "user_already_exists"].includes(createError.code ?? "")) {
          return json({ error: "Já existe uma conta com este e-mail." }, 409);
        }
        console.error("admin user creation failed", createError.code);
        return json({ error: "Não foi possível criar a conta." }, 500);
      }
      return json({ tempPassword }, 201);
    }
    // Invite only: the administrator never sees or supplies another user's password.
    const { error: inviteError } = await service.auth.admin.inviteUserByEmail(email, { data: { name } });
    if (inviteError) {
      if (["email_exists", "user_already_exists"].includes(inviteError.code ?? "")) {
        return json({ error: "Já existe uma conta com este e-mail." }, 409);
      }
      if (inviteError.status === 429) return json({ error: "Limite de convites atingido. Tente novamente mais tarde." }, 429);
      console.error("user invite failed", inviteError.code);
      return json({ error: "Não foi possível enviar o convite. Verifique o envio de e-mails do projeto." }, 502);
    }
    return json({ ok: true }, 201);
  } catch (error) {
    console.error("manage-senior-users unexpected failure", error instanceof Error ? error.name : "unknown");
    return json({ error: "Não foi possível concluir a ação." }, 500);
  }
});
