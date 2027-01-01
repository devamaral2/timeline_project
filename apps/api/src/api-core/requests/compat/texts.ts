import { providerLabel } from "@repo/agents/catalog";
import {
  ADMIN_ONLY_MODEL_CODE, FREE_LIMIT_REACHED_CODE, FREE_STEP_LIMIT_CODE, FREE_UNAVAILABLE_CODE, MODEL_KEY_MISSING_CODE, MODEL_KEY_REFUSED_CODE,
  MACHINE_FAILED_CODE, MACHINE_OFFLINE_CODE, MODEL_NO_CREDIT_CODE, MODEL_NO_ROOM_CODE, MODEL_RETIRED_CODE, type RequestErrorCode, type RequestStatus,
} from "@repo/contracts";

/**
 * Os textos predefinidos que o servidor escreve (todo rotulo do pedido ja vem pronto, o cliente so desenha).
 */

/** Falha de um passo: "Nao consegui concluir: <rotulo do passo>." */
export function stepFailureText(label: string): string {
  return `Não consegui concluir: ${label.toLowerCase()}.`;
}

export const REQUEST_FAILED_TEXT = "Não consegui concluir o pedido. Tente de novo em instantes.";

/** O progresso de um pedido cujo cancelamento foi pedido e o worker ainda nao cumpriu (D10). */
export const CANCELLING_PROGRESS = "Cancelando";

const PROVIDER_NAMES: Record<string, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  openrouter: "OpenRouter",
  claude_code: "Claude Code",
  opencode: "OpenCode",
  "local-model": "No seu computador",
};

/** O nome de quem respondeu; um provedor do catalogo sem nome aqui aparece pelo id. */
export const providerText = (id: string): string => providerLabel(id, PROVIDER_NAMES[id]);

/** O destino que a roteadora escolheu, como o rastro o mostra. */
export const ROUTE_LABELS: Record<string, string> = {
  query: "consultar registros",
  write: "criar ou atualizar registros",
  config: "configuração do app (modo modelo)",
  agent: "agente geral",
  ask: "pergunta à pessoa",
};

/** Por que o destino nao veio da roteadora. */
export const ROUTING_SOURCE_LABELS: Record<string, string> = {
  router: "a roteadora decidiu",
  bonsai: "a roteadora decidiu",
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

const MODEL_ERROR_CODES: readonly RequestErrorCode[] = [
  MODEL_KEY_MISSING_CODE, MODEL_KEY_REFUSED_CODE, MODEL_RETIRED_CODE, MODEL_NO_CREDIT_CODE, MODEL_NO_ROOM_CODE,
  MACHINE_OFFLINE_CODE, MACHINE_FAILED_CODE, FREE_LIMIT_REACHED_CODE, FREE_STEP_LIMIT_CODE, FREE_UNAVAILABLE_CODE, ADMIN_ONLY_MODEL_CODE,
];
const ERROR_CODES: readonly RequestErrorCode[] = ["invalid_input", "forbidden", "limit_reached", "sensitive_data", "prompt_injection", "conflict", "unavailable", "cancelled", "internal", ...MODEL_ERROR_CODES];

/** O texto que o worker escreveu para a pessoa nos erros do modelo dela (`<code>: <texto>`); `undefined` nos outros. */
export function modelErrorTextOf(errorCode: RequestErrorCode | undefined, error: string | null): string | undefined {
  if (!errorCode || !MODEL_ERROR_CODES.includes(errorCode)) return undefined;
  return error?.slice(errorCode.length + 1).trim() || undefined;
}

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
