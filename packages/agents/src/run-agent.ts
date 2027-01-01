import { maskSecrets } from "@repo/sanitizer";
import type { AssembleAgentOptions } from "./assemble-agent";
import type { AgentsStore } from "./agents-store";
import { RunFailedError } from "./errors";
import { turnLimitMessage } from "./free-slot";
import type { CompactionSettings } from "./compaction";
import type { AgentMessage, AssistantMessage, Usage } from "./pi";
import { MODEL_NO_ROOM_CODE, noRoomProblem } from "./no-room";
import type { JobFence } from "./records";
import { createRunLogWriter, type SecretRedactor } from "./run-log-writer";
import { DEFAULT_MAX_TURNS, runLoop } from "./run-loop";
import {
  finalAnswerMessage,
  hasSpentTokens,
  isAlreadyTheLastAnswer,
  type RunAgentResult,
  summarizeTranscript,
} from "./transcript";


export interface RunAgentOptions
  extends Omit<AssembleAgentOptions, "messages" | "beforeToolCall" | "maxTurns" | "transformContext" | "onOutsideRead"> {
  store: AgentsStore;
  runId: string;
  /** O job que roda a execucao: toda escrita confere que o worker ainda e o dono dele. */
  fence?: JobFence;
  /** Cancelamento, perda do lease ou desligamento do worker. A razao do abort e o erro que sobe. */
  signal?: AbortSignal;
  /** A primeira mensagem do usuario. Numa retomada a transcricao ja a tem e ela nao e usada. */
  prompt: string;
  /** O que vai antes do pedido num bloco proprio, ja emoldurado (`RunLoopOptions.context`). */
  context?: string;
  /** Teto de turnos; atingido, a execucao falha. */
  maxTurns?: number;
  /**
   * Chamada ao fim do laco, sem falha nem cancelamento: um texto devolvido vira a ultima fala do agente (uma mensagem do
   * assistente com ele, gravada no log e na transcricao, e o `text` do resultado). E como uma ferramenta que encerra o turno
   * (`terminate`) com a pergunta do `ask_user` a faz ser a resposta, nao so o argumento de uma chamada.
   */
  finalAnswer?: () => Promise<string | undefined> | string | undefined;
  /** A fala quando o modelo fez o trabalho e parou sem escrever nada (os pequenos o fazem); `undefined` deixa a resposta vazia. */
  emptyAnswer?: () => Promise<string | undefined>;
  /** Os deltas de texto sao juntados e gravados a cada tanto de caracteres, ou antes de qualquer outra linha. */
  deltaFlushChars?: number;
  /**
   * Chamado logo apos gravar cada resposta do assistente com gasto de tokens (rodada 1-based). `afterCompaction`: e a primeira
   * chamada depois de uma compactacao, que le o prompt sem o cache (o `usage` a marca para a taxa de acerto nao cair sem explicacao).
   */
  onAssistantMessage?: (message: AssistantMessage, round: number, info?: { afterCompaction: boolean }) => Promise<void> | void;
  /** A compactacao deste papel; o que falta vale o padrao do TDD (`DEFAULT_COMPACTION_SETTINGS`). */
  compaction?: Partial<CompactionSettings>;
  /** O gasto da chamada que fez o resumo de uma compactacao: conta em `usage` com `purpose: "compaction"`. */
  onCompactionUsage?: (usage: Usage) => Promise<void> | void;
  log?: (message: string, error?: unknown) => void;
  /**
   * Esconde os segredos carregados pela execucao no log, na transcricao e no resultado (ver `SecretRedactor`). Os de formato
   * conhecido saem sempre, com ou sem ele.
   */
  redact?: SecretRedactor;
}

const hasText = (message: AssistantMessage): boolean => message.content.some((block) => block.type === "text" && block.text.trim() !== "");

/**
 * Roda uma execucao de agente do comeco ou de onde a tentativa anterior parou, gravando o log e a transcricao: o laco
 * (`runLoop`) com a gravacao no `agents.db` (`createRunLogWriter`). O que a execucao garante (a mensagem do assistente
 * gravada antes das ferramentas dela, a retomada pelo mesmo `toolCallId`, a resposta com erro fora da transcricao) esta em
 * `runLoop`; aqui ficam so a gravacao e a fala final.
 */
export async function runAgent(options: RunAgentOptions): Promise<RunAgentResult> {
  const { store, runId, fence } = options;
  const { redact } = options;
  const writer = createRunLogWriter({ store, runId, fence, deltaFlushChars: options.deltaFlushChars, redact });
  const resultOf = (messages: readonly AgentMessage[], wasResumed: boolean): RunAgentResult => {
    const result = summarizeTranscript(messages, wasResumed);
    return { ...result, text: maskSecrets(redact ? redact.text(result.text) : result.text) };
  };

  const stored = (await store.log.transcript(runId)) as AgentMessage[];
  const resumed = stored.length > 0;
  let spentRounds = stored.filter(
    (message): message is AssistantMessage => message.role === "assistant" && hasSpentTokens(message),
  ).length;

  const lastCompaction = await store.log.lastCompaction(runId);
  /** A proxima chamada ao modelo e a primeira depois de uma compactacao. */
  let afterCompaction = lastCompaction !== undefined && lastCompaction.seq === stored.length;

  const outcome = await runLoop({
    ...options,
    // A classe e da execucao e mora no `agents.db`: sobrevive a queda, e a retomada a le de la (ADR 0082).
    onOutsideRead: () => store.runs.markOutsideRead(runId),
    messages: stored,
    maxTurns: options.maxTurns ?? DEFAULT_MAX_TURNS,
    compactionSeed: lastCompaction
      ? { seq: lastCompaction.seq, summary: lastCompaction.summary, firstKeptSeq: lastCompaction.firstKeptSeq }
      : undefined,
    sink: {
      async message(_seq, message) {
        await writer.message(message);
        if (message.role !== "assistant" || !hasSpentTokens(message as AssistantMessage)) return;
        const first = afterCompaction;
        afterCompaction = false;
        if (!options.onAssistantMessage) return;
        spentRounds += 1;
        await options.onAssistantMessage(message as AssistantMessage, spentRounds, { afterCompaction: first });
      },
      update: (update) => writer.update(update),
      async compaction({ usage, ...entry }) {
        await writer.compaction(entry);
        afterCompaction = true;
        await options.onCompactionUsage?.(usage);
      },
    },
  });
  const last = [...outcome.messages].reverse().find((message) => message.role === "assistant") as AssistantMessage | undefined;
  /** A resposta vazia por falta de espaco nao e resposta: a execucao falha com o motivo, tambem quando a retomada a encontra pronta. */
  const requireRoom = () => {
    const problem = noRoomProblem(last, options.model);
    if (problem) throw new RunFailedError(`${MODEL_NO_ROOM_CODE}: ${problem}`, false);
  };
  if (outcome.alreadyComplete) {
    requireRoom();
    return resultOf(outcome.messages, true);
  }

  await writer.flush();
  if (outcome.turnLimitReached) {
    throw new RunFailedError(turnLimitMessage(options.maxTurns ?? DEFAULT_MAX_TURNS), false);
  }

  const messages = [...outcome.messages];
  const asked = await options.finalAnswer?.();
  if (asked === undefined) requireRoom();
  const answer = asked ?? (last && !hasText(last) ? await options.emptyAnswer?.() : undefined);
  if (answer !== undefined && last && !isAlreadyTheLastAnswer(last, answer)) {
    // A fala final: uma mensagem do assistente sem custo proprio, gravada no log e somada a transcricao.
    const message = finalAnswerMessage(answer, last);
    await writer.message(message as AgentMessage);
    await writer.flush();
    messages.push(message as AgentMessage);
  }
  return resultOf(messages, resumed);
}
