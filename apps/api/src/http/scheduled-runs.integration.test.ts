import { SCHEDULED_RUN_KIND } from "@repo/agents/store";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { randomUUID } from "node:crypto";
import { newUser, SCHEDULE, startScheduledApi, type ScheduledApi } from "../testing/scheduled-api-kit";

/** "Executar agora" na tarefa agendada (spec #305, ADR 0036) pela API em HTTP: a execução nasce no `agents.db` e o worker a roda. */

let api: ScheduledApi;

beforeAll(async () => {
  api = await startScheduledApi();
}, 180_000);

afterAll(async () => {
  await api?.close();
});

describe("executar agora", () => {
  test("nasce a execução manual, sem mexer no próximo horário; a tarefa fica running e volta a aguardar quando ela termina", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);

    const runId = await api.started(userId, taskId);

    const [run] = await api.store.runs.list(userId, { agentId: taskId });
    expect(run).toMatchObject({
      id: runId, kind: SCHEDULED_RUN_KIND, status: "queued", agentId: taskId,
      payload: { trigger: "manual", scheduledFor: null, attempt: 1 }, meta: { scheduledTaskId: taskId, attempt: 1 },
    });
    expect(await api.scheduled(userId, taskId)).toMatchObject({
      status: "running", nextRunAt: "2099-03-02T10:00:00.000Z", runs: [{ id: runId, status: "queued", attempt: 1 }],
    });
    // O que o worker enxerga: um job na fila que a API não rodou; pego e terminado, a tarefa volta a aguardar.
    await api.finish("succeeded");
    expect(await api.scheduled(userId, taskId)).toMatchObject({ status: "queued", runs: [{ id: runId, status: "completed" }] });
  });

  test("com uma execução aberta responde conflito; terminada, aceita outra, com a mais nova primeiro no histórico", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    const first = await api.started(userId, taskId);

    const again = await api.runNow(userId, taskId);
    expect(again).toEqual({ status: 409, json: { error: "Já há uma execução em andamento." } });

    await api.finish("succeeded");
    const second = await api.started(userId, taskId);
    expect(second).not.toBe(first);
    expect((await api.scheduled(userId, taskId)).runs.map((run) => run.id)).toEqual([second, first]);
  });

  test("a mesma Idempotency-Key devolve a mesma execução, mesmo depois de ela terminar", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    const key = { "idempotency-key": randomUUID() };

    const first = await api.runNow(userId, taskId, key);
    await api.finish("succeeded");
    const again = await api.runNow(userId, taskId, key);

    expect(first.status).toBe(202);
    expect(again).toEqual(first);
    expect((await api.scheduled(userId, taskId)).runs).toHaveLength(1);
  });

  test("para outro usuário, e para o que não é tarefa agendada, não há o que executar", async () => {
    const owner = newUser();
    const taskId = await api.created(owner);
    const other = newUser();
    const common = await api.call("POST", "/api/tasks", other, { name: "Dentista" });

    expect((await api.runNow(other, taskId)).status).toBe(404);
    expect((await api.runNow(other, common.json.taskId as string)).status).toBe(404);
    expect((await api.runNow(owner, "nao-existe")).status).toBe(404);
    expect((await api.scheduled(owner, taskId)).runs).toEqual([]);
  });

  test("a execução é lida como uma execução de agente e cancelada como um pedido; a tarefa volta a aguardar e continua podendo rodar", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    const runId = await api.started(userId, taskId);

    expect((await api.call("GET", `/api/agent-runs/${runId}`, userId)).json).toMatchObject({ kind: "scheduled-run", meta: { scheduledTaskId: taskId, attempt: 1 } });
    expect((await api.call("POST", `/api/requests/${runId}/cancel`, userId)).status).toBe(200);

    expect(await api.scheduled(userId, taskId)).toMatchObject({ status: "queued", runs: [{ status: "cancelled" }] });
    expect((await api.runNow(userId, taskId)).status).toBe(202);
  });

  test("numa de uma vez já terminada, com o teto cheio, roda sem direito a nova tentativa", async () => {
    const userId = newUser();
    const taskId = await api.created(userId, { schedule: { ...SCHEDULE, mode: "once" } });
    await api.fire("2099-03-02T10:00:00.000Z");
    await api.finish("succeeded");
    for (let index = 0; index < 20; index += 1) await api.created(userId);

    const runId = await api.started(userId, taskId);

    expect((await api.store.runs.get(runId))?.meta).toMatchObject({ noRetry: true, overLimit: true });
  });
});
