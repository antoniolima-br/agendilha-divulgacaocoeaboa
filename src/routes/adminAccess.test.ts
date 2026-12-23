import { describe, expect, it } from "vitest";
import { adminAreaForPath } from "./adminAccess";
import { ROUTES } from "./config";

describe("classificação das rotas administrativas", () => {
  it("separa as áreas operacionais", () => {
    expect(adminAreaForPath(ROUTES.COMERCIAL_DIVULGADORES)).toBe("comercial");
    expect(adminAreaForPath(ROUTES.ADMIN_PLANOS_ANUNCIO)).toBe("comercial");
    expect(adminAreaForPath(ROUTES.ADMIN_ANUNCIOS)).toBe("curadoria");
    expect(adminAreaForPath(ROUTES.ADMIN_EVENTS)).toBe("curadoria");
    expect(adminAreaForPath(ROUTES.FINANCEIRO_CONCILIACAO_CREDITOS)).toBe("financeiro");
    expect(adminAreaForPath(ROUTES.MARKETING_DISPATCH)).toBe("marketing");
  });

  it("distingue a Central de Usuários e a auditoria das configurações exclusivas do Master", () => {
    expect(adminAreaForPath(ROUTES.ADMIN_USERS)).toBe("usuarios");
    expect(adminAreaForPath(ROUTES.ADMIN_AUDIT)).toBe("governanca");
    expect(adminAreaForPath(ROUTES.MASTER_LOGS)).toBe("governanca");
    expect(adminAreaForPath(ROUTES.MASTER_DASHBOARD)).toBe("governanca");
    expect(adminAreaForPath(ROUTES.ADMIN_COLLABORATORS)).toBe("tecnica");
    expect(adminAreaForPath(`${ROUTES.ADMIN_CONFIGURACOES.toUpperCase()}/?tab=integracao#api`)).toBe("tecnica");
  });

  it("não confunde configurações pessoais e páginas públicas com áreas administrativas", () => {
    expect(adminAreaForPath(ROUTES.CONFIGURACOES)).toBeUndefined();
    expect(adminAreaForPath(ROUTES.AGENDA)).toBeUndefined();
    expect(adminAreaForPath(ROUTES.MARKETING_UNSUBSCRIBE)).toBeUndefined();
  });
});
