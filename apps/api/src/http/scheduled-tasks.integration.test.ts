import { randomUUID } from "node:crypto";
import type { Schedule } from "@repo/contracts";
import { scheduledTaskSchema } from "@repo/contracts/schemas";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createSqliteTestContext, type SqliteTestContext } from "../infrastructure/persistence/testing/sqlite-test-context";
import { createApiTestApp, type ApiTestApp } from "../testing/create-api-test-app";

/** A tarefa agendada (spec #305, ADR 0036) pela API em HTTP e com o SQLite de verdade: criar e ler. */

const GATEWAY_KEY = "scheduled-tasks-gateway-key-0123456789ab";
let ctx: SqliteTestContext;
let app: ApiTestApp;

const session = (userId: string): Record<string, string> => ({
  "x-auth-gateway-key": GATEWAY_KEY,
  "x-auth-user-id": userId,
  "x-auth-session-id": `session-${userId}`,
});

const newUser = () => `scheduled-user-${randomUUID()}`;

async function call(method: string, path: string, userId: string, body?: unknown, extra: Record<string, string> = {}) {
  const headers: Record<string, string> = { ...session(userId), ...extra };
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${app.url}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, json: (text ? JSON.parse(text) : undefined) as Record<string, unknown> };
}

/** Todo dia as 07:00 de Sao Paulo (10:00 UTC), a partir de um dia longe o bastante para o teste nao envelhecer. */
function schedule(patch: Partial<Schedule> = {}): Schedule {
  return {
    mode: "repeat",
    date: "2099-03-02",
    time: "07:00",
    frequency: "daily",
    interval: 1,
    weekdays: 0b0111110,
    monthDay: 2,
    expression: "0 7 * * 1-5",
    timeZone: "America/Sao_Paulo",
    ...patch,
  };
}

const input = (patch: Record<string, unknown> = {}) => ({
  name: "Resumo da manhã",
  description: "Resuma o que está marcado para hoje.",
  schedule: schedule(),
  ...patch,
});

const create = (userId: string, body: unknown = input(), extra: Record<string, string> = {}) =>
  call("POST", "/api/requests/scheduled", userId, body, extra);

async function created(userId: string, patch: Record<string, unknown> = {}): Promise<string> {
  const response = await create(userId, input(patch));
  expect(response.status, JSON.stringify(response.json)).toBe(201);
  return response.json.taskId as string;
}

const read = (userId: string, taskId: string) => call("GET", `/api/requests/scheduled/${taskId}`, userId);

const tracked = async (userId: string) =>
  (await call("GET", "/api/tasks/tracked", userId)).json as unknown as { id: string; kind: string }[];

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  app = await createApiTestApp({
    API_DATABASE_PATH: ctx.path,
    AUTH_INTERNAL_SERVICE_KEY: GATEWAY_KEY,
    API_HOST: "0.0.0.0",
    AI_AUTOMATION: "off",
    AI_JOBS_POLL_MS: "60000",
    OPENROUTER_API_KEY: "",
    ANTHROPIC_API_KEY: "",
    OPENAI_API_KEY: "",
    OPENCODE_GO_API_KEY: "",
  });
}, 180_000);

afterAll(async () => {
  await app?.close();
  await ctx?.stop();
});

describe("criar e ler", () => {
  test("a leitura devolve numa resposta o que foi criado, o agendamento, o próximo instante e o histórico vazio", async () => {
    const userId = newUser();

    const taskId = await created(userId);
    const response = await read(userId, taskId);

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
  });

  test("a lista de tarefas e a leitura da tarefa trazem o agendamento, e a agenda não traz a tarefa", async () => {
    const userId = newUser();
    const taskId = await created(userId);

    expect(await tracked(userId)).toEqual([expect.objectContaining({ id: taskId, kind: "cron", status: "preparing", schedule: schedule() })]);
    expect((await call("GET", `/api/tasks/${taskId}`, userId)).json).toMatchObject({ schedule: schedule(), subtaskIds: [] });
    const agenda = await call("GET", "/api/tasks?from=2000-01-01T00:00:00Z&to=2200-01-01T00:00:00Z", userId);
    expect(agenda.json).toEqual({ items: [] });
  });

  test("nasce no projeto escolhido, que tem de ser do usuário", async () => {
    const userId = newUser();
    const project = await call("POST", "/api/projects", userId, { name: "rotinas" });

    const taskId = await created(userId, { projectId: project.json.id });
    expect((await read(userId, taskId)).json).toMatchObject({ project: { id: project.json.id, name: "rotinas" } });

    expect((await create(newUser(), input({ projectId: project.json.id }))).status).toBe(404);
  });

  test("a mesma Idempotency-Key não cria duas", async () => {
    const userId = newUser();
    const key = { "idempotency-key": randomUUID() };

    const first = await create(userId, input(), key);
    const again = await create(userId, input(), key);

    expect(again.json).toEqual(first.json);
    expect(await tracked(userId)).toHaveLength(1);
  });

  test("o histórico traz as 50 execuções mais recentes, da mais nova para a mais antiga", async () => {
    const userId = newUser();
    const taskId = await created(userId);
    const { rows } = await ctx.query<{ project_id: string }>("SELECT project_id FROM tasks WHERE id = $1", [taskId]);
    // Nada executa ainda: as execuções entram direto no banco, uma por minuto.
    for (let index = 0; index < 51; index += 1) {
      const runId = `${taskId}-run-${String(index).padStart(2, "0")}`;
      const instant = `2026-01-01T00:${String(index).padStart(2, "0")}:00.000Z`;
      await ctx.query(
        "INSERT INTO tasks (id, user_id, project_id, actor, kind, status, name, started_at, finished_at) VALUES ($1, $2, $3, 'agent', 'cron_run', 'completed', 'Execução', $4, $5)",
        [runId, userId, rows[0]?.project_id, instant, instant.replace(":00.000Z", ":30.000Z")],
      );
      await ctx.query("INSERT INTO task_task_relation (from_task_id, to_task_id, relation) VALUES ($1, $2, 'subtask')", [taskId, runId]);
    }

    const runs = (await read(userId, taskId)).json.runs as { id: string }[];

    expect(runs).toHaveLength(50);
    expect(runs[0]).toEqual({
      id: `${taskId}-run-50`, status: "completed", attempt: 1,
      startedAt: "2026-01-01T00:50:00.000Z", finishedAt: "2026-01-01T00:50:30.000Z",
    });
    expect(runs.at(-1)?.id).toBe(`${taskId}-run-01`);
  });
});

describe("só o dono enxerga", () => {
  test("para outro usuário a tarefa agendada não é encontrada, em nenhuma das leituras", async () => {
    const taskId = await created(newUser());
    const other = newUser();

    expect((await read(other, taskId)).status).toBe(404);
    expect((await call("GET", `/api/tasks/${taskId}`, other)).status).toBe(404);
    expect((await call("GET", `/api/requests/${taskId}`, other)).status).toBe(404);
    expect(await tracked(other)).toEqual([]);
  });

  test("o que não existe e o que não é tarefa agendada também não são encontrados", async () => {
    const userId = newUser();
    const common = await call("POST", "/api/tasks", userId, { name: "Dentista" });

    expect((await read(userId, "nao-existe")).status).toBe(404);
    expect((await read(userId, common.json.taskId as string)).status).toBe(404);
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
    expect(await tracked(userId)).toEqual([]);
  });

  test("a 21ª tarefa agendada ativa é recusada; a que terminou não conta, nem as de outra pessoa", async () => {
    const userId = newUser();
    const ids: string[] = [];
    for (let index = 0; index < 19; index += 1) ids.push(await created(userId));

    // Dois pedidos ao mesmo tempo disputam a vigésima vaga.
    const both = await Promise.all([create(userId), create(userId)]);

    expect(both.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(both.find((response) => response.status === 409)?.json).toEqual({
      error: "Você já tem 20 tarefas agendadas ativas, o máximo permitido.",
      code: "scheduled_limit",
    });
    expect((await create(newUser())).status).toBe(201);

    // A de uma única vez que acabou sai da conta.
    await ctx.query("UPDATE tasks SET status = 'completed' WHERE id = $1", [ids[0]]);
    expect((await create(userId)).status).toBe(201);
    expect((await create(userId)).status).toBe(409);
  });
});
