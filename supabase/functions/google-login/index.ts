import { createClient, type User } from "https://esm.sh/@supabase/supabase-js@2.101.1";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
function reply(status: string, data: Record<string, unknown> = {}) {
  return Response.json({ status, ...data }, { headers: { ...cors, "Cache-Control": "no-store" } });
}

const clientId = Deno.env.get("GOOGLE_CLIENT_ID");
const clientSecret = Deno.env.get("GOOGLE_CLIENT_SECRET");
const url = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const hex = (value: ArrayBuffer) => Array.from(new Uint8Array(value), (b) => b.toString(16).padStart(2, "0")).join("");
const hash = (value: string) => crypto.subtle.digest("SHA-256", encoder.encode(value));
const from64 = (value: string) => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

type Proof = { sub: string; email: string; token: string; nonce: string; expires: number; authoritative: boolean };

function isBanned(user: User) {
  const { banned_until } = user as User & { banned_until?: string | null };
  return !!banned_until && Date.parse(banned_until) > Date.now();
}

async function exchange(input: Record<string, unknown>, origin: string): Promise<Proof | null> {
  const { code, verifier, nonce } = input;
  if (typeof code !== "string" || !code || code.length > 2048 ||
    typeof verifier !== "string" || !/^[a-f0-9]{64}$/.test(verifier) ||
    typeof nonce !== "string" || !/^[a-f0-9]{64}$/.test(nonce)) return null;
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ code, code_verifier: verifier, client_id: clientId!, client_secret: clientSecret!,
      grant_type: "authorization_code", redirect_uri: `${origin}/auth` }),
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => ({}));
    if (["invalid_client", "unauthorized_client", "redirect_uri_mismatch"].includes(failure.error)) throw new Error("google_config");
    if (failure.error === "invalid_grant") return null;
    throw new Error("google_exchange");
  }
  // This token comes directly from Google's token endpoint over HTTPS, never from client input.
  const { id_token: token } = await response.json();
  if (typeof token !== "string") return null;
  const claims = JSON.parse(decoder.decode(from64(token.split(".")[1])));
  if (!["https://accounts.google.com", "accounts.google.com"].includes(claims.iss) ||
    claims.aud !== clientId || claims.nonce !== hex(await hash(nonce)) || claims.email_verified !== true ||
    typeof claims.sub !== "string" || !claims.sub || typeof claims.exp !== "number" ||
    typeof claims.email !== "string" || claims.email.endsWith("@phone.agendilha.app")) return null;
  const email = claims.email.toLowerCase();
  if (claims.exp * 1000 <= Date.now() || email.endsWith("@phone.agendilha.app")) return null;
  return { sub: claims.sub, email, token, nonce, expires: claims.exp * 1000,
    authoritative: email.endsWith("@gmail.com") || typeof claims.hd === "string" && claims.hd.length > 0 };
}

async function getUsers() {
  const users: User[] = [];
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    for (const listed of data.users) {
      if (Array.isArray(listed.identities)) {
        users.push(listed);
        continue;
      }
      const { data: details, error: lookupError } = await admin.auth.admin.getUserById(listed.id);
      if (lookupError || !details.user || !Array.isArray(details.user.identities)) {
        throw lookupError ?? new Error("identity_lookup_failed");
      }
      users.push(details.user);
    }
    if (data.users.length < 200) return users;
  }
  // The public auth API cannot look up a Google subject directly. Never treat a partial list as no match.
  throw new Error("lookup_limit");
}

function localPhone(value: unknown) {
  if (typeof value !== "string") return null;
  let digits = value.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length > 11 && digits.startsWith("55")) digits = digits.slice(2);
  if ((digits.length === 11 || digits.length === 12) && digits.startsWith("0")) digits = digits.slice(1);
  return /^\d{2}9\d{8}$/.test(digits) && !/^(\d)\1+$/.test(digits) ? digits : null;
}

type Profile = {
  user_id: string; email: string | null; phone: string | null; whatsapp_phone: string | null;
};

async function assess(proof: Proof, phone: string | null) {
  const users = await getUsers();
  const lower = (value: unknown) => typeof value === "string" ? value.toLowerCase() : null;
  const hasGoogleIdentity = (u: User) => u.identities?.some((i) =>
    i.provider === "google" && (i.identity_data?.sub ?? i.id) === proof.sub);
  const googleOwners = users.filter((u) => hasGoogleIdentity(u) || u.app_metadata.coeaboa_google_sub === proof.sub);
  const emailOwners = users.filter((u) => lower(u.email) === proof.email ||
    u.identities?.some((i) => lower(i.identity_data?.email) === proof.email));
  const ownerIds = new Set([...googleOwners, ...emailOwners].map((u) => u.id));
  if (ownerIds.size > 1) return { status: "conflict" } as const;
  const owner = googleOwners[0] ?? emailOwners[0];
  // A profile email alone is editable, so it can block a duplicate but never authorize access.
  const profiles: Profile[] = [];
  for (let offset = 0; offset < 4000; offset += 200) {
    const { data, error } = await admin.from("profiles")
      .select("user_id,email,phone,whatsapp_phone")
      .order("user_id").range(offset, offset + 199);
    if (error || !data) throw error ?? new Error("lookup_failed");
    profiles.push(...data);
    if (data.length < 200) break;
    if (offset === 3800) throw new Error("lookup_limit");
  }
  const ownProfile = profiles.find((p) => p.user_id === owner?.id);
  if (profiles.some((p) => p.user_id !== owner?.id && lower(p.email) === proof.email)) {
    return { status: "conflict" } as const;
  }
  // A staged account cannot receive a session before its chosen number is reserved.
  const isStaged = owner?.app_metadata.coeaboa_google_sub === proof.sub && !localPhone(ownProfile?.phone);
  const stagedPhone = isStaged ? localPhone(owner?.app_metadata.coeaboa_google_phone) : null;
  if ((isStaged && !stagedPhone) || (phone && stagedPhone && phone !== stagedPhone)) {
    return { status: "conflict" } as const;
  }
  const syntheticPhone = (u?: User) => u?.email?.toLowerCase().endsWith("@phone.agendilha.app")
    ? localPhone(u.email.split("@")[0]) : null;
  const numbers = new Set([phone, stagedPhone, localPhone(ownProfile?.phone), localPhone(ownProfile?.whatsapp_phone),
    localPhone(owner?.phone), localPhone(owner?.user_metadata?.phone), syntheticPhone(owner)].filter(Boolean));
  const phoneMatches = (value: unknown) => {
    const normalized = localPhone(value);
    return normalized !== null && numbers.has(normalized);
  };
  const authPhoneMatches = (u: User) => phoneMatches(u.phone) || phoneMatches(u.user_metadata?.phone) ||
    phoneMatches(syntheticPhone(u)) || (!profiles.some((p) => p.user_id === u.id && p.phone) &&
      phoneMatches(u.app_metadata.coeaboa_google_phone));
  if (profiles.some((p) => p.user_id !== owner?.id && (phoneMatches(p.phone) || phoneMatches(p.whatsapp_phone))) ||
    users.some((u) => u.id !== owner?.id && authPhoneMatches(u))) return { status: "conflict" } as const;
  // Non-Gmail emails are not necessarily controlled by Google; only reuse them if the identity is already linked.
  if (owner) {
    if (!owner.email || !owner.email_confirmed_at) return { status: "conflict" } as const;
    if (isBanned(owner)) return { status: "blocked" } as const;
    if (!hasGoogleIdentity(owner)) {
      const stagedSubject = owner.app_metadata.coeaboa_google_sub;
      if (lower(owner.email) !== proof.email ||
        (stagedSubject ? stagedSubject !== proof.sub : !proof.authoritative) ||
        owner.identities?.some((i) => i.provider === "google")) {
        return { status: "conflict" } as const;
      }
    }
  }
  return { status: "ok", owner, needsPhone: !!stagedPhone } as const;
}

// Keep the Google token off the client; a short-lived encrypted ticket lets the
// user confirm registration after Google returns, without persisting a draft.
const ticketKey = async () => crypto.subtle.importKey("raw", await hash(`coeaboa:google-signup:v1:${clientSecret}`), "AES-GCM", false, ["encrypt", "decrypt"]);
const to64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
async function makeTicket(proof: Proof, origin: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const payload = encoder.encode(JSON.stringify({ proof, expires: Date.now() + 5 * 60_000 }));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(origin) }, await ticketKey(), payload);
  return `${to64(iv)}.${to64(new Uint8Array(encrypted))}`;
}

async function readTicket(ticket: unknown, origin: string): Promise<Proof | null> {
  if (typeof ticket !== "string" || ticket.length > 16000) return null;
  try {
    const [iv, encrypted] = ticket.split(".");
    const payload = await crypto.subtle.decrypt({ name: "AES-GCM", iv: from64(iv), additionalData: encoder.encode(origin) }, await ticketKey(), from64(encrypted));
    const { proof, expires } = JSON.parse(decoder.decode(payload));
    return expires > Date.now() ? proof : null;
  } catch {
    return null;
  }
}

// Prevent overlapping confirmations on the same worker without requiring a database migration.
// Auth enforces email uniqueness across workers; WhatsApp checks use existing records.
const activeConfirmations = new Set<string>();

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return reply("unavailable");
  if (!clientId || !clientSecret) return reply("not_configured");

  let confirmationKeys: string[] = [];
  try {
    const origin = req.headers.get("Origin") ?? "";
    const allowed = (Deno.env.get("GOOGLE_LOGIN_ORIGINS") ?? "").split(",").map((value) => value.trim());
    if (!origin || !allowed.includes(origin)) return reply("not_configured");
    const input = await req.json();
    const confirming = input.action === "confirm" && input.confirmed === true;
    if (input.action !== "start" && !confirming && input.action !== "return") return reply("retry");
    const settings = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: anonKey } });
    if (!settings.ok) return reply("retry");
    if ((await settings.json()).external?.google !== true) return reply("not_configured");
    if (input.action === "start") return reply("ready", { clientId });
    const proof = confirming ? await readTicket(input.ticket, origin) : await exchange(input, origin);
    if (!proof || proof.expires <= Date.now()) return reply("expired");
    const phone = confirming ? localPhone(input.phone) : null;
    if (confirming && !phone) return reply("invalid_phone");

    const keys = [`subject:${proof.sub}`, ...(phone ? [`phone:${phone}`] : [])];
    if (keys.some((key) => activeConfirmations.has(key))) return reply("limited");
    confirmationKeys = keys;
    for (const key of keys) activeConfirmations.add(key);
    const result = await assess(proof, phone);
    if (result.status !== "ok") return reply(result.status);
    if (!result.owner && !proof.authoritative) {
      // A Google account using a third-party address doesn't prove ongoing control of that mailbox.
      return reply("unsupported_email");
    }
    if ((!result.owner || result.needsPhone) && !confirming) {
      return reply("confirm", { ticket: await makeTicket(proof, origin), email: proof.email });
    }
    let owner = result.owner;
    let createdHere = false;
    if (!owner) {
      if (!phone) return reply("invalid_phone");
      const { data, error } = await admin.auth.admin.createUser({
        email: proof.email,
        email_confirm: true,
        app_metadata: { coeaboa_google_sub: proof.sub, coeaboa_google_phone: phone },
      });
      if (error || !data.user) {
        return reply(error?.code === "email_exists" || error?.code === "user_already_exists" ? "conflict" : "retry");
      }
      owner = data.user;
      createdHere = true;
    }
    if (createdHere || result.needsPhone) {
      const registeredPhone = localPhone(owner.app_metadata.coeaboa_google_phone);
      if (!registeredPhone) return reply("retry");
      const { error } = await admin.from("profiles").upsert(
        { user_id: owner.id, email: proof.email, phone: `55${registeredPhone}` },
        { onConflict: "user_id" },
      );
      if (error) return reply(error.code === "23505" ? "conflict" : "retry");
    }
    const auth = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await auth.auth.signInWithIdToken({ provider: "google", token: proof.token, nonce: proof.nonce });
    if (error) {
      if (error.code === "provider_disabled" || error.code === "validation_failed") return reply("not_configured");
      if (error.code === "user_banned") return reply("blocked");
      if (error.code === "identity_already_exists" || error.code === "user_already_exists") return reply("conflict");
      return reply("retry");
    }
    if (!data.session || data.user?.id !== owner.id) return reply("conflict");
    return reply("signed_in", { access_token: data.session.access_token, refresh_token: data.session.refresh_token });
  } catch (error) {
    return reply(error instanceof Error && error.message === "google_config" ? "not_configured" : "retry");
  } finally {
    for (const key of confirmationKeys) activeConfirmations.delete(key);
  }
});
