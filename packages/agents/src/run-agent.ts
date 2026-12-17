import type { AssembleAgentOptions } from "./assemble-agent";
import type { AgentsStore } from "./agents-store";
import { RunFailedError } from "./errors";
import type { AgentMessage, AssistantMessage } from "./pi";
import type { JobFence } from "./records";
import { createRunLogWriter } from "./run-log-writer";
import { DEFAULT_MAX_TURNS, runLoop } from "./run-loop";
import {
  finalAnswerMessage,
  hasSpentTokens,
  isAlreadyTheLastAnswer,
  type RunAgentResult,
  summarizeTranscript,
} from "./transcript";


export interface RunAgentOptions extends Omit<AssembleAgentOptions, "messages" | "beforeToolCall" | "maxTurns"> {
  store: AgentsStore;
  runId: string;
  /** O job que roda a execucao: toda escrita confere que o worker ainda e o dono dele. */
  fence?: JobFence;
  /** Cancelamento, perda do lease ou desligamento do worker. A razao do abort e o erro que sobe. */
  signal?: AbortSignal;
  /** A primeira mensagem do usuario. Numa retomada a transcricao ja a tem e ela nao e usada. */
  prompt: string;
  /** Teto de turnos; atingido, a execucao falha. */
  maxTurns?: number;
  /**
   * Chamada ao fim do laco, sem falha nem cancelamento: um texto devolvido vira a ultima fala do agente (uma mensagem do
   * assistente com ele, gravada no log e na transcricao, e o `text` do resultado). E como uma ferramenta que encerra o turno
   * (`terminate`) com a pergunta do `ask_user` a faz ser a resposta, nao so o argumento de uma chamada.
   */
  finalAnswer?: () => Promise<string | undefined> | string | undefined;
  /** Os deltas de texto sao juntados e gravados a cada tanto de caracteres, ou antes de qualquer outra linha. */
  deltaFlushChars?: number;
  /** Chamado logo apos gravar cada resposta do assistente com gasto de tokens (rodada 1-based). */
  onAssistantMessage?: (message: AssistantMessage, round: number) => Promise<void> | void;
  log?: (message: string, error?: unknown) => void;
}

/**
 * Roda uma execucao de agente do comeco ou de onde a tentativa anterior parou, gravando o log e a transcricao: o laco
 * (`runLoop`) com a gravacao no `agents.db` (`createRunLogWriter`). O que a execucao garante (a mensagem do assistente
 * gravada antes das ferramentas dela, a retomada pelo mesmo `toolCallId`, a resposta com erro fora da transcricao) esta em
 * `runLoop`; aqui ficam so a gravacao e a fala final.
 */
export async function runAgent(options: RunAgentOptions): Promise<RunAgentResult> {
  const { store, runId, fence } = options;
  const writer = createRunLogWriter({ store, runId, fence, deltaFlushChars: options.deltaFlushChars });

  const stored = (await store.log.transcript(runId)) as AgentMessage[];
  const resumed = stored.length > 0;
  let spentRounds = stored.filter(
    (message): message is AssistantMessage => message.role === "assistant" && hasSpentTokens(message),
  ).length;

  const outcome = await runLoop({
    ...options,
    messages: stored,
    maxTurns: options.maxTurns ?? DEFAULT_MAX_TURNS,
    sink: {
      async message(_seq, message) {
        await writer.message(message);
        if (message.role !== "assistant" || !options.onAssistantMessage || !hasSpentTokens(message as AssistantMessage)) return;
        spentRounds += 1;
        await options.onAssistantMessage(message as AssistantMessage, spentRounds);
      },
      update: (update) => writer.update(update),
    },
  });
  if (outcome.alreadyComplete) return summarizeTranscript(outcome.messages, true);

  await writer.flush();
  if (outcome.turnLimitReached) {
    throw new RunFailedError(`The run reached the limit of ${options.maxTurns ?? DEFAULT_MAX_TURNS} turns`, false);
  }

  const messages = [...outcome.messages];
  const last = [...messages].reverse().find((message) => message.role === "assistant") as AssistantMessage | undefined;
  const answer = await options.finalAnswer?.();
  if (answer !== undefined && last && !isAlreadyTheLastAnswer(last, answer)) {
    // A fala final: uma mensagem do assistente sem custo proprio, gravada no log e somada a transcricao.
    const message = finalAnswerMessage(answer, last);
    await writer.message(message as AgentMessage);
    await writer.flush();
    messages.push(message as AgentMessage);
  }
  return summarizeTranscript(messages, resumed);
}
