import {
  ADMIN_ONLY_MODEL_CODE, FREE_LIMIT_REACHED_CODE, FREE_STEP_LIMIT_CODE, FREE_UNAVAILABLE_CODE, MODEL_KEY_MISSING_CODE, MODEL_KEY_REFUSED_CODE,
  MODEL_NO_CREDIT_CODE, MODEL_NO_ROOM_CODE, MODEL_RETIRED_CODE,
} from "./model.dto";
import { MACHINE_FAILED_CODE, MACHINE_OFFLINE_CODE } from "../machine-generations";
import { promptInjectionRunText } from "./prompt-injection";
import { sensitiveDataRunText } from "./sensitive-data";

/**
 * Os erros do modelo da pessoa (spec #434, #479) e do uso gratis (spec #436): em todos, o que a pessoa faz e ir a
 * Configuracoes → Provedores, e o texto que o worker escreveu diz o motivo.
 */
const MODEL_ERROR_CODES = [
  MODEL_KEY_MISSING_CODE, MODEL_KEY_REFUSED_CODE, MODEL_RETIRED_CODE, MODEL_NO_CREDIT_CODE, MODEL_NO_ROOM_CODE,
  MACHINE_OFFLINE_CODE, MACHINE_FAILED_CODE, FREE_LIMIT_REACHED_CODE, FREE_STEP_LIMIT_CODE, FREE_UNAVAILABLE_CODE, ADMIN_ONLY_MODEL_CODE,
] as const;

export type ModelErrorRunCode = (typeof MODEL_ERROR_CODES)[number];

/** O código e o texto próprio de um erro do modelo da pessoa ou do uso grátis: é o que as telas transformam em atalho. */
export interface ModelErrorRun {
  code: ModelErrorRunCode;
  text: string;
}

/** O erro de execução que o worker escreveu como `<código>: <texto>` para um erro do modelo da pessoa; `undefined` nos demais. */
export function agentRunModelError(error: string | null | undefined): ModelErrorRun | undefined {
  if (!error) return undefined;
  for (const code of MODEL_ERROR_CODES) {
    const prefix = `${code}:`;
    if (!error.startsWith(prefix)) continue;
    return { code, text: error.slice(prefix.length).trim() };
  }
  return undefined;
}

/**
 * O texto para a pessoa de um erro de execucao com codigo proprio (dado sensivel, prompt injection e os erros do modelo
 * da pessoa). As telas de execucao mostram o erro cru; `undefined` diz para mostra-lo como veio.
 */
export const agentRunErrorText = (error: string | null | undefined): string | undefined =>
  sensitiveDataRunText(error) ?? promptInjectionRunText(error) ?? agentRunModelError(error)?.text;
