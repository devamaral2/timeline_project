"use client";

import type { AgentRunDto, TaskSituation } from "@repo/contracts";
import { useCallback } from "react";
import { createStorageStore } from "@/lib/storage-store";
import { runMeta } from "./run-extras";
import { runKindMeta } from "./run-kinds";

/**
 * A situação de revisão de uma execução que terminou (Para revisar, Guardada, Revisada). O backend a guarda em
 * `meta.situation` (`PUT /api/agent-runs/{runId}/situation`, `setAgentRunSituation` em `lib/api/agent-runs.ts`); a tela ainda
 * não chama essa rota: a escolha mora neste navegador, e um valor que a API mandar em `meta.situation` vale mais que o
 * guardado aqui.
 */
const SITUATIONS: readonly TaskSituation[] = ["to_review", "bookmarked", "reviewed"];

type Stored = Record<string, TaskSituation>;
const EMPTY: Stored = {};

const store = createStorageStore<Stored>("braid.agent-run-situations.v1", EMPTY, (raw) => {
  if (!raw || typeof raw !== "object") return EMPTY;
  return Object.fromEntries(Object.entries(raw).filter((pair): pair is [string, TaskSituation] => SITUATIONS.includes(pair[1] as TaskSituation)));
});

/** Esquece as escolhas (só os testes). */
export const resetRunSituations = store.reset;

/** A execução tem situação: só as que terminaram, e não os registros automáticos. */
export function hasSituation(run: Pick<AgentRunDto, "kind" | "status">): boolean {
  return run.status !== "queued" && run.status !== "running" && runKindMeta(run.kind).reviewable;
}

/** A situação de uma execução dada a tabela guardada; `null` quando ela não tem (aberta ou registro automático). */
export function situationOf(run: AgentRunDto, stored: Stored): TaskSituation | null {
  if (!hasSituation(run)) return null;
  const fromApi = runMeta(run).situation;
  if (SITUATIONS.includes(fromApi as TaskSituation)) return fromApi as TaskSituation;
  return stored[run.id] ?? "to_review";
}

export interface RunSituations {
  situationOf: (run: AgentRunDto) => TaskSituation | null;
  set: (runId: string, situation: TaskSituation) => void;
}

export function useRunSituations(): RunSituations {
  const stored = store.use();
  const set = useCallback((runId: string, situation: TaskSituation) => store.write({ ...store.read(), [runId]: situation }), []);
  return { situationOf: useCallback((run: AgentRunDto) => situationOf(run, stored), [stored]), set };
}
