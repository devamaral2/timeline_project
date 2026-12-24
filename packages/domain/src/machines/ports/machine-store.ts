import type { MachineReport } from "@repo/contracts";

/** Uma maquina como o banco a guarda: o relato e o ultimo sinal. */
export interface StoredMachine extends MachineReport {
  id: string;
  lastSeenAt: Date;
}

/** As maquinas de cada pessoa no `app.db`. As regras sao do dominio; o store so le e grava. */
export interface MachineStore {
  /** As da pessoa, a que deu sinal por ultimo primeiro. */
  list(userId: string): Promise<StoredMachine[]>;
  /**
   * Grava o relato: a mesma maquina so se atualiza (nao duplica); uma nova so entra se a pessoa tem menos de `max`.
   * `false` quando o limite recusou. Conta e grava na mesma transacao.
   */
  save(userId: string, machine: StoredMachine, max: number, now: Date): Promise<boolean>;
  /** Apaga a maquina da pessoa; `false` quando ela nao tem essa. */
  remove(userId: string, id: string): Promise<boolean>;
}
