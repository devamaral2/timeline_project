import { isRequestRunKind, type CompatConversation, type CompatRun, type RequestSource } from "./compat";

/**
 * De quem e um id de `/api/requests/:id` (D6 do plano da #352): uma conversa do `agents.db`, uma execucao avulsa de pedido
 * (voz, edicao, alimento, execucao agendada) ou nenhuma das duas, e o id e do armazenamento antigo.
 *
 * O id de um turno resolve para a conversa dele (`run` diz qual turno foi pedido): toda rota por id trata o turno como a
 * conversa, a mesma regra de `GET`, que devolve a conversa inteira.
 */
export type RequestTarget =
  | { kind: "conversation"; conversation: CompatConversation; run?: CompatRun }
  | { kind: "run"; run: CompatRun };

export class RequestTargets {
  constructor(private readonly source: RequestSource) {}

  /** `undefined`: o `agents.db` nao conhece o id para este usuario (ou ele e de uma execucao que nao e pedido). */
  async resolve(userId: string, id: string): Promise<RequestTarget | undefined> {
    const conversation = await this.source.getConversation(userId, id);
    if (conversation) return { kind: "conversation", conversation };
    const run = await this.source.getRun(userId, id);
    if (!run || !isRequestRunKind(run.kind)) return undefined;
    if (run.conversationId) {
      const owner = await this.source.getConversation(userId, run.conversationId);
      if (owner) return { kind: "conversation", conversation: owner, run };
    }
    return { kind: "run", run };
  }
}

/** A fonte de quando a API nao abriu o `agents.db`: nao conhece nada, e todo id cai no armazenamento antigo. */
export const NO_AGENTS_SOURCE: RequestSource = {
  getConversation: async () => undefined,
  getRun: async () => undefined,
  turnsOf: async () => [],
  lastTurnOf: async () => undefined,
  listConversations: async () => [],
  listStandaloneRuns: async () => [],
  readUpdates: async () => [],
  getAgent: async () => undefined,
};
