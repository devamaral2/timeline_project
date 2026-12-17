import { assembleAgent, type AssembleAgentOptions } from "./assemble-agent";
import { RunFailedError } from "./errors";
import { type AgentMessage, type AgentToolResult, type AssistantMessage, loadPi, type ToolCall } from "./pi";
import type { LoopUpdate } from "./service-protocol";
import { abortReason, errorText, findUnansweredToolCalls } from "./transcript";

/**
 * O laco do agente sem banco (ADR 0050): as chamadas ao modelo e a execucao das ferramentas, entregando a transcricao e o
 * que acontece nela a quem o chamou (`RunLoopSink`). `runAgent` o roda no worker, com a gravacao no `agents.db`; o servico
 * do agente o roda do outro lado do WebSocket, e a gravacao fica no worker (`RemoteAgentRunner`).
 */

/** Para onde o laco entrega o que produz. Nada aqui conhece o `agents.db`. */
export interface RunLoopSink {
  /**
   * Uma mensagem nova da transcricao, na ordem, com `seq` (a posicao dela, a partir de 0). Quando devolve, a mensagem foi
   * entregue; se foi gravada, quem diz e `awaitPersisted`. Lancar derruba o laco: nenhuma ferramenta nova roda.
   */
  message(seq: number, message: AgentMessage): Promise<void> | void;
  /** Uma atualizacao do laco: texto, ferramenta comecando e terminando, resposta descartada, retomada. */
  update(update: LoopUpdate): Promise<void> | void;
  /**
   * Resolve quando a mensagem `seq` ja esta gravada. O laco o espera antes de rodar a primeira ferramenta da mensagem do
   * assistente: sem a gravacao a retomada nao saberia que a chamada existiu. Rejeitar (prazo, sinal) derruba o laco. Sem
   * ele, `message` ja gravou quando devolve.
   */
  awaitPersisted?(seq: number, signal: AbortSignal): Promise<void>;
}

export interface RunLoopOptions extends Omit<AssembleAgentOptions, "messages" | "beforeToolCall" | "maxTurns"> {
  sink: RunLoopSink;
  /** A transcricao a retomar (a gravada pela tentativa anterior). Vazia ou sem valor: execucao nova. */
  messages?: AgentMessage[];
  /** A primeira mensagem do usuario. Numa retomada a transcricao ja a tem e ela nao e usada. */
  prompt: string;
  /** Teto de turnos; atingido, o laco para e o resultado diz `turnLimitReached`. */
  maxTurns?: number;
  /** Cancelamento, perda do lease ou desligamento. A razao do abort e o erro que sobe. */
  signal?: AbortSignal;
  log?: (message: string, error?: unknown) => void;
}

export interface RunLoopResult {
  /** A transcricao inteira ao fim do laco. */
  messages: AgentMessage[];
  /** O laco parou porque atingiu `maxTurns` com o modelo ainda pedindo ferramentas. */
  turnLimitReached: boolean;
  /** A tentativa anterior ja tinha chegado a resposta final: o modelo nao foi chamado. */
  alreadyComplete: boolean;
}

export const DEFAULT_MAX_TURNS = 40;

const STOPPED = { block: true, reason: "The run was stopped before this tool could run" } as const;

/**
 * Roda o laco do comeco ou de onde a tentativa anterior parou:
 *
 * - a mensagem do assistente e entregue (e, se o `sink` pede, gravada) antes de qualquer ferramenta dela rodar: o pi espera
 *   o ouvinte de `message_end` antes de preparar as ferramentas, e `beforeToolCall` barra a ferramenta se a entrega falhou;
 * - na retomada, as chamadas sem resposta rodam de novo com o mesmo `toolCallId`, para a ferramenta devolver o que ja
 *   gravou na primeira vez, e so entao o laco continua;
 * - uma resposta com erro ou abortada nunca entra na transcricao (`message.discarded`) e o laco falha.
 *
 * Lanca `RunFailedError` (erro do modelo), a razao do abort (cancelamento) ou o erro do `sink`.
 */
export async function runLoop(options: RunLoopOptions): Promise<RunLoopResult> {
  const { sink, signal } = options;
  const { core } = await loadPi();

  if (signal?.aborted) throw abortReason(signal);

  const stored = options.messages ?? [];
  const resumed = stored.length > 0;

  const controller = new AbortController();
  let halted = false;
  let failure: unknown;
  const fail = (error: unknown) => {
    failure ??= error;
    halted = true;
    controller.abort(error);
  };

  /** A posicao de cada mensagem do assistente que este laco entregou: as ferramentas dela esperam a gravacao. */
  const seqOf = new WeakMap<object, number>();

  const maxTurns = options.maxTurns ?? DEFAULT_MAX_TURNS;
  const assembled = await assembleAgent({
    ...options,
    messages: resumed ? stored : undefined,
    maxTurns,
    beforeToolCall: async ({ assistantMessage }) => {
      if (halted) return STOPPED;
      const seq = seqOf.get(assistantMessage);
      if (seq !== undefined && sink.awaitPersisted) {
        try {
          await sink.awaitPersisted(seq, controller.signal);
        } catch (error) {
          fail(error);
        }
      }
      return halted ? STOPPED : undefined;
    },
  });
  const { agent } = assembled;

  const onAbort = () => {
    halted = true;
    controller.abort(signal?.reason);
    agent.abort();
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  controller.signal.addEventListener("abort", () => agent.abort(), { once: true });

  let delivered = stored.length;

  /** Entrega as mensagens novas da transcricao, na ordem; para na primeira que nao deve ser guardada. */
  const sync = async () => {
    const messages = agent.state.messages;
    while (delivered < messages.length && !halted) {
      const message = messages[delivered] as AgentMessage & { stopReason?: string; errorMessage?: string };
      if (message.role === "assistant" && (message.stopReason === "error" || message.stopReason === "aborted")) {
        halted = true;
        await sink.update({ type: "message.discarded", stopReason: message.stopReason, error: message.errorMessage });
        break;
      }
      const seq = delivered;
      if (message.role === "assistant") seqOf.set(message, seq);
      delivered += 1;
      await sink.message(seq, message);
    }
  };

  agent.subscribe(async (event) => {
    if (halted) return;
    try {
      if (event.type === "message_update") {
        const delta = event.assistantMessageEvent;
        if (delta.type === "text_delta") await sink.update({ type: "text", delta: delta.delta });
      } else if (event.type === "message_end") {
        await sync();
      } else if (event.type === "tool_execution_start") {
        await sink.update({ type: "tool.started", toolCallId: event.toolCallId, name: event.toolName, args: event.args });
      } else if (event.type === "tool_execution_end") {
        await sink.update({ type: "tool.finished", toolCallId: event.toolCallId, name: event.toolName, isError: event.isError });
      }
    } catch (error) {
      fail(error);
    }
  });

  const replayUnanswered = async (assistant: AssistantMessage, calls: readonly ToolCall[]) => {
    await sink.update({ type: "run.resumed", unansweredToolCalls: calls.map((call) => call.id) });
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
          beforeToolCall: async () => (halted ? STOPPED : undefined),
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
      await sink.update({ type: "tool.finished", toolCallId: call.id, name: call.name, isError, replayed: true });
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
          return { messages: [...agent.state.messages], turnLimitReached: false, alreadyComplete: true };
        }
        if (assistant && calls.length > 0) await replayUnanswered(assistant, calls);
        if (!halted) await agent.continue();
      }
    } catch (error) {
      if (!failure && !halted) throw new RunFailedError(errorText(error), true);
    }

    if (failure) throw failure;
    if (signal?.aborted) throw abortReason(signal);
    const last = [...agent.state.messages].reverse().find((message) => message.role === "assistant") as
      | AssistantMessage
      | undefined;
    if (last?.stopReason === "error") throw new RunFailedError(last.errorMessage ?? "The model call failed", true);
    if (last?.stopReason === "aborted") throw new RunFailedError("The model call was aborted", true);
    return { messages: [...agent.state.messages], turnLimitReached: assembled.turnLimitReached(), alreadyComplete: false };
  } finally {
    signal?.removeEventListener("abort", onAbort);
    for (const error of await assembled.dispose()) options.log?.("Capability dispose failed", error);
  }
}
