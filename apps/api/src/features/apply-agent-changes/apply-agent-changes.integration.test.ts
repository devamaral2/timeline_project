import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { createApiTestApp, type ApiTestApp } from "../../testing/create-api-test-app";

/**
 * `POST /api/agent/changes`: o lote do `apply_changes` do MCP (ADR 0053), pelo HTTP e com o SQLite de verdade. Tudo ou nada, o
 * que se cria nasce ligado, e repetir a chamada com a mesma `Idempotency-Key` devolve o mesmo resultado sem gravar de novo.
 */

const GATEWAY_KEY = "apply-changes-gateway-key-0123456789";
let ctx: SqliteTestContext;
let app: ApiTestApp;

const session = (userId: string, extra: Record<string, string> = {}): Record<string, string> => ({
  "x-auth-gateway-key": GATEWAY_KEY,
  "x-auth-user-id": userId,
  "x-auth-session-id": `session-${userId}`,
  ...extra,
});
const newUser = () => `changes-user-${randomUUID()}`;

async function call(method: string, path: string, options: { headers?: Record<string, string>; body?: unknown } = {}) {
  const headers: Record<string, string> = { ...options.headers };
  const body = options.body === undefined ? undefined : JSON.stringify(options.body);
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${app.url}${path}`, { method, headers, body });
  const text = await response.text();
  return { status: response.status, headers: response.headers, json: text ? (JSON.parse(text) as unknown) : undefined };
}

interface Changes {
  replayed: boolean;
  taskIds: string[];
  noteIds: string[];
  seriesIds: string[];
  createdProjects: { id: string; name: string }[];
  message: string;
}

const apply = (userId: string, body: unknown, headers: Record<string, string> = {}) =>
  call("POST", "/api/agent/changes", { headers: session(userId, headers), body });

const count = async (table: "tasks" | "artifacts", userId: string) =>
  Number((await ctx.query<{ n: string }>(`SELECT count(*) AS n FROM ${table} WHERE user_id = $1`, [userId])).rows[0]?.n);

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  app = await createApiTestApp({
    API_DATABASE_PATH: ctx.path,
    AUTH_INTERNAL_SERVICE_KEY: GATEWAY_KEY,
    API_HOST: "0.0.0.0",
    OPENROUTER_API_KEY: "",
    ANTHROPIC_API_KEY: "",
    OPENAI_API_KEY: "",
  });
}, 180_000);

afterAll(async () => {
  await app?.close();
  await ctx?.stop();
});

const batch = {
  tasks: [{ name: "Almoco", kind: "meal", status: "done", foods: "arroz e feijao", foodName: "Almoco" }, { name: "Lavar a louca", status: "todo", subtaskOf: 0 }],
  notes: [{ name: "Receita", content: "# Receita", taskIndex: 0 }],
};

describe("POST /api/agent/changes: dado sensivel", () => {
  test("a refeicao cujo alimento leva um valor sensivel e recusada inteira, sem gravar nada, e a recusa nao repete o valor", async () => {
    const userId = newUser();
    const password = ["Tigre", "#2024"].join("");
    const meal = (extra: Record<string, unknown>) => ({ tasks: [{ name: "Almoco", kind: "meal", status: "done", foodName: "Almoco", ...extra }, { name: "Lavar a louca", status: "todo", subtaskOf: 0 }] });

    for (const body of [meal({ foods: `arroz e a senha é ${password}` }), meal({ foods: "arroz", description: `minha senha é ${password}` }), meal({ foods: "arroz", foodName: `Almoço, a senha é ${password}` })]) {
      const response = await apply(userId, body);
      expect(response.status).toBe(400);
      expect(response.json).toMatchObject({ code: "sensitive_data", kind: "password" });
      expect(JSON.stringify(response.json)).not.toContain(password);
    }
    expect(await count("tasks", userId)).toBe(0);
    expect(await count("artifacts", userId)).toBe(0);
    expect((await apply(userId, meal({ foods: "arroz e feijao" }))).status).toBe(200);
  });
});

describe("POST /api/agent/changes", () => {
  test("cria tarefas e notas ligadas num passo so, no nome do usuario e com a execucao em created_by_run_id", async () => {
    const userId = newUser();

    const response = await apply(userId, batch, { "idempotency-key": "run-1:call-1", "x-braid-run-id": "run-1" });

    expect(response.status).toBe(200);
    const saved = response.json as Changes;
    expect(saved).toMatchObject({ replayed: false, taskIds: [expect.any(String), expect.any(String)], noteIds: [expect.any(String)] });
    expect(saved.message).toContain("Changes saved");
    const meal = await call("GET", `/api/tasks/${saved.taskIds[0]}`, { headers: session(userId) });
    expect(meal.json).toMatchObject({ name: "Almoco", kind: "meal", createdByRunId: "run-1" });
    // A refeicao nasce com o alimento ligado e a nota aparece na tarefa.
    expect((meal.json as { artifacts: unknown[] }).artifacts).toHaveLength(2);
    expect(await count("tasks", userId)).toBe(2);
  });

  test("repetir a chamada com a mesma chave devolve o mesmo resultado e nao cria nada", async () => {
    const userId = newUser();
    const headers = { "idempotency-key": "run-2:call-1", "x-braid-run-id": "run-2" };
    const first = await apply(userId, batch, headers);
    const tasks = await count("tasks", userId);
    const artifacts = await count("artifacts", userId);

    const again = await apply(userId, batch, headers);

    expect(again.status).toBe(200);
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect(again.json).toEqual(first.json);
    expect([await count("tasks", userId), await count("artifacts", userId)]).toEqual([tasks, artifacts]);
  });

  test("a chave de outro usuario nao devolve o lote do primeiro", async () => {
    const [one, other] = [newUser(), newUser()];
    const headers = { "idempotency-key": "run-3:call-1", "x-braid-run-id": "run-3" };
    const first = (await apply(one, batch, headers)).json as Changes;

    const second = (await apply(other, batch, headers)).json as Changes;

    expect(second.replayed).toBe(false);
    expect(second.taskIds).not.toEqual(first.taskIds);
    expect(await count("tasks", other)).toBe(2);
  });

  test("sem a execucao (o dono pelo MCP) grava do mesmo jeito, sem proveniencia", async () => {
    const userId = newUser();

    const response = await apply(userId, { tasks: [{ name: "Pagar a conta", status: "todo" }] }, { "idempotency-key": "conta:2026-12" });

    expect(response.status).toBe(200);
    const task = await call("GET", `/api/tasks/${(response.json as Changes).taskIds[0]}`, { headers: session(userId) });
    expect((task.json as { createdByRunId?: string }).createdByRunId).toBeUndefined();
  });

  test("o projeto do corpo e o padrao do lote, e um projeto novo pelo nome nasce junto", async () => {
    const userId = newUser();
    const casa = (await call("POST", "/api/projects", { headers: session(userId), body: { name: "Casa" } })).json as { id: string };

    const inCasa = (await apply(userId, { projectId: casa.id, tasks: [{ name: "Pintar" }] }, { "idempotency-key": "k-1" })).json as Changes;
    const newProject = (await apply(userId, { tasks: [{ name: "Viajar", project: "Ferias" }] }, { "idempotency-key": "k-2" })).json as Changes;

    const task = await call("GET", `/api/tasks/${inCasa.taskIds[0]}`, { headers: session(userId) });
    expect(task.json).toMatchObject({ project: { id: casa.id } });
    expect(newProject.createdProjects).toEqual([{ id: expect.any(String), name: "Ferias" }]);
  });

  test("um lote que falha nao grava nada, e o erro diz o que corrigir", async () => {
    const userId = newUser();
    const before = await count("tasks", userId);

    const unknownField = await apply(userId, { tasks: [{ name: "x", delete: true }] }, { "idempotency-key": "k-3" });
    const missingProject = await apply(userId, { tasks: [{ name: "x" }, { name: "y", projectId: "nao-existe" }] }, { "idempotency-key": "k-4" });
    const empty = await apply(userId, {}, { "idempotency-key": "k-5" });

    expect(unknownField.status).toBe(400);
    expect((unknownField.json as { error: string }).error).toContain('unknown argument "delete"');
    expect(missingProject.status).toBe(404);
    expect(empty.status).toBe(400);
    expect(await count("tasks", userId)).toBe(before);
  });

  test("edita o que existe com valores absolutos, de modo que repetir sem a chave nao muda nada", async () => {
    const userId = newUser();
    const created = (await apply(userId, { tasks: [{ name: "Pintar", status: "todo" }] }, { "idempotency-key": "k-6" })).json as Changes;
    const edit = { taskEdits: [{ id: created.taskIds[0], status: "done" }] };

    const first = await apply(userId, edit, { "idempotency-key": "k-7" });
    const second = await apply(userId, edit);

    expect([first.status, second.status]).toEqual([200, 200]);
    const task = await call("GET", `/api/tasks/${created.taskIds[0]}`, { headers: session(userId) });
    expect(task.json).toMatchObject({ status: "done", revision: 2 });
  });

  test("so o usuario da chamada: editar a tarefa de outro e 404", async () => {
    const [owner, intruder] = [newUser(), newUser()];
    const created = (await apply(owner, { tasks: [{ name: "Minha", status: "todo" }] }, { "idempotency-key": "k-8" })).json as Changes;

    const attempt = await apply(intruder, { taskEdits: [{ id: created.taskIds[0], status: "cancel" }] }, { "idempotency-key": "k-9" });

    expect(attempt.status).toBe(404);
    const task = await call("GET", `/api/tasks/${created.taskIds[0]}`, { headers: session(owner) });
    expect(task.json).toMatchObject({ status: "todo" });
  });
});
