import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  generateTempPassword,
  buildWhatsappUrl,
  isValidBrazilianMobile,
  normalizePhone,
} from "../_shared/temp-password.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (data: object, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
});

Deno.serve(async (req) => {
  if (req.method === "OPTIONS")
    return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método não permitido." }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "No authorization header" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;

    const anonClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user: caller } } = await anonClient.auth.getUser();
    if (!caller) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json().catch(() => null);
    const { user_id, customNote } = body ?? {};
    if (typeof user_id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(user_id)) {
      return new Response(JSON.stringify({ error: "user_id é obrigatório" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (customNote != null && typeof customNote !== "string") {
      return new Response(JSON.stringify({ error: "customNote inválido" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const safeNote = (customNote ?? "").slice(0, 500);

    const admin = createClient(supabaseUrl, serviceRoleKey);

    const { error: accessError } = await admin.rpc("manage_senior_users", {
      p_actor: caller.id,
      p_action: "reset_password",
      p_target: user_id,
      p_role: null,
    });
    if (accessError) {
      const status = ({ "42501": 403, P0002: 404, "23514": 409 } as Record<string, number>)[accessError.code];
      return new Response(JSON.stringify({ error: status ? accessError.message : "Não foi possível autorizar a redefinição." }), {
        status: status ?? 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const [{ data: profile, error: profileError }, { data: targetUserData }] = await Promise.all([
      admin.from("profiles").select("phone, responsible_name, nick_name").eq("user_id", user_id).maybeSingle(),
      admin.auth.admin.getUserById(user_id),
    ]);
    if (profileError) return json({ error: "Não foi possível consultar o perfil do usuário." }, 500);
    if (!targetUserData?.user) return json({ error: "Usuário não encontrado." }, 404);
    if (!profile) {
      // Prepare older accounts without a profile before changing credentials.
      const { error: createProfileError } = await admin.from("profiles").upsert(
        { user_id, email: targetUserData.user.email ?? null },
        { onConflict: "user_id", ignoreDuplicates: true },
      );
      if (createProfileError) return json({ error: "Não foi possível preparar o perfil para a redefinição." }, 500);
    }

    let phone = profile?.phone || "";
    if (!phone) {
      // Only synthetic phone accounts encode a WhatsApp number in the email address.
      phone = targetUserData.user.email?.match(/^(\d+)@phone\.agendilha\.app$/i)?.[1] ?? "";
    }
    const phoneIsValid = !!phone && isValidBrazilianMobile(phone);
    const recipientName =
      profile?.responsible_name || profile?.nick_name || null;

    const tempPassword = generateTempPassword(10);

    const { error: updateError } = await admin.auth.admin.updateUserById(
      user_id,
      { password: tempPassword },
    );
    if (updateError) {
      return new Response(JSON.stringify({ error: updateError.message }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: flaggedProfile, error: flagError } = await admin
      .from("profiles")
      .update({ must_change_password: true })
      .eq("user_id", user_id)
      .select("user_id")
      .maybeSingle();
    if (flagError || !flaggedProfile) {
      console.error("admin password reset: flag failed", flagError?.code ?? "profile_missing");
      return new Response(JSON.stringify({ error: "A senha foi alterada, mas não foi possível exigir a troca no próximo acesso. Tente redefinir novamente." }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Audit log
    await admin.from("audit_logs").insert({
      actor_id: caller.id,
      action: "password_reset",
      resource_type: "user",
      resource_id: user_id,
      reason: "Admin gerou senha temporária",
    });

    const whatsappUrl = phoneIsValid
      ? buildWhatsappUrl(phone, tempPassword, {
          recipientName,
          customNote: safeNote || null,
        })
      : null;

    return json({
      success: true,
      tempPassword,
      whatsappUrl,
      phone: phoneIsValid ? normalizePhone(phone) : phone || null,
      phoneIsValid,
      recipientName,
    });
  } catch (err) {
    console.error("admin password reset failed", err instanceof Error ? err.name : "unknown");
    return json({ error: "Não foi possível redefinir a senha." }, 500);
  }
});