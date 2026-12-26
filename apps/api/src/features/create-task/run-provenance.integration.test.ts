import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { createApiTestApp, type ApiTestApp } from "../../testing/create-api-test-app";
import { as } from "../../testing/auth-badges";

/**
 * A proveniencia das escritas do MCP (P2): a execucao do token que o auth assina no cracha (`run`), que o MCP usa em toda escrita de uma execucao do servico do
 * agente, vira `created_by_run_id` da tarefa e do artefato que nascem, como ja acontece no `apply_changes`. Sem a execucao no cracha (o
 * dono, a tela) nada e gravado.
 */
let ctx: SqliteTestContext;
let app: ApiTestApp;

const session = (userId: string, extra: Record<string, string> = {}): Record<string, string> => ({
  ...as(userId, { sessionId: `session-${userId}` }),
  ...extra,
});

async function call(method: string, path: string, headers: Record<string, string>, body?: unknown) {
  const response = await fetch(`${app.url}${path}`, {
    method,
    headers: body === undefined ? headers : { ...headers, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, json: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
}

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  app = await createApiTestApp({
    API_DATABASE_PATH: ctx.path,
    API_HOST: "0.0.0.0",
  });
}, 180_000);

afterAll(async () => {
  await app?.close();
  await ctx?.stop();
});

const newUser = () => `provenance-user-${randomUUID()}`;

describe("a execucao do cracha nas criacoes do MCP", () => {
  test("POST /api/tasks grava a execucao em created_by_run_id", async () => {
    const userId = newUser();

    const created = await call("POST", "/api/tasks", { ...as(userId, { credential: "run-token", runId: "run-77" }) }, { name: "Pintar a sala", status: "todo" });

    expect(created.status).toBe(201);
    const task = await call("GET", `/api/tasks/${created.json.taskId}`, session(userId));
    expect(task.json).toMatchObject({ name: "Pintar a sala", createdByRunId: "run-77" });
  });

  test("POST /api/artifacts grava a execucao em created_by_run_id", async () => {
    const userId = newUser();

    const created = await call("POST", "/api/artifacts", { ...as(userId, { credential: "run-token", runId: "run-78" }) }, { name: "Tintas", type: "text", data: { body: "Branco e cinza." } });

    expect(created.status).toBe(201);
    const artifact = await call("GET", `/api/artifacts/${created.json.artifactId}`, session(userId));
    expect(artifact.json).toMatchObject({ name: "Tintas", createdByRunId: "run-78" });
  });

  test("sem o cabecalho (o dono, a tela) a tarefa e o artefato nascem sem proveniencia", async () => {
    const userId = newUser();

    const task = await call("POST", "/api/tasks", session(userId), { name: "Pagar a conta", status: "todo" });
    const artifact = await call("POST", "/api/artifacts", session(userId), { name: "Nota", type: "text", data: { body: "x" } });

    expect((await call("GET", `/api/tasks/${task.json.taskId}`, session(userId))).json.createdByRunId).toBeUndefined();
    expect((await call("GET", `/api/artifacts/${artifact.json.artifactId}`, session(userId))).json.createdByRunId).toBeUndefined();
  });

  test("repetir a criacao com a mesma chave devolve a mesma tarefa, ainda com a execucao", async () => {
    const userId = newUser();
    const headers = { ...as(userId, { credential: "run-token", runId: "run-79" }), "idempotency-key": "run-79:c1" };

    const first = await call("POST", "/api/tasks", headers, { name: "Receita", status: "todo" });
    const again = await call("POST", "/api/tasks", headers, { name: "Receita", status: "todo" });

    expect(again.json).toEqual(first.json);
    expect((await call("GET", `/api/tasks/${first.json.taskId}`, session(userId))).json.createdByRunId).toBe("run-79");
  });
});
