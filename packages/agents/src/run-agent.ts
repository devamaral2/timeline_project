import { assembleAgent, type AssembleAgentOptions } from "./assemble-agent";
import type { AgentsStore } from "./agents-store";
import { RunCancelledError, RunFailedError } from "./errors";
import { loadPi, type AgentMessage, type AssistantMessage, type AgentToolResult, type ToolCall } from "./pi";
import type { JobFence, NewRunEvent } from "./records";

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

const DEFAULT_MAX_TURNS = 40;
const DEFAULT_DELTA_FLUSH_CHARS = 400;

type ToolCallBlock = ToolCall;

/** As chamadas da ultima mensagem do assistente que nenhum resultado, depois dela, respondeu. */
export function findUnansweredToolCalls(messages: readonly AgentMessage[]): {
  assistant: AssistantMessage | undefined;
  calls: ToolCallBlock[];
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
    (block): block is ToolCallBlock => block.type === "toolCall" && !answered.has(block.id),
  );
  return { assistant, calls };
}

function textOf(message: AssistantMessage | undefined): string {
  if (!message) return "";
  return message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
}

/**
 * Roda uma execucao de agente do comeco ou de onde a tentativa anterior parou, gravando o log e a transcricao:
 *
 * - a mensagem do assistente e gravada antes de qualquer ferramenta dela rodar (o pi espera o ouvinte de `message_end`
 *   antes de preparar as ferramentas, e `beforeToolCall` barra a ferramenta se a gravacao falhou);
 * - na retomada, as chamadas sem resposta rodam de novo com o mesmo `toolCallId`, para a ferramenta devolver o que
 *   ja gravou na primeira vez, e so entao o laco continua;
 * - uma resposta com erro ou abortada nunca entra na transcricao: a nova tentativa chama o modelo de novo.
 */
export async function runAgent(options: RunAgentOptions): Promise<RunAgentResult> {
  const { store, runId, fence, signal } = options;
  const flushChars = options.deltaFlushChars ?? DEFAULT_DELTA_FLUSH_CHARS;
  const { core } = await loadPi();

  if (signal?.aborted) throw abortReason(signal);

  const stored = (await store.log.transcript(runId)) as AgentMessage[];
  const resumed = stored.length > 0;

  const controller = new AbortController();
  let halted = false;
  let failure: unknown;
  const fail = (error: unknown) => {
    failure ??= error;
    halted = true;
    controller.abort(error);
  };

  const assembled = await assembleAgent({
    ...options,
    messages: resumed ? stored : undefined,
    maxTurns: options.maxTurns ?? DEFAULT_MAX_TURNS,
    beforeToolCall: async () =>
      halted ? { block: true, reason: "The run was stopped before this tool could run" } : undefined,
  });
  const { agent } = assembled;

  const onAbort = () => {
    halted = true;
    controller.abort(signal?.reason);
    agent.abort();
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  controller.signal.addEventListener("abort", () => agent.abort(), { once: true });

  let persisted = stored.length;
  let spentRounds = stored.filter(
    (message): message is AssistantMessage => message.role === "assistant" && hasSpentTokens(message),
  ).length;
  let pendingText = "";

  const emit = async (entries: readonly NewRunEvent[]) => {
    const all = pendingText === "" ? entries : [{ type: "text", payload: { delta: pendingText } }, ...entries];
    pendingText = "";
    if (all.length > 0) await store.log.append(runId, all, fence);
  };

  /** Grava as mensagens novas da transcricao, na ordem; para na primeira que nao deve ser guardada. */
  const sync = async () => {
    const messages = agent.state.messages;
    const entries: NewRunEvent[] = [];
    const newAssistants: AssistantMessage[] = [];
    let advanced = persisted;
    while (advanced < messages.length && !halted) {
      const message = messages[advanced] as AgentMessage & { stopReason?: string; errorMessage?: string };
      if (message.role === "assistant" && (message.stopReason === "error" || message.stopReason === "aborted")) {
        entries.push({ type: "message.discarded", payload: { stopReason: message.stopReason, error: message.errorMessage } });
        halted = true;
        break;
      }
      entries.push({ type: "message", payload: { message } });
      if (message.role === "assistant") newAssistants.push(message as AssistantMessage);
      advanced += 1;
    }
    await emit(entries);
    persisted = advanced;
    if (!halted && options.onAssistantMessage) {
      for (const assistant of newAssistants) {
        if (!hasSpentTokens(assistant)) continue;
        spentRounds += 1;
        await options.onAssistantMessage(assistant, spentRounds);
      }
    }
  };

  agent.subscribe(async (event) => {
    if (halted) return;
    try {
      if (event.type === "message_update") {
        const delta = event.assistantMessageEvent;
        if (delta.type === "text_delta") {
          pendingText += delta.delta;
          if (pendingText.length >= flushChars) await emit([]);
        }
      } else if (event.type === "message_end") {
        await sync();
      } else if (event.type === "tool_execution_start") {
        await emit([{ type: "tool.started", payload: { toolCallId: event.toolCallId, name: event.toolName, args: event.args } }]);
      } else if (event.type === "tool_execution_end") {
        await emit([
          { type: "tool.finished", payload: { toolCallId: event.toolCallId, name: event.toolName, isError: event.isError } },
        ]);
      }
    } catch (error) {
      fail(error);
    }
  });

  /** Acrescenta a fala final do agente (`finalAnswer`): uma mensagem do assistente, sem custo proprio (o dos tokens ja foi contado). */
  const appendFinalAnswer = async (text: string, template: AssistantMessage) => {
    const free = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
    const message: AssistantMessage = {
      ...template,
      content: [{ type: "text", text }],
      stopReason: "stop",
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: free },
      timestamp: Date.now(),
    };
    agent.state.messages = [...agent.state.messages, message as AgentMessage];
    await sync();
    await emit([]);
  };

  const replayUnanswered = async (assistant: AssistantMessage, calls: readonly ToolCallBlock[]) => {
    await emit([{ type: "run.resumed", payload: { unansweredToolCalls: calls.map((call) => call.id) } }]);
    for (const call of calls) {
      if (halted) return;
      const tool = agent.state.tools.find((candidate) => candidate.name === call.name);
      let result: AgentToolResult<unknown>;
      let isError: boolean;
      if (tool?.replay === "never") {
        result = {
          content: [{ type: "text", text: `The call to ${call.name} was interrupted by a restart and is not replayed. Its outcome is unknown: it may have already taken effect (for example, the message may have been sent). Do not call it again before checking, and tell the user it may have happened.` }],
          details: null,
        };
        isError = true;
      } else {
        const outcome = await core.runToolCall(call, {
          tools: agent.state.tools,
          assistantMessage: assistant,
          context: { messages: agent.state.messages, tools: agent.state.tools },
          signal: controller.signal,
          beforeToolCall: async () =>
            halted ? { block: true, reason: "The run was stopped before this tool could run" } : undefined,
        });
        result = outcome.result;
        isError = outcome.isError;
      }
      if (halted) return;
      const toolResult = {
        role: "toolResult",
        toolCallId: call.id,
        toolName: call.name,
        content: result.content,
        details: result.details,
        isError,
        timestamp: Date.now(),
      } as AgentMessage;
      agent.state.messages = [...agent.state.messages, toolResult];
      await emit([{ type: "tool.finished", payload: { toolCallId: call.id, name: call.name, isError, replayed: true } }]);
      await sync();
    }
  };

  try {
    // O cancelamento pode ter chegado enquanto a transcricao era lida, antes de o ouvinte existir: sem esta conferencia, as
    // ferramentas rodariam com o signal local ainda ativo.
    if (signal?.aborted) {
      onAbort();
      throw abortReason(signal);
    }
    try {
      const onlySystem = stored.every((message) => message.role === "system");
      if (!resumed || onlySystem) {
        await agent.prompt(options.prompt);
      } else {
        const { assistant, calls } = findUnansweredToolCalls(stored);
        const tail = stored.at(-1);
        if (tail?.role === "assistant" && calls.length === 0) {
          // A tentativa anterior chegou a resposta final e caiu antes de fechar o job.
          return finalResult(agent.state.messages, true);
        }
        if (assistant && calls.length > 0) await replayUnanswered(assistant, calls);
        if (!halted) await agent.continue();
      }
    } catch (error) {
      if (!failure && !halted) throw new RunFailedError(errorText(error), true);
    }
    if (!halted) await emit([]);

    if (failure) throw failure;
    if (signal?.aborted) throw abortReason(signal);
    const last = [...agent.state.messages].reverse().find((message) => message.role === "assistant") as
      | AssistantMessage
      | undefined;
    if (last?.stopReason === "error") throw new RunFailedError(last.errorMessage ?? "The model call failed", true);
    if (last?.stopReason === "aborted") throw new RunFailedError("The model call was aborted", true);
    if (assembled.turnLimitReached()) {
      throw new RunFailedError(`The run reached the limit of ${options.maxTurns ?? DEFAULT_MAX_TURNS} turns`, false);
    }
    const answer = await options.finalAnswer?.();
    const alreadyThere = last !== undefined && textOf(last) === answer && !last.content.some((block) => block.type === "toolCall");
    if (answer !== undefined && last && !alreadyThere) await appendFinalAnswer(answer, last);
    return finalResult(agent.state.messages, resumed);
  } finally {
    signal?.removeEventListener("abort", onAbort);
    for (const error of await assembled.dispose()) options.log?.("Capability dispose failed", error);
  }
}

function hasSpentTokens(message: AssistantMessage): boolean {
  const usage = message.usage;
  return Boolean(usage && usage.input + usage.output + usage.cacheRead + usage.cacheWrite > 0);
}

function finalResult(messages: readonly AgentMessage[], resumed: boolean): RunAgentResult {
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

function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new RunCancelledError();
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
