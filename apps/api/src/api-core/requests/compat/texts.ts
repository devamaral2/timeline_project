import type { ModelProvider, RequestErrorCode, RequestStatus } from "@repo/contracts";

/**
 * Os textos predefinidos que o servidor escreve (todo rotulo do pedido ja vem pronto, o cliente so desenha). Sao copia dos
 * de `request-config`/`ui.json`, que a contracao (S28) apaga junto com o pipeline antigo: esta leitura nao depende deles.
 */

/** Falha de um passo: "Nao consegui concluir: <rotulo do passo>." */
export function stepFailureText(label: string): string {
  return `Não consegui concluir: ${label.toLowerCase()}.`;
}

export const REQUEST_FAILED_TEXT = "Não consegui concluir o pedido. Tente de novo em instantes.";

/** O progresso de um pedido cujo cancelamento foi pedido e o worker ainda nao cumpriu (D10). */
export const CANCELLING_PROGRESS = "Cancelando";

export const PROVIDER_NAMES: Record<ModelProvider, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  openrouter: "OpenRouter",
  claude_code: "Claude Code",
};

/** O destino que a roteadora escolheu, como o rastro o mostra. */
export const ROUTE_LABELS: Record<string, string> = {
  query: "consultar registros",
  write: "criar ou atualizar registros",
  config: "configuração do app (modo modelo)",
  agent: "tarefa de agente",
};

/** Por que o destino nao veio da roteadora. */
export const ROUTING_SOURCE_LABELS: Record<string, string> = {
  jev: "a roteadora decidiu",
  forced: "escolha direta do usuário",
  fallback: "a roteadora falhou ou ficou em dúvida",
};

/** O rotulo de uma ferramenta que o modelo chamou; as que nao estao aqui saem como "Usou <nome>". */
const TOOL_LABELS: Record<string, string> = {
  list_tasks: "Listou as tarefas",
  create_task: "Criou uma tarefa",
  update_task: "Alterou uma tarefa",
  list_artifacts: "Listou os artefatos",
  create_artifact: "Criou um artefato",
  update_artifact: "Alterou um artefato",
  apply_changes: "Gravou as alterações",
};

export function toolLabel(name: string): string {
  return TOOL_LABELS[name] ?? `Usou ${name}`;
}

export const ENTITY_LABELS: Record<"task" | "artifact", string> = { task: "Tarefa", artifact: "Artefato" };

const ERROR_CODES: readonly RequestErrorCode[] = ["invalid_input", "forbidden", "limit_reached", "conflict", "unavailable", "cancelled", "internal"];

/**
 * O codigo do erro de um pedido que nao terminou bem. `cancelled` e o do status; um erro que e (ou comeca com, antes de
 * `:`) um codigo do contrato passa como veio; qualquer outro e `internal`. Pedido que terminou bem nao tem codigo.
 */
export function errorCodeOf(status: RequestStatus, error: string | null): RequestErrorCode | undefined {
  if (status === "cancelled") return "cancelled";
  if (status !== "failed" && status !== "interrupted") return undefined;
  const code = error?.split(":", 1)[0]?.trim();
  return ERROR_CODES.find((known) => known === code) ?? "internal";
}
