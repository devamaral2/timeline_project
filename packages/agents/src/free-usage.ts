/**
 * A configuracao do uso gratis (spec #436, ADR 0068): o modelo, o total unico de pedidos por pessoa e o teto de passos de um
 * pedido. Sem o pi e sem o banco: a API e o worker leem as mesmas regras.
 */

/** No maximo tantas chamadas ao modelo do agente num pedido gratis, somando os sub-agentes. */
export const FREE_REQUEST_MAX_STEPS = 30;

export interface FreeUsageSettings {
  /** `FREE_MODEL`: o modelo do OpenRouter que atende o pedido gratis. */
  model: string;
  /** `FREE_REQUEST_LIMIT`: quantos pedidos gratis cada pessoa tem, no total. */
  limit: number;
}

/**
 * Le `FREE_MODEL` e `FREE_REQUEST_LIMIT` (so o worker, que grava o resultado no `agents.db`; a API le dali, ADR 0071). O uso gratis so existe com os dois: o modelo escrito e o limite um inteiro acima de
 * zero. Senao, `settings` falta e `warning` diz o que falta ao terminal. (O modelo barato da roteadora e da conferencia tem um
 * padrao no codigo; o uso gratis, nao.) A chave, `FREE_MODEL_API_KEY`, e so do worker.
 */
export function freeUsageSettings(env: { FREE_MODEL?: string | undefined; FREE_REQUEST_LIMIT?: string | undefined }): {
  settings?: FreeUsageSettings;
  warning?: string;
} {
  const model = env.FREE_MODEL?.trim() ?? "";
  const raw = env.FREE_REQUEST_LIMIT?.trim() ?? "";
  const limit = /^\d+$/.test(raw) ? Number(raw) : 0;
  const problems = [
    ...(model ? [] : ["FREE_MODEL não está definido"]),
    ...(Number.isSafeInteger(limit) && limit > 0 ? [] : ["FREE_REQUEST_LIMIT precisa ser um inteiro maior que zero"]),
  ];
  if (problems.length > 0) return { warning: `Sem uso grátis: ${problems.join(" e ")}` };
  return { settings: { model, limit } };
}

/** O codigo do pedido recusado sem vaga: o `free_limit_reached` da API e o erro da execucao que o worker grava. */
export const FREE_LIMIT_CODE = "free_limit_reached";

/** O texto do pedido sem vaga, para a pessoa. */
export const freeLimitMessage = (limit: number) =>
  `Você já usou os seus ${limit} pedidos grátis. Salve a chave de um provedor em Configurações → Modelos e agentes para continuar.`;
