import type { SqliteDatabase } from "@repo/sqlite";
import { monotonicFactory } from "ulid";

export interface StoreOptions {
  /** O relogio do lease: os testes o controlam. */
  now?: () => Date;
  /** Quanto o job espera para ser tentado de novo depois de uma falha (a tentativa que falhou, 1 = a primeira). */
  retryDelayMs?: (attempt: number) => number;
  /** Quanto dura o lease de um claim e de cada heartbeat. */
  leaseMs?: number;
}

export interface StoreContext {
  readonly database: SqliteDatabase;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly retryDelayMs: (attempt: number) => number;
  readonly leaseMs: number;
}

export const DEFAULT_LEASE_MS = 60_000;

export function defaultRetryDelayMs(attempt: number): number {
  return Math.min(60_000, 1000 * 2 ** Math.min(attempt, 6));
}

export function createStoreContext(database: SqliteDatabase, options: StoreOptions = {}): StoreContext {
  // Monotonico: ids criados no mesmo milissegundo ordenam na ordem de criacao (a fila usa isso).
  return {
    database,
    now: options.now ?? (() => new Date()),
    newId: monotonicFactory(),
    retryDelayMs: options.retryDelayMs ?? defaultRetryDelayMs,
    leaseMs: options.leaseMs ?? DEFAULT_LEASE_MS,
  };
}
