import { isOpenAgentRun } from "@repo/contracts";
import type { LocalResponderDto, ThreadKind, ThreadScheduleDetailDto, ThreadSituation } from "@repo/contracts";
import type { AgentRunDetailDto, AgentRunDto, AgentRunUpdateDto, CreateAgentRunInput, TaskSituation } from "@repo/contracts";
import {
  agentRunDetailSchema,
  agentRunSchema,
  agentRunUpdatesPageSchema,
  cancelAgentRunResultSchema,
  createAgentRunInputSchema,
  setTaskSituationInputSchema,
} from "@repo/contracts/schemas";
import { z } from "zod";
import type { FakeArea, FakeRequest, FakeResult, FakeStore } from ".";
import { artifactsCreatedByRun } from "./artifacts";
import { fakeProjectById } from "./projects";
import { taskCardsCreatedByRun } from "./tasks";

/**
 * Área das execuções de agente: lista, criação (solta ou como turno de uma conversa), detalhe, cancelamento, a situação e as
 * páginas do log. O stream SSE não passa
 * pelo `authedFetch` e fica de fora: os testes do que ele alimenta trocam o `EventSource`.
 *
 * `store.table("agent-runs")` guarda as execuções e `store.table("agent-run-updates")` o log, uma linha por
 * `"<runId>:<seq>"` (o seed usa `runUpdate`). `store.table("agent-conversations")` guarda as conversas (`{ id, projectId, kind }`):
 * a API de verdade ainda não tem rota que as crie, então os testes as semeiam. As tarefas e os artefatos que a execução criou são os das tabelas das
 * outras áreas com `createdByRunId` igual ao id dela.
 */

const RUNS = "agent-runs";
const UPDATES = "agent-run-updates";
const EPOCH = "2026-12-11T12:00:00.000Z";
/** O cancelamento de quem roda em outro processo: a consulta de cancelamento do worker, 2 s por padrão, como na API. */
export const FAKE_CANCEL_LATENCY_MS = 2_000;

/** A thread da execucao semeada: uma propria, de mesmo id, a menos que o teste a ponha numa existente. */
export function agentRunFixture(overrides: Partial<AgentRunDto> & { id: string }): AgentRunDto {
  return {
    threadId: `thread-${overrides.id}`,
    kind: "general-agent",
    status: "queued",
    prompt: "organize a semana",
    projectId: null,
    result: null,
    error: null,
    createdAt: EPOCH,
    startedAt: null,
    finishedAt: null,
    phase: null,
    conversationId: null,
    meta: {},
    ...overrides,
  };
}

type StoredUpdate = AgentRunUpdateDto & { id: string; runId: string };

/** Uma linha do log para o seed: `{ "agent-run-updates": [runUpdate("run-1", 2, "message", {...})] }`. */
export function runUpdate(runId: string, seq: number, type: string, data: unknown): StoredUpdate {
  return { id: `${runId}:${seq}`, runId, seq, type, at: EPOCH, data };
}

export const runs = (store: FakeStore) => store.table<AgentRunDto>(RUNS);
const updatesOf = (store: FakeStore, runId: string) =>
  [...store.table<StoredUpdate>(UPDATES).values()].filter((row) => row.runId === runId).sort((a, b) => a.seq - b.seq);
const isFinal = (run: AgentRunDto) => !isOpenAgentRun(run.status);

/** Uma conversa semeada: o que a API de verdade confere para aceitar um turno. */
interface StoredConversation {
  id: string;
  projectId: string | null;
  kind: "chat" | "local";
}
const CONVERSATIONS = "agent-conversations";

/** A decisao da pessoa sobre a thread, quando o teste a semeou ou a rota a gravou (`agent-threads`, ver `threads.ts`). */
export const THREADS = "agent-threads";
/** O que a thread guarda alem das execucoes dela: o que o teste semeia (a rotina sem disparo, o titulo, o projeto) e a decisao. */
export interface StoredThreadSituation {
  id: string;
  kind?: ThreadKind;
  title?: string | null;
  projectId?: string;
  /** Na conversa local, o programa do computador que respondeu. */
  local?: LocalResponderDto;
  /** Sem ele, Aguardando revisao (toda thread nasce nela). */
  situation?: ThreadSituation;
  /**
   * O agendamento que ainda vale. Sem ele, a rotina (`kind: "routine"`) tem o recorrente de sempre; `null` e a rotina cancelada ou a
   * de uma vez que ja acabou (thread comum), e um objeto e o que o teste semeou (uma agendada de uma vez, `mode: "once"`).
   */
  schedule?: ThreadScheduleDetailDto | null;
}
const threadSituationOf = (store: FakeStore, threadId: string): ThreadSituation =>
  store.table<StoredThreadSituation>(THREADS).get(threadId)?.situation ?? "awaiting_review";

/** O agendamento recorrente que a rotina semeada sem `schedule` tem. */
export const FAKE_ROUTINE_RULE: ThreadScheduleDetailDto["rule"] = {
  mode: "repeat", date: "2026-12-01", time: "09:00", frequency: "daily", interval: 1, weekdays: 0, monthDay: 1, expression: "", timeZone: "America/Sao_Paulo",
};

/** O agendamento que vale na thread: o semeado, o da rotina sem ele, ou nenhum (a thread comum e a rotina cancelada). */
export function threadScheduleOf(stored: StoredThreadSituation | undefined): ThreadScheduleDetailDto | null {
  if (stored?.schedule !== undefined) return stored.schedule;
  if (stored?.kind !== "routine") return null;
  return { mode: "repeat", nextRunAt: null, awaitingActivation: false, rule: FAKE_ROUTINE_RULE, description: "", agentName: stored.title ?? "Rotina" };
}

/** A execucao que terminou leva `meta.situation`, derivada da thread na escolha antiga, como a API faz para os clientes que a leem. */
export function withSituation(store: FakeStore, run: AgentRunDto): AgentRunDto {
  if (!isFinal(run)) return run;
  const situation = threadSituationOf(store, run.threadId);
  const old: TaskSituation = situation === "awaiting_review" ? "to_review" : situation === "reserved" ? "bookmarked" : "reviewed";
  return { ...run, meta: { ...run.meta, situation: old } };
}

function list(request: FakeRequest, store: FakeStore): FakeResult {
  const projectId = request.query.get("projectId");
  const limit = Number(request.query.get("limit") ?? 50);
  const found = [...runs(store).values()]
    .filter((run) => (projectId ? run.projectId === projectId : true))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
    .slice(0, limit)
    .map((run) => withSituation(store, run));
  return { status: 200, body: found };
}

function create(request: FakeRequest, store: FakeStore): FakeResult {
  const input = request.body as CreateAgentRunInput;
  let projectId = input.projectId ?? null;
  if (input.conversationId !== undefined) {
    // Como a API: a conversa que não existe, a local e (aqui, só há a do usuário) a de outro respondem 404, e o turno herda o projeto dela.
    const conversation = store.table<StoredConversation>(CONVERSATIONS).get(input.conversationId);
    if (conversation?.kind !== "chat") return { status: 404 };
    if (input.projectId !== undefined && input.projectId !== conversation.projectId) return { status: 400 };
    projectId = conversation.projectId;
  } else if (input.projectId !== undefined && !fakeProjectById(store, input.projectId)) return { status: 404 };
  const id = store.nextId("run");
  // A thread: a que o pedido nomeou, a conversa do turno ou uma propria, de mesmo id da execucao.
  const threadId = input.threadId ?? input.conversationId ?? id;
  const run = agentRunFixture({ id, threadId, prompt: input.prompt, projectId, conversationId: input.conversationId ?? null, createdAt: new Date().toISOString() });
  runs(store).set(id, run);
  store.table<StoredUpdate>(UPDATES).set(`${id}:1`, runUpdate(id, 1, "run.queued", { kind: run.kind }));
  return { status: 201, body: run };
}

function read(request: FakeRequest, store: FakeStore): FakeResult {
  const run = runs(store).get(request.params.runId ?? "");
  if (!run) return { status: 404 };
  const detail: AgentRunDetailDto = {
    ...withSituation(store, run),
    project: run.projectId ? (fakeProjectById(store, run.projectId) ?? null) : null,
    tasks: taskCardsCreatedByRun(store, run.id),
    artifacts: artifactsCreatedByRun(store, run.id),
  };
  return { status: 200, body: detail };
}

function cancel(request: FakeRequest, store: FakeStore): FakeResult {
  const run = runs(store).get(request.params.runId ?? "");
  if (!run) return { status: 404 };
  // Aguardando resposta nao e fila nem rodando: nenhum worker a conduz, entao a API recusa (409), como a de verdade.
  if (run.status === "awaiting_user") return { status: 409 };
  if (isFinal(run)) return { status: 200, body: { outcome: "finished", maxLatencyMs: 0 } };
  if (run.status === "running") return { status: 200, body: { outcome: "requested", maxLatencyMs: FAKE_CANCEL_LATENCY_MS } };
  runs(store).set(run.id, { ...run, status: "cancelled", finishedAt: new Date().toISOString() });
  const next = updatesOf(store, run.id).length + 1;
  store.table<StoredUpdate>(UPDATES).set(`${run.id}:${next}`, runUpdate(run.id, next, "run.finished", { status: "cancelled" }));
  return { status: 200, body: { outcome: "cancelled", maxLatencyMs: 0 } };
}

function setSituation(request: FakeRequest, store: FakeStore): FakeResult {
  const run = runs(store).get(request.params.runId ?? "");
  if (!run) return { status: 404 };
  if (!isFinal(run)) return { status: 409 };
  const { situation } = request.body as { situation: TaskSituation };
  const stored = store.table<StoredThreadSituation>(THREADS).get(run.threadId);
  // A thread de uma tarefa agendada em pe nao muda de situacao, como na API.
  if (threadScheduleOf(stored)) return { status: 409 };
  // A escolha antiga vira a situacao da thread (Revisada finaliza, Guardada reserva, Para revisar aguarda revisao), como na API.
  const thread: ThreadSituation = situation === "to_review" ? "awaiting_review" : situation === "bookmarked" ? "reserved" : "finished";
  store.table<StoredThreadSituation>(THREADS).set(run.threadId, { ...stored, id: run.threadId, situation: thread });
  return { status: 200, body: withSituation(store, run) };
}

function page(request: FakeRequest, store: FakeStore): FakeResult {
  const run = runs(store).get(request.params.runId ?? "");
  if (!run) return { status: 404 };
  const after = Number(request.query.get("after") ?? 0);
  const limit = Number(request.query.get("limit") ?? 200);
  const rows = updatesOf(store, run.id).filter((row) => row.seq > after);
  const items = rows.slice(0, limit).map(({ seq, type, at, data }) => ({ seq, type, at, data }));
  const drained = items.length === rows.length;
  return { status: 200, body: { items, cursor: items.at(-1)?.seq ?? after, finished: isFinal(run) && drained } };
}

export const agentRunsArea: FakeArea = {
  name: "execuções de agente",
  routes: [
    { method: "GET", path: "/api/agent-runs", output: z.array(agentRunSchema), handle: list },
    { method: "POST", path: "/api/agent-runs", input: createAgentRunInputSchema, output: agentRunSchema, idempotent: true, handle: create },
    { method: "GET", path: "/api/agent-runs/:runId", output: agentRunDetailSchema, handle: read },
    { method: "POST", path: "/api/agent-runs/:runId/cancel", output: cancelAgentRunResultSchema, handle: cancel },
    { method: "PUT", path: "/api/agent-runs/:runId/situation", input: setTaskSituationInputSchema, output: agentRunSchema, handle: setSituation },
    { method: "GET", path: "/api/agent-runs/:runId/updates", output: agentRunUpdatesPageSchema, handle: page },
  ],
};
