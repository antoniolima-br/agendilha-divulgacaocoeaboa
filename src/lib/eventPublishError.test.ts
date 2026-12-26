import { describe, expect, it } from "vitest";
import { eventPublishError } from "./eventPublishError";
import { FlyerPreparationError } from "./prepareEventFlyer";

describe("eventPublishError", () => {
  it("separa falha de rede de falha de permissão e de serviço", () => {
    expect(eventPublishError(new TypeError("Failed to fetch"), "publish")).toMatch(/conexão/i);
    expect(eventPublishError({ code: "42501" }, "publish")).toMatch(/permissão/i);
    expect(eventPublishError({ status: 500 }, "publish")).toMatch(/serviço/i);
    expect(eventPublishError({ status: 500 }, "publish")).not.toMatch(/conexão/i);
  });

  it("diferencia tamanho, créditos, sessão e validações do banco", () => {
    expect(eventPublishError({ statusCode: "413" }, "upload")).toMatch(/tamanho/i);
    expect(eventPublishError({ code: "42501", message: "Destaque sem débito de créditos válido" }, "publish")).toMatch(/créditos/i);
    expect(eventPublishError({ code: "PGRST303" }, "publish")).toMatch(/sessão/i);
    expect(eventPublishError({ code: "P0001", message: "Evento fora da fila da Curadoria" }, "publish")).toBe("Evento fora da fila da Curadoria");
    expect(eventPublishError(null, "publish")).toMatch(/não foi atualizado/i);
  });

  it("preserva a orientação de preparação do flyer", () => {
    expect(eventPublishError(new FlyerPreparationError("Escolha outro flyer."), "upload")).toBe("Escolha outro flyer.");
  });
});
