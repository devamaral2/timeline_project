import type { Schedule } from "@repo/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { newUser, NEW_TASK, NOTHING, SCHEDULE, startScheduledApi, type ScheduledApi } from "../testing/scheduled-api-kit";

/** Editar a tarefa agendada (spec #305, ADR 0036) pela API em HTTP, com o relogio controlado. */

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

/** O que a pessoa manda ao salvar: os mesmos campos da criacao, com o que ela mudou. */
const input = (patch: Record<string, unknown> = {}) => ({
  name: "Resumo da manhã", description: "Anote o que preciso fazer hoje.", schedule: SCHEDULE, ...patch,
});

const edit = (userId: string, taskId: string, patch: Record<string, unknown> = {}) =>
  api.call("PUT", `/api/requests/scheduled/${taskId}`, userId, input(patch));

async function edited(userId: string, taskId: string, patch: Record<string, unknown> = {}): Promise<void> {
  const response = await edit(userId, taskId, patch);
  expect(response.status, JSON.stringify(response.json)).toBe(204);
}

/** Leva o relogio ate `iso`, deixa a API disparar o que venceu e roda o que ela disparou. */
async function fireAt(iso: string): Promise<void> {
  at(iso);
  await api.sweep();
  await api.drain();
}

/** Todo dia as 09:00 de Sao Paulo (12:00 UTC). */
const AT_NINE: Schedule = { ...SCHEDULE, time: "09:00" };
/** Uma vez, em 2 de marco de 2099 as 07:00 de Sao Paulo. */
const ONCE: Schedule = { ...SCHEDULE, mode: "once" };

describe("editar", () => {
  test("nome, instrução e projeto mudam, e a próxima execução usa a instrução nova", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    const project = await api.call("POST", "/api/projects", userId, { name: "rotinas" });

    await edited(userId, taskId, { name: "Resumo da tarde", description: "Anote o que ficou para amanhã.", projectId: project.json.id });

    expect(await api.scheduled(userId, taskId)).toMatchObject({
      name: "Resumo da tarde",
      description: "Anote o que ficou para amanhã.",
      project: { name: "rotinas" },
      status: "preparing",
      schedule: SCHEDULE,
      nextRunAt: "2099-03-02T10:00:00.000Z",
    });
    await fireAt("2099-03-02T10:00:00.000Z");
    const [run] = (await api.scheduled(userId, taskId)).runs;
    expect(await api.request(userId, run?.id ?? "")).toMatchObject({ text: "Anote o que ficou para amanhã." });
  });

  test("editar o agendamento recalcula o próximo instante: o horário antigo não dispara e o novo sim", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);

    await edited(userId, taskId, { schedule: AT_NINE });

    expect(await api.scheduled(userId, taskId)).toMatchObject({ schedule: AT_NINE, nextRunAt: "2099-03-02T12:00:00.000Z" });
    await fireAt("2099-03-02T10:00:00.000Z");
    expect((await api.scheduled(userId, taskId)).runs).toEqual([]);
    await fireAt("2099-03-02T12:00:00.000Z");
    expect((await api.scheduled(userId, taskId)).runs).toHaveLength(1);
  });

  test("sem mudar o agendamento, o horário que já venceu continua devido", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    at("2099-03-02T10:00:10.000Z");

    await edited(userId, taskId, { name: "Resumo" });

    expect(await api.scheduled(userId, taskId)).toMatchObject({ nextRunAt: "2099-03-02T10:00:00.000Z" });
  });

  test("editar o agendamento abandona a nova tentativa que esperava", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    api.ai.route = "none";
    api.ai.hermes = "refused";
    await fireAt("2099-03-02T10:00:00.000Z");
    expect((await api.scheduled(userId, taskId)).runs).toMatchObject([{ status: "failed", attempt: 1 }]);
    expect(await api.retryOf(taskId)).toEqual({ at: "2099-03-02T10:05:00.000Z", attempt: 2 });

    await edited(userId, taskId, { schedule: AT_NINE });
    await fireAt("2099-03-02T10:05:00.000Z");

    expect((await api.scheduled(userId, taskId)).runs).toHaveLength(1);
  });

  test("a execução que já rodava quando o agendamento mudou não ganha nova tentativa", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    api.ai.route = "none";
    api.ai.hermes = "refused";
    await api.started(userId, taskId);

    await edited(userId, taskId, { description: "Instrução nova.", schedule: AT_NINE });
    await api.drain();

    expect((await api.scheduled(userId, taskId)).runs).toMatchObject([{ status: "failed" }]);
    expect(await api.retryOf(taskId)).toBeNull();
    await fireAt("2099-03-01T12:05:00.000Z");
    expect((await api.scheduled(userId, taskId)).runs).toHaveLength(1);
  });

  test("um corpo só com o agendamento mantém o nome, a instrução e o projeto gravados", async () => {
    const userId = newUser();
    const project = await api.call("POST", "/api/projects", userId, { name: "rotinas" });
    const taskId = await api.created(userId, { projectId: project.json.id });
    const put = (body: unknown) => api.call("PUT", `/api/requests/scheduled/${taskId}`, userId, body);

    const response = await put({ schedule: AT_NINE });

    expect(response.status, JSON.stringify(response.json)).toBe(204);
    expect(await api.scheduled(userId, taskId)).toMatchObject({
      name: "Resumo da manhã", description: "Anote o que preciso fazer hoje.", project: { name: "rotinas" },
      schedule: AT_NINE, nextRunAt: "2099-03-02T12:00:00.000Z",
    });
    // As validações do agendamento valem; um corpo pela metade e a criação sem os campos continuam recusados.
    expect((await put({ schedule: { ...SCHEDULE, mode: "once", date: "2020-01-01" } })).json)
      .toEqual({ error: "Esse horário já passou." });
    expect((await put({ schedule: SCHEDULE, name: "Pela metade" })).status).toBe(400);
    expect((await api.call("POST", "/api/requests/scheduled", userId, { schedule: SCHEDULE })).status).toBe(400);
    expect(await api.scheduled(userId, taskId)).toMatchObject({ name: "Resumo da manhã", schedule: AT_NINE });
  });

  test("reagendar durante o \"Executar agora\" que passou do teto respeita as 20 ativas", async () => {
    const userId = newUser();
    const taskId = await api.created(userId, { schedule: ONCE });
    await fireAt("2099-03-02T10:00:00.000Z");
    const others: string[] = [];
    for (let index = 0; index < 20; index += 1) others.push(await api.created(userId));
    await api.started(userId, taskId);
    const tomorrow: Schedule = { ...ONCE, date: "2099-03-03" };

    expect((await edit(userId, taskId, { schedule: tomorrow })).status).toBe(409);
    // O que não mexe no agendamento continua valendo, e com uma vaga o reagendamento passa.
    await edited(userId, taskId, { name: "Arquivo", schedule: ONCE });
    await api.call("DELETE", `/api/requests/scheduled/${others[0]}`, userId);
    await edited(userId, taskId, { schedule: tomorrow });
  });

  test("a de uma única vez já terminada volta a aguardar e roda no horário novo", async () => {
    const userId = newUser();
    const taskId = await api.created(userId, { schedule: ONCE });
    await fireAt("2099-03-02T10:00:00.000Z");
    expect(await api.scheduled(userId, taskId)).toMatchObject({ status: "completed" });

    // Só o nome não a faz voltar: o horário dela já passou.
    await edited(userId, taskId, { name: "Outro nome", schedule: ONCE });
    expect(await api.scheduled(userId, taskId)).toMatchObject({ name: "Outro nome", status: "completed" });

    const tomorrow: Schedule = { ...ONCE, date: "2099-03-03" };
    await edited(userId, taskId, { schedule: tomorrow });

    const waiting = await api.scheduled(userId, taskId);
    expect(waiting).toMatchObject({ status: "queued", nextRunAt: "2099-03-03T10:00:00.000Z" });
    expect(waiting.finishedAt).toBeUndefined();
    await fireAt("2099-03-03T10:00:00.000Z");
    const after = await api.scheduled(userId, taskId);
    expect(after.runs).toHaveLength(2);
    expect(after).toMatchObject({ status: "completed" });
  });

  test("voltar a aguardar respeita o teto de 20 ativas", async () => {
    const userId = newUser();
    const taskId = await api.created(userId, { schedule: ONCE });
    await fireAt("2099-03-02T10:00:00.000Z");
    for (let index = 0; index < 20; index += 1) await api.created(userId);

    const response = await edit(userId, taskId, { schedule: { ...ONCE, date: "2099-03-03" } });

    expect(response).toEqual({
      status: 409,
      json: { error: "Você já tem 20 tarefas agendadas ativas, o máximo permitido.", code: "scheduled_limit" },
    });
    expect(await api.scheduled(userId, taskId)).toMatchObject({ status: "completed", schedule: ONCE });
    // A que está encerrada não ocupa vaga, e as outras mudanças dela continuam valendo.
    await edited(userId, taskId, { name: "Arquivo", schedule: ONCE });
  });

  test.each([
    ["semana sem dia", { schedule: { ...SCHEDULE, frequency: "weekly", weekdays: 0 } }, 400],
    ["uma vez, no passado", { schedule: { ...SCHEDULE, mode: "once", date: "2020-01-01" } }, 400],
    ["sem nome", { name: " " }, 400],
    ["projeto que não existe", { projectId: "nao-existe" }, 404],
  ])("%s: é recusado, e a tarefa agendada fica como estava", async (_case, patch, status) => {
    const userId = newUser();
    const taskId = await api.created(userId);

    expect((await edit(userId, taskId, { name: "Outro", ...patch })).status).toBe(status);

    expect(await api.scheduled(userId, taskId)).toMatchObject({ name: "Resumo da manhã", schedule: SCHEDULE });
  });

  test("a de outra pessoa e o que não é tarefa agendada não são encontrados", async () => {
    const owner = newUser();
    const taskId = await api.created(owner);
    const other = newUser();
    const common = await api.call("POST", "/api/tasks", other, { name: "Dentista" });

    expect((await edit(other, taskId, { name: "Minha" })).status).toBe(404);
    expect((await edit(other, common.json.taskId as string)).status).toBe(404);
    expect((await edit(other, "nao-existe")).status).toBe(404);
    expect(await api.scheduled(owner, taskId)).toMatchObject({ name: "Resumo da manhã" });
  });
});
