import type { AgentRunDto, SetThreadSituationInput, ThreadDetailDto, ThreadDto, ThreadKind, ThreadSituation } from "@repo/contracts";
import { setThreadSituationInputSchema, threadDetailSchema, threadPageSchema } from "@repo/contracts/schemas";
import type { FakeArea, FakeRequest, FakeResult, FakeStore } from ".";
import { runs, THREADS, type StoredThreadSituation, threadScheduleOf, withSituation } from "./agent-runs";

/**
 * Area das threads (ADR 0045): a lista, o detalhe e a decisao. A thread nao tem tabela propria no fake: ela e o grupo das
 * execucoes de `agent-runs` com o mesmo `threadId`. `store.table("agent-threads")` guarda o que a execucao nao diz (o tipo, o
 * titulo, o projeto, a situacao, o agendamento e a rotina que ainda nao disparou), semeado ou gravado por `PUT .../situation`.
 * Regras da API: toda thread tem situacao (nasce em Aguardando revisao), a de uma tarefa agendada em pe (com agendamento) recusa a
 * troca (409) e nao aceita `null`.
 */

/** O projeto padrao da pessoa, quando nada nomeou outro. */
export const FAKE_DEFAULT_PROJECT = "project-default";

/** Uma thread semeada: o que as execucoes dela nao dizem (o tipo, o titulo, o projeto e a decisao). */
export const threadFixture = (thread: StoredThreadSituation): StoredThreadSituation => thread;

const extras = (store: FakeStore) => store.table<StoredThreadSituation>(THREADS);

function allThreads(store: FakeStore): ThreadDetailDto[] {
  const byThread = new Map<string, AgentRunDto[]>();
  for (const run of runs(store).values()) byThread.set(run.threadId, [...(byThread.get(run.threadId) ?? []), run]);
  for (const id of extras(store).keys()) if (!byThread.has(id)) byThread.set(id, []);
  return [...byThread].map(([id, members]) => {
    const ordered = [...members].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    const last = ordered.at(-1);
    const extra = extras(store).get(id);
    const first = ordered[0];
    const kind: ThreadKind = extra?.kind ?? (first?.conversationId ? "chat" : "run");
    const activity = last ? (last.finishedAt ?? last.startedAt ?? last.createdAt) : "2026-12-11T12:00:00.000Z";
    const schedule = threadScheduleOf(extra && { ...extra, kind });
    // A tarefa agendada em pe nasce em Rotinas (recorrente) ou em Reservadas (de uma vez); a comum, em Aguardando revisao.
    const bornIn: ThreadSituation = schedule ? (schedule.mode === "once" ? "reserved" : "routines") : "awaiting_review";
    return {
      id,
      kind,
      ...(extra?.local ? { local: extra.local } : {}),
      title: extra?.title ?? (first ? first.prompt.slice(0, 80) || null : null),
      projectId: extra?.projectId ?? first?.projectId ?? FAKE_DEFAULT_PROJECT,
      situation: extra?.situation ?? bornIn,
      schedule,
      status: last?.status ?? null,
      phase: last?.phase ?? null,
      lastRun: last ? { id: last.id, kind: last.kind, status: last.status, phase: last.phase, createdAt: last.createdAt, finishedAt: last.finishedAt } : null,
      runCount: ordered.length,
      createdAt: first?.createdAt ?? activity,
      updatedAt: activity,
      runs: ordered.map((run) => withSituation(store, run)),
    };
  });
}

/** A lista leva so o modo e o proximo disparo do agendamento; a regra, a instrucao e o agente so o detalhe. */
const summary = ({ runs: _runs, schedule, ...thread }: ThreadDetailDto): ThreadDto => ({ ...thread, schedule: schedule && { mode: schedule.mode, nextRunAt: schedule.nextRunAt, awaitingActivation: schedule.awaitingActivation } });

function list(request: FakeRequest, store: FakeStore): FakeResult {
  const situation = request.query.get("situation");
  const projectId = request.query.get("projectId");
  const limit = Number(request.query.get("limit") ?? 30);
  const found = allThreads(store)
    .filter((thread) => (situation ? thread.situation === situation : true))
    .filter((thread) => (projectId ? thread.projectId === projectId : true))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
  return { status: 200, body: { items: found.slice(0, limit).map(summary), nextCursor: null } };
}

function read(request: FakeRequest, store: FakeStore): FakeResult {
  const thread = allThreads(store).find((item) => item.id === request.params.threadId);
  return thread ? { status: 200, body: thread } : { status: 404 };
}

function setSituation(request: FakeRequest, store: FakeStore): FakeResult {
  const id = request.params.threadId ?? "";
  const thread = allThreads(store).find((item) => item.id === id);
  if (!thread) return { status: 404 };
  // A tarefa agendada em pe nao muda de situacao: a saida e cancelar a rotina (409, como a API).
  if (thread.schedule) return { status: 409 };
  const { situation } = request.body as SetThreadSituationInput;
  extras(store).set(id, { ...extras(store).get(id), id, kind: thread.kind, situation });
  return { status: 200, body: allThreads(store).find((item) => item.id === id) };
}

export const threadsArea: FakeArea = {
  name: "threads",
  routes: [
    { method: "GET", path: "/api/threads", output: threadPageSchema, handle: list },
    { method: "GET", path: "/api/threads/:threadId", output: threadDetailSchema, handle: read },
    { method: "PUT", path: "/api/threads/:threadId/situation", input: setThreadSituationInputSchema, output: threadDetailSchema, handle: setSituation },
  ],
};
