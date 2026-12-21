import type { UsageReservation } from "@repo/agents/store";
import type { AgentRunKind, AgentRunPayload } from "@repo/contracts/agent-runs";
import { HttpError } from "../../common/http-errors";
import type { AgentRunRecord } from "./agent-runtime-client";

/** Os tipos de execucao avulsa que a API abre por pedido do usuario (a execucao de um pedido que nao e uma conversa). */
export type StandaloneRunKind = Extract<AgentRunKind, "entity-edit" | "voice" | "agent-file-edit">;

/** Uma execucao avulsa a enfileirar: o dono, o tipo e o `payload` que o worker le (conferido contra o contrato do tipo). */
export interface StandaloneRunRequest<K extends StandaloneRunKind = StandaloneRunKind> {
  userId: string;
  kind: K;
  payload: AgentRunPayload<K>;
  /** O projeto da execucao; ausente, ela fica no pessoal. */
  projectId?: string;
  /**
   * A identidade da execucao (o `clientMessageId` do cliente, o id do artefato): uma por usuario, tipo e chave; enfileirar de
   * novo devolve a que ja existe. Sem ela, cada chamada e uma execucao nova.
   */
  dedupeKey?: string;
  /** O registro de uso do pedido (ver `CreateAgentRunRequest.usage`). */
  usage?: UsageReservation;
}

export interface StandaloneRun {
  run: AgentRunRecord;
  /** Falso: a chave de deduplicacao ja tinha uma execucao, e e ela que volta. */
  created: boolean;
}

/**
 * A parte do runtime dos agentes que abre as execucoes avulsas dos pedidos (S21, spec #346): a edicao por IA, a fala, a edicao
 * de um arquivo de skill ou agente (a geracao dos nutrientes e aberta pelo dominio depois do commit do alimento, S14b). Ao lado de `AgentRuntimeClient`, e o mesmo
 * `AgentsStoreRuntimeClient` implementa os dois. Uma execucao avulsa nao tem conversa, entao nao ha turno aberto a esperar: duas
 * rodam juntas.
 */
export interface StandaloneRunClient {
  enqueueStandaloneRun<K extends StandaloneRunKind>(request: StandaloneRunRequest<K>): Promise<StandaloneRun>;
}

/** O que a API usa quando nao abriu o `agents.db`: as rotas existem e respondem 503. */
export const noStandaloneRunClient: StandaloneRunClient = {
  enqueueStandaloneRun: async () => {
    throw new HttpError(503, "The agent runtime is not configured on this server");
  },
};
