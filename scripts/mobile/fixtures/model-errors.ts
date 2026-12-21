/**
 * Fixtures dos erros do modelo da pessoa (spec #434, #483): o erro que o worker escreve numa execução (`<código>: <texto>`)
 * vira o texto e o código que as telas mostram, e quais códigos de falha levam o atalho para Provedores.
 */
import "../css-stub";
import { agentRunErrorText, agentRunModelError } from "../../../packages/contracts/src/agent/run-error-text";
import { isModelSettingsFailure } from "../../../apps/web/src/lib/agent-chat/chat-failures";
import { requestSchema } from "../../../packages/contracts/src/schemas";
import { PERSONAL_PROJECT } from "./project";

const RUN_ERRORS = [
  "model_key_missing: Falta a chave da Anthropic. Salve a chave em Configurações → Provedores.",
  "model_key_refused: A OpenAI recusou a sua chave.",
  "model_retired: O modelo gpt-4 não está mais disponível.",
  "model_key_missing:",
  "model_key_missing:   com espaços   ",
  "model_key_missing sem dois pontos",
  "internal: model_key_missing: boom",
  "model_unknown: texto",
  "sensitive_data: Seu pedido parece ter uma senha.",
  "",
];

const CODES = ["model_key_missing", "model_key_refused", "model_retired", "internal", "unavailable", "sensitive_data", "prompt_injection", "cancelled", "", undefined];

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

export function modelErrorFixtures() {
  return {
    "model-key-missing-request": keyMissing,
    "model-errors": {
      agentRunModelError: RUN_ERRORS.map((error) => ({ args: [error], result: agentRunModelError(error) ?? null })),
      agentRunErrorText: RUN_ERRORS.map((error) => ({ args: [error], result: agentRunErrorText(error) ?? null })),
      isModelSettingsFailure: CODES.map((code) => ({ args: [code ?? null], result: isModelSettingsFailure(code) })),
    },
  };
}
