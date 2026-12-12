import type { AgentRunDetailDto, AgentRunDto, AgentRunUpdateDto, CreateAgentRunInput } from "@repo/contracts";
import {
  agentRunDetailSchema,
  agentRunSchema,
  agentRunUpdatesPageSchema,
  cancelAgentRunResultSchema,
  createAgentRunInputSchema,
} from "@repo/contracts/schemas";
import { z } from "zod";
import type { AgentRunExtras } from "@/lib/agent-runs/run-extras";
import type { FakeArea, FakeRequest, FakeResult, FakeStore } from ".";
import { artifactsCreatedByRun } from "./artifacts";
import { fakeProjectById } from "./projects";
import { taskCardsCreatedByRun } from "./tasks";

/**
 * Área das execuções de agente: lista, criação, detalhe, cancelamento e as páginas do log. O stream SSE não passa
 * pelo `authedFetch` e fica de fora: os testes do que ele alimenta trocam o `EventSource`.
 *
 * `store.table("agent-runs")` guarda as execuções e `store.table("agent-run-updates")` o log, uma linha por
 * `"<runId>:<seq>"` (o seed usa `runUpdate`). As tarefas e os artefatos que a execução criou são os das tabelas das
 * outras áreas com `createdByRunId` igual ao id dela.
 */

const RUNS = "agent-runs";
const UPDATES = "agent-run-updates";
const EPOCH = "2026-12-11T12:00:00.000Z";
/** O cancelamento de quem roda em outro processo: um terço do lease de 60 s, como na API. */
export const FAKE_CANCEL_LATENCY_MS = 20_000;

/**
 * O que a API de execuções vai acrescentar (`phase`, `conversationId`, `meta`): o esquema do contrato é estrito, então a
 * API falsa aceita estes campos além dele, só para os testes das telas que já os leem.
 */
const extrasShape = {
  phase: z.string().nullable().optional(),
  conversationId: z.string().nullable().optional(),
  meta: z.record(z.string(), z.unknown()).nullable().optional(),
};
const agentRunWireSchema = agentRunSchema.extend(extrasShape);
const agentRunDetailWireSchema = agentRunDetailSchema.extend(extrasShape);

export function agentRunFixture(overrides: Partial<AgentRunDto & AgentRunExtras> & { id: string }): AgentRunDto {
  return {
    kind: "general-agent",
    status: "queued",
    prompt: "organize a semana",
    projectId: null,
    result: null,
    error: null,
    createdAt: EPOCH,
    startedAt: null,
    finishedAt: null,
    ...overrides,
  };
}

type StoredUpdate = AgentRunUpdateDto & { id: string; runId: string };

/** Uma linha do log para o seed: `{ "agent-run-updates": [runUpdate("run-1", 2, "message", {...})] }`. */
export function runUpdate(runId: string, seq: number, type: string, data: unknown): StoredUpdate {
  return { id: `${runId}:${seq}`, runId, seq, type, at: EPOCH, data };
}

const runs = (store: FakeStore) => store.table<AgentRunDto>(RUNS);
const updatesOf = (store: FakeStore, runId: string) =>
  [...store.table<StoredUpdate>(UPDATES).values()].filter((row) => row.runId === runId).sort((a, b) => a.seq - b.seq);
const isFinal = (run: AgentRunDto) => run.status === "succeeded" || run.status === "failed" || run.status === "cancelled";

function list(request: FakeRequest, store: FakeStore): FakeResult {
  const projectId = request.query.get("projectId");
  const limit = Number(request.query.get("limit") ?? 50);
  const found = [...runs(store).values()]
    .filter((run) => (projectId ? run.projectId === projectId : true))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
    .slice(0, limit);
  return { status: 200, body: found };
}

function create(request: FakeRequest, store: FakeStore): FakeResult {
  const input = request.body as CreateAgentRunInput;
  if (input.projectId !== undefined && !fakeProjectById(store, input.projectId)) return { status: 404 };
  const id = store.nextId("run");
  const run = agentRunFixture({ id, prompt: input.prompt, projectId: input.projectId ?? null, createdAt: new Date().toISOString() });
  runs(store).set(id, run);
  store.table<StoredUpdate>(UPDATES).set(`${id}:1`, runUpdate(id, 1, "run.queued", { kind: run.kind }));
  return { status: 201, body: run };
}

function read(request: FakeRequest, store: FakeStore): FakeResult {
  const run = runs(store).get(request.params.runId ?? "");
  if (!run) return { status: 404 };
  const detail: AgentRunDetailDto = {
    ...run,
    project: run.projectId ? (fakeProjectById(store, run.projectId) ?? null) : null,
    tasks: taskCardsCreatedByRun(store, run.id),
    artifacts: artifactsCreatedByRun(store, run.id),
  };
  return { status: 200, body: detail };
}

function cancel(request: FakeRequest, store: FakeStore): FakeResult {
  const run = runs(store).get(request.params.runId ?? "");
  if (!run) return { status: 404 };
  if (isFinal(run)) return { status: 200, body: { outcome: "finished", maxLatencyMs: 0 } };
  if (run.status === "running") return { status: 200, body: { outcome: "requested", maxLatencyMs: FAKE_CANCEL_LATENCY_MS } };
  runs(store).set(run.id, { ...run, status: "cancelled", finishedAt: new Date().toISOString() });
  const next = updatesOf(store, run.id).length + 1;
  store.table<StoredUpdate>(UPDATES).set(`${run.id}:${next}`, runUpdate(run.id, next, "run.finished", { status: "cancelled" }));
  return { status: 200, body: { outcome: "cancelled", maxLatencyMs: 0 } };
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
    { method: "GET", path: "/api/agent-runs", output: z.array(agentRunWireSchema), handle: list },
    { method: "POST", path: "/api/agent-runs", input: createAgentRunInputSchema, output: agentRunWireSchema, idempotent: true, handle: create },
    { method: "GET", path: "/api/agent-runs/:runId", output: agentRunDetailWireSchema, handle: read },
    { method: "POST", path: "/api/agent-runs/:runId/cancel", output: cancelAgentRunResultSchema, handle: cancel },
    { method: "GET", path: "/api/agent-runs/:runId/updates", output: agentRunUpdatesPageSchema, handle: page },
  ],
};
