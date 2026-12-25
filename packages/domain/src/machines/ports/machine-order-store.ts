/** Uma ordem ao app do computador como o banco a guarda (ADR 0093). */
export interface StoredOrder {
  seq: number;
  machineId: string;
  kind: "turn" | "stop";
  turnId: string;
  sessionId: string;
  conversationId: string;
  modelId: string | null;
  projectId: string | null;
  /** So enquanto a ordem espera (`pending`): depois ela ja esta na conversa e a linha a esquece. */
  message: string | null;
  resume: boolean;
  requestHash: string | null;
  state: "pending" | "accepted" | "cancelled" | "expired";
  createdAt: Date;
}

/** A ordem de turno que entra: o que o envio disse, ja sem segredos (a mesma mensagem que a conversa guarda). */
export interface NewTurnOrder {
  machineId: string;
  turnId: string;
  sessionId: string;
  conversationId: string;
  modelId: string;
  projectId: string;
  message: string;
  resume: boolean;
  requestHash: string;
}

export type EnqueueOutcome = { found: false } | { found: true; created: boolean; order: StoredOrder };

/** O que o "aceitar" achou: o app pode rodar (`accepted`) ou nao, e se a ordem mudou de estado agora (`changed`), quem fecha o turno e a API. */
export type AcceptOutcome =
  | { kind: "accepted" }
  | { kind: "refused"; reason: "expired" | "cancelled" | "unknown"; order?: StoredOrder; changed: boolean };

/** O que parar um turno fez: a ordem ainda esperava e foi cancelada, ja estava aceita e a ordem de parar foi gravada, ou nao ha o que parar. */
export type StopOutcome =
  | { kind: "cancelled_before_start"; order: StoredOrder }
  | { kind: "stop_queued"; order: StoredOrder }
  | { kind: "none" };

/** As ordens ao computador de cada pessoa no `app.db`. As regras sao do dominio e da API; o store so le e grava, em transacao. */
export interface MachineOrderStore {
  /**
   * Grava a ordem do turno. O mesmo `turnId` da pessoa devolve a linha que ja existe (`created: false`), nunca outra. `found: false`
   * quando a pessoa nao tem o computador. Tira as linhas anteriores a `purgeBefore`.
   */
  enqueueTurn(userId: string, order: NewTurnOrder, now: Date, purgeBefore: Date): Promise<EnqueueOutcome>;
  /** A ordem de turno que a pessoa fez com este id, qualquer que seja o estado. */
  findTurn(userId: string, turnId: string): Promise<StoredOrder | null>;
  /** A ordem de turno mais recente de uma conversa (a que decide qual computador a continua e se ha turno aberto). */
  latestTurnOf(userId: string, conversationId: string): Promise<StoredOrder | null>;
  /** As ordens do computador que esperam e ainda valem (feitas a partir de `validFrom`), da mais antiga a mais nova. */
  pending(userId: string, machineId: string, validFrom: Date): Promise<StoredOrder[]>;
  /** As ordens de turno que esperavam e venceram: passam a `expired` e voltam, para a API fechar o turno de cada uma. */
  expire(userId: string, machineId: string, validFrom: Date, now: Date): Promise<StoredOrder[]>;
  /** O "sim": `pending` e valida passa a `accepted` de uma vez so; repetir do mesmo computador repete o "sim". */
  accept(userId: string, machineId: string, seq: number, validFrom: Date, now: Date): Promise<AcceptOutcome>;
  /** Para o turno que a pessoa fez de longe: cancela a ordem que ainda espera ou grava a ordem de parar da que foi aceita. */
  stop(userId: string, turnId: string, now: Date): Promise<StopOutcome>;
}
