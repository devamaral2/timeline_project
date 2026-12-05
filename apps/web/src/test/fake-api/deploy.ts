import { deployRunSnapshotSchema } from "@repo/contracts/schemas";
import type { DeployRunSnapshot, DeploySession, DeployStep } from "@repo/contracts";
import type { FakeApi, FakeArea, FakeStore } from ".";

/**
 * Área do detalhe da tarefa de deploy: `GET /api/tasks/:taskId/deploy`, o instantâneo que o pipeline relatou. O teste
 * semeia o instantâneo pelo id da tarefa (`seed.deployRuns`) e o avança entre duas leituras com `advanceDeployRun`,
 * como o pipeline faria. Sem instantâneo para o id, responde 404, como a API faz para a tarefa que não é de deploy.
 */

const RUNS = "deployRuns";

interface StoredRun {
  id: string;
  snapshot: DeployRunSnapshot;
}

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

export const deployArea: FakeArea = {
  name: "deploy",
  routes: [
    {
      method: "GET",
      path: "/api/tasks/:taskId/deploy",
      output: deployRunSnapshotSchema,
      handle: (request, store) => {
        const found = runs(store).get(request.params.taskId ?? "");
        return found ? { status: 200, body: found.snapshot } : { status: 404 };
      },
    },
  ],
};
