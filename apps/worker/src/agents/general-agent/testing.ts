import type { createFauxModel } from "@repo/agents/testing";
import type { AgentsStore } from "@repo/agents/store";
import type { StructuredCompletion } from "@repo/routing";
import type { ChatTurnHandlerOptions } from "../chat-turn/chat-turn";
import { agentDestination } from "../chat-turn/destinations/agent";
import { createResolveDestination } from "../chat-turn/route";
import { defaultGeneralAgentEnvironment, type GeneralAgentEnvironment } from "./environment";

/** SO PARA TESTES: o que os testes do agente com papel (no worker, ADR 0050) montam do mesmo jeito. */

/** O JEV de mentira: `yes` so nas perguntas dadas (com a probabilidade), `no` certo nas outras. Sem `yes`, o papel e o organizador. */
export const jev = (yes: Record<string, number> = {}): StructuredCompletion =>
  (async () => ({
    model: "jev-teste",
    value: {
      answers: Object.fromEntries(
        ["query", "write", "config", "web", "code"].map((name) => [name, name in yes ? { choice: "yes", probability: yes[name] } : { choice: "no", probability: 0.99 }]),
      ),
    },
  })) as unknown as StructuredCompletion;

export interface RoleTurnOptions {
  /** As respostas "yes" do JEV; o `web` escolhe o researcher e o `code` o coder. */
  yes?: Record<string, number>;
  /** Uma janela de contexto menor que a do modelo roteirizado: so assim a compactacao dispara com poucos tokens. */
  contextWindow?: number;
  /** O que o ambiente do agente geral tem alem dos papeis e das skills (MCP do app, MCPs externos, compactacao...). */
  environment?: Partial<GeneralAgentEnvironment>;
}

/** As opcoes do handler do `chat-turn` para o destino `agent` com o JEV e o modelo roteirizado. */
export function roleTurnOptions(model: Awaited<ReturnType<typeof createFauxModel>>, options: RoleTurnOptions = {}): Partial<ChatTurnHandlerOptions> {
  const scripted = options.contextWindow ? { ...model.model, contextWindow: options.contextWindow } : model.model;
  return {
    destinations: [agentDestination],
    resolveDestination: createResolveDestination({ complete: jev(options.yes) }),
    agent: { provider: "faux", model: "faux", resolveModel: async () => ({ model: scripted, streamFn: model.streamFn }) },
    generalAgent: { ...defaultGeneralAgentEnvironment(), ...options.environment },
  };
}

/** Enfileira o turno de uma conversa (com `ask_user`) ou a execucao sem conversa; devolve o id da execucao. */
export async function enqueueRoleTurn(
  store: AgentsStore,
  options: { userId?: string; text?: string; conversation?: boolean; projectId?: string } = {},
): Promise<string> {
  const userId = options.userId ?? "u1";
  const payload = { text: options.text ?? "faca isso", route: "steps" };
  // O projeto da execucao e o da conversa: sem ele o `coder` nao tem workspace no box.
  const project = options.projectId ? { projectId: options.projectId } : {};
  if (options.conversation === false) return (await store.enqueueRun({ userId, kind: "chat-turn", payload, ...project })).run.id;
  const { conversation } = await store.conversations.create({ userId, title: "Conversa", ...project });
  return (await store.enqueueTurn(conversation.id, { userId, turnId: `t-${Math.random()}`, payload })).run.id;
}
