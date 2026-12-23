import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

type Reply = (body: unknown, status?: number) => Response;
const encoder = new TextEncoder();
const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");

export async function limit(admin: SupabaseClient, scope: string, key: string, max: number, window: string) {
  const fingerprint = hex(await crypto.subtle.digest("SHA-256", encoder.encode(key)));
  const { data, error } = await admin.rpc("consume_public_rate_limit", {
    p_scope: scope, p_fingerprint: fingerprint, p_limit: max, p_window: window,
  });
  if (error) throw error;
  return data === true;
}

async function recoveryAccount(admin: SupabaseClient, phone: string): Promise<string | null> {
  const [{ data: login, error }, { data: email, error: lookupError }] = await Promise.all([
    admin.from("divulgador_registration_logins").select("user_id").eq("phone", phone).maybeSingle(),
    admin.rpc("lookup_divulgador_login_email", { p_identifier: phone }),
  ]);
  if (error || lookupError) throw error || lookupError;
  if (!login || !email) return null;
  // WhatsApp recovery applies to self-registration, never to privileged accounts.
  const [assignment, legacy, account, profile] = await Promise.all([
    admin.from("user_roles").select("role").eq("user_id", login.user_id).maybeSingle(),
    admin.from("app_user_roles").select("app_roles(name)").eq("user_id", login.user_id),
    admin.auth.admin.getUserById(login.user_id),
    admin.from("profiles").select("phone, status_conta").eq("user_id", login.user_id).maybeSingle(),
  ]);
  if (assignment.error || legacy.error || account.error || profile.error) throw assignment.error || legacy.error || account.error || profile.error;
  const basicRoles = new Set(["user", "public", "publico", "divulgador"]);
  const user = account.data.user;
  if (assignment.data?.role !== "divulgador" || !user || user.app_metadata.divulgador_registration !== true || user.email !== email) return null;
  if (["inactive", "archived"].includes(user.app_metadata.senior_access_state)) return null;
  const { banned_until } = user as typeof user & { banned_until?: string | null };
  const currentPhone = profile.data?.phone?.replace(/\D/g, "");
  if (!profile.data || !["pendente", "ativa"].includes(profile.data.status_conta) ||
      (currentPhone !== phone && currentPhone !== `55${phone}`) ||
      (banned_until && Date.parse(banned_until) > Date.now()) ||
      legacy.data?.some((row) => !basicRoles.has((row.app_roles as unknown as { name?: string } | null)?.name ?? ""))) return null;
  return user.id;
}

export async function handleRecovery(admin: SupabaseClient, payload: Record<string, unknown>, ip: string, reply: Reply) {
  const { action, phone, challenge, code, password } = payload;
  const invalid = () => reply({ error: "Código inválido ou vencido. Confira os números ou peça outro código." }, 400);
  if (typeof phone !== "string" || !/^[1-9][0-9]9[0-9]{8}$/.test(phone)) return reply({ error: "Informe um WhatsApp válido com DDD." }, 400);
  const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!secret) return reply({ error: "A recuperação está indisponível agora." }, 503);
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = async (id: string, value: string) => hex(await crypto.subtle.sign("HMAC", key, encoder.encode(`password-recovery:${id}:${phone}:${value}`)));
  if (action === "request-reset") {
    const token = Deno.env.get("WHATSAPP_ACCESS_TOKEN");
    const sender = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID");
    const template = Deno.env.get("WHATSAPP_RESET_TEMPLATE");
    if (!token || !sender || !template) return reply({ error: "O envio pelo WhatsApp ainda não está disponível." }, 503);
    if (!await limit(admin, "divulgador_reset_ip", ip, 20, "10 minutes")) return reply({ error: "Muitas solicitações. Aguarde alguns minutos." }, 429);
    const id = crypto.randomUUID();
    if (!await limit(admin, "divulgador_reset_phone", phone, 1, "1 minute") ||
        !await limit(admin, "divulgador_reset_hour", phone, 4, "1 hour")) return reply({ challenge: id });
    const userId = await recoveryAccount(admin, phone);
    if (!userId) return reply({ challenge: id });
    const bytes = new Uint32Array(1);
    do { crypto.getRandomValues(bytes); } while (bytes[0] >= 4_294_000_000);
    const otp = String(bytes[0] % 1_000_000).padStart(6, "0");
    const { error } = await admin.from("whatsapp_access_codes").insert({
      id, phone, user_id: userId, code_mac: await mac(id, otp), can_register: false,
    });
    if (error) throw error;
    // The Meta authentication template uses a body parameter and a copy-code button.
    const delivery = await fetch(`https://graph.facebook.com/v23.0/${encodeURIComponent(sender)}/messages`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", to: `55${phone}`, type: "template", template: {
        name: template, language: { code: "pt_BR" }, components: [
          { type: "body", parameters: [{ type: "text", text: otp }] },
          { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: otp }] },
        ],
      } }), signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    if (!delivery?.ok) {
      // Keep the public reply identical for registered and unknown numbers.
      console.warn("WhatsApp password recovery delivery failed", delivery?.status ?? "network");
    }
    return reply({ challenge: id });
  }
  if (!await limit(admin, "divulgador_reset_verify", ip, 40, "10 minutes")) return reply({ error: "Muitas tentativas. Aguarde alguns minutos." }, 429);
  if (typeof challenge !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(challenge) ||
      typeof code !== "string" || !/^\d{6}$/.test(code)) return invalid();
  if (typeof password !== "string" || Array.from(password).length < 6 || encoder.encode(password).length > 72) {
    return reply({ error: "A nova senha precisa ter pelo menos 6 caracteres e no máximo 72 bytes." }, 400);
  }
  const { data, error } = await admin.rpc("claim_whatsapp_access_code", {
    p_id: challenge, p_code_mac: await mac(challenge, code), p_registration_mac: null, p_register: false,
  });
  if (error) throw error;
  const claim = data?.[0];
  if (!claim || claim.can_register || claim.phone !== phone || !claim.user_id || await recoveryAccount(admin, phone) !== claim.user_id) return invalid();
  const { error: resetError } = await admin.auth.admin.updateUserById(claim.user_id, { password });
  if (resetError) return reply({ error: "Não foi possível trocar a senha. Peça um novo código e tente novamente." }, 503);
  return reply({ reset: true });
}
