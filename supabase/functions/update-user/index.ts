// Retired to prevent legacy callers from bypassing the account-management checks.
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

Deno.serve((req) => req.method === "OPTIONS" ? new Response(null, { headers }) : new Response(
  JSON.stringify({ error: "Use a tela atualizada de Gestão de Usuários para editar uma conta." }),
  { status: 410, headers },
));
