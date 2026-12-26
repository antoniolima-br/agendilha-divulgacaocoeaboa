import { FlyerPreparationError } from "./prepareEventFlyer";

export function eventPublishError(error: unknown, operation: "upload" | "save" | "publish"): string {
  if (error instanceof FlyerPreparationError) return error.message;
  const value = (typeof error === "object" && error !== null ? error : {}) as {
    code?: string; status?: number | string; statusCode?: number | string; message?: string; name?: string;
  };
  const message = typeof value.message === "string" ? value.message : "";
  const status = Number(value.statusCode ?? value.status);
  if ((typeof navigator !== "undefined" && navigator.onLine === false) ||
      (value.name !== "AbortError" && /^(?:(?:TypeError|StorageUnknownError):\s*)?(?:Failed to fetch|Load failed|Network request failed|NetworkError when attempting to fetch resource)\.?$/i.test(message))) {
    return "Não foi possível conectar. Confira sua conexão e tente novamente.";
  }
  if (status === 401 || ["PGRST301", "PGRST303"].includes(value.code ?? "")) {
    return "Sua sessão expirou. Entre de novo e tente novamente.";
  }
  if (/destaque sem débito de créditos válido|saldo insuficiente|créditos insuficientes/i.test(message)) {
    return "O destaque não tem créditos suficientes ou um débito válido. Confira o saldo e a contratação do destaque.";
  }
  if (/^confira a data do evento antes de publicar\.?$/i.test(message)) return "Confira a data do evento antes de publicar.";
  if (/^informe o motivo da rejeição\.?$/i.test(message)) return "Informe o motivo da rejeição.";
  if (status === 403 || value.code === "42501" || /row.level security/i.test(message)) {
    return operation === "upload" ? "Sua conta não tem permissão para enviar este flyer." : "Sua conta não tem permissão para concluir esta etapa do evento.";
  }
  if (status === 413 || /payload too large|maximum allowed size/i.test(message)) return "O arquivo excede o tamanho permitido. Escolha outro flyer.";
  if (status === 415) return "O formato do flyer não é aceito. Escolha um JPEG, PNG ou WebP.";
  if (status === 402) return "O serviço está sem créditos para concluir esta etapa.";
  if (status === 429) return "Muitas tentativas agora. Aguarde um pouco e tente novamente.";
  // As mensagens de validação levantadas pelos fluxos de eventos do banco já são orientações em português.
  if (value.code === "P0001" && message) return message;
  if (value.code === "23505") return "Já existe um registro com esses dados. Confira se o evento já foi cadastrado.";
  if (value.code === "23503") return "Um cadastro vinculado ao evento não está mais disponível. Selecione o local ou atrativo novamente.";
  if (value.code === "23502" || value.code === "23514" || /^22/.test(value.code ?? "")) {
    return "Algum dado obrigatório está faltando ou inválido. Confira os campos do evento e tente novamente.";
  }
  if (operation === "upload") return "O armazenamento não conseguiu receber o flyer. Tente enviar a imagem novamente.";
  if (!error && operation === "publish") return "O evento não foi atualizado. Confira se ele ainda está disponível para publicação nesta conta.";
  return operation === "publish" ? "O serviço não conseguiu publicar o evento. Tente novamente ou fale com a equipe." : "O serviço não conseguiu salvar o evento. Tente novamente ou fale com a equipe.";
}
