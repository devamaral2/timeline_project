"use client";

import { createStorageStore } from "@/lib/storage-store";

/**
 * A conversa aberta no assistente: as execuções que são os turnos dela, em ordem. Cada turno é uma execução do agente;
 * o histórico de tudo que já rodou é a lista de execuções, e esta é só a conversa que a pessoa está tendo agora. Ela
 * mora neste navegador até o backend ter `conversation_id` nas execuções (pendente em `docs/runbook/agent-runs.md`),
 * quando a conversa passa a ser a que o servidor devolve.
 */
export interface Thread {
  turns: string[];
}

const EMPTY: Thread = { turns: [] };
const MAX_TURNS = 40;

const store = createStorageStore<Thread>("braid.assistant-thread.v1", EMPTY, (raw) => {
  const turns = (raw as { turns?: unknown } | null)?.turns;
  return Array.isArray(turns) ? { turns: turns.filter((turn): turn is string => typeof turn === "string").slice(-MAX_TURNS) } : EMPTY;
});

export const useThread = store.use;
export const readThread = store.read;
export const resetThread = store.reset;

/** Começa uma conversa nova, vazia ou continuando de uma execução. */
export function startThread(turns: readonly string[] = []): void {
  store.write({ turns: [...turns] });
}

/** Acrescenta o turno que acabou de abrir. */
export function appendTurn(runId: string): void {
  const current = store.read();
  if (current.turns.includes(runId)) return;
  store.write({ turns: [...current.turns, runId].slice(-MAX_TURNS) });
}

/** O turno que o servidor não conhece mais (ou que não abriu) sai da conversa. */
export function dropTurn(runId: string): void {
  const current = store.read();
  if (current.turns.includes(runId)) store.write({ turns: current.turns.filter((turn) => turn !== runId) });
}
