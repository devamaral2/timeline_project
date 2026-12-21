import { promptInjectionRunText } from "./prompt-injection";
import { sensitiveDataRunText } from "./sensitive-data";

/**
 * O texto para a pessoa de um erro de execucao com codigo proprio (dado sensivel e prompt injection). As telas de execucao mostram
 * o erro cru; `undefined` diz para mostra-lo como veio.
 */
export const agentRunErrorText = (error: string | null | undefined): string | undefined =>
  sensitiveDataRunText(error) ?? promptInjectionRunText(error);
