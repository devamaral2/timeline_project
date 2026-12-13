import {
  rawSpokenCommandSchema,
  SPOKEN_COMMAND_TOOL,
  voiceCommandSchema,
  type VoiceCommand,
} from "./command";
import { toSpokenWindow, toVoiceTaskInput } from "./map-raw-command";
import type { StructuredCompletion } from "./port";
import { buildSpokenCommandPrompt } from "./prompt";
import { resolveTaskSchedule } from "./schedule";

export interface SpokenCommandOptions {
  /** A chamada estruturada ao modelo; o worker a monta com `completeStructured`. */
  complete: StructuredCompletion;
  /** O instante em que o pedido foi aceito: a espera na fila nao muda o horario da tarefa. */
  now: Date;
  /** O fuso em que "as seis da manha" e "daqui a pouco" valem. */
  timeZone: string;
  /** Relogio em milissegundos, para medir a chamada. Padrao `Date.now`. */
  clock?: () => number;
}

/**
 * A frase falada vira um comando: o modelo classifica a frase (tarefa de rotina, refeicao, sono ou treino), o pacote
 * resolve a janela contra `now` no fuso e devolve tudo que o worker de voz precisa para criar a tarefa. Nao grava
 * nada e nao conhece banco nem dominio; uma falha do modelo sobe como excecao.
 */
export async function parseSpokenCommand(transcript: string, options: SpokenCommandOptions): Promise<VoiceCommand> {
  const clock = options.clock ?? Date.now;
  const startedClock = clock();
  const { value, model, provider } = await options.complete({
    ...buildSpokenCommandPrompt(transcript),
    schema: rawSpokenCommandSchema,
    toolName: SPOKEN_COMMAND_TOOL,
  });
  const latencyMs = Math.max(0, Math.round(clock() - startedClock));

  const spokenWindow = toSpokenWindow(value);
  const { startedAt, estimatedFinishAt } = resolveTaskSchedule(spokenWindow, options.now, options.timeZone);
  const place = value.placeName?.trim();

  return voiceCommandSchema.parse({
    action: "create_task",
    input: toVoiceTaskInput(value, transcript),
    spokenWindow,
    schedule: {
      startedAt: startedAt.toISOString(),
      ...(estimatedFinishAt ? { estimatedFinishAt: estimatedFinishAt.toISOString() } : {}),
    },
    ...(place ? { place } : {}),
    ...(provider ? { modelProvider: provider } : {}),
    modelName: model,
    latencyMs,
  });
}
