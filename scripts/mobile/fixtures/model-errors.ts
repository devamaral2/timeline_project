/**
 * Fixtures dos erros do modelo da pessoa (spec #434, #483): o erro que o worker escreve numa execução (`<código>: <texto>`)
 * vira o texto e o código que as telas mostram, e quais códigos de falha levam o atalho para Provedores.
 */
import "../css-stub";
import { agentRunErrorText, agentRunModelError } from "../../../packages/contracts/src/agent/run-error-text";
import { isModelSettingsFailure } from "../../../apps/web/src/lib/agent-chat/chat-failures";
import { requestSchema } from "../../../packages/contracts/src/schemas";
import { freeLimitMessage } from "../../../packages/agents/src/free-usage";
import { openRunLimitMessage } from "../../../packages/agents/src/open-run-limit";
import { ADMIN_ONLY_MODEL_MESSAGE } from "../../../packages/agents/src/usage-reservation";
import { PERSONAL_PROJECT } from "./project";

const RUN_ERRORS = [
  "model_key_missing: Falta a chave da Anthropic. Salve a chave em Configurações → Provedores.",
  "model_key_refused: A OpenAI recusou a sua chave.",
  "model_retired: O modelo gpt-4 não está mais disponível.",
  "model_no_credit: A sua chave do provedor OpenRouter está sem crédito ou chegou ao limite de gasto. Aumente o limite no site do provedor ou escolha outro modelo.",
  "model_no_room: O pedido ocupou 33.131 dos 32.768 tokens de contexto do modelo Muse, e não sobrou espaço para a resposta.",
  "machine_offline: O computador mesa-linux não respondeu. Abra o Candeia nele e tente de novo, ou escolha outro modelo.",
  "machine_failed: O computador mesa-linux parou de responder no meio. Veja se o Candeia está aberto nele e tente de novo.",
  "free_limit_reached: Você já usou os seus 10 pedidos grátis. Salve a chave de um provedor em Configurações → Provedores para continuar.",
  "free_step_limit: O pedido grátis chegou ao limite de 30 passos do agente e foi encerrado.",
  "free_unavailable: O uso grátis está indisponível agora. Salve a chave de um provedor em Configurações → Provedores.",
  "admin_only_model: Este modelo só vale para quem administra o app.",
  "free_limit_reached:",
  "model_key_missing:",
  "model_key_missing:   com espaços   ",
  "model_key_missing sem dois pontos",
  "internal: model_key_missing: boom",
  "model_unknown: texto",
  "sensitive_data: Seu pedido parece ter uma senha.",
  "",
];

const CODES = ["model_key_missing", "model_key_refused", "model_retired", "model_no_credit", "model_no_room", "machine_offline", "machine_failed", "free_limit_reached", "free_step_limit", "free_unavailable", "admin_only_model", "internal", "unavailable", "sensitive_data", "prompt_injection", "cancelled", "", undefined];

// O pedido que o worker deu como falho porque a chave do provedor do modelo foi apagada: o texto do servidor e o código.
const keyMissing = requestSchema.parse({
  id: "req-ed",
  kind: "request",
  route: "steps",
  status: "failed",
  title: "Falta a chave",
  text: "e amanhã?",
  errorCode: "model_key_missing",
  message: "Falta a chave da Anthropic. Salve a chave em Configurações → Provedores.",
  project: PERSONAL_PROJECT,
  createdAt: "2026-09-14T14:00:00.000Z",
  updatedAt: "2026-09-14T14:00:05.000Z",
  steps: [],
  entities: [],
});

// O pedido que o worker deu como falho no teto de passos do uso grátis: o servidor escreve o motivo em `message`.
const freeStepLimit = requestSchema.parse({
  ...keyMissing,
  id: "req-free-step",
  title: "Teto de passos",
  errorCode: "free_step_limit",
  message: "O pedido grátis chegou ao limite de 30 passos do agente e foi encerrado.",
});

export function modelErrorFixtures() {
  return {
    "free-step-limit-request": freeStepLimit,
    // O 403 que a criação do pedido devolve sem vaga (`refusedByLimit`) e o do modelo do app só do administrador (`refusedByRole`).
    "free-limit-refusal": { error: freeLimitMessage(10), code: "free_limit_reached", used: 10, limit: 10 },
    "admin-only-model-refusal": { error: ADMIN_ONLY_MODEL_MESSAGE, code: "admin_only_model" },
    // O 429 de quem ja tem execucoes abertas demais (`refusedByOpenRunLimit`).
    "open-run-limit-refusal": { error: openRunLimitMessage(10), code: "open_run_limit", limit: 10 },
    "model-key-missing-request": keyMissing,
    "model-errors": {
      agentRunModelError: RUN_ERRORS.map((error) => ({ args: [error], result: agentRunModelError(error) ?? null })),
      agentRunErrorText: RUN_ERRORS.map((error) => ({ args: [error], result: agentRunErrorText(error) ?? null })),
      isModelSettingsFailure: CODES.map((code) => ({ args: [code ?? null], result: isModelSettingsFailure(code) })),
    },
  };
}
