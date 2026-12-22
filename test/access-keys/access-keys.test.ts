import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openAgentsDatabase } from "@repo/agents/store";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApiTestApp, trustAuth, type ApiTestApp } from "../../apps/api/src/testing/create-api-test-app";
import { seedPerson, signIn, type Person } from "../../apps/auth/src/testing/access-key-fixtures";
import { createTestApp, type TestApp } from "../../apps/auth/src/testing/create-test-app";

type Created = { key: string };

/**
 * A chave de acesso de ponta a ponta (ADR 0060): o auth de verdade na frente da API de verdade, com duas pessoas. O agente
 * de cada uma so tem a chave dela, e nada de uma aparece nem muda pela chave da outra.
 */

type Entity = { id: string; name: string; revision: number };

let ctx: SqliteTestContext;
let dir: string;
let api: ApiTestApp;
let auth: TestApp;
let ana: Person & { key: string };
let bruno: Person & { key: string };

async function personWithKey(label: string): Promise<Person & { key: string }> {
  const person = await signIn(auth, await seedPerson(auth.core.database, label));
  const response = await fetch(`${auth.url}/auth/access-keys`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${person.accessToken}` },
    body: JSON.stringify({ name: `agente de ${label}` }),
  });
  expect(response.status).toBe(201);
  const body: Created = (await response.json()) as Created;
  return { ...person, key: body.key };
}

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  dir = mkdtempSync(join(tmpdir(), "access-keys-"));
  const agentsDatabasePath = join(dir, "agents.sqlite");
  openAgentsDatabase(agentsDatabasePath).close();
  // O auth de verdade assina o cracha: a API confia nas chaves dele (alem das do auth de mentira dos outros testes).
  const trust = trustAuth();
  api = await createApiTestApp({ API_DATABASE_PATH: ctx.path }, { agentsDatabasePath, alsoTrust: trust.keys });
  auth = await createTestApp({ API_SERVICE_URL: api.url }, { ensureSigningKey: true });
  trust.follow(auth.url);
  ana = await personWithKey("ana");
  bruno = await personWithKey("bruno");
}, 120_000);

afterAll(async () => {
  await auth?.close();
  await api?.close();
  await ctx?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

async function call<T = Entity>(person: { key: string }, method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
  const response = await fetch(`${auth.url}${path}`, {
    method,
    headers: { authorization: `Bearer ${person.key}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : undefined) as T };
}

const read = async <T = Entity>(person: { key: string }, path: string): Promise<T> => {
  const response = await call<T>(person, "GET", path);
  expect(response.status, path).toBe(200);
  return response.body;
};

const rule = { frequency: "daily", interval: 1, timeOfDay: "07:00", timeZone: "America/Sao_Paulo", startsOn: "2099-03-02" };
const schedule = { mode: "repeat", date: "2099-03-02", time: "07:00", frequency: "daily", interval: 1, weekdays: 0, monthDay: 2, expression: "", timeZone: "America/Sao_Paulo" };

describe("duas pessoas, cada uma com a sua chave", () => {
  const owned: Record<"project" | "task" | "artifact" | "recurrence" | "scheduled", string> = { project: "", task: "", artifact: "", recurrence: "", scheduled: "" };

  it("a chave cria, lê e altera tarefa, artefato, projeto, série e tarefa agendada", async () => {
    const project = await call(ana, "POST", "/api/projects", { name: "Casa da Ana" });
    expect(project.status).toBe(201);
    owned.project = project.body.id;
    expect((await read<Entity[]>(ana, "/api/projects")).map((item) => item.id)).toContain(owned.project);

    const task = await call<{ taskId: string }>(ana, "POST", "/api/tasks", { name: "Tarefa da Ana", status: "todo", projectId: owned.project });
    expect(task.status).toBe(201);
    owned.task = task.body.taskId;
    const revision = (await read(ana, `/api/tasks/${owned.task}`)).revision;
    expect((await call(ana, "PATCH", `/api/tasks/${owned.task}`, { expectedRevision: revision, name: "Tarefa alterada" })).status).toBeLessThan(300);
    expect((await read(ana, `/api/tasks/${owned.task}`)).name).toBe("Tarefa alterada");

    const artifact = await call<{ artifactId: string }>(ana, "POST", "/api/artifacts", { name: "Nota da Ana", type: "text", data: { body: "segredo da ana" } });
    expect(artifact.status).toBe(201);
    owned.artifact = artifact.body.artifactId;
    const artifactRevision = (await read(ana, `/api/artifacts/${owned.artifact}`)).revision;
    expect((await call(ana, "PATCH", `/api/artifacts/${owned.artifact}`, { expectedRevision: artifactRevision, name: "Nota alterada" })).status).toBeLessThan(300);
    expect((await read(ana, `/api/artifacts/${owned.artifact}`)).name).toBe("Nota alterada");

    const recurrence = await call<{ recurrenceId: string }>(ana, "POST", "/api/recurrences", { ...rule, template: { name: "Série da Ana" } });
    expect(recurrence.status).toBe(201);
    owned.recurrence = recurrence.body.recurrenceId;
    const seriesRevision = (await read(ana, `/api/recurrences/${owned.recurrence}`)).revision;
    expect((await call(ana, "PATCH", `/api/recurrences/${owned.recurrence}`, { expectedRevision: seriesRevision, timeOfDay: "08:00" })).status).toBeLessThan(300);

    const scheduled = await call<{ taskId: string }>(ana, "POST", "/api/requests/scheduled", { name: "Resumo", description: "Resuma o dia", schedule });
    expect(scheduled.status).toBe(201);
    owned.scheduled = scheduled.body.taskId;
    await read(ana, `/api/requests/scheduled/${owned.scheduled}`);
  });

  it("a chave da outra pessoa não lê nem altera nada disso", async () => {
    for (const value of Object.values(owned)) expect(value).toBeTruthy();
    for (const path of [
      `/api/tasks/${owned.task}`,
      `/api/artifacts/${owned.artifact}`,
      `/api/recurrences/${owned.recurrence}`,
      `/api/requests/scheduled/${owned.scheduled}`,
    ]) {
      const response = await call(bruno, "GET", path);
      // A API recusa o que e de outra pessoa com 403 ou 404, conforme a entidade, e nunca com o conteudo dela.
      expect([403, 404], path).toContain(response.status);
      expect(JSON.stringify(response.body), path).not.toMatch(/da Ana|da ana|alterada/);
    }
    for (const [method, path, body] of [
      ["PATCH", `/api/tasks/${owned.task}`, { expectedRevision: 2, name: "invadida" }],
      ["PATCH", `/api/artifacts/${owned.artifact}`, { expectedRevision: 2, name: "invadida" }],
      ["PATCH", `/api/recurrences/${owned.recurrence}`, { expectedRevision: 2, timeOfDay: "09:00" }],
    ] as const) {
      expect([403, 404], path).toContain((await call(bruno, method, path, body)).status);
    }
    const lists = await Promise.all(
      ["/api/tasks", "/api/tasks/tracked", "/api/artifacts", "/api/projects", "/api/recurrences"].map((path) => read<unknown>(bruno, path)),
    );
    const seen = JSON.stringify(lists);
    for (const value of [...Object.values(owned), "da Ana", "segredo da ana"]) expect(seen).not.toContain(value);
    // Nem guardar uma coisa sua no projeto dela.
    expect((await call(bruno, "POST", "/api/tasks", { name: "no projeto da Ana", projectId: owned.project })).status).toBeGreaterThanOrEqual(400);
    // O corpo nao escolhe outra pessoa.
    await call(bruno, "POST", "/api/projects", { name: "do Bruno", userId: ana.id });
    expect(JSON.stringify(await read<unknown>(ana, "/api/projects"))).not.toContain("do Bruno");

    expect((await read(ana, `/api/tasks/${owned.task}`)).name).toBe("Tarefa alterada");
    expect((await read(ana, `/api/artifacts/${owned.artifact}`)).name).toBe("Nota alterada");
  });
});
