import { SCHEDULED_RUN_KIND } from "@repo/agents/store";
import { sql } from "@repo/sqlite";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { newUser, startScheduledApi, type ScheduledApi } from "../testing/scheduled-api-kit";

/**
 * Excluir a tarefa agendada (spec #305, ADR 0036) pela API em HTTP sobre o `agents.db`. Desde a ADR 0045 e "Cancelar rotina": a
 * tarefa deixa de disparar, mas a thread (em Finalizadas) e as execucoes feitas ficam.
 */

let api: ScheduledApi;

beforeAll(async () => {
  api = await startScheduledApi();
}, 180_000);

afterAll(async () => {
  await api?.close();
});

const remove = (userId: string, taskId: string) => api.call("DELETE", `/api/requests/scheduled/${taskId}`, userId);

describe("cancelar a rotina (excluir)", () => {
  test("a tarefa sai, a thread vai para Finalizadas com as execuções feitas e o horário seguinte não roda mais", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    const before = await api.call("GET", `/api/threads/${taskId}`, userId);
    expect(before.json).toMatchObject({ kind: "routine", situation: "routines", schedule: { mode: "repeat", agentName: "Resumo da manhã", description: "Anote o que preciso fazer hoje." } });
    await api.fire("2099-03-02T10:00:00.000Z");
    await api.finish("succeeded");
    const [run] = (await api.scheduled(userId, taskId)).runs;

    expect((await remove(userId, taskId)).status).toBe(204);

    expect((await api.call("GET", `/api/requests/scheduled/${taskId}`, userId)).status).toBe(404);
    expect((await api.call("GET", `/api/agent-runs/${run?.id}`, userId)).json).toMatchObject({ id: run?.id, status: "succeeded", threadId: taskId });
    expect(await api.listed(userId)).toEqual([]);
    const thread = await api.call("GET", `/api/threads/${taskId}`, userId);
    expect(thread.json).toMatchObject({ id: taskId, kind: "routine", title: "Resumo da manhã", situation: "finished", schedule: null, runCount: 1 });
    expect((thread.json.runs as { id: string }[]).map((item) => item.id)).toEqual([run?.id]);
    expect((await api.call("GET", "/api/threads?situation=finished", userId)).json).toMatchObject({ items: [{ id: taskId, schedule: null }] });
    await api.fire("2099-03-03T10:00:00.000Z");
    expect(await api.store.runs.list(userId, { kind: SCHEDULED_RUN_KIND })).toHaveLength(1);
    // Cancelada, e uma thread comum: a pessoa a devolve a Aguardando revisão.
    expect((await api.call("PUT", `/api/threads/${taskId}/situation`, userId, { situation: "awaiting_review" })).json).toMatchObject({ situation: "awaiting_review" });
  });

  test("cancela a execução que só espera na fila: o worker não a pega, e ela fica na thread", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    const runId = await api.started(userId, taskId);

    expect((await remove(userId, taskId)).status).toBe(204);

    expect(await api.store.runs.get(runId)).toMatchObject({ status: "cancelled", threadId: taskId });
    expect(await api.store.jobs.claim([SCHEDULED_RUN_KIND], 50)).toEqual([]);
  });

  test("a execução que o worker já roda recebe o pedido de cancelamento e fica sem a tarefa", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    const runId = await api.started(userId, taskId);
    const [job] = await api.store.jobs.claim([SCHEDULED_RUN_KIND], 1);
    const fence = { jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 };

    expect((await remove(userId, taskId)).status).toBe(204);

    expect(await api.store.jobs.cancelRequested([fence])).toEqual([fence.jobId]);
    expect(await api.store.runs.get(runId)).toMatchObject({ agentId: null, status: "running" });
    await api.store.jobs.complete(fence, { status: "cancelled" });
  });

  test("o cancelamento é gravado junto com a exclusão: se ele falha, nada é excluído e dá para repetir", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    const runId = await api.started(userId, taskId);
    await api.store.database.execute(sql`CREATE TRIGGER queda BEFORE UPDATE ON agent_jobs WHEN NEW.status = 'cancelled' BEGIN SELECT RAISE(ABORT, 'queda'); END`);
    try {
      expect((await remove(userId, taskId)).status).toBe(500);
    } finally {
      await api.store.database.execute(sql`DROP TRIGGER queda`);
    }

    expect(await api.scheduled(userId, taskId)).toMatchObject({ status: "running", runs: [{ id: runId }] });
    expect((await remove(userId, taskId)).status).toBe(204);
  });

  test("a nova tentativa que esperava não roda", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    await api.fire("2099-03-02T10:00:00.000Z");
    await api.finish("failed");
    const [run] = (await api.scheduled(userId, taskId)).runs;
    await api.store.schedules.settle(taskId, run?.id ?? "", { at: new Date("2099-03-02T10:05:00.000Z"), attempt: 2 });

    expect((await remove(userId, taskId)).status).toBe(204);
    await api.fire("2099-03-02T10:05:00.000Z");

    // So a execucao que falhou antes do cancelamento: a nova tentativa que esperava nao virou outra.
    expect(await api.store.runs.list(userId, { kind: SCHEDULED_RUN_KIND })).toHaveLength(1);
  });

  test("libera a vaga no teto de 20 ativas", async () => {
    const userId = newUser();
    const ids: string[] = [];
    for (let index = 0; index < 20; index += 1) ids.push(await api.created(userId));

    await remove(userId, ids[0] ?? "");

    await api.created(userId);
  });

  test("a de outra pessoa, o que não é tarefa agendada e a já excluída não são encontrados", async () => {
    const owner = newUser();
    const taskId = await api.created(owner);
    const runId = await api.started(owner, taskId);
    const other = newUser();
    const common = await api.call("POST", "/api/tasks", other, { name: "Dentista" });

    expect((await remove(other, taskId)).status).toBe(404);
    expect((await remove(other, common.json.taskId as string)).status).toBe(404);
    expect((await remove(owner, runId)).status).toBe(404);
    expect(await api.scheduled(owner, taskId)).toMatchObject({ status: "running", runs: [{ id: runId }] });

    expect((await remove(owner, taskId)).status).toBe(204);
    expect((await remove(owner, taskId)).status).toBe(404);
  });
});
