import { randomUUID } from "node:crypto";
import type { Schedule } from "@repo/contracts";
import { scheduledTaskSchema } from "@repo/contracts/schemas";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { newUser, SCHEDULE, startScheduledApi, type ScheduledApi } from "../testing/scheduled-api-kit";

/**
 * A tarefa agendada (spec #305, ADR 0036) pela API em HTTP, desde o S26 sobre o `agents.db` (o agente com o agendamento): criar,
 * ler, listar, recusar, o teto e o dono. O que a tarefa faz quando vence e do worker.
 */

let api: ScheduledApi;

beforeAll(async () => {
  api = await startScheduledApi();
}, 180_000);

afterAll(async () => {
  await api?.close();
});

const schedule = (patch: Partial<Schedule> = {}): Schedule => ({ ...SCHEDULE, ...patch });

const input = (patch: Record<string, unknown> = {}) => ({
  name: "Resumo da manhã",
  description: "Resuma o que está marcado para hoje.",
  schedule: schedule(),
  ...patch,
});

const create = (userId: string, body: unknown = input(), extra: Record<string, string> = {}) =>
  api.call("POST", "/api/requests/scheduled", userId, body, extra);

describe("criar e ler", () => {
  test("a leitura devolve numa resposta o que foi criado, o agendamento, o próximo instante e o histórico vazio; o id é o do agente", async () => {
    const userId = newUser();

    const taskId = await api.created(userId, { description: "Resuma o que está marcado para hoje." });
    const response = await api.call("GET", `/api/requests/scheduled/${taskId}`, userId);

    expect(response.status).toBe(200);
    expect(scheduledTaskSchema.safeParse(response.json).error).toBeUndefined();
    expect(response.json).toMatchObject({
      id: taskId,
      actor: "agent",
      kind: "cron",
      status: "preparing",
      name: "Resumo da manhã",
      description: "Resuma o que está marcado para hoje.",
      project: { name: "diario" },
      schedule: schedule(),
      nextRunAt: "2099-03-02T10:00:00.000Z",
      runs: [],
    });
    // Nasce no agents.db: o agente com a instrucao e a linha do agendamento, e nenhuma linha de agente no app.db.
    expect(await api.store.agents.get(taskId, userId)).toMatchObject({ name: "Resumo da manhã", config: { instruction: "Resuma o que está marcado para hoje." } });
    expect(await api.store.schedules.get(taskId, userId)).toMatchObject({ nextRunAt: new Date("2099-03-02T10:00:00.000Z"), enabled: true });
    expect((await api.query("SELECT id FROM tasks WHERE actor = 'agent' AND user_id = $1", [userId])).rows).toEqual([]);
  });

  test("a lista traz as tarefas do usuário, da mais nova para a mais antiga, e a lista de tarefas e a agenda não as trazem", async () => {
    const userId = newUser();
    const first = await api.created(userId, { name: "Primeira" });
    const second = await api.created(userId, { name: "Segunda" });
    await api.created(newUser(), { name: "De outra pessoa" });

    const listed = await api.listed(userId);

    expect(listed.map((task) => [task.id, task.name])).toEqual([[second, "Segunda"], [first, "Primeira"]]);
    expect(listed.every((task) => scheduledTaskSchema.safeParse(task).success)).toBe(true);
    expect((await api.call("GET", "/api/tasks/tracked", userId)).json).toEqual([]);
    expect((await api.call("GET", "/api/tasks?from=2000-01-01T00:00:00Z&to=2200-01-01T00:00:00Z", userId)).json).toEqual({ items: [] });
    expect((await api.call("GET", `/api/tasks/${first}`, userId)).status).toBe(404);
    expect(await api.listed(newUser())).toEqual([]);
  });

  test("nasce no projeto escolhido, que tem de ser do usuário", async () => {
    const userId = newUser();
    const project = await api.call("POST", "/api/projects", userId, { name: "rotinas" });

    const taskId = await api.created(userId, { projectId: project.json.id });
    expect((await api.scheduled(userId, taskId))).toMatchObject({ project: { id: project.json.id, name: "rotinas" } });
    expect((await api.listed(userId))[0]).toMatchObject({ project: { name: "rotinas" } });

    expect((await create(newUser(), input({ projectId: project.json.id }))).status).toBe(404);
  });

  test("a mesma Idempotency-Key não cria duas", async () => {
    const userId = newUser();
    const key = { "idempotency-key": randomUUID() };

    const first = await create(userId, input(), key);
    const again = await create(userId, input(), key);

    expect(again.json).toEqual(first.json);
    expect(await api.listed(userId)).toHaveLength(1);
  });

  test("a mesma Idempotency-Key com outro corpo é recusada com 422, e nada novo é criado", async () => {
    const userId = newUser();
    const key = { "idempotency-key": randomUUID() };
    await create(userId, input(), key);

    const other = await create(userId, input({ name: "Outro nome" }), key);

    expect(other.status).toBe(422);
    expect(await api.listed(userId)).toHaveLength(1);
  });

  test("o MCP cria como o formulário, e o detalhe traz o agendamento e o próximo instante que ele lê", async () => {
    const userId = newUser();

    const response = await create(userId, input(), { "x-braid-via": "mcp" });

    expect(response.status).toBe(201);
    expect(await api.scheduled(userId, response.json.taskId as string)).toMatchObject({ schedule: schedule(), nextRunAt: "2099-03-02T10:00:00.000Z" });
  });

  test("o histórico traz as 50 execuções mais recentes, da mais nova para a mais antiga, com o status do histórico", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    // Nada executa aqui: as execuções entram direto no banco, uma por minuto.
    for (let index = 0; index < 51; index += 1) {
      const instant = new Date(Date.UTC(2026, 0, 1, 0, index));
      await api.store.runs.record({
        userId, kind: "scheduled-run", agentId: taskId, status: index === 50 ? "failed" : "succeeded",
        startedAt: instant, finishedAt: new Date(instant.getTime() + 30_000), meta: { scheduledTaskId: taskId, attempt: index === 50 ? 3 : 1 },
      });
    }

    const runs = (await api.scheduled(userId, taskId)).runs;

    expect(runs).toHaveLength(50);
    expect(runs[0]).toMatchObject({ status: "failed", attempt: 3, startedAt: "2026-01-01T00:50:00.000Z", finishedAt: "2026-01-01T00:50:30.000Z" });
    expect(runs[1]).toMatchObject({ status: "completed", attempt: 1, startedAt: "2026-01-01T00:49:00.000Z" });
    expect(runs.at(-1)?.startedAt).toBe("2026-01-01T00:01:00.000Z");
  });
});

describe("os status derivados", () => {
  test("preparing até rodar, running com a execução aberta, queued aguardando e, na de uma vez, completed ou failed", async () => {
    const userId = newUser();
    const repeating = await api.created(userId);
    const once = await api.created(userId, { schedule: schedule({ mode: "once" }) });
    expect(await api.scheduled(userId, repeating)).toMatchObject({ status: "preparing" });

    await api.fire("2099-03-02T10:00:00.000Z");
    expect(await api.scheduled(userId, repeating)).toMatchObject({ status: "running", nextRunAt: "2099-03-03T10:00:00.000Z" });
    expect(await api.scheduled(userId, once)).toMatchObject({ status: "running" });

    await api.finish("succeeded");
    expect(await api.scheduled(userId, repeating)).toMatchObject({ status: "queued", runs: [{ status: "completed", attempt: 1 }] });
    const done = await api.scheduled(userId, once);
    expect(done).toMatchObject({ status: "completed" });
    expect(done.nextRunAt).toBeUndefined();
    expect(done.finishedAt).toBeDefined();
  });

  test("a de uma única vez cuja execução falhou ou foi cancelada termina em failed", async () => {
    const userId = newUser();
    const failing = await api.created(userId, { schedule: schedule({ mode: "once" }) });
    await api.fire("2099-03-02T10:00:00.000Z");
    await api.finish("failed");
    // Falhou e o varredor ainda não decidiu a nova tentativa: segue aguardando (não pisca para failed).
    expect(await api.scheduled(userId, failing)).toMatchObject({ status: "queued", runs: [{ status: "failed" }] });
    const [run] = (await api.scheduled(userId, failing)).runs;
    await api.store.schedules.settle(failing, run?.id ?? "", null);
    expect(await api.scheduled(userId, failing)).toMatchObject({ status: "failed" });

    const cancelled = await api.created(userId, { schedule: schedule({ mode: "once" }) });
    await api.fire("2099-03-02T10:00:00.000Z");
    const [cancelledRun] = (await api.scheduled(userId, cancelled)).runs;
    await api.store.jobs.requestCancel(cancelledRun?.id ?? "", userId);
    expect(await api.scheduled(userId, cancelled)).toMatchObject({ status: "failed", runs: [{ status: "cancelled" }] });
  });
});

describe("só o dono enxerga", () => {
  test("para outro usuário a tarefa agendada não é encontrada, em nenhuma das leituras", async () => {
    const taskId = await api.created(newUser());
    const other = newUser();

    expect((await api.call("GET", `/api/requests/scheduled/${taskId}`, other)).status).toBe(404);
    expect((await api.call("GET", `/api/tasks/${taskId}`, other)).status).toBe(404);
    expect((await api.call("GET", `/api/requests/${taskId}`, other)).status).toBe(404);
  });

  test("o que não existe e o que não é tarefa agendada também não são encontrados", async () => {
    const userId = newUser();
    const common = await api.call("POST", "/api/tasks", userId, { name: "Dentista" });

    expect((await api.call("GET", "/api/requests/scheduled/nao-existe", userId)).status).toBe(404);
    expect((await api.call("GET", `/api/requests/scheduled/${common.json.taskId}`, userId)).status).toBe(404);
  });

  test("a tarefa agendada não se cancela como um pedido", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);

    const response = await api.call("POST", `/api/requests/${taskId}/cancel`, userId);

    expect(response).toEqual({ status: 409, json: { error: "A tarefa agendada não se cancela: cancele a execução em andamento." } });
    expect((await api.call("POST", `/api/requests/${taskId}/cancel`, newUser())).status).toBe(404);
  });
});

describe("o que é recusado", () => {
  test.each([
    ["sem agendamento", { schedule: undefined }, "Agendamento incompleto ou inválido."],
    ["agendamento sem um campo", { schedule: { ...schedule(), time: undefined } }, "Agendamento incompleto ou inválido."],
    ["modo que não existe", { schedule: { ...schedule(), mode: "sometimes" } }, "Agendamento incompleto ou inválido."],
    // Os números são inteiros também no modo que não os usa: os clientes os leem como inteiros.
    ["intervalo quebrado numa de uma única vez", { schedule: schedule({ mode: "once", interval: 1.5 }) }, "Agendamento incompleto ou inválido."],
    ["dia do mês quebrado num cron", { schedule: schedule({ mode: "cron", monthDay: 2.5 }) }, "Agendamento incompleto ou inválido."],
    ["semana sem dia", { schedule: schedule({ frequency: "weekly", weekdays: 0 }) }, "Escolha um dia da semana."],
    ["expressão cron errada", { schedule: schedule({ mode: "cron", expression: "7h todo dia" }) }, "Use cinco campos: minuto, hora, dia, mês e dia da semana."],
    ["de 5 em 5 minutos", { schedule: schedule({ mode: "cron", expression: "*/5 * * * *" }) }, "Deixe pelo menos 15 minutos entre uma execução e outra."],
    ["uma vez, no passado", { schedule: schedule({ mode: "once", date: "2020-01-01" }) }, "Esse horário já passou."],
    ["sem nome", { name: "  " }, "Dê um nome à tarefa agendada."],
    ["sem instrução", { description: "" }, "Escreva a instrução para a IA, com até 4000 caracteres."],
  ])("%s: 400 com a mensagem em português, e nada é criado", async (_case, patch, message) => {
    const userId = newUser();

    const response = await create(userId, input(patch));

    expect(response).toEqual({ status: 400, json: { error: message } });
    expect(await api.listed(userId)).toEqual([]);
    expect(await api.store.schedules.list(userId)).toEqual([]);
  });

  test("a 21ª tarefa agendada ativa é recusada; a que terminou não conta, nem as de outra pessoa", async () => {
    const userId = newUser();
    const ids: string[] = [];
    for (let index = 0; index < 19; index += 1) ids.push(await api.created(userId));
    // A de uma única vez que já rodou e terminou bem sai da conta quando o varredor a assenta.
    const once = await api.created(userId, { schedule: schedule({ mode: "once" }) });

    // Dois pedidos ao mesmo tempo disputam a vaga que sobrou... mas já são 20: nenhum passa.
    const both = await Promise.all([create(userId), create(userId)]);

    expect(both.map((response) => response.status)).toEqual([409, 409]);
    expect(both[0]?.json).toEqual({ error: "Você já tem 20 tarefas agendadas ativas, o máximo permitido.", code: "scheduled_limit" });
    expect((await create(newUser())).status).toBe(201);

    await api.fire("2099-03-02T10:00:00.000Z");
    await api.finish("succeeded");
    expect(await api.scheduled(userId, once)).toMatchObject({ status: "completed" });
    // Uma vaga, dois pedidos: um passa e o outro não.
    const race = await Promise.all([create(userId), create(userId)]);
    expect(race.map((response) => response.status).sort()).toEqual([201, 409]);
  });
});
