import type { AgentCapability } from "./capability";
import { loadPi, type Agent, type AgentMessage, type AgentOptions, type Api, type Model, type StreamFn } from "./pi";

export interface AssembleAgentOptions {
  model: Model<Api>;
  /** Como o modelo e chamado: `models.streamSimple.bind(models)` do pi-ai, ou o provedor roteirizado dos testes. */
  streamFn: StreamFn;
  /** O prompt base do agente; as instrucoes das capabilities ativas vem depois dele. */
  instructions?: string;
  /** As capabilities disponiveis para esta montagem. */
  capabilities?: readonly AgentCapability[];
  /** Os nomes das que estao ativas nesta execucao. Sem valor, todas. Um nome desconhecido e erro. */
  active?: readonly string[];
  /** A transcricao a retomar (a que a execucao anterior gravou). */
  messages?: AgentMessage[];
  /** No maximo tantos turnos (uma chamada ao modelo e as ferramentas dela); o laco para ao atingir. */
  maxTurns?: number;
  /** Os turnos que as tentativas anteriores ja gastaram. Sem valor, as chamadas ao modelo que a transcricao tem. */
  turnsUsed?: number;
  /** Chamada antes de cada ferramenta; `block` impede a execucao. */
  beforeToolCall?: AgentOptions["beforeToolCall"];
  /** Chamada antes de cada chamada ao modelo: o contexto que ele ve (a compactacao). Nao pode lancar. */
  transformContext?: AgentOptions["transformContext"];
  getApiKey?: (provider: string) => Promise<string | undefined> | string | undefined;
  sessionId?: string;
  toolExecution?: "sequential" | "parallel";
}

export interface AssembledAgent {
  readonly agent: Agent;
  /** As capabilities ativas, na ordem em que foram pedidas. */
  readonly active: readonly AgentCapability[];
  /** O laco parou porque atingiu `maxTurns` com o modelo ainda pedindo ferramentas. */
  turnLimitReached(): boolean;
  /** Chama o `dispose` das ativas, da ultima para a primeira, e devolve os erros que lancaram: nenhum impede os outros. */
  dispose(): Promise<unknown[]>;
}

function selectActive(
  capabilities: readonly AgentCapability[],
  names: readonly string[] | undefined,
): AgentCapability[] {
  const byName = new Map<string, AgentCapability>();
  for (const capability of capabilities) {
    if (byName.has(capability.name)) throw new Error(`Duplicate capability "${capability.name}"`);
    byName.set(capability.name, capability);
  }
  if (names === undefined) return [...capabilities];
  return names.map((name) => {
    const capability = byName.get(name);
    if (!capability) throw new Error(`Unknown capability "${name}"`);
    return capability;
  });
}

function systemPrompt(instructions: string | undefined, active: readonly AgentCapability[]): string {
  const parts = [instructions, ...active.map((capability) => capability.instruction)];
  return parts.filter((part): part is string => part !== undefined && part.trim() !== "").join("\n\n");
}

/**
 * O montador unico: um `Agent` do pi-agent-core com o prompt e as ferramentas das capabilities ativas, e so delas.
 * Nao conhece nenhuma capability em particular nem o dominio do produto.
 */
export async function assembleAgent(options: AssembleAgentOptions): Promise<AssembledAgent> {
  const { core } = await loadPi();
  const active = selectActive(options.capabilities ?? [], options.active);
  const tools = active.flatMap((capability) => [...(capability.tools ?? [])]);
  const seen = new Set<string>();
  for (const tool of tools) {
    if (seen.has(tool.name)) throw new Error(`Two active capabilities declare the tool "${tool.name}"`);
    seen.add(tool.name);
  }

  const completedTurns =
    options.turnsUsed ?? (options.messages ?? []).filter((message) => message.role === "assistant").length;
  let turns = completedTurns;
  let limitReached = false;
  const { maxTurns } = options;

  const agent = new core.Agent({
    streamFn: options.streamFn,
    initialState: {
      systemPrompt: systemPrompt(options.instructions, active),
      model: options.model,
      tools,
      ...(options.messages ? { messages: options.messages } : {}),
    },
    getApiKey: options.getApiKey,
    sessionId: options.sessionId,
    toolExecution: options.toolExecution,
    beforeToolCall: options.beforeToolCall,
    transformContext: options.transformContext,
    // Sem atribuicao: o pi nao se anuncia como o cliente nos cabecalhos que os provedores recebem.
    identity: { attribution: null },
    finishTurn:
      maxTurns === undefined
        ? undefined
        : (turn) => {
            turns += 1;
            if (turns < maxTurns || turn.message.stopReason !== "toolUse") return;
            limitReached = true;
            return { action: "end" };
          },
  });

  return {
    agent,
    active,
    turnLimitReached: () => limitReached,
    async dispose() {
      const errors: unknown[] = [];
      for (const capability of [...active].reverse()) {
        try {
          await capability.dispose?.();
        } catch (error) {
          errors.push(error);
        }
      }
      return errors;
    },
  };
}
