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

    const { data: canReadUsers, error: accessError } = await anonClient.rpc("is_admin_or_master", {
      p_user_id: user.id,
    });

    if (accessError || canReadUsers !== true) {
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

    // Get all roles, profiles and collaborators
    const [{ data: roles, error: rolesError }, { data: profiles, error: profilesError },
      { data: collaborators }, { data: customRoles, error: customRolesError }] = await Promise.all([
      adminClient.from("user_roles").select("user_id, role, created_at"),
      adminClient.from("profiles").select("user_id, phone, responsible_name, company_name, user_type, company_type, status_conta, address_neighborhood"),
      adminClient.from("collaborators").select("user_id, name, email, is_active"),
      adminClient.from("app_user_roles").select("user_id, app_roles(name)"),
    ]);
    if (rolesError || profilesError || customRolesError) throw rolesError || profilesError || customRolesError;
    const directProfiles = new Map((profiles ?? []).map((profile) => [profile.user_id, profile]));
    const rolesByUser = new Map<string, string[]>();
    for (const row of roles ?? []) {
      const accountRoles = rolesByUser.get(row.user_id) ?? [];
      accountRoles.push(row.role);
      rolesByUser.set(row.user_id, accountRoles);
    }
    const customRoleUsers = new Set(customRoles?.map((role) => role.user_id));
    const curatorIds = new Set((customRoles ?? []).flatMap((row) => {
      const role = row.app_roles as { name: string } | { name: string }[] | null;
      return (Array.isArray(role) ? role.some(({ name }) => name === "curadoria") : role?.name === "curadoria") ? [row.user_id] : [];
    }));
    const accessState = (account: typeof users[number]) => {
      const state = account.app_metadata?.senior_access_state;
      if (state === "archived" || state === "inactive") return state;
      const profileState = directProfiles.get(account.id)?.status_conta;
      const bannedUntil = (account as { banned_until?: string }).banned_until;
      if (profileState === "bloqueada" || profileState === "suspensa" ||
          (bannedUntil && Date.parse(bannedUntil) > Date.now())) return "inactive";
      return "active";
    };
    const fullAdmins = users.filter((account) => {
      const assigned = rolesByUser.get(account.id) ?? [];
      return accessState(account) === "active" && (assigned.includes("master") ||
        (assigned.includes("admin") && !assigned.some((role) =>
          ["senior", "financeiro", "comercial", "marketing", "administracao", "desenvolvimento"].includes(role))));
    });

    const normalizeDigits = (value: string | null | undefined) => (value ?? "").replace(/\D/g, "");

    // Determine the master user (formal master OR fallback: oldest admin)
    const fallbackMasterId = roles?.some((row) => row.role === "master") ? null :
      (roles ?? []).filter((row) => row.role === "admin")
        .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.user_id.localeCompare(b.user_id))[0]?.user_id;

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

      const assigned = rolesByUser.get(u.id) ?? [];
      const isAdminRole = assigned.includes("admin");
      const isMaster = assigned.includes("master") || u.id === fallbackMasterId;
      const state = accessState(u);
      const isSenior = assigned.includes("senior") && !isMaster;
      const managementBlock = u.id === user.id ? "self" : isMaster ? "master" :
        state === "active" && (isAdminRole || isSenior) && !fullAdmins.some((admin) => admin.id !== u.id) ? "last_admin" : null;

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
        system_roles: [...new Set([...assigned, ...(curatorIds.has(u.id) ? ["curadoria"] : [])])],
        management_block: managementBlock,
        can_assign_role: !managementBlock && state === "active" && !customRoleUsers.has(u.id) &&
          assigned.every((role) => role === "user" || role === "senior"),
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
