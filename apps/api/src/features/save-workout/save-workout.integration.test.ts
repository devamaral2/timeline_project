import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createSqliteTestContext, type SqliteTestContext } from "../../infrastructure/persistence/testing/sqlite-test-context";
import { createApiTestApp, type ApiTestApp } from "../../testing/create-api-test-app";

/**
 * O treino que o Hermes lê do relógio, pelo HTTP e com o SQLite de verdade: a primeira gravação cria o projeto Saúde,
 * o artefato e a tarefa de treino ligados; gravar de novo a mesma sessão atualiza os mesmos, sem duplicar.
 */

const GATEWAY_KEY = "workout-gateway-key-0123456789abcdef";
let ctx: SqliteTestContext;
let app: ApiTestApp;

const session = (userId: string): Record<string, string> => ({
  "x-auth-gateway-key": GATEWAY_KEY,
  "x-auth-user-id": userId,
  "x-auth-session-id": `session-${userId}`,
});

const newUser = () => `workout-user-${randomUUID()}`;

async function call(method: string, path: string, options: { headers?: Record<string, string>; body?: unknown } = {}) {
  const headers: Record<string, string> = { ...options.headers };
  const body = options.body === undefined ? undefined : JSON.stringify(options.body);
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${app.url}${path}`, { method, headers, body });
  const text = await response.text();
  return { status: response.status, json: text ? (JSON.parse(text) as unknown) : undefined };
}

/** As sessões reais que motivaram o desenho, de cada um dos três tipos. */
const walk = {
  type: "walking_running",
  activity: "walking",
  startedAt: "2027-03-02T07:00:00-03:00",
  durationSeconds: 2400,
  distanceMeters: 2500,
  calories: 200,
  avgHeartRateBpm: 120,
  hrZoneSeconds: [0, 600, 1200, 600, 0, 0],
  splits: [{ distanceMeters: 1000, durationSeconds: 900, heartRateBpm: 110, calories: 80, cadenceSpm: 100 }],
  sourceFile: "Zepp20270302070000.fit",
};
const treadmill = {
  type: "treadmill",
  startedAt: "2027-03-02T19:00:00-03:00",
  durationSeconds: 1500,
  distanceMeters: 2000,
  groundContactMs: { average: 300, min: 200, max: 400 },
};
const free = { type: "free_training", startedAt: "2027-03-01T06:30:00-03:00", durationSeconds: 3600, aerobicTrainingEffect: 3 };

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

const save = (userId: string, body: unknown) => call("POST", "/api/tasks/workout", { headers: session(userId), body });
interface Saved {
  taskId: string;
  artifactId: string;
  taskCreated: boolean;
  artifactCreated: boolean;
}

const read = async (userId: string, path: string) => (await call("GET", path, { headers: session(userId) })).json as Record<string, any>;

describe("POST /api/tasks/workout", () => {
  test("creates the artifact and the training task in the Saúde project", async () => {
    const user = newUser();

    const response = await save(user, walk);

    expect(response.status).toBe(200);
    const saved = response.json as Saved;
    expect(saved).toMatchObject({ artifactCreated: true, taskCreated: true });
    const artifact = await read(user, `/api/artifacts/${saved.artifactId}`);
    const { type: _type, ...data } = walk;
    expect(artifact).toMatchObject({ type: "walking_running", name: "Caminhada de 02/03", data, project: { name: "Saúde" } });
    const task = await read(user, `/api/tasks/${saved.taskId}`);
    expect(task).toMatchObject({ name: "Caminhada", kind: "training", project: { name: "Saúde" }, startedAt: "2027-03-02T10:00:00.000Z", estimatedFinishAt: "2027-03-02T10:40:00.000Z" });
    expect(task.status).toBeUndefined();
  });

  test("saving the same session again updates it, and another type reuses the project", async () => {
    const user = newUser();
    const first = (await save(user, treadmill)).json as Saved;

    // O mesmo instante, escrito em outro fuso.
    const again = (await save(user, { ...treadmill, startedAt: "2027-03-02T22:00:00Z", calories: 150 })).json as Saved;
    const other = (await save(user, free)).json as Saved;

    expect(again).toEqual({ ...first, artifactCreated: false, taskCreated: false });
    expect((await read(user, `/api/artifacts/${first.artifactId}`)).data).toMatchObject({ calories: 150 });
    expect(await read(user, `/api/artifacts/${other.artifactId}`)).toMatchObject({ type: "free_training", name: "Treino livre de 01/03", project: { name: "Saúde" } });
    const projects = (await call("GET", "/api/projects", { headers: session(user) })).json as unknown;
    expect(JSON.stringify(projects).match(/Saúde/g)).toHaveLength(1);
  });

  test("keeps who wrote it at birth and reuses the task even after the person changes its kind", async () => {
    const user = newUser();
    const writer = (model: string) => ({ ...session(user), "x-braid-model-provider": "openai", "x-braid-model": model });
    const first = (await call("POST", "/api/tasks/workout", { headers: writer("gpt-6.2-sol"), body: free })).json as Saved;
    const task = await read(user, `/api/tasks/${first.taskId}`);
    const patched = await call("PATCH", `/api/tasks/${first.taskId}`, { headers: session(user), body: { kind: "common", expectedRevision: task.revision } });
    expect(patched.status).toBe(204);

    const again = (await call("POST", "/api/tasks/workout", { headers: writer("gpt-6.2-luna"), body: { ...free, calories: 120 } })).json as Saved;

    expect(again).toEqual({ ...first, artifactCreated: false, taskCreated: false });
    expect(await read(user, `/api/artifacts/${first.artifactId}`)).toMatchObject({ model: { provider: "openai", model: "gpt-6.2-sol" }, data: { calories: 120 } });
    expect((await read(user, `/api/tasks/${first.taskId}`)).kind).toBe("common");
  });

  test("lets another task use the session, never claim it, so resending only moves its own task", async () => {
    const user = newUser();
    const earlier = { startedAt: "2027-02-01T08:00:00.000Z", estimatedFinishAt: "2027-02-01T09:00:00.000Z" };
    const first = (await save(user, free)).json as Saved;
    const other = ((await call("POST", "/api/tasks", { headers: session(user), body: { name: "Outra", kind: "common", ...earlier } })).json as { taskId: string }).taskId;
    const link = async (taskId: string, relation: string) => {
      const { revision } = await read(user, `/api/tasks/${taskId}`);
      return (await call("PATCH", `/api/tasks/${taskId}`, { headers: session(user), body: { artifacts: [{ id: first.artifactId, relation }], expectedRevision: revision } })).status;
    };

    expect(await link(other, "creates")).toBe(400);
    expect(await link(other, "uses")).toBe(204);
    // A tarefa do treino pode ser editada mantendo o vinculo que ja e dela.
    expect(await link(first.taskId, "creates")).toBe(204);

    expect((await save(user, { ...free, durationSeconds: 1800 })).json).toEqual({ ...first, artifactCreated: false, taskCreated: false });
    expect(await read(user, `/api/tasks/${first.taskId}`)).toMatchObject({ estimatedFinishAt: "2027-03-01T10:00:00.000Z" });

    // Apagada a tarefa do treino, nasce outra: a que so usa o treino nao e tomada por ela.
    const { revision } = await read(user, `/api/tasks/${first.taskId}`);
    expect((await call("DELETE", `/api/tasks/${first.taskId}?expectedRevision=${revision}`, { headers: session(user) })).status).toBe(204);
    expect((await save(user, free)).json).toMatchObject({ artifactId: first.artifactId, artifactCreated: false, taskCreated: true });
    expect(await read(user, `/api/tasks/${other}`)).toMatchObject(earlier);
  });

  test("keeps the session's type: neither the artifact nor a task edit turns it into something else", async () => {
    const user = newUser();
    const first = (await save(user, free)).json as Saved;
    const note = { type: "text", data: { body: "outra coisa" } };
    const revisionOf = async (path: string) => (await read(user, path)).revision as number;
    const artifactPath = `/api/artifacts/${first.artifactId}`;
    const taskPath = `/api/tasks/${first.taskId}`;

    const direct = await call("PATCH", artifactPath, { headers: session(user), body: { ...note, expectedRevision: await revisionOf(artifactPath) } });
    const throughTask = await call("PATCH", taskPath, { headers: session(user), body: { artifacts: [{ id: first.artifactId, ...note }], expectedRevision: await revisionOf(taskPath) } });
    const renamed = await call("PATCH", artifactPath, { headers: session(user), body: { name: "Treino da praça", expectedRevision: await revisionOf(artifactPath) } });

    expect([direct.status, throughTask.status, renamed.status]).toEqual([400, 400, 204]);
    expect(await read(user, artifactPath)).toMatchObject({ type: "free_training", name: "Treino da praça" });
    expect((await save(user, free)).json).toEqual({ ...first, artifactCreated: false, taskCreated: false });
  });

  test("resending the same start with another type corrects the session instead of creating a second one", async () => {
    const user = newUser();
    const first = (await save(user, free)).json as Saved;
    const walked = { ...walk, startedAt: free.startedAt, sourceFile: undefined };

    const corrected = (await save(user, walked)).json as Saved;

    const artifactPath = `/api/artifacts/${first.artifactId}`;
    const taskPath = `/api/tasks/${first.taskId}`;
    expect(corrected).toEqual({ ...first, artifactCreated: false, taskCreated: false });
    expect(await read(user, artifactPath)).toMatchObject({ type: "walking_running", name: "Caminhada de 01/03", data: { distanceMeters: 2500 } });
    expect(await read(user, taskPath)).toMatchObject({ name: "Caminhada" });

    // O nome que a pessoa deu fica, no artefato e na tarefa.
    const patch = async (path: string, name: string) => call("PATCH", path, { headers: session(user), body: { name, expectedRevision: (await read(user, path)).revision } });
    await patch(artifactPath, "Volta no parque");
    await patch(taskPath, "Passeio");
    await save(user, { ...treadmill, startedAt: free.startedAt });

    expect(await read(user, artifactPath)).toMatchObject({ type: "treadmill", name: "Volta no parque" });
    expect(await read(user, taskPath)).toMatchObject({ name: "Passeio" });
  });

  test("hides the GPS route from whoever reads through the agenda link", async () => {
    const user = newUser();
    const route = [[0, 0], [0.001, 0.001]];
    const saved = (await save(user, { ...walk, route })).json as Saved;
    const visitor = { "x-auth-gateway-key": GATEWAY_KEY, "x-auth-user-id": user, "x-auth-access": "shared" };
    const dataSeenBy = async (headers: Record<string, string>) => {
      type Seen = { id: string; data: { route?: unknown }; artifacts: { artifact: { data: { route?: unknown } } }[] };
      const one = (await call("GET", `/api/artifacts/${saved.artifactId}`, { headers })).json as Seen;
      const list = (await call("GET", "/api/artifacts", { headers })).json as Seen[];
      const task = (await call("GET", `/api/tasks/${saved.taskId}`, { headers })).json as Seen;
      return [one.data, list.find((item) => item.id === saved.artifactId)?.data, task.artifacts[0]?.artifact.data];
    };

    for (const data of await dataSeenBy(visitor)) {
      expect(data).toMatchObject({ distanceMeters: 2500 });
      expect(data?.route).toBeUndefined();
    }
    for (const data of await dataSeenBy(session(user))) expect(data?.route).toEqual(route);
  });

  test("uses the project the person already has, ignoring case and accents", async () => {
    const user = newUser();
    await call("POST", "/api/projects", { headers: session(user), body: { name: "saude" } });

    const saved = (await save(user, free)).json as Saved;

    expect((await read(user, `/api/artifacts/${saved.artifactId}`)).project).toMatchObject({ name: "saude" });
  });

  test.each([
    ["a distance in a free training", { ...free, distanceMeters: 100 }],
    ["a start without time zone", { ...free, startedAt: "2027-03-01T06:30:00" }],
    ["a walk without activity", { ...walk, activity: undefined }],
    ["five heart rate zones", { ...free, hrZoneSeconds: [0, 1, 2, 3, 4] }],
  ])("refuses %s", async (_label, body) => {
    expect((await save(newUser(), body)).status).toBe(400);
  });
});
