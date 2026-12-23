import { ROUTES } from "./config";

export type AdminArea = "comercial" | "curadoria" | "financeiro" | "marketing" | "governanca" | "tecnica" | "usuarios";

const routeAreas: Partial<Record<string, AdminArea>> = {
  [ROUTES.ADMIN_EVENTS]: "curadoria",
  [ROUTES.ADMIN_ARTISTS]: "curadoria",
  [ROUTES.ADMIN_MEDIA]: "curadoria",
  [ROUTES.ADMIN_DESTAQUES]: "comercial",
  [ROUTES.ADMIN_ESTABELECIMENTOS]: "curadoria",
  [ROUTES.ADMIN_ATRATIVOS]: "curadoria",
  [ROUTES.ADMIN_ANUNCIOS]: "curadoria",
  [ROUTES.COMERCIAL_DIVULGADORES]: "comercial",
  [ROUTES.FINANCEIRO_CONCILIACAO_CREDITOS]: "financeiro",
  [ROUTES.MARKETING_DISPATCH]: "marketing",
  [ROUTES.ADMIN_NEWSLETTER]: "marketing",
  [ROUTES.ADMIN_AGENDA_INFORMA]: "marketing",
  [ROUTES.CARROSSEL]: "marketing",
  [ROUTES.ADMIN_WHATSAPP_TEMPLATES]: "marketing",
  [ROUTES.ADMIN_PLANOS_ANUNCIO]: "comercial",
  [ROUTES.ADMIN_CONFIGURACOES]: "tecnica",
  [ROUTES.ADMIN_COLLABORATORS]: "tecnica",
  [ROUTES.ADMIN_USERS]: "usuarios",
  [ROUTES.ADMIN_AUDIT]: "governanca",
  [ROUTES.ADMIN_REPORTS]: "governanca",
  [ROUTES.MASTER_DASHBOARD]: "governanca",
  [ROUTES.MASTER_USUARIOS]: "governanca",
  [ROUTES.MASTER_LOGS]: "governanca",
  [ROUTES.RANKING]: "governanca",
};

export function adminAreaForPath(path: string): AdminArea | undefined {
  return routeAreas[path.split(/[?#]/)[0].replace(/\/+$/, "").toLowerCase()];
}
