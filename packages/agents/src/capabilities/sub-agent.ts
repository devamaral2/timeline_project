import { assembleAgent } from "../assemble-agent";
import type { AgentCapability } from "../capability";
import { noRoomProblem } from "../no-room";
import type { AnyAgentTool, Api, AssistantMessage, Model, StreamFn } from "../pi";

export const SUB_AGENT_CAPABILITY = "sub-agent";

/** Com que modelo e instrucoes um sub-agente roda. */
export interface SubAgentModel {
  model: Model<Api>;
  streamFn: StreamFn;
  instructions?: string;
}

export interface SubAgentOptions {
  /**
   * Perguntado a cada delegacao: quem decide o modelo e as instrucoes e o app (spec #509), e uma falha aqui so aparece para
   * quem delega.
   */
  resolve(): SubAgentModel | Promise<SubAgentModel>;
  /** O pool de onde o sub-agente tira as capabilities. Emprestadas: quem as criou e quem as libera (`dispose`). */
  capabilities: readonly AgentCapability[];
  /**
   * O subconjunto explicito que o sub-agente pode usar, por nome. Nada e herdado: o que nao esta aqui nao existe para
   * ele. Incluir `sub-agent` aqui deixa o sub-agente delegar de novo, ate o `maxDepth`.
   */
  allow: readonly string[];
  /** Quantos niveis de sub-agente existem (1: so o agente principal delega). No ultimo nivel a capability some. */
  maxDepth?: number;
  /** O nivel de quem cria a capability (0 para o agente principal). */
  depth?: number;
  /** O teto de turnos de cada sub-agente. */
  maxTurns?: number;
  /** O teto de tempo de cada sub-agente; o `AbortSignal` do pai tambem o interrompe. */
  timeoutMs?: number;
  getApiKey?: (provider: string) => Promise<string | undefined> | string | undefined;
  /** Avisa cada delegacao concluida, para o app guardar no log da execucao. */
  onFinish?: (info: { depth: number; task: string; turns: number; limit: "turns" | undefined }) => void;
}

const DEFAULT_MAX_DEPTH = 1;
const DEFAULT_MAX_TURNS = 8;
const DEFAULT_TIMEOUT_MS = 120_000;

function textOf(message: AssistantMessage | undefined): string {
  return message ? message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("") : "";
}

/**
 * Delegar uma tarefa a outro agente, com contexto proprio: ele roda no mesmo processo, com so as capabilities que o
 * pai permitiu, um teto de turnos e de tempo, e para quando o `AbortSignal` do pai aborta. Devolve ao pai so o texto
 * final; a conversa do sub-agente nao e guardada.
 */
export function createSubAgentCapability(options: SubAgentOptions): AgentCapability {
  const depth = options.depth ?? 0;
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
  const maxTurns = options.maxTurns ?? DEFAULT_MAX_TURNS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const pool = new Map(options.capabilities.map((capability) => [capability.name, capability]));
  for (const name of options.allow) {
    if (name !== SUB_AGENT_CAPABILITY && !pool.has(name)) throw new Error(`Sub-agent allows an unknown capability "${name}"`);
  }

  /** As capabilities de um sub-agente: o subconjunto pedido, mais a propria delegacao se ainda ha nivel e ela e permitida. */
  function capabilitiesFor(names: readonly string[]): AgentCapability[] {
    return names.flatMap((name) => {
      if (name !== SUB_AGENT_CAPABILITY) return [pool.get(name) as AgentCapability];
      return depth + 1 < maxDepth ? [createSubAgentCapability({ ...options, depth: depth + 1 })] : [];
    });
  }

  const delegate: AnyAgentTool = {
    name: "run_sub_agent",
    label: "Run sub-agent",
    description:
      "Delegates a self-contained task to a sub-agent with its own context and returns its final answer. " +
      `It can use: ${options.allow.join(", ") || "no capabilities"}.`,
    parameters: {
      type: "object",
      properties: {
        task: { type: "string", description: "Everything the sub-agent needs to know; it does not see this conversation." },
        capabilities: {
          type: "array",
          items: { type: "string" },
          description: "A subset of the allowed capabilities. Default: all of them.",
        },
      },
      required: ["task"],
    },
    execute: async (_id, params: { task: string; capabilities?: string[] }, signal) => {
      const requested = params.capabilities ?? options.allow;
      const outside = requested.filter((name) => !options.allow.includes(name));
      if (outside.length > 0) throw new Error(`Capabilities not allowed for the sub-agent: ${outside.join(", ")}`);

      const deadline = AbortSignal.timeout(timeoutMs);
      const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
      if (stop.aborted) throw new Error("The sub-agent was cancelled before it started");

      const child = await options.resolve();
      const assembled = await assembleAgent({
        model: child.model,
        streamFn: child.streamFn,
        instructions: child.instructions,
        capabilities: capabilitiesFor(requested),
        maxTurns,
        getApiKey: options.getApiKey,
      });
      const { agent } = assembled;
      const abort = () => agent.abort();
      stop.addEventListener("abort", abort, { once: true });
      try {
        await agent.prompt(params.task);
      } finally {
        stop.removeEventListener("abort", abort);
      }

      if (deadline.aborted) throw new Error(`The sub-agent timed out after ${timeoutMs} ms`);
      if (signal?.aborted) throw new Error("The sub-agent was cancelled");
      const assistants = agent.state.messages.filter((message): message is AssistantMessage => message.role === "assistant");
      const last = assistants.at(-1);
      if (last?.stopReason === "error") throw new Error(last.errorMessage ?? "The sub-agent's model call failed");
      const noRoom = noRoomProblem(last, child.model);
      if (noRoom) throw new Error(noRoom);
      const limit = assembled.turnLimitReached() ? ("turns" as const) : undefined;
      options.onFinish?.({ depth: depth + 1, task: params.task, turns: assistants.length, limit });
      const answer = textOf(last);
      return {
        content: [{ type: "text", text: limit ? `${answer}\n[The sub-agent stopped at its limit of ${maxTurns} turns.]`.trim() : answer }],
        details: { turns: assistants.length, limit },
      };
    },
  };

  return {
    name: SUB_AGENT_CAPABILITY,
    tools: [delegate],
    instruction:
      "Use run_sub_agent for a self-contained piece of work that would clutter this conversation. " +
      "The sub-agent only knows what you put in the task.",
  };
}
