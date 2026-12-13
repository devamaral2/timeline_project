"use client";

import type { AgentRunDto, TaskSituation } from "@repo/contracts";
import { useCallback, useRef, useSyncExternalStore } from "react";
import { setAgentRunSituation } from "@/lib/api/agent-runs";
import { createStorageStore } from "@/lib/storage-store";
import { runMeta } from "./run-extras";
import { runKindMeta } from "./run-kinds";

/**
 * A situação de revisão de uma execução que terminou (Para revisar, Guardada, Revisada). O backend a guarda em `meta.situation`
 * (`PUT /api/agent-runs/{runId}/situation`, `setAgentRunSituation` em `lib/api/agent-runs.ts`) e é ele quem vale. Quem muda a
 * escolha aqui a vê na hora (uma escolha em memória, a "otimista") e a grava no servidor; se o servidor recusa, ela volta ao
 * que era. Entregue ao servidor e relida a lista, a escolha em memória sai de cena e vale o que a lista trouxe.
 * O que este navegador guardava antes da rota existir (`localStorage`) só vale para a execução que o servidor não decidiu;
 * nada novo é gravado lá.
 */
const SITUATIONS: readonly TaskSituation[] = ["to_review", "bookmarked", "reviewed"];

/**
 * As três opções do seletor do detalhe da execução (a linguagem antiga da rota `PUT /api/agent-runs/{id}/situation`), na ordem
 * em que aparecem, e o nome de cada uma. Para revisar espera revisão na thread, Reservadas a reserva e Revisadas a deixa sem
 * situação (a Finalizada também se lê como Revisadas: a escolha que já está não grava nada).
 */
export const RUN_SITUATION_OPTIONS: readonly TaskSituation[] = SITUATIONS;
export const RUN_SITUATION_NAMES: Record<TaskSituation, string> = {
  to_review: "Para revisar",
  bookmarked: "Reservadas",
  reviewed: "Revisadas",
};

type Stored = Record<string, TaskSituation>;
const EMPTY: Stored = {};

const store = createStorageStore<Stored>("braid.agent-run-situations.v1", EMPTY, (raw) => {
  if (!raw || typeof raw !== "object") return EMPTY;
  return Object.fromEntries(Object.entries(raw).filter((pair): pair is [string, TaskSituation] => SITUATIONS.includes(pair[1] as TaskSituation)));
});

/** A escolha ainda não conferida com a lista: `token` distingue uma escolha da seguinte na mesma execução. */
interface Choice {
  value: TaskSituation;
  token: number;
}
type Choices = Readonly<Record<string, Choice>>;

const NO_CHOICES: Choices = {};
let choices: Choices = NO_CHOICES;
let lastToken = 0;
const listeners = new Set<() => void>();

function setChoices(next: Choices): void {
  choices = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const readChoices = () => choices;
const serverChoices = () => NO_CHOICES;

function without(from: Choices, runId: string): Choices {
  const { [runId]: _dropped, ...rest } = from;
  return rest;
}

/** Esquece as escolhas, as em memória e as do navegador (só os testes). */
export function resetRunSituations(): void {
  store.reset();
  setChoices(NO_CHOICES);
}

/** A execução tem situação: só as que terminaram, e não os registros automáticos. */
export function hasSituation(run: Pick<AgentRunDto, "kind" | "status">): boolean {
  return run.status !== "queued" && run.status !== "running" && runKindMeta(run.kind).reviewable;
}

/** A situação de uma execução: a escolha em memória, senão a do servidor, senão a guardada no navegador; `null` quando ela não tem (aberta ou registro automático). */
export function situationOf(run: AgentRunDto, stored: Stored, chosen: Choices = NO_CHOICES): TaskSituation | null {
  if (!hasSituation(run)) return null;
  const mine = chosen[run.id];
  if (mine) return mine.value;
  const fromApi = runMeta(run).situation;
  if (SITUATIONS.includes(fromApi as TaskSituation)) return fromApi as TaskSituation;
  return stored[run.id] ?? "to_review";
}

export interface RunSituations {
  situationOf: (run: AgentRunDto) => TaskSituation | null;
  /** Grava a escolha: vale na hora e volta ao que era se o servidor recusa. Devolve se o servidor a aceitou. */
  set: (runId: string, situation: TaskSituation) => Promise<boolean>;
}

/**
 * As situações de revisão para uma tela. `reload` é a releitura da lista (ou do detalhe) da própria tela: depois que o
 * servidor aceita a escolha ela é chamada, e só quando termina a escolha em memória sai de cena, para que uma resposta
 * velha em voo não a desfaça. Sem `reload`, ou se ele falha, a escolha que o servidor confirmou continua valendo.
 */
export function useRunSituations(reload?: () => Promise<unknown> | void): RunSituations {
  const stored = store.use();
  const chosen = useSyncExternalStore(subscribe, readChoices, serverChoices);
  const reloadRef = useRef(reload);
  reloadRef.current = reload;

  const set = useCallback(async (runId: string, situation: TaskSituation): Promise<boolean> => {
    lastToken += 1;
    const token = lastToken;
    const owns = () => choices[runId]?.token === token;
    setChoices({ ...choices, [runId]: { value: situation, token } });
    try {
      await setAgentRunSituation(runId, situation);
    } catch {
      if (owns()) setChoices(without(choices, runId));
      return false;
    }
    const reread = reloadRef.current;
    if (reread) {
      try {
        await reread();
      } catch {
        return true;
      }
      if (owns()) setChoices(without(choices, runId));
    }
    return true;
  }, []);

  return { situationOf: useCallback((run: AgentRunDto) => situationOf(run, stored, chosen), [stored, chosen]), set };
}
