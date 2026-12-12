import { deployRunSnapshotSchema, deployStepLogReadSchema } from "@repo/contracts/schemas";
import type { DeployRunSnapshot, DeploySession, DeployStep, DeployStepLogChunk } from "@repo/contracts";
import type { FakeApi, FakeArea, FakeStore } from ".";

/**
 * Área do detalhe da tarefa de deploy: `GET /api/tasks/:taskId/deploy`, o instantâneo que o pipeline relatou. O teste
 * semeia o instantâneo pelo id da tarefa (`seed.deployRuns`) e o avança entre duas leituras com `advanceDeployRun`,
 * como o pipeline faria. Sem instantâneo para o id, responde 404, como a API faz para a tarefa que não é de deploy.
 */

const RUNS = "deployRuns";
const LOGS = "deployLogs";

interface StoredRun {
  id: string;
  snapshot: DeployRunSnapshot;
}

/** O log guardado de uma etapa: a chave é `<taskId>/<stepId>`; `size` são os bytes do arquivo que a API já tem. */
interface StoredLog {
  id: string;
  chunks: DeployStepLogChunk[];
  size: number;
  cut: boolean;
  removed?: boolean;
}

const logKey = (taskId: string, stepId: string) => `${taskId}/${stepId}`;

/** Uma etapa de deploy com tudo por preencher, validada pelo contrato. */
export function deployStepFixture(overrides: Partial<DeployStep> & { id: string }): DeployStep {
  return deployRunSnapshotSchema.shape.sessions.element.shape.steps.element.parse({
    name: overrides.id, state: "pending", light: false, startedAt: null, finishedAt: null, note: null, logBytes: 0, ...overrides,
  });
}

/** O instantâneo de uma execução em andamento, validado pelo contrato. */
export function deployRunFixture(overrides: Partial<Omit<DeployRunSnapshot, "sessions">> & { sessions?: DeploySession[] } = {}): DeployRunSnapshot {
  return deployRunSnapshotSchema.parse({
    commit: "09a2a336f1c0d5e8b7a6f5e4d3c2b1a098765432", message: "Merge pull request #248", trigger: "timer",
    startedAt: "2026-12-04T13:00:05.000Z", finishedAt: null, status: "running", conclusion: null, sessions: [], ...overrides,
  });
}

/** A linha que `seed.deployRuns` espera: o instantâneo da tarefa de deploy de id `taskId`. */
export function deployRunRow(taskId: string, snapshot: DeployRunSnapshot): StoredRun {
  return { id: taskId, snapshot };
}

/** Troca o instantâneo da tarefa entre duas leituras. O resultado passa pelo esquema do contrato. */
export function advanceDeployRun(api: FakeApi, taskId: string, change: Partial<DeployRunSnapshot>): DeployRunSnapshot {
  const table = runs(api.store);
  const current = table.get(taskId);
  if (!current) throw new Error(`A tarefa de deploy ${taskId} não existe na API falsa.`);
  const next = deployRunSnapshotSchema.parse({ ...current.snapshot, ...change });
  table.set(taskId, { id: taskId, snapshot: next });
  return next;
}

function runs(store: FakeStore) {
  return store.table<StoredRun>(RUNS);
}

function logs(store: FakeStore) {
  return store.table<StoredLog>(LOGS);
}

/**
 * A linha que `seed.deployLogs` espera: o log da etapa, em pedaços de texto que chegaram em sequência (cada um com os
 * bytes que o texto tem). Um número no lugar do texto salta esses bytes, como o teto de tamanho faz ao cortar o meio.
 */
export function deployLogRow(taskId: string, stepId: string, texts: readonly (string | number)[], options: { cut?: boolean; removed?: boolean; receivedAt?: string } = {}): StoredLog {
  const row: StoredLog = { id: logKey(taskId, stepId), chunks: [], size: 0, cut: options.cut ?? false, removed: options.removed ?? false };
  for (const text of texts) {
    if (typeof text === "number") row.size += text;
    else pushChunk(row, text, options.receivedAt);
  }
  return row;
}

function pushChunk(row: StoredLog, text: string, receivedAt = "2026-12-04T13:01:30.000Z"): void {
  const bytes = new TextEncoder().encode(text).length;
  row.chunks.push({ offset: row.size, bytes, text, receivedAt });
  row.size += bytes;
}

/** O pipeline manda mais um pedaço do log da etapa entre duas leituras. */
export function appendDeployLog(api: FakeApi, taskId: string, stepId: string, text: string, receivedAt?: string): void {
  const table = logs(api.store);
  const row = table.get(logKey(taskId, stepId)) ?? { id: logKey(taskId, stepId), chunks: [], size: 0, cut: false };
  pushChunk(row, text, receivedAt);
  table.set(row.id, row);
}

/** Os bytes que a API tem do log da etapa (o que o instantâneo declara em `logBytes` quando o log chegou inteiro). */
export function deployLogSize(api: FakeApi, taskId: string, stepId: string): number {
  return logs(api.store).get(logKey(taskId, stepId))?.size ?? 0;
}

/** As duas rotas de leitura do deploy sob `base` (`/api/tasks/:taskId`, ou `/api/agent-runs/:runId` depois da S23), com o id no parâmetro `param`. */
function deployRoutes(base: string, param: string): FakeArea["routes"] {
  return [
    {
      method: "GET",
      path: `${base}/deploy`,
      output: deployRunSnapshotSchema,
      handle: (request, store) => {
        const found = runs(store).get(request.params[param] ?? "");
        return found ? { status: 200, body: found.snapshot } : { status: 404 };
      },
    },
    {
      method: "GET",
      path: `${base}/deploy/steps/:stepId/log`,
      output: deployStepLogReadSchema,
      handle: (request, store) => {
        const taskId = request.params[param] ?? "";
        const stepId = request.params.stepId ?? "";
        const found = runs(store).get(taskId);
        const step = found?.snapshot.sessions.flatMap((session) => session.steps).find((candidate) => candidate.id === stepId);
        if (!found || !step) return { status: 404 };
        const offset = Number(request.query.get("offset") ?? 0);
        if (!Number.isInteger(offset) || offset < 0) return { status: 400 };
        const log = logs(store).get(logKey(taskId, stepId));
        return {
          status: 200,
          body: {
            chunks: (log?.chunks ?? []).filter((chunk) => chunk.offset >= offset),
            nextOffset: log?.size ?? 0,
            cut: log?.cut ?? false,
            removed: log?.removed ?? false,
            running: found.snapshot.status === "running" && step.state === "running",
          },
        };
      },
    },
  ];
}

export const deployArea: FakeArea = { name: "deploy", routes: deployRoutes("/api/tasks/:taskId", "taskId") };

/**
 * O mesmo detalhe de deploy, lido pela execução de agente (`kind: "deploy"`): `GET /api/agent-runs/:runId/deploy` e o
 * log da etapa. Rotas que o backend ainda não tem (S23); as mesmas tabelas, com o id da execução no lugar do da tarefa.
 */
export const agentRunDeployArea: FakeArea = { name: "deploy da execução", routes: deployRoutes("/api/agent-runs/:runId", "runId") };
