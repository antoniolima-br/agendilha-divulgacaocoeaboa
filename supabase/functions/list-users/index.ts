import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Cache-Control": "no-store",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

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

    // Verify read access using the caller's JWT before using the service role.
    const anonClient = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user } } = await anonClient.auth.getUser();
    if (!user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: areas, error: accessError } = await anonClient.rpc("current_admin_areas");

    if (accessError || !areas?.includes("governanca")) {
      return new Response(JSON.stringify({ error: "Forbidden" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Use service role to list auth users
    const adminClient = createClient(supabaseUrl, serviceRoleKey);
    const { data: { users }, error } = await adminClient.auth.admin.listUsers({ perPage: 1000 });

    if (error) {
      return new Response(JSON.stringify({ error: error.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const [{ data: roles, error: rolesError }, { data: profiles, error: profilesError },
      { data: collaborators }] = await Promise.all([
      adminClient.from("user_roles").select("user_id, role, subrole"),
      adminClient.from("profiles").select("user_id, phone, responsible_name, company_name, user_type, company_type, status_conta, address_neighborhood"),
      adminClient.from("collaborators").select("user_id, name, email, is_active"),
    ]);
    if (rolesError || profilesError) throw rolesError || profilesError;
    const directProfiles = new Map((profiles ?? []).map((profile) => [profile.user_id, profile]));
    const rolesByUser = new Map((roles ?? []).map((row) => [row.user_id, row]));
    const accessState = (account: typeof users[number]) => {
      const state = account.app_metadata?.senior_access_state;
      if (state === "archived" || state === "inactive") return state;
      const profileState = directProfiles.get(account.id)?.status_conta;
      const bannedUntil = (account as { banned_until?: string }).banned_until;
      if (profileState === "bloqueada" || profileState === "suspensa" ||
          (bannedUntil && Date.parse(bannedUntil) > Date.now())) return "inactive";
      return "active";
    };
    const actorIsMaster = areas.includes("tecnica");
    const activeMasterIds = new Set(users.filter((account) =>
      rolesByUser.get(account.id)?.role === "master" && accessState(account) === "active"
    ).map(({ id }) => id));

    const normalizeDigits = (value: string | null | undefined) => (value ?? "").replace(/\D/g, "");

    const usersWithRoles = users.map((u) => {
      const emailLocal = u.email?.split("@")[0] || "";
      const isPhonePlaceholder = u.email?.endsWith("@phone.agendilha.app");
      const placeholderDigits = isPhonePlaceholder ? normalizeDigits(emailLocal) : "";
      const meta = (u.user_metadata || {}) as Record<string, unknown>;

      const profile = directProfiles.get(u.id) ?? (placeholderDigits ? profiles?.find((p) => {
        const profileDigits = normalizeDigits(p.phone);
        return !!profileDigits && (profileDigits === placeholderDigits || profileDigits === `55${placeholderDigits}` || `55${profileDigits}` === placeholderDigits);
      }) : undefined);

      const collab = collaborators?.find((c) => {
        if (c.user_id === u.id) return true;
        if (u.email && c.email === u.email) return true;
        if (!placeholderDigits) return false;
        return normalizeDigits(c.email) === placeholderDigits;
      });

      const assignment = rolesByUser.get(u.id);
      const isAdminRole = assignment?.role === "admin";
      const isMaster = assignment?.role === "master";
      const isSenior = assignment?.role === "senior";
      const state = accessState(u);
      const managementBlock = u.id === user.id ? "self" :
        !actorIsMaster && (isMaster || isSenior) ? "master" :
        isMaster && activeMasterIds.has(u.id) && activeMasterIds.size === 1 ? "last_admin" : null;

      let status: "master" | "admin" | "collaborator" | "user";
      if (isMaster) status = "master";
      else if (isAdminRole) status = "admin";
      else if (collab && collab.is_active !== false) status = "collaborator";
      else status = "user";

      const pickFirstText = (...values: unknown[]) =>
        values.find((value): value is string => typeof value === "string" && value.trim().length > 0) ?? null;

      const responsible_name = pickFirstText(
        profile?.responsible_name,
        collab?.name,
        meta.full_name,
        meta.name,
        profile?.company_name,
        isPhonePlaceholder ? null : emailLocal,
      );

      const phone = pickFirstText(
        profile?.phone,
        meta.phone,
        isPhonePlaceholder ? emailLocal : null,
      );

      return {
        id: u.id,
        email: u.email,
        created_at: u.created_at,
        is_admin: isAdminRole,
        is_master: isMaster,
        status,
        user_type: profile?.user_type || 'usuario',
        company_type: profile?.company_type || null,
        responsible_name,
        phone,
        address_neighborhood: profile?.address_neighborhood ?? null,
        access_state: state,
        system_roles: assignment ? [assignment.subrole ?? assignment.role] : [],
        management_block: managementBlock,
        can_assign_role: !managementBlock && state === "active",
      };
    });

    return new Response(JSON.stringify(usersWithRoles), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
