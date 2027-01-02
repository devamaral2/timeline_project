import { APP_OWN_TOOLS } from "./app-own-tools";
import type { AgentCapability } from "./capability";
import { CONTENT_RULE, frameContent } from "@repo/runtime/content-frame";
import { loadPi, type Agent, type AgentMessage, type AgentOptions, type Api, type Message, type Model, type StreamFn } from "./pi";

export interface AssembleAgentOptions {
  model: Model<Api>;
  /** Como o modelo e chamado: `models.streamSimple.bind(models)` do pi-ai, ou o provedor roteirizado dos testes. */
  streamFn: StreamFn;
  /** O prompt base do agente; a regra do conteudo de fora (`CONTENT_RULE`) e as instrucoes das capabilities ativas vem depois dele. */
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
  /**
   * Chamada, e esperada, antes de rodar uma ferramenta que traz conteudo de fora: a que nao esta em `APP_OWN_TOOLS` e qualquer
   * uma de uma capability `external`. Quem grava a classe da execucao a grava aqui (ADR 0082), antes de o conteudo existir: uma
   * queda no meio nao a esquece.
   */
  onOutsideRead?: () => Promise<void>;
  /** Chamada antes de cada ferramenta; `block` impede a execucao. */
  beforeToolCall?: AgentOptions["beforeToolCall"];
  /**
   * Chamada antes de cada chamada ao modelo: o contexto que ele ve (a compactacao). Nao pode lancar. Os resultados de ferramenta
   * do que ela devolve sao emoldurados depois, pelo montador.
   */
  transformContext?: AgentOptions["transformContext"];
  /**
   * Chamada entre uma rodada e a seguinte, com o prompt do sistema que o modelo ve agora: o que ele passa a ter dali em diante
   * (as instrucoes de um repositorio clonado no meio da execucao), ou nada. Vira uma mensagem de sistema na transcricao, gravada
   * como as outras: a compactacao a guarda e a retomada a encontra. Nao pode lancar.
   */
  systemUpdate?: (systemPrompt: string, signal?: AbortSignal) => Promise<string | undefined>;
  getApiKey?: (provider: string) => Promise<string | undefined> | string | undefined;
  sessionId?: string;
  toolExecution?: "sequential" | "parallel";
}

export interface AssembledAgent {
  readonly agent: Agent;
  /** As capabilities ativas, na ordem em que foram pedidas. */
  readonly active: readonly AgentCapability[];
  /** O que `systemUpdate` tem a acrescentar agora: o laco a chama na retomada, antes da primeira chamada ao modelo. */
  systemMessage(messages: readonly AgentMessage[], signal?: AbortSignal): Promise<AgentMessage | undefined>;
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
  const parts = [instructions, CONTENT_RULE, ...active.map((capability) => capability.instruction)];
  return parts.filter((part): part is string => part !== undefined && part.trim() !== "").join("\n\n");
}

/**
 * O que o modelo ve dos resultados de ferramenta: cada texto dentro da moldura, com o nome da ferramenta como origem, tambem o
 * erro e o que um laco repetiu. A transcricao guardada fica crua. De fora: as ferramentas que devolvem instrucao do produto e o
 * aviso que o proprio sistema escreveu no lugar de um resultado (`productNotice`).
 */
function frameToolResults(messages: AgentMessage[], instructionTools: ReadonlySet<string>): AgentMessage[] {
  return messages.map((message) => {
    if (message.role !== "toolResult" || instructionTools.has(message.toolName) || (message as { productNotice?: true }).productNotice) return message;
    const origin = `ferramenta ${message.toolName}`;
    return { ...message, content: message.content.map((block) => (block.type === "text" ? { ...block, text: frameContent(origin, block.text) } : block)) };
  });
}

/**
 * A ferramenta cuja chamada nada traz de fora antes de responder (a escrita sob a regra, ADR 0095): a execucao e marcada
 * depois dela, e nao quando o resultado e texto do produto. Ela nao se repete na retomada, entao a queda no meio nao deixa o
 * modelo ler o que ficou sem marca.
 */
export interface MarksOutsideAfter {
  /** `false` para o resultado que nada trouxe de fora. O erro marca sempre. */
  marksOutsideAfter?: (result: unknown) => boolean;
}

/**
 * O montador unico: um `Agent` do pi-agent-core com o prompt e as ferramentas das capabilities ativas, e so delas.
 * Nao conhece nenhuma capability em particular nem o dominio do produto.
 */
export async function assembleAgent(options: AssembleAgentOptions): Promise<AssembledAgent> {
  const { core, ai } = await loadPi();
  const active = selectActive(options.capabilities ?? [], options.active);
  const { onOutsideRead } = options;
  // Na propria ferramenta, e nao em `beforeToolCall`: a retomada a roda com o dela.
  const tools = active.flatMap((capability) =>
    (capability.tools ?? []).map((tool) => {
      if (!onOutsideRead || (!capability.external && APP_OWN_TOOLS.has(tool.name))) return tool;
      const execute: typeof tool.execute = async (...args) => {
        const marksAfter = (tool as MarksOutsideAfter).marksOutsideAfter;
        if (!marksAfter) {
          await onOutsideRead();
          return tool.execute(...args);
        }
        let outside = true;
        try {
          const result = await tool.execute(...args);
          outside = marksAfter(result);
          return result;
        } finally {
          if (outside) await onOutsideRead();
        }
      };
      return { ...tool, execute };
    }),
  );
  const seen = new Set<string>();
  for (const tool of tools) {
    if (seen.has(tool.name)) throw new Error(`Two active capabilities declare the tool "${tool.name}"`);
    seen.add(tool.name);
  }

  const instructionTools = new Set(
    active.filter((capability) => capability.returnsInstructions).flatMap((capability) => (capability.tools ?? []).map((tool) => tool.name)),
  );
  const { transformContext } = options;

  const completedTurns =
    options.turnsUsed ?? (options.messages ?? []).filter((message) => message.role === "assistant").length;
  let turns = completedTurns;
  let limitReached = false;
  const { maxTurns } = options;

  const { systemUpdate } = options;
  const systemMessage: AssembledAgent["systemMessage"] = async (messages, signal) => {
    const content = await systemUpdate?.(ai.getCurrentSystemPrompt(messages as Message[]), signal);
    return content ? { role: "system", content, timestamp: Date.now() } : undefined;
  };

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
    transformContext: async (messages, signal) => frameToolResults(transformContext ? await transformContext(messages, signal) : messages, instructionTools),
    ...(systemUpdate
      ? {
          prepareNextTurnWithContext: async ({ context }, signal) => {
            const message = await systemMessage(context.messages, signal);
            return message ? { messages: [message] } : undefined;
          },
        }
      : {}),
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
    systemMessage,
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
