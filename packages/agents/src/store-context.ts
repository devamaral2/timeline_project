import type { SqliteDatabase } from "@repo/sqlite";
import { monotonicFactory } from "ulid";

export interface StoreOptions {
  /** O relogio do lease: os testes o controlam. */
  now?: () => Date;
  /** Quanto o job espera para ser tentado de novo depois de uma falha (a tentativa que falhou, 1 = a primeira). */
  retryDelayMs?: (attempt: number) => number;
  /** Quanto dura o lease de um claim e de cada heartbeat. */
  leaseMs?: number;
  /** De quanto em quanto tempo o worker olha o pedido de cancelamento dos jobs que roda (ms); 0 desliga. */
  cancelPollMs?: number;
  /**
   * O projeto padrao da pessoa (ADR 0045): toda thread nova tem um projeto, e o que nao veio com um recebe este. O `agents.db`
   * nao enxerga o `app.db`, entao quem o abre injeta a resolucao (a API e o worker, sobre o dominio). Sem ela, a thread sem
   * projeto fica com o nulo que o teste do store aceita.
   */
  defaultProject?: (userId: string) => Promise<string>;
  /** Os tetos do log por fluxo; o que faltar fica com o padrao (1 MiB por fluxo, 8 MiB por execucao). */
  logCaps?: Partial<LogCaps>;
  /** O aviso ao terminal do processo que abriu o banco (a vaga gratis devolvida sem classificacao). Padrao: `console.warn`. */
  warn?: (message: string) => void;
}

/** Os tetos do log por fluxo (bytes de texto guardado): o meio sai, o comeco e o fim ficam. */
export interface LogCaps {
  /** O que um fluxo guarda, no maximo. */
  streamBytes: number;
  /** O que a execucao guarda somando os fluxos. */
  runBytes: number;
  /** O comeco que nunca sai: os primeiros pedacos ate esta soma (sempre o primeiro). */
  headBytes: number;
  /** O que cada fluxo guarda ao menos, mesmo com a execucao no teto. */
  floorBytes: number;
}

export const DEFAULT_LOG_CAPS: LogCaps = {
  streamBytes: 1024 * 1024,
  runBytes: 8 * 1024 * 1024,
  headBytes: 64 * 1024,
  floorBytes: 128 * 1024,
};

export interface StoreContext {
  readonly database: SqliteDatabase;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly retryDelayMs: (attempt: number) => number;
  readonly leaseMs: number;
  readonly cancelPollMs: number;
  readonly logCaps: LogCaps;
  readonly defaultProject: ((userId: string) => Promise<string>) | undefined;
  readonly warn: (message: string) => void;
}

export const DEFAULT_LEASE_MS = 60_000;
/** A latencia do cancelar entre processos: o worker olha o pedido a cada 2 s, qualquer que seja o lease. */
export const DEFAULT_CANCEL_POLL_MS = 2_000;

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
    cancelPollMs: options.cancelPollMs ?? DEFAULT_CANCEL_POLL_MS,
    logCaps: { ...DEFAULT_LOG_CAPS, ...options.logCaps },
    defaultProject: options.defaultProject,
    warn: options.warn ?? ((message) => console.warn(message)),
  };
}
