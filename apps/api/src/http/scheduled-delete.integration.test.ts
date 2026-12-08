import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { newUser, NEW_TASK, NOTHING, startScheduledApi, type ScheduledApi } from "../testing/scheduled-api-kit";

/** Excluir a tarefa agendada (spec #305, ADR 0036) pela API em HTTP, com o relogio controlado. */

/** O relogio da API: cada teste o leva ate onde precisa. */
let now: Date;
let api: ScheduledApi;

const at = (iso: string) => {
  now = new Date(iso);
};

beforeAll(async () => {
  at("2099-03-01T12:00:00.000Z");
  api = await startScheduledApi({ clock: () => now, hermes: true });
}, 180_000);

afterAll(async () => {
  await api?.close();
});

beforeEach(async () => {
  await api.drain();
  await api.reset();
  at("2099-03-01T12:00:00.000Z");
  api.ai.route = "write";
  api.ai.entity = { ...NOTHING, tasks: [{ ...NEW_TASK, name: "Pagar o aluguel" }] };
  api.ai.hermes = "failed";
});

const remove = (userId: string, taskId: string) => api.call("DELETE", `/api/requests/scheduled/${taskId}`, userId);

/** O status com que cada leitura de uma tarefa responde. */
const readsOf = async (userId: string, taskId: string) => ({
  scheduled: (await api.call("GET", `/api/requests/scheduled/${taskId}`, userId)).status,
  task: (await api.call("GET", `/api/tasks/${taskId}`, userId)).status,
  request: (await api.call("GET", `/api/requests/${taskId}`, userId)).status,
});

const GONE = { scheduled: 404, task: 404, request: 404 };

const namesOf = async (userId: string) =>
  (await api.call("GET", "/api/tasks/tracked", userId)).json as unknown as { name: string }[];

/** Leva o relogio ate `iso`, deixa a API disparar o que venceu e roda o que ela disparou. */
async function fireAt(iso: string): Promise<void> {
  at(iso);
  await api.sweep();
  await api.drain();
}

describe("excluir", () => {
  test("a tarefa e as execuções somem, o que a IA criou fica e o horário seguinte não roda mais", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    await fireAt("2099-03-02T10:00:00.000Z");
    const [run] = (await api.scheduled(userId, taskId)).runs;

    expect((await remove(userId, taskId)).status).toBe(204);

    expect(await readsOf(userId, taskId)).toEqual(GONE);
    expect(await readsOf(userId, run?.id ?? "")).toEqual(GONE);
    await fireAt("2099-03-03T10:00:00.000Z");
    expect(await namesOf(userId)).toEqual([expect.objectContaining({ name: "Pagar o aluguel" })]);
    expect((await api.call("GET", "/api/requests", userId)).json).toEqual([]);
  });

  test.each([
    ["que ainda não começou", 0],
    ["no meio, depois do despacho", 1],
  ])("cancela a execução aberta %s: o resto dela não roda", async (_case, passes) => {
    const userId = newUser();
    const taskId = await api.created(userId);
    const runId = await api.started(userId, taskId);
    for (let index = 0; index < passes; index += 1) await api.pass();

    expect((await remove(userId, taskId)).status).toBe(204);
    await api.drain();

    expect(await namesOf(userId)).toEqual([]);
    expect(await readsOf(userId, runId)).toEqual(GONE);
  });

  test("o cancelamento dos jobs é gravado junto com a exclusão: se ele falha, nada é excluído e dá para repetir", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    const runId = await api.started(userId, taskId);
    await api.query("CREATE TRIGGER queda BEFORE UPDATE ON jobs WHEN NEW.status = 'cancelled' BEGIN SELECT RAISE(ABORT, 'queda'); END");
    try {
      expect((await remove(userId, taskId)).status).toBe(500);
    } finally {
      await api.query("DROP TRIGGER queda");
    }

    expect((await readsOf(userId, runId)).task).toBe(200);
    expect((await remove(userId, taskId)).status).toBe(204);
    const { rows } = await api.query<{ status: string }>("SELECT status FROM jobs WHERE task_id = $1", [runId]);
    expect(rows).toEqual([{ status: "cancelled" }]);
  });

  test("a nova tentativa que esperava não roda", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    // O turno recusado não chegou ao Hermes: só assim a falha ganha nova tentativa.
    api.ai.route = "none";
    api.ai.hermes = "refused";
    await fireAt("2099-03-02T10:00:00.000Z");
    expect(await api.retryOf(taskId)).toEqual({ at: "2099-03-02T10:05:00.000Z", attempt: 2 });
    api.ai.route = "write";

    expect((await remove(userId, taskId)).status).toBe(204);
    await fireAt("2099-03-02T10:05:00.000Z");

    expect(await namesOf(userId)).toEqual([]);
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
