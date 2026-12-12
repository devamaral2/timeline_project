import { AgentsStore, openUpToDateAgentsDatabase, SCHEDULED_RUN_KIND } from "@repo/agents/store";
import { createFauxModel } from "@repo/agents/testing";
import { openUpToDateAppDatabase } from "@repo/domain/persistence";
import type { SqliteDatabase } from "@repo/sqlite";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { agentWriteKey } from "../../apps/worker/src/agents/domain-capability/domain-capability";
import { type ApiWorkerSeam, startApiWorkerSeam, until } from "../integration/api-worker-seam";

/**
 * As tarefas agendadas de ponta a ponta (ADR 0036 sobre o `agents.db`, S18): a API de verdade e o runtime do worker no mesmo
 * processo, sobre `app.db` e `agents.db` temporarios. A tarefa nasce no store do `agents.db` (a rota que a cria e o S26); o
 * varredor do worker pega o que venceu, cria a execucao `scheduled-run`, o handler a roda com o modelo roteirizado do pi e a
 * API a mostra como qualquer outra execucao.
 */
let seam: ApiWorkerSeam;
let agents: AgentsStore;
let appDatabase: SqliteDatabase;

beforeAll(async () => {
  seam = await startApiWorkerSeam();
  agents = new AgentsStore(openUpToDateAgentsDatabase(seam.agentsPath));
  appDatabase = openUpToDateAppDatabase(seam.appDb.path);
}, 120_000);
afterEach(() => seam.stopWorkers());
afterAll(async () => {
  agents?.database.close();
  appDatabase?.close();
  await seam?.close();
});

/** Varre depressa: o horario vencido vira execucao em dezenas de milissegundos. */
const SCHEDULED = { sweepMs: 40 };
const HOUR = 3_600_000;
const daily = {
  mode: "repeat", date: "2026-01-01", time: "07:00", frequency: "daily", interval: 1, weekdays: 127, monthDay: 1, expression: "0 7 * * 1-5",
  timeZone: "America/Sao_Paulo",
};

async function scheduledTask(userId: string, config: unknown = { instruction: "Registre o resumo do dia." }, extra: { projectId?: string } = {}) {
  return agents.schedules.create({
    userId,
    agent: { name: "resumo diario", config },
    projectId: extra.projectId,
    schedule: daily,
    nextRunAt: new Date(Date.now() - HOUR),
  });
}

const executions = (userId: string, agentId: string) => agents.runs.list(userId, { agentId, kind: SCHEDULED_RUN_KIND, order: "asc" });
const taskRows = async (runId: string) =>
  (await seam.appDb.query<{ id: string; name: string; idempotency_key: string; created_by_run_id: string }>(
    "SELECT id, name, idempotency_key, created_by_run_id FROM tasks WHERE created_by_run_id = $1",
    [runId],
  )).rows;

describe("o horario vencido", () => {
  test("vira a execucao, o worker a roda e o que ela cria em app.db carrega a execucao que o criou", async () => {
    const user = "sched-user-1";
    const created = await seam.call<{ id: string }>(user, "POST", "/api/projects", { name: "Casa" });
    const resolved = await createFauxModel();
    const { faux, ai } = resolved;
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("create_task", { name: "Resumo do dia" }, { id: "call-1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage("Registrei o resumo."),
    ]);
    const task = await scheduledTask(user, undefined, { projectId: created.json.id });

    await seam.startWorker({ resolved, scheduled: SCHEDULED });
    await until(async () => (await executions(user, task.agentId)).length === 1, 15_000, "a execucao nascer");
    const [run] = await executions(user, task.agentId);
    const detail = await seam.finished(user, run?.id ?? "");

    expect(detail.status).toBe("succeeded");
    expect(run).toMatchObject({ kind: SCHEDULED_RUN_KIND, agentId: task.agentId, projectId: created.json.id, meta: { scheduledTaskId: task.agentId, attempt: 1 } });
    // O que S19 le (`entities` da execucao agendada) e a tela de execucoes: a tarefa criada, com o projeto da tarefa agendada.
    expect(detail.tasks.map((item) => [item.name, item.createdByRunId, item.project.id])).toEqual([["Resumo do dia", run?.id, created.json.id]]);
    const [row] = await taskRows(run?.id ?? "");
    expect(row).toMatchObject({ name: "Resumo do dia", idempotency_key: agentWriteKey(run?.id ?? "", "call-1"), created_by_run_id: run?.id });
    // A API le a execucao como qualquer outra: o log da execucao no `agents.db` tem o que ela tocou e o fim.
    const frames = (await seam.readStream(user, run?.id ?? "")).frames.map((frame) => frame.update);
    expect(frames.filter((update) => update.type === "entity.touched").map((update) => update.data)).toEqual([
      { kind: "task", id: row?.id, operation: "create", linkedTo: [] },
    ]);
    expect(frames.at(-1)).toMatchObject({ type: "run.finished", data: { status: "succeeded" } });
    expect((await seam.call<{ kind: string; meta: unknown }>(user, "GET", `/api/agent-runs/${run?.id}`)).json).toMatchObject({
      kind: "scheduled-run",
      meta: { scheduledTaskId: task.agentId, attempt: 1 },
    });

    // O proximo horario avancou na mesma transacao, e varreduras seguintes nao criam uma segunda execucao.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await executions(user, task.agentId)).toHaveLength(1);
    const schedule = await agents.schedules.get(task.agentId, user);
    expect(schedule?.nextRunAt?.getTime()).toBeGreaterThan(Date.now());
    expect(schedule?.lastRunId).toBe(run?.id);
  });

  test("a tarefa de outra pessoa roda na conta dela, sem dono de ferramenta a conferir", async () => {
    const user = "sched-user-other";
    const resolved = await createFauxModel();
    resolved.faux.setResponses([
      resolved.ai.fauxAssistantMessage([resolved.ai.fauxToolCall("create_task", { name: "Da Bia" }, { id: "call-1" })], { stopReason: "toolUse" }),
      resolved.ai.fauxAssistantMessage("ok"),
    ]);
    const task = await scheduledTask(user);

    await seam.startWorker({ resolved, scheduled: SCHEDULED });
    await until(async () => (await executions(user, task.agentId)).length === 1, 15_000, "a execucao nascer");
    const [run] = await executions(user, task.agentId);
    expect((await seam.finished(user, run?.id ?? "")).status).toBe("succeeded");

    const [row] = (await seam.appDb.query<{ user_id: string }>("SELECT user_id FROM tasks WHERE created_by_run_id = $1", [run?.id])).rows;
    expect(row?.user_id).toBe(user);
  });
});

describe("queda do worker no meio da execucao agendada", () => {
  /** `app.db` do worker A, com a primeira transacao (a escrita da tarefa) segura ate o teste soltar. */
  function heldDatabase(real: SqliteDatabase) {
    let reachedResolve!: () => void;
    const reached = new Promise<void>((resolve) => (reachedResolve = resolve));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let first = true;
    const proxy = new Proxy(real, {
      get(target, property) {
        const value = Reflect.get(target, property, target) as unknown;
        if (property !== "transaction") return typeof value === "function" ? value.bind(target) : value;
        return async (...args: unknown[]) => {
          const hold = first;
          first = false;
          const result = await (value as (...inner: unknown[]) => Promise<unknown>).apply(target, args);
          if (hold) {
            reachedResolve();
            await gate;
          }
          return result;
        };
      },
    });
    return { database: proxy, reached, release };
  }

  test("o worker que assume retoma a mesma execucao: a tarefa continua uma so e nenhuma segunda execucao nasce", async () => {
    const user = "sched-crash";
    const resolved = await createFauxModel();
    const { faux, ai } = resolved;
    faux.setResponses([ai.fauxAssistantMessage([ai.fauxToolCall("create_task", { name: "Resumo do dia" }, { id: "call-1" })], { stopReason: "toolUse" })]);
    const task = await scheduledTask(user);
    const heldDb = openUpToDateAppDatabase(seam.appDb.path);
    const held = heldDatabase(heldDb);

    const workerA = await seam.startWorker({ resolved, appDatabase: held.database, scheduled: SCHEDULED });
    await held.reached;
    // A cai depois da escrita da tarefa e antes de gravar a resposta da ferramenta: o lease deixa de ser renovado.
    workerA.crash();
    faux.setResponses([ai.fauxAssistantMessage("Resumo registrado.")]);
    const workerB = await seam.startWorker({ resolved, scheduled: SCHEDULED });

    const [run] = await executions(user, task.agentId);
    const detail = await seam.finished(user, run?.id ?? "");

    expect(detail.status).toBe("succeeded");
    expect(await taskRows(run?.id ?? "")).toHaveLength(1);
    const types = (await seam.readStream(user, run?.id ?? "")).frames.map((frame) => frame.update.type);
    expect(types).toContain("run.resumed");
    // Enquanto a execucao estava `running` com o lease vencido, o horario vencido nao gerou outra: uma so, ate o fim.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await executions(user, task.agentId)).toHaveLength(1);
    held.release();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await taskRows(run?.id ?? "")).toHaveLength(1);
    void workerB;
    heldDb.close();
  });
});

describe("cancelar", () => {
  test("a execucao agendada cancelada pela API fecha cancelada, e nao ha nova tentativa", async () => {
    const user = "sched-cancel";
    const resolved = await createFauxModel({ tokensPerSecond: 5 });
    resolved.faux.setResponses([resolved.ai.fauxAssistantMessage("Uma resposta bem comprida que demora a chegar ao fim, palavra por palavra, para dar tempo de cancelar.")]);
    const task = await scheduledTask(user);

    await seam.startWorker({ resolved, scheduled: SCHEDULED });
    await until(async () => (await executions(user, task.agentId)).length === 1, 15_000, "a execucao nascer");
    const [run] = await executions(user, task.agentId);
    await until(async () => (await agents.runs.get(run?.id ?? ""))?.status === "running", 15_000, "a execucao rodar");
    const cancelled = await seam.call(user, "POST", `/api/agent-runs/${run?.id}/cancel`);
    expect(cancelled.status).toBeLessThan(300);
    const detail = await seam.finished(user, run?.id ?? "");

    expect(detail.status).toBe("cancelled");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(await executions(user, task.agentId)).toHaveLength(1);
    expect(await agents.schedules.get(task.agentId, user)).toMatchObject({ retryAt: null });
  });
});

describe("quando a execucao falha", () => {
  test("a tarefa sem instrucao falha com a razao e a varredura nao arma nova tentativa", async () => {
    const user = "sched-fail";
    const resolved = await createFauxModel();
    const task = await scheduledTask(user, {});

    await seam.startWorker({ resolved, scheduled: SCHEDULED });
    await until(async () => (await executions(user, task.agentId)).length === 1, 15_000, "a execucao nascer");
    const [run] = await executions(user, task.agentId);
    const detail = await seam.finished(user, run?.id ?? "");
    await new Promise((resolve) => setTimeout(resolve, 400));

    expect(detail.status).toBe("failed");
    expect((await agents.runs.get(run?.id ?? ""))?.error).toMatch(/no instruction/);
    expect(await agents.schedules.get(task.agentId, user)).toMatchObject({ retryAt: null, meta: { settledRunId: run?.id } });
    expect(await executions(user, task.agentId)).toHaveLength(1);
  });

  test("a que falha sem ter feito nada ganha a nova tentativa, 5 minutos depois do fim", async () => {
    const user = "sched-retry";
    const resolved = await createFauxModel();
    // O modelo responde com erro: o job tenta ate o fim e a execucao falha sem ter tocado em nada.
    resolved.faux.setResponses(Array.from({ length: 6 }, () => resolved.ai.fauxAssistantMessage("x", { stopReason: "error", errorMessage: "provider caiu" })));
    const task = await scheduledTask(user);

    await seam.startWorker({ resolved, scheduled: SCHEDULED });
    await until(async () => (await executions(user, task.agentId)).length === 1, 15_000, "a execucao nascer");
    const [run] = await executions(user, task.agentId);
    await seam.finished(user, run?.id ?? "");
    await until(async () => (await agents.schedules.get(task.agentId, user))?.retryAt != null, 15_000, "a nova tentativa ser armada");

    const schedule = await agents.schedules.get(task.agentId, user);
    const ended = (await agents.runs.get(run?.id ?? ""))?.finishedAt?.getTime() ?? 0;
    expect(schedule).toMatchObject({ attempt: 2 });
    expect(schedule?.retryAt?.getTime()).toBe(ended + 5 * 60_000);
    expect(await executions(user, task.agentId)).toHaveLength(1);
  });
});
