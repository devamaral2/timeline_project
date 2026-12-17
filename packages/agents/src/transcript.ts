import { RunCancelledError } from "./errors";
import type { AgentMessage, AssistantMessage, ToolCall } from "./pi";

/** O que sai de uma execucao do agente: o texto da ultima resposta, as rodadas e o gasto somado da transcricao. */
export interface RunAgentResult {
  /** O texto da ultima resposta do assistente. */
  text: string;
  turns: number;
  /** A execucao partiu de uma transcricao gravada por uma tentativa anterior. */
  resumed: boolean;
  usage: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    cacheWrite1h: number;
    totalTokens: number;
    cost: number;
  };
}

/** As chamadas da ultima mensagem do assistente que nenhum resultado, depois dela, respondeu. */
export function findUnansweredToolCalls(messages: readonly AgentMessage[]): {
  assistant: AssistantMessage | undefined;
  calls: ToolCall[];
} {
  const answered = new Set<string>();
  let index = messages.length - 1;
  for (; index >= 0; index -= 1) {
    const message = messages[index] as { role: string; toolCallId?: string };
    if (message.role !== "toolResult") break;
    if (message.toolCallId) answered.add(message.toolCallId);
  }
  const candidate = messages[index];
  if (candidate?.role !== "assistant") return { assistant: undefined, calls: [] };
  const assistant = candidate as AssistantMessage;
  const calls = assistant.content.filter(
    (block): block is ToolCall => block.type === "toolCall" && !answered.has(block.id),
  );
  return { assistant, calls };
}

export function textOf(message: AssistantMessage | undefined): string {
  if (!message) return "";
  return message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
}

/** A chamada ao modelo gastou token (as que o laco conta como rodada de uso). */
export function hasSpentTokens(message: AssistantMessage): boolean {
  const usage = message.usage;
  return Boolean(usage && usage.input + usage.output + usage.cacheRead + usage.cacheWrite > 0);
}

/** O resultado de uma execucao, lido da transcricao: o texto da ultima resposta, as rodadas e o gasto somado. */
export function summarizeTranscript(messages: readonly AgentMessage[], resumed: boolean): RunAgentResult {
  const assistants = messages.filter((message): message is AssistantMessage => message.role === "assistant");
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, totalTokens: 0, cost: 0 };
  for (const message of assistants) {
    usage.input += message.usage.input;
    usage.output += message.usage.output;
    usage.cacheRead += message.usage.cacheRead;
    usage.cacheWrite += message.usage.cacheWrite;
    usage.cacheWrite1h += message.usage.cacheWrite1h ?? 0;
    usage.totalTokens += message.usage.totalTokens;
    usage.cost += message.usage.cost.total;
  }
  return { text: textOf(assistants.at(-1)), turns: assistants.length, resumed, usage };
}

/**
 * A fala final do agente (`finalAnswer`): uma mensagem do assistente com o texto, sem custo proprio (o dos tokens ja foi
 * contado), feita a partir da ultima resposta do modelo.
 */
export function finalAnswerMessage(text: string, template: AssistantMessage): AssistantMessage {
  const free = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
  return {
    ...template,
    content: [{ type: "text", text }],
    stopReason: "stop",
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: free },
    timestamp: Date.now(),
  };
}

/** A fala final ja e a ultima resposta do agente (sem ferramenta pendente): nao se acrescenta de novo. */
export function isAlreadyTheLastAnswer(last: AssistantMessage | undefined, answer: string): boolean {
  return last !== undefined && textOf(last) === answer && !last.content.some((block) => block.type === "toolCall");
}

export function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new RunCancelledError();
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
