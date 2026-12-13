import type { AgentRunUpdateData } from "@repo/contracts/agent-runs";
import type { VoiceCommand } from "./command";

/** Uma linha do log da execucao, na forma que o `append` do log de atualizacoes do `agents.db` recebe. */
export interface VoiceRunUpdate {
  type: "voice.parsed";
  payload: AgentRunUpdateData<"voice.parsed">;
}

/**
 * A atualizacao `voice.parsed` do que a fala virou, na forma do contrato (`@repo/contracts/agent-runs`). O `command` e
 * o comando sem o nome do modelo e a latencia, que o contrato guarda ao lado (`model`, `latencyMs`); o provedor fica nele. Nao grava nada: quem chama (o worker) a anexa ao
 * log da execucao.
 */
export function toRunUpdate(command: VoiceCommand): VoiceRunUpdate {
  const { latencyMs, modelName, ...recorded } = command;
  return { type: "voice.parsed", payload: { command: recorded, latencyMs, model: modelName } };
}
