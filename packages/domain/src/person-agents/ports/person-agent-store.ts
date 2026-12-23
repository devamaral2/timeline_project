import type { StoredPersonAgent } from "../types/person-agent";

export interface PersonAgentWrite<T> {
  save?: readonly StoredPersonAgent[];
  /** O id a apagar de vez. */
  delete?: string;
  result: T;
}

/** Os agentes de cada pessoa no `app.db`. As regras sao do dominio; o store so le e grava. */
export interface PersonAgentStore {
  /** As linhas da pessoa, as removidas tambem. */
  list(userId: string): Promise<StoredPersonAgent[]>;
  /** `decide` ve as linhas da pessoa e diz o que gravar, numa transacao so: se ele lanca, nada muda. */
  write<T>(userId: string, decide: (rows: readonly StoredPersonAgent[]) => PersonAgentWrite<T>): Promise<T>;
}
