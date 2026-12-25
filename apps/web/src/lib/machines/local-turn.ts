import { MACHINE_TURN_ERROR_MESSAGES, type MachineDto, type MachineTurnErrorCode } from "@repo/contracts";
import { ApiRequestError } from "@/lib/api/client-request";

/**
 * A conversa com um modelo do computador da pessoa, pelo web (spec #524, ADR 0093). Funções puras, sem React, para o Android as
 * reproduzir pelas fixtures.
 */

/** Um modelo de um computador, como a conversa o manda. */
export interface LocalTarget {
  machineId: string;
  modelId: string;
  /** O nome do modelo ("Bonsai 2 9B"), o mesmo que o relato do turno leva. */
  name: string;
}

/**
 * O modelo pronto de um computador pelo nome que o último turno da conversa tem (`LocalResponderDto.model`): o web só sabe o nome
 * do que respondeu, e a conversa continua com o mesmo. `undefined` quando o computador não o tem mais pronto.
 */
export function localTargetByName(machines: readonly MachineDto[], machineId: string, name: string | undefined): LocalTarget | undefined {
  const model = machines.find((machine) => machine.id === machineId)?.models.find((item) => item.state === "ready" && item.name === name);
  return model ? { machineId, modelId: model.id, name: model.name } : undefined;
}

const isTurnErrorCode = (code: string | undefined): code is MachineTurnErrorCode =>
  code !== undefined && Object.hasOwn(MACHINE_TURN_ERROR_MESSAGES, code);

/** O que a API recusou ao receber a mensagem para o computador, em palavras da pessoa; `undefined` nas falhas que não são dela. */
export function localSendFailureText(error: unknown): string | undefined {
  if (!(error instanceof ApiRequestError)) return undefined;
  if (error.kind === "not_found") return "Esse computador não está mais na sua lista.";
  return isTurnErrorCode(error.code) ? MACHINE_TURN_ERROR_MESSAGES[error.code] : undefined;
}

/** Nada vai ao computador junto da mensagem além do texto: sem arquivo, imagem nem ferramenta. */
export const LOCAL_CHAT_NOTE = "Conversa só de texto, sem arquivos nem ferramentas.";
