import type { Schedule } from "@repo/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { newUser, NEW_TASK, NOTHING, SCHEDULE, startScheduledApi, type ScheduledApi } from "../testing/scheduled-api-kit";

/** O disparo no horario (spec #305, ADR 0035) pela API em HTTP, com o relogio controlado. */

/** O relogio da API: cada teste o leva ate onde precisa. */
let now: Date;
let api: ScheduledApi;

const at = (iso: string) => {
  now = new Date(iso);
};

beforeAll(async () => {
  at("2099-03-01T12:00:00.000Z");
  api = await startScheduledApi({ clock: () => now });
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
});

describe("no horário", () => {
  test("antes da hora nada roda; na hora nasce uma execução e o próximo horário avança", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);

    at("2099-03-02T09:59:00.000Z");
    await api.sweep();
    expect(await api.scheduled(userId, taskId)).toMatchObject({ status: "preparing", runs: [] });

    at("2099-03-02T10:00:20.000Z");
    await api.sweep();

    const fired = await api.scheduled(userId, taskId);
    expect(fired).toMatchObject({ status: "running", nextRunAt: "2099-03-03T10:00:00.000Z", runs: [{ status: "preparing" }] });

    await api.drain();

    const runId = fired.runs[0]?.id ?? "";
    expect(await api.request(userId, runId)).toMatchObject({
      kind: "cron_run", status: "completed", text: "Anote o que preciso fazer hoje.",
      entities: [expect.objectContaining({ kind: "task", name: "Pagar o aluguel", operation: "create" })],
    });
    expect(await api.scheduled(userId, taskId)).toMatchObject({ status: "queued", nextRunAt: "2099-03-03T10:00:00.000Z" });

    // O mesmo horário não dispara de novo.
    await api.sweep();
    expect((await api.scheduled(userId, taskId)).runs).toHaveLength(1);
  });

  test("duas conferências ao mesmo tempo não geram duas execuções do mesmo horário", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);

    at("2099-03-02T10:00:00.000Z");
    await Promise.all([api.sweep(), api.sweep()]);
    await api.drain();
    await api.sweep();

    expect((await api.scheduled(userId, taskId)).runs).toHaveLength(1);
  });

  test("vários horários perdidos viram uma execução só, e o próximo é o primeiro daqui para a frente", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);

    at("2099-03-05T15:00:00.000Z");
    await api.sweep();
    await api.drain();
    await api.sweep();

    const after = await api.scheduled(userId, taskId);
    expect(after.runs).toHaveLength(1);
    expect(after).toMatchObject({ status: "queued", nextRunAt: "2099-03-06T10:00:00.000Z" });
  });

  test("o que venceu com o servidor desligado roda uma vez assim que ele sobe", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);

    await api.restart(() => at("2099-03-04T15:00:00.000Z"));

    await vi.waitFor(async () => expect((await api.scheduled(userId, taskId)).runs).toHaveLength(1));
    expect((await api.scheduled(userId, taskId)).nextRunAt).toBe("2099-03-05T10:00:00.000Z");
  });

  test("com o servidor no ar, o horário é percebido em até um minuto, sem ninguém pedir", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    // Só o relógio das varreduras é falso, e desde antes de o servidor subir.
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      await api.restart();
      expect((await api.scheduled(userId, taskId)).runs).toEqual([]);

      at("2099-03-02T10:00:00.000Z");
      vi.advanceTimersByTime(60_000);
    } finally {
      vi.useRealTimers();
    }

    await vi.waitFor(async () => expect((await api.scheduled(userId, taskId)).runs).toHaveLength(1));
  });

  test("com uma execução aberta o horário vencido espera ela terminar e roda uma vez", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    const manual = await api.started(userId, taskId);

    at("2099-03-02T10:00:00.000Z");
    await api.sweep();
    at("2099-03-04T10:00:00.000Z");
    await api.sweep();

    // Nada nasce, e o horário continua marcado como devido.
    expect(await api.scheduled(userId, taskId)).toMatchObject({
      status: "running", nextRunAt: "2099-03-02T10:00:00.000Z", runs: [{ id: manual }],
    });

    await api.drain();
    await api.sweep();
    await api.drain();
    await api.sweep();

    const after = await api.scheduled(userId, taskId);
    expect(after.runs.map((run) => run.status)).toEqual(["completed", "completed"]);
    expect(after).toMatchObject({ status: "queued", nextRunAt: "2099-03-05T10:00:00.000Z" });
  });
});

describe("a de uma única vez", () => {
  const ONCE: Schedule = { ...SCHEDULE, mode: "once" };
  const once = (userId: string) => api.created(userId, { schedule: ONCE });
  const fire = async () => {
    at("2099-03-02T10:00:00.000Z");
    await api.sweep();
  };

  test("termina em concluída quando a execução dá certo, e não volta a rodar", async () => {
    const userId = newUser();
    const taskId = await once(userId);

    await fire();
    expect(await api.scheduled(userId, taskId)).toMatchObject({ status: "running" });
    await api.drain();

    const done = await api.scheduled(userId, taskId);
    expect(done).toMatchObject({ status: "completed", runs: [{ status: "completed" }] });
    expect(done.nextRunAt).toBeUndefined();
    expect(await api.tracked(userId)).toContainEqual(expect.objectContaining({ id: taskId, status: "completed" }));

    at("2099-03-09T10:00:00.000Z");
    await api.sweep();
    expect((await api.scheduled(userId, taskId)).runs).toHaveLength(1);
  });

  test("termina em falha quando a execução falha", async () => {
    const userId = newUser();
    const taskId = await once(userId);
    // Fora dos agentes e com o Hermes desligado neste ambiente, a execução falha.
    api.ai.route = "none";

    await fire();
    await api.drain();

    expect(await api.scheduled(userId, taskId)).toMatchObject({ status: "failed", runs: [{ status: "failed" }] });
  });

  test("cancelar a execução do horário encerra a tarefa em falha", async () => {
    const userId = newUser();
    const taskId = await once(userId);
    await fire();
    const runId = (await api.scheduled(userId, taskId)).runs[0]?.id ?? "";

    expect((await api.call("POST", `/api/requests/${runId}/cancel`, userId)).status).toBe(200);

    expect(await api.scheduled(userId, taskId)).toMatchObject({ status: "failed", runs: [{ status: "cancelled" }] });
  });

  test("executar agora antes do horário não a encerra: o horário ainda vem", async () => {
    const userId = newUser();
    const taskId = await once(userId);

    await api.started(userId, taskId);
    await api.drain();

    expect(await api.scheduled(userId, taskId)).toMatchObject({ status: "queued", nextRunAt: "2099-03-02T10:00:00.000Z" });
    await fire();
    await api.drain();
    expect(await api.scheduled(userId, taskId)).toMatchObject({ status: "completed" });
  });
});
