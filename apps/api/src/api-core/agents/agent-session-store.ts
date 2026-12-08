/**
 * Onde a sessao do pi mora (spec #321, ADR 0038): em entradas `session` da tarefa dona da conversa, uma por entrada do
 * pi, so acrescentadas e nunca alteradas. O executor grava cada entrada quando o pi a finaliza e reconstroi a sessao
 * em memoria na carga. Uma entrada e o JSON do pi; o primeiro registro de uma sessao e o cabecalho dela.
 */
export type SessionEntryData = Record<string, unknown>;

export interface AgentSessionStore {
  /** As entradas `session` da tarefa, na ordem em que foram gravadas. */
  load(taskId: string): Promise<SessionEntryData[]>;
  append(taskId: string, entry: SessionEntryData): Promise<void>;
}

/** O que os testes usam no lugar do banco; guarda em memoria, por tarefa. */
export class InMemoryAgentSessionStore implements AgentSessionStore {
  readonly entries = new Map<string, SessionEntryData[]>();

  async load(taskId: string): Promise<SessionEntryData[]> {
    return structuredClone(this.entries.get(taskId) ?? []);
  }

  async append(taskId: string, entry: SessionEntryData): Promise<void> {
    this.entries.set(taskId, [...(this.entries.get(taskId) ?? []), structuredClone(entry)]);
  }
}
