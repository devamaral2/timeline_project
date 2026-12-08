import { taskSchema } from "@repo/contracts/schemas";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { newUser, NEW_TASK, NOTHING, SCHEDULE, startScheduledApi, type ScheduledApi } from "../testing/scheduled-api-kit";

/** As novas tentativas da execucao agendada (spec #305, ADR 0036) pela API em HTTP, com o relogio controlado. */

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

/** Leva o relogio ate `iso`, deixa a API disparar o que venceu e roda o que ela disparou. */
async function fireAt(iso: string): Promise<void> {
  at(iso);
  await api.sweep();
  await api.drain();
}

/**
 * Dispara o que venceu em `iso` e deixa o despacho e o passo rodarem; o worker entao morre com o job que fecharia o
 * pedido ate acabarem as tentativas, e a execucao fica interrompida.
 */
async function startAndDieAfterTheStep(iso: string): Promise<void> {
  at(iso);
  await api.sweep();
  await api.pass();
  await api.pass();
  await api.exhaustQueuedJobs();
  await api.drain();
}

/** As proximas execucoes falham: fora dos agentes, o pedido vai ao Hermes, que recusa o turno sem recebe-lo. */
const failFromNowOn = () => {
  api.ai.route = "none";
  api.ai.hermes = "refused";
};

describe("quando a execução falha", () => {
  test("há até 3 novas tentativas, 5 minutos uma da outra, cada uma sendo uma execução nova", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    const runs = async () => (await api.scheduled(userId, taskId)).runs;
    failFromNowOn();

    await fireAt("2099-03-02T10:00:00.000Z");
    expect(await runs()).toMatchObject([{ status: "failed", attempt: 1 }]);

    await fireAt("2099-03-02T10:04:59.000Z");
    expect(await runs()).toHaveLength(1);

    await fireAt("2099-03-02T10:05:00.000Z");
    expect(await runs()).toMatchObject([{ status: "failed", attempt: 2 }, { attempt: 1 }]);

    await fireAt("2099-03-02T10:10:00.000Z");
    await fireAt("2099-03-02T10:15:00.000Z");
    expect((await runs()).map((run) => run.attempt)).toEqual([4, 3, 2, 1]);
    expect(new Set((await runs()).map((run) => run.id)).size).toBe(4);

    // A quarta foi a última; a rotina segue no próximo horário, que não mudou.
    await fireAt("2099-03-02T18:00:00.000Z");
    expect(await api.scheduled(userId, taskId)).toMatchObject({ status: "queued", nextRunAt: "2099-03-03T10:00:00.000Z" });
    expect(await runs()).toHaveLength(4);
  });

  test("o detalhe da execução diz qual tentativa ela é", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    failFromNowOn();
    await fireAt("2099-03-02T10:00:00.000Z");
    await fireAt("2099-03-02T10:05:00.000Z");

    const [second, first] = (await api.scheduled(userId, taskId)).runs;

    for (const [run, attempt] of [[first, 1], [second, 2]] as const) {
      const detail = await api.call("GET", `/api/tasks/${run?.id}`, userId);
      expect(taskSchema.safeParse(detail.json).error).toBeUndefined();
      expect(detail.json).toMatchObject({ kind: "cron_run", attempt });
    }
  });

  test("a execução interrompida sem ter feito nada também é tentada de novo", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    // O passo não acha o que fazer, e o worker morre antes de fechar o pedido.
    api.ai.entity = NOTHING;

    await startAndDieAfterTheStep("2099-03-02T10:00:00.000Z");
    expect((await api.scheduled(userId, taskId)).runs).toMatchObject([{ status: "interrupted" }]);

    await fireAt("2099-03-02T10:05:00.000Z");

    expect((await api.scheduled(userId, taskId)).runs).toMatchObject([{ attempt: 2 }, { attempt: 1 }]);
  });

  test("se o próximo horário vencer antes, as tentativas são abandonadas e o horário roda", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    failFromNowOn();
    await fireAt("2099-03-02T10:00:00.000Z");

    // A tentativa das 10:05 ficou para trás: quando a API confere de novo, o horário do dia seguinte já venceu.
    await fireAt("2099-03-03T10:00:00.000Z");

    const after = await api.scheduled(userId, taskId);
    expect(after.runs.map((run) => run.attempt)).toEqual([1, 1]);
    expect(after.nextRunAt).toBe("2099-03-04T10:00:00.000Z");
  });

  test("\"Executar agora\" toma o lugar da tentativa que esperava", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    failFromNowOn();
    await fireAt("2099-03-02T10:00:00.000Z");

    api.ai.route = "write";
    await api.started(userId, taskId);
    await api.drain();
    await fireAt("2099-03-02T10:05:00.000Z");

    expect((await api.scheduled(userId, taskId)).runs).toMatchObject([
      { status: "completed", attempt: 1 }, { status: "failed", attempt: 1 },
    ]);
  });
});

describe("não há nova tentativa", () => {
  /** Nem na hora em que ela viria, nem depois: o histórico segue com a única execução. */
  async function expectNoRetry(userId: string, taskId: string): Promise<void> {
    await fireAt("2099-03-02T10:05:00.000Z");
    await fireAt("2099-03-02T18:00:00.000Z");
    expect((await api.scheduled(userId, taskId)).runs).toHaveLength(1);
  }

  test.each([
    ["criou uma tarefa", "create", () => ({ ...NOTHING, tasks: [{ ...NEW_TASK, name: "Pagar o aluguel" }] })],
    ["criou um artefato", "create", () => ({
      ...NOTHING, artifacts: [{ name: "Lista", content: "pão e café", taskIndex: null, taskId: null }],
    })],
    ["alterou uma tarefa", "update", (existingId: string) => ({
      ...NOTHING,
      taskEdits: [{
        id: existingId, name: "Pagar o aluguel hoje", kind: null, status: null, priority: null, longRunning: null,
        startedAt: null, estimatedFinishAt: null, finishedAt: null, description: null, tags: null,
      }],
    })],
  ] as const)("quando a anterior %s antes de ser interrompida", async (_what, operation, entity) => {
    const userId = newUser();
    const existing = await api.call("POST", "/api/tasks", userId, { name: "Pagar o aluguel", status: "todo" });
    expect(existing.status, JSON.stringify(existing.json)).toBe(201);
    const taskId = await api.created(userId);
    api.ai.entity = entity(existing.json.taskId as string);

    await startAndDieAfterTheStep("2099-03-02T10:00:00.000Z");

    const [run] = (await api.scheduled(userId, taskId)).runs;
    expect(await api.request(userId, run?.id ?? "")).toMatchObject({
      status: "interrupted", entities: [expect.objectContaining({ operation })],
    });
    await expectNoRetry(userId, taskId);
  });

  test.each([
    ["a interrompeu", "interrupted", "interrupted"],
    ["respondeu com falha", "failed", "failed"],
    ["sumiu sem dizer como acabou", "lost", "failed"],
  ] as const)("quando o Hermes recebeu a anterior e %s: ele pode ter agido", async (_what, hermes, status) => {
    const userId = newUser();
    const taskId = await api.created(userId);
    api.ai.route = "none";
    api.ai.hermes = hermes;

    await fireAt("2099-03-02T10:00:00.000Z");

    expect((await api.scheduled(userId, taskId)).runs).toMatchObject([{ status }]);
    await expectNoRetry(userId, taskId);
  });

  test("quando a pessoa cancelou a execução, e a de uma única vez acaba na hora", async () => {
    const userId = newUser();
    const taskId = await api.created(userId, { schedule: { ...SCHEDULE, mode: "once" } });
    at("2099-03-02T10:00:00.000Z");
    await api.sweep();
    await api.pass();
    const [run] = (await api.scheduled(userId, taskId)).runs;
    // Já em andamento: cancelada, ela fica interrompida, como a que caiu sozinha.
    expect(run?.status).toBe("running");

    expect((await api.call("POST", `/api/requests/${run?.id}/cancel`, userId)).json).toMatchObject({ status: "interrupted" });

    expect(await api.scheduled(userId, taskId)).toMatchObject({ status: "failed" });
    await api.drain();
    await expectNoRetry(userId, taskId);
  });
});

describe("a de uma única vez", () => {
  const once = (userId: string) => api.created(userId, { schedule: { ...SCHEDULE, mode: "once" } });

  test("só termina como falha depois da última tentativa", async () => {
    const userId = newUser();
    const taskId = await once(userId);
    failFromNowOn();

    for (const minute of ["00", "05", "10"]) {
      await fireAt(`2099-03-02T10:${minute}:00.000Z`);
      expect(await api.scheduled(userId, taskId)).toMatchObject({ status: "queued" });
    }
    await fireAt("2099-03-02T10:15:00.000Z");

    const done = await api.scheduled(userId, taskId);
    expect(done.status).toBe("failed");
    expect(done.runs).toHaveLength(4);
  });

  test.each([
    ["com vaga no teto de 20, é tentada de novo e volta a aguardar", 19, "queued", 3],
    ["com o teto de 20 cheio, não é tentada de novo e segue encerrada", 20, "failed", 2],
  ] as const)("já encerrada, o \"Executar agora\" que falha, %s", async (_what, others, status, total) => {
    const userId = newUser();
    const taskId = await once(userId);
    await fireAt("2099-03-02T10:00:00.000Z");
    expect(await api.scheduled(userId, taskId)).toMatchObject({ status: "completed" });
    for (let index = 0; index < others; index += 1) await api.created(userId);
    failFromNowOn();

    await api.started(userId, taskId);
    await api.drain();

    expect(await api.scheduled(userId, taskId)).toMatchObject({ status });
    await fireAt("2099-03-02T10:05:00.000Z");
    expect((await api.scheduled(userId, taskId)).runs).toHaveLength(total);
  });

  test("termina como concluída quando uma nova tentativa dá certo", async () => {
    const userId = newUser();
    const taskId = await once(userId);
    failFromNowOn();
    await fireAt("2099-03-02T10:00:00.000Z");

    api.ai.route = "write";
    await fireAt("2099-03-02T10:05:00.000Z");

    expect(await api.scheduled(userId, taskId)).toMatchObject({
      status: "completed", runs: [{ status: "completed", attempt: 2 }, { status: "failed", attempt: 1 }],
    });
    await fireAt("2099-03-02T18:00:00.000Z");
    expect((await api.scheduled(userId, taskId)).runs).toHaveLength(2);
  });
});
