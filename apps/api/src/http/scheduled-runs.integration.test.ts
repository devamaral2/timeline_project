import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { newUser, NEW_TASK, NOTHING, startScheduledApi, type ScheduledApi } from "../testing/scheduled-api-kit";

/**
 * A execucao agendada (spec #305, ADR 0036) pela API em HTTP, do disparo manual ao fim, com o SQLite de verdade e a
 * fila andando na mao. A IA e simulada na saida da rede: o JEV de entrada e o modelo dos agentes dos passos.
 */

let api: ScheduledApi;

/** O primeiro horario de `SCHEDULE`. */
const NEXT_RUN_AT = "2099-03-02T10:00:00.000Z";

const KEEP = {
  name: null, kind: null, status: null, priority: null, startedAt: null, estimatedFinishAt: null, finishedAt: null,
  description: null, tags: null,
};

beforeAll(async () => {
  api = await startScheduledApi();
}, 180_000);

afterAll(async () => {
  await api?.close();
});

beforeEach(() => {
  api.ai.route = "write";
  api.ai.entity = { ...NOTHING, tasks: [{ ...NEW_TASK, name: "Pagar o aluguel" }] };
});

afterEach(async () => {
  await api.drain();
});

describe("executar agora", () => {
  test("do disparo ao fim: nasce a execução, roda a instrução e o que ela cria e altera fica ligado a ela", async () => {
    const userId = newUser();
    const project = await api.call("POST", "/api/projects", userId, { name: "rotinas" });
    const existing = (await api.call("POST", "/api/tasks", userId, { name: "Dentista", status: "todo" })).json.taskId as string;
    const taskId = await api.created(userId, { projectId: project.json.id });
    api.ai.entity = {
      ...NOTHING,
      tasks: [{ ...NEW_TASK, name: "Pagar o aluguel" }],
      artifacts: [{ name: "Resumo de hoje", content: "Aluguel e dentista." }],
      taskEdits: [{ ...KEEP, id: existing, priority: "high" }],
    };

    const runId = await api.started(userId, taskId);

    // Antes de a fila andar, a tarefa agendada já está em execução, na lista e no detalhe.
    expect(await api.scheduled(userId, taskId)).toMatchObject({
      status: "running", nextRunAt: NEXT_RUN_AT, runs: [{ id: runId, status: "preparing" }],
    });
    expect(await api.tracked(userId)).toContainEqual(expect.objectContaining({ id: taskId, status: "running" }));

    await api.drain();

    const run = await api.request(userId, runId);
    expect(run).toMatchObject({
      kind: "cron_run", route: "steps", status: "completed", text: "Anote o que preciso fazer hoje.", project: { name: "rotinas" },
    });
    expect(run.situation).toBeUndefined();
    expect(run.entities).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "task", name: "Pagar o aluguel", operation: "create" }),
      expect.objectContaining({ kind: "artifact", name: "Resumo de hoje", operation: "create" }),
      expect.objectContaining({ kind: "task", id: existing, operation: "update" }),
    ]));

    const after = await api.scheduled(userId, taskId);
    expect(after).toMatchObject({ status: "queued", nextRunAt: NEXT_RUN_AT });
    expect(after.runs).toEqual([
      { id: runId, status: "completed", attempt: 1, startedAt: expect.any(String), finishedAt: expect.any(String) },
    ]);

    // A execução é subtarefa da agendada e herda o projeto.
    const asTask = (await api.call("GET", `/api/tasks/${runId}`, userId)).json;
    expect(asTask).toMatchObject({ kind: "cron_run", name: "Resumo da manhã", parentTaskId: taskId, project: { name: "rotinas" } });

    // Nenhuma lista mostra a execução, nem o detalhe do que ela criou: um app antigo não conhece o tipo.
    expect((await api.tracked(userId)).map((task) => task.id)).not.toContain(runId);
    const listed = (await api.call("GET", "/api/requests", userId)).json as unknown as { id: string }[];
    expect(listed.map((item) => item.id)).not.toContain(runId);
    const createdTask = run.entities.find((entity) => entity.name === "Pagar o aluguel");
    expect((await api.call("GET", `/api/tasks/${createdTask?.id}`, userId)).json.requests).toEqual([]);
    expect((await api.call("GET", `/api/tasks/${existing}`, userId)).json.requests).toEqual([]);
  });

  test("o que os agentes não reconhecem cai no mesmo fallback de um pedido digitado, e a agendada volta a aguardar", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    api.ai.route = "none";

    const runId = await api.started(userId, taskId);
    await api.drain();

    // Com o Hermes desligado neste ambiente, a execução termina com o aviso de sempre.
    expect(await api.request(userId, runId)).toMatchObject({ route: "hermes", status: "failed", errorCode: "unavailable" });
    expect(await api.scheduled(userId, taskId)).toMatchObject({ status: "queued", nextRunAt: NEXT_RUN_AT });
  });

  test("com uma execução aberta responde conflito; terminada, aceita outra, com a mais nova primeiro no histórico", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);

    const both = await Promise.all([api.runNow(userId, taskId), api.runNow(userId, taskId)]);

    expect(both.map((response) => response.status).sort()).toEqual([202, 409]);
    expect(both.find((response) => response.status === 409)?.json).toEqual({ error: "Já há uma execução em andamento." });
    expect((await api.scheduled(userId, taskId)).runs).toHaveLength(1);

    await api.drain();
    const second = await api.started(userId, taskId);

    const { runs } = await api.scheduled(userId, taskId);
    expect(runs).toHaveLength(2);
    expect(runs[0]).toMatchObject({ id: second });
  });

  test("a mesma Idempotency-Key devolve a mesma execução, mesmo depois de ela terminar", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    const key = { "idempotency-key": randomUUID() };

    const first = await api.runNow(userId, taskId, key);
    const whileOpen = await api.runNow(userId, taskId, key);
    await api.drain();
    const after = await api.runNow(userId, taskId, key);

    expect(first.status).toBe(202);
    expect([whileOpen, after]).toEqual([first, first]);
    expect((await api.scheduled(userId, taskId)).runs).toHaveLength(1);
  });

  test("para outro usuário, e para o que não é tarefa agendada, não há o que executar", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    const common = (await api.call("POST", "/api/tasks", userId, { name: "Dentista" })).json.taskId as string;

    expect((await api.runNow(newUser(), taskId)).status).toBe(404);
    expect((await api.runNow(userId, common)).status).toBe(404);
    expect((await api.runNow(userId, "nao-existe")).status).toBe(404);
    expect((await api.scheduled(userId, taskId)).runs).toEqual([]);
  });

  test("a execução não muda de principal pela hierarquia das tarefas", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    const runId = await api.started(userId, taskId);
    const human = (await api.call("POST", "/api/tasks", userId, { name: "Dentista" })).json.taskId as string;
    const { revision } = (await api.call("GET", `/api/tasks/${human}`, userId)).json;

    const moved = await api.call("PATCH", `/api/tasks/${human}`, userId, { expectedRevision: revision, subtaskIds: [runId] });
    const born = await api.call("POST", "/api/tasks", userId, { name: "Nova principal", subtaskIds: [runId] });

    expect([moved.status, born.status]).toEqual([400, 400]);
    expect(await api.scheduled(userId, taskId)).toMatchObject({ status: "running", runs: [{ id: runId }] });
    expect((await api.runNow(userId, taskId)).status).toBe(409);
  });
});

describe("cancelar", () => {
  const cancel = (userId: string, id: string) => api.call("POST", `/api/requests/${id}/cancel`, userId);

  test("a execução é cancelada, a agendada volta a aguardar e continua podendo rodar", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    const runId = await api.started(userId, taskId);

    const response = await cancel(userId, runId);

    expect(response).toMatchObject({ status: 200, json: { id: runId, status: "cancelled", errorCode: "cancelled" } });
    expect(response.json).not.toHaveProperty("situation");
    expect(await api.scheduled(userId, taskId)).toMatchObject({ status: "queued", nextRunAt: NEXT_RUN_AT });
    await api.drain();
    expect((await api.request(userId, runId)).entities).toEqual([]);
    expect((await api.runNow(userId, taskId)).status).toBe(202);
  });

  test("a tarefa agendada não se cancela como um pedido, com ou sem execução aberta", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);

    expect(await cancel(userId, taskId)).toEqual({
      status: 409, json: { error: "A tarefa agendada não se cancela: cancele a execução em andamento." },
    });
    expect(await api.scheduled(userId, taskId)).toMatchObject({ status: "preparing" });

    const runId = await api.started(userId, taskId);
    expect((await cancel(userId, taskId)).status).toBe(409);
    expect(await api.scheduled(userId, taskId)).toMatchObject({ status: "running", runs: [{ id: runId, status: "preparing" }] });
  });
});
