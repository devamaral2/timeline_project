import { randomUUID } from "node:crypto";
import type { RequestDto, Schedule, ScheduledTaskDto } from "@repo/contracts";
import { requestSchema, scheduledTaskSchema } from "@repo/contracts/schemas";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { createSqliteTestContext, type SqliteTestContext } from "../infrastructure/persistence/testing/sqlite-test-context";
import { createApiTestApp, type ApiTestApp } from "../testing/create-api-test-app";

/**
 * A execucao agendada (spec #305, ADR 0035) pela API em HTTP, do disparo manual ao fim, com o SQLite de verdade e a
 * fila andando na mao. A IA e simulada na saida da rede: o JEV de entrada e o modelo dos agentes dos passos.
 */

const GATEWAY_KEY = "scheduled-runs-gateway-key-0123456789abc";
let ctx: SqliteTestContext;
let app: ApiTestApp;

/** O que a IA simulada responde: o destino que o JEV escolhe e o que o agente de escrita devolve. */
let ai: { route: "write" | "none"; entity: Record<string, unknown> };

const realFetch = globalThis.fetch;

async function simulatedAi(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname === "127.0.0.1") return realFetch(input, init);
  const body = JSON.parse(String(init?.body ?? "{}")) as { questions?: Record<string, unknown> };
  if (body.questions) {
    const answers = Object.fromEntries(Object.keys(body.questions).map((name) => {
      const choice = name === ai.route ? "yes" : "no";
      return [name, { type: "choice", choice, confidence: 0.99, probabilities: { [choice]: 0.99 } }];
    }));
    return Response.json({ model: "jev-simulado", answers });
  }
  if (url.hostname === "openrouter.ai") {
    return Response.json({ choices: [{ message: { content: JSON.stringify(ai.entity) } }] });
  }
  throw new Error(`Chamada de rede nao simulada: ${url.hostname}`);
}

const newUser = () => `scheduled-run-user-${randomUUID()}`;

async function call(method: string, path: string, userId: string, body?: unknown, extra: Record<string, string> = {}) {
  const headers: Record<string, string> = {
    "x-auth-gateway-key": GATEWAY_KEY,
    "x-auth-user-id": userId,
    "x-auth-session-id": `session-${userId}`,
    ...extra,
  };
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await realFetch(`${app.url}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, json: (text ? JSON.parse(text) : undefined) as Record<string, unknown> };
}

/** Todo dia as 07:00 de Sao Paulo (10:00 UTC), a partir de um dia longe o bastante para o teste nao envelhecer. */
const SCHEDULE: Schedule = {
  mode: "repeat", date: "2099-03-02", time: "07:00", frequency: "daily", interval: 1,
  weekdays: 0b0111110, monthDay: 2, expression: "0 7 * * 1-5", timeZone: "America/Sao_Paulo",
};
const NEXT_RUN_AT = "2099-03-02T10:00:00.000Z";

async function created(userId: string, patch: Record<string, unknown> = {}): Promise<string> {
  const response = await call("POST", "/api/requests/scheduled", userId, {
    name: "Resumo da manhã", description: "Anote o que preciso fazer hoje.", schedule: SCHEDULE, ...patch,
  });
  expect(response.status, JSON.stringify(response.json)).toBe(201);
  return response.json.taskId as string;
}

const runNow = (userId: string, taskId: string, extra: Record<string, string> = {}) =>
  call("POST", `/api/requests/scheduled/${taskId}/runs`, userId, undefined, extra);

async function started(userId: string, taskId: string): Promise<string> {
  const response = await runNow(userId, taskId);
  expect(response.status, JSON.stringify(response.json)).toBe(202);
  return response.json.runId as string;
}

async function scheduled(userId: string, taskId: string): Promise<ScheduledTaskDto> {
  const response = await call("GET", `/api/requests/scheduled/${taskId}`, userId);
  expect(response.status).toBe(200);
  expect(scheduledTaskSchema.safeParse(response.json).error).toBeUndefined();
  return response.json as unknown as ScheduledTaskDto;
}

async function request(userId: string, id: string): Promise<RequestDto> {
  const response = await call("GET", `/api/requests/${id}`, userId);
  expect(response.status).toBe(200);
  expect(requestSchema.safeParse(response.json).error).toBeUndefined();
  return response.json as unknown as RequestDto;
}

const tracked = async (userId: string) =>
  (await call("GET", "/api/tasks/tracked", userId)).json as unknown as { id: string; status: string }[];

/** Anda a fila ate nao sobrar job: despacho, passos e finalizacao sao jobs separados. */
async function drain(): Promise<void> {
  for (let pass = 0; pass < 20; pass += 1) {
    await app.runtime.jobs.tick();
    await app.runtime.jobs.idle();
    const { rows } = await ctx.query<{ total: number }>("SELECT count(*) AS total FROM jobs WHERE status IN ('queued', 'running')");
    if (Number(rows[0]?.total) === 0) return;
  }
  throw new Error("A fila nao esvaziou");
}

const NOTHING = { tasks: [], artifacts: [], series: [], taskEdits: [], artifactEdits: [], seriesEdits: [], query: null };

const NEW_TASK = {
  kind: "common", status: "todo", priority: null, longRunning: null, startedAt: null, estimatedFinishAt: null, description: null,
};

const KEEP = {
  name: null, kind: null, status: null, priority: null, startedAt: null, estimatedFinishAt: null, finishedAt: null,
  description: null, tags: null,
};

beforeAll(async () => {
  // Antes de subir a API: os clientes de IA guardam o `fetch` quando sao criados.
  vi.stubGlobal("fetch", simulatedAi);
  ctx = await createSqliteTestContext();
  app = await createApiTestApp({
    API_DATABASE_PATH: ctx.path,
    AUTH_INTERNAL_SERVICE_KEY: GATEWAY_KEY,
    API_HOST: "0.0.0.0",
    AI_AUTOMATION: "off",
    AI_JOBS_POLL_MS: "60000",
    JEV_API_KEY: "jev-simulado",
    OPENROUTER_API_KEY: "openrouter-simulado",
    OPENROUTER_MODEL: "simulado/modelo",
    ANTHROPIC_API_KEY: "",
    OPENAI_API_KEY: "",
  });
}, 180_000);

afterAll(async () => {
  await app?.close();
  await ctx?.stop();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  ai = { route: "write", entity: { ...NOTHING, tasks: [{ ...NEW_TASK, name: "Pagar o aluguel" }] } };
});

afterEach(async () => {
  await drain();
});

describe("executar agora", () => {
  test("do disparo ao fim: nasce a execução, roda a instrução e o que ela cria e altera fica ligado a ela", async () => {
    const userId = newUser();
    const project = await call("POST", "/api/projects", userId, { name: "rotinas" });
    const existing = (await call("POST", "/api/tasks", userId, { name: "Dentista", status: "todo" })).json.taskId as string;
    const taskId = await created(userId, { projectId: project.json.id });
    ai.entity = {
      ...NOTHING,
      tasks: [{ ...NEW_TASK, name: "Pagar o aluguel" }],
      artifacts: [{ name: "Resumo de hoje", content: "Aluguel e dentista." }],
      taskEdits: [{ ...KEEP, id: existing, priority: "high" }],
    };

    const runId = await started(userId, taskId);

    // Antes de a fila andar, a tarefa agendada já está em execução, na lista e no detalhe.
    expect(await scheduled(userId, taskId)).toMatchObject({
      status: "running", nextRunAt: NEXT_RUN_AT, runs: [{ id: runId, status: "preparing" }],
    });
    expect(await tracked(userId)).toContainEqual(expect.objectContaining({ id: taskId, status: "running" }));

    await drain();

    const run = await request(userId, runId);
    expect(run).toMatchObject({
      kind: "cron_run", route: "steps", status: "completed", text: "Anote o que preciso fazer hoje.", project: { name: "rotinas" },
    });
    expect(run.situation).toBeUndefined();
    expect(run.entities).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "task", name: "Pagar o aluguel", operation: "create" }),
      expect.objectContaining({ kind: "artifact", name: "Resumo de hoje", operation: "create" }),
      expect.objectContaining({ kind: "task", id: existing, operation: "update" }),
    ]));

    const after = await scheduled(userId, taskId);
    expect(after).toMatchObject({ status: "queued", nextRunAt: NEXT_RUN_AT });
    expect(after.runs).toEqual([{ id: runId, status: "completed", startedAt: expect.any(String), finishedAt: expect.any(String) }]);

    // A execução é subtarefa da agendada e herda o projeto.
    const asTask = (await call("GET", `/api/tasks/${runId}`, userId)).json;
    expect(asTask).toMatchObject({ kind: "cron_run", name: "Resumo da manhã", parentTaskId: taskId, project: { name: "rotinas" } });

    // Nenhuma lista mostra a execução, nem o detalhe do que ela criou: um app antigo não conhece o tipo.
    expect((await tracked(userId)).map((task) => task.id)).not.toContain(runId);
    const listed = (await call("GET", "/api/requests", userId)).json as unknown as { id: string }[];
    expect(listed.map((item) => item.id)).not.toContain(runId);
    const createdTask = run.entities.find((entity) => entity.name === "Pagar o aluguel");
    expect((await call("GET", `/api/tasks/${createdTask?.id}`, userId)).json.requests).toEqual([]);
    expect((await call("GET", `/api/tasks/${existing}`, userId)).json.requests).toEqual([]);
  });

  test("o que os agentes não reconhecem cai no mesmo fallback de um pedido digitado, e a agendada volta a aguardar", async () => {
    const userId = newUser();
    const taskId = await created(userId);
    ai.route = "none";

    const runId = await started(userId, taskId);
    await drain();

    // Com o Hermes desligado neste ambiente, a execução termina com o aviso de sempre.
    expect(await request(userId, runId)).toMatchObject({ route: "hermes", status: "failed", errorCode: "unavailable" });
    expect(await scheduled(userId, taskId)).toMatchObject({ status: "queued", nextRunAt: NEXT_RUN_AT });
  });

  test("com uma execução aberta responde conflito; terminada, aceita outra, com a mais nova primeiro no histórico", async () => {
    const userId = newUser();
    const taskId = await created(userId);

    const both = await Promise.all([runNow(userId, taskId), runNow(userId, taskId)]);

    expect(both.map((response) => response.status).sort()).toEqual([202, 409]);
    expect(both.find((response) => response.status === 409)?.json).toEqual({ error: "Já há uma execução em andamento." });
    expect((await scheduled(userId, taskId)).runs).toHaveLength(1);

    await drain();
    const second = await started(userId, taskId);

    const { runs } = await scheduled(userId, taskId);
    expect(runs).toHaveLength(2);
    expect(runs[0]).toMatchObject({ id: second });
  });

  test("a mesma Idempotency-Key devolve a mesma execução, mesmo depois de ela terminar", async () => {
    const userId = newUser();
    const taskId = await created(userId);
    const key = { "idempotency-key": randomUUID() };

    const first = await runNow(userId, taskId, key);
    const whileOpen = await runNow(userId, taskId, key);
    await drain();
    const after = await runNow(userId, taskId, key);

    expect(first.status).toBe(202);
    expect([whileOpen, after]).toEqual([first, first]);
    expect((await scheduled(userId, taskId)).runs).toHaveLength(1);
  });

  test("para outro usuário, e para o que não é tarefa agendada, não há o que executar", async () => {
    const userId = newUser();
    const taskId = await created(userId);
    const common = (await call("POST", "/api/tasks", userId, { name: "Dentista" })).json.taskId as string;

    expect((await runNow(newUser(), taskId)).status).toBe(404);
    expect((await runNow(userId, common)).status).toBe(404);
    expect((await runNow(userId, "nao-existe")).status).toBe(404);
    expect((await scheduled(userId, taskId)).runs).toEqual([]);
  });
});

describe("cancelar", () => {
  const cancel = (userId: string, id: string) => call("POST", `/api/requests/${id}/cancel`, userId);

  test("a execução é cancelada, a agendada volta a aguardar e continua podendo rodar", async () => {
    const userId = newUser();
    const taskId = await created(userId);
    const runId = await started(userId, taskId);

    const response = await cancel(userId, runId);

    expect(response).toMatchObject({ status: 200, json: { id: runId, status: "cancelled", errorCode: "cancelled" } });
    expect(response.json).not.toHaveProperty("situation");
    expect(await scheduled(userId, taskId)).toMatchObject({ status: "queued", nextRunAt: NEXT_RUN_AT });
    await drain();
    expect((await request(userId, runId)).entities).toEqual([]);
    expect((await runNow(userId, taskId)).status).toBe(202);
  });

  test("a tarefa agendada não se cancela como um pedido, com ou sem execução aberta", async () => {
    const userId = newUser();
    const taskId = await created(userId);

    expect(await cancel(userId, taskId)).toEqual({
      status: 409, json: { error: "A tarefa agendada não se cancela: cancele a execução em andamento." },
    });
    expect(await scheduled(userId, taskId)).toMatchObject({ status: "preparing" });

    const runId = await started(userId, taskId);
    expect((await cancel(userId, taskId)).status).toBe(409);
    expect(await scheduled(userId, taskId)).toMatchObject({ status: "running", runs: [{ id: runId, status: "preparing" }] });
  });
});
