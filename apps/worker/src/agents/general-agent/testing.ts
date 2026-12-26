import type { createFauxModel } from "@repo/agents/testing";
import type { AgentsStore } from "@repo/agents/store";
import type { ChoiceCompletion } from "@repo/routing";
import { fakeContentModel } from "../injection-guard/testing";
import type { ChatTurnHandlerOptions } from "../chat-turn/chat-turn";
import { agentDestination } from "../chat-turn/destinations/agent";
import { createResolveDestination } from "../chat-turn/route";
import { defaultGeneralAgentEnvironment, type GeneralAgentEnvironment } from "./environment";
import { fixedModels } from "../model-choice/testing";

/** SO PARA TESTES: o que os testes do agente com papel (no worker, ADR 0050) montam do mesmo jeito. */

/**
 * O Roteador de mentira, pelas chaves que os testes usam. Os agentes sao os prontos da pessoa: `code` escolhe o Programador
 * (coder), `web` o Pesquisador (researcher) e nenhuma o Revisor (organizador); `query`, `write` e `config` escolhem o destino.
 */
export const fakeRouter = (yes: Record<string, number> = {}): ChoiceCompletion => {
  const label = "code" in yes ? "agente_1" : "web" in yes ? "agente_2" : "query" in yes ? "consulta" : "write" in yes ? "registro" : "config" in yes ? "config" : "agente_3";
  return (async () => ({ model: "roteador-teste", answer: label })) as unknown as ChoiceCompletion;
};

export interface RoleTurnOptions {
  /** As chaves do Roteador de mentira (`fakeRouter`): o `web` escolhe o researcher e o `code` o coder. */
  yes?: Record<string, number>;
  /** Uma janela de contexto menor que a do modelo roteirizado: so assim a compactacao dispara com poucos tokens. */
  contextWindow?: number;
  /** O que o ambiente do agente geral tem alem dos papeis e das skills (MCP do app, MCPs externos, compactacao...). */
  environment?: Partial<GeneralAgentEnvironment>;
  /** O modelo da conferencia de conteudo; padrao: o de mentira (`fakeContentModel`). */
  freeModel?: ChoiceCompletion;
}

/** As opcoes do handler do `chat-turn` para o destino `agent` com a roteadora de mentira e o modelo roteirizado. */
export function roleTurnOptions(model: Awaited<ReturnType<typeof createFauxModel>>, options: RoleTurnOptions = {}): Partial<ChatTurnHandlerOptions> {
  const scripted = options.contextWindow ? { ...model.model, contextWindow: options.contextWindow } : model.model;
  return {
    destinations: [agentDestination],
    resolveDestination: createResolveDestination({ complete: fakeRouter(options.yes) }),
    models: fixedModels({ provider: "faux", model: "faux", resolveModel: async () => ({ model: scripted, streamFn: model.streamFn }) }),
    generalAgent: { ...defaultGeneralAgentEnvironment(), ...options.environment },
    freeModel: options.freeModel ?? fakeContentModel(),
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
