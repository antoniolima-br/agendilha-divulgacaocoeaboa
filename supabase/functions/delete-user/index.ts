import { createClient } from "npm:@supabase/supabase-js@2";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const json = (value: object, status = 200) => new Response(JSON.stringify(value), { status, headers });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Compatibility for older clients: removal now only blocks access.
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
    if (typeof body?.user_id !== "string" || !uuid.test(body.user_id)) {
      return json({ error: "Conta inválida." }, 400);
    }
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    if (body.action !== undefined) {
      if (body.action !== "delete" || body.confirmed !== true) {
        return json({ error: "Confirme a exclusão do usuário." }, 400);
      }
      const { error } = await admin.rpc("rbac_delete_user", {
        p_actor: user.id,
        p_target: body.user_id,
      });
      if (error) {
        const status = ({ "42501": 403, P0002: 404, "23514": 409 } as Record<string, number>)[error.code];
        if (status) return json({ error: error.message }, status);
        console.error("account deletion failed", error.code);
        return json({ error: "Não foi possível excluir o usuário. Nenhuma alteração foi concluída." }, 500);
      }
      return json({ ok: true, deleted: true });
    }
    const { error } = await admin.rpc("manage_senior_users", {
      p_actor: user.id,
      p_action: "deactivate",
      p_target: body.user_id,
      p_role: null,
    });
    if (error) {
      const status = ({ "42501": 403, P0002: 404, "23514": 409 } as Record<string, number>)[error.code];
      if (status) return json({ error: error.message }, status);
      console.error("legacy deactivation failed", error.code);
      return json({ error: "Não foi possível desativar a conta." }, 500);
    }
    return json({ success: true, ok: true });
  } catch (err) {
    console.error("legacy deactivation failed", err instanceof Error ? err.name : "unknown");
    return json({ error: "Não foi possível desativar a conta." }, 500);
  }
});
