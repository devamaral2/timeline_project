import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createSqliteTestContext, type SqliteTestContext } from "../../infrastructure/persistence/testing/sqlite-test-context";
import { createApiTestApp, type ApiTestApp } from "../../testing/create-api-test-app";

/**
 * A noite de sono que o Hermes lê do relógio, pelo HTTP e com o SQLite de verdade: a primeira gravação cria o artefato
 * e a tarefa "Dormir" ligados, e gravar de novo a mesma data atualiza os mesmos, sem duplicar.
 */

const GATEWAY_KEY = "sleep-night-gateway-key-0123456789ab";
let ctx: SqliteTestContext;
let app: ApiTestApp;

const session = (userId: string): Record<string, string> => ({
  "x-auth-gateway-key": GATEWAY_KEY,
  "x-auth-user-id": userId,
  "x-auth-session-id": `session-${userId}`,
});

const newUser = () => `sleep-user-${randomUUID()}`;

async function call(method: string, path: string, options: { headers?: Record<string, string>; body?: unknown } = {}) {
  const headers: Record<string, string> = { ...options.headers };
  const body = options.body === undefined ? undefined : JSON.stringify(options.body);
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${app.url}${path}`, { method, headers, body });
  const text = await response.text();
  return { status: response.status, json: text ? (JSON.parse(text) as unknown) : undefined };
}

/** A noite real que motivou a spec. */
const night = {
  date: "2026-12-02",
  trackedSleepTime: 195,
  score: 41,
  bedtime: "01:44",
  wakeTime: "05:01",
  deepMinutes: 48,
  lightMinutes: 104,
  remMinutes: 43,
  awakeMinutes: 2,
  restingHeartRateBpm: 75,
  awakenings: 0,
};

interface Saved {
  taskId: string;
  artifactId: string;
  taskCreated: boolean;
  artifactCreated: boolean;
}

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

const save = (userId: string, body: unknown, extra: Record<string, string> = {}) =>
  call("POST", "/api/tasks/sleep-night", { headers: { ...session(userId), ...extra }, body });

describe("POST /api/tasks/sleep-night", () => {
  test("a primeira gravação cria o artefato 'Noite de 02/12' e a tarefa 'Dormir', ligados e no projeto padrão", async () => {
    const userId = newUser();

    const response = await save(userId, night);

    expect(response.status).toBe(200);
    const saved = response.json as Saved;
    expect(saved).toMatchObject({ taskCreated: true, artifactCreated: true });

    const artifact = await call("GET", `/api/artifacts/${saved.artifactId}`, { headers: session(userId) });
    expect(artifact.json).toMatchObject({ type: "sleep", name: "Noite de 02/12", data: night, tasks: [{ taskId: saved.taskId, relation: "creates" }] });

    const task = await call("GET", `/api/tasks/${saved.taskId}`, { headers: session(userId) });
    expect(task.json).toMatchObject({
      kind: "sleep",
      name: "Dormir",
      actor: "human",
      startedAt: "2026-12-02T04:44:00.000Z",
      estimatedFinishAt: "2026-12-02T08:01:00.000Z",
      artifacts: [{ relation: "creates", artifact: { id: saved.artifactId, type: "sleep" } }],
    });
    expect((task.json as { status?: string }).status).toBeUndefined();

    const projects = (
      await ctx.query<{ project_id: string | null }>(
        "SELECT project_id FROM tasks WHERE id = $1 UNION ALL SELECT project_id FROM artifacts WHERE id = $2",
        [saved.taskId, saved.artifactId],
      )
    ).rows.map((row) => row.project_id);
    expect(projects).toHaveLength(2);
    expect(new Set(projects).size).toBe(1);
    const diary = await call("GET", "/api/projects", { headers: session(userId) });
    expect((diary.json as { id: string; name: string }[]).find((project) => project.id === projects[0])).toBeDefined();
  });

  test("gravar de novo a mesma data atualiza o mesmo artefato e a mesma tarefa, sem duplicar", async () => {
    const userId = newUser();
    const first = (await save(userId, night)).json as Saved;

    const corrected = { date: "2026-12-02", trackedSleepTime: 200, score: 44, bedtime: "23:40", wakeTime: "05:00", deepMinutes: 50 };
    const again = await save(userId, corrected);

    expect(again.status).toBe(200);
    expect(again.json).toEqual({ ...first, taskCreated: false, artifactCreated: false });
    const artifact = await call("GET", `/api/artifacts/${first.artifactId}`, { headers: session(userId) });
    expect(artifact.json).toMatchObject({ name: "Noite de 02/12", data: corrected });
    const task = await call("GET", `/api/tasks/${first.taskId}`, { headers: session(userId) });
    expect(task.json).toMatchObject({
      // Deitou 23:40 de 01/12 e acordou 05:00 de 02/12, em Sao Paulo.
      startedAt: "2026-12-02T02:40:00.000Z",
      estimatedFinishAt: "2026-12-02T08:00:00.000Z",
    });

    const counts = await ctx.query<{ kind: string; total: number }>(
      "SELECT 'task' AS kind, COUNT(*) AS total FROM tasks WHERE user_id = $1 AND kind = 'sleep' UNION ALL SELECT 'artifact', COUNT(*) FROM artifacts WHERE user_id = $1 AND type = 'sleep'",
      [userId],
    );
    expect(counts.rows.map((row) => Number(row.total))).toEqual([1, 1]);
  });

  test("a mesma chave de idempotência devolve a mesma resposta; um corpo corrigido com a mesma chave é recusado", async () => {
    const userId = newUser();
    const first = await save(userId, night, { "idempotency-key": "sono:2026-12-02" });
    const replay = await save(userId, night, { "idempotency-key": "sono:2026-12-02" });
    const reused = await save(userId, { ...night, score: 50 }, { "idempotency-key": "sono:2026-12-02" });
    const fresh = await save(userId, { ...night, score: 50 }, { "idempotency-key": "sono:2026-12-02:2" });

    expect(replay.json).toEqual(first.json);
    expect(reused.status).toBe(422);
    expect(fresh.status).toBe(200);
    expect(fresh.json).toMatchObject({ artifactId: (first.json as Saved).artifactId, artifactCreated: false });
  });

  test("a noite de outro dono é outra noite", async () => {
    const mine = (await save(newUser(), night)).json as Saved;
    const theirs = (await save(newUser(), night)).json as Saved;

    expect(theirs.artifactId).not.toBe(mine.artifactId);
    expect(theirs).toMatchObject({ artifactCreated: true, taskCreated: true });
  });

  test.each([
    ["data fora do formato", { ...night, date: "02/12/2026" }],
    ["horário fora de HH:MM", { ...night, wakeTime: "5h01" }],
    ["minutos negativos", { ...night, remMinutes: -3 }],
    ["despertares fracionados", { ...night, awakenings: 0.5 }],
    ["frequência cardíaca menor ou igual a zero", { ...night, restingHeartRateBpm: 0 }],
  ])("recusa %s com 400 e não grava nada", async (_case, body) => {
    const userId = newUser();

    const response = await save(userId, body);

    expect(response.status).toBe(400);
    expect(typeof (response.json as { error: string }).error).toBe("string");
    const sleeps = await call("GET", "/api/artifacts", { headers: session(userId) });
    expect((sleeps.json as { type: string }[]).filter((artifact) => artifact.type === "sleep")).toHaveLength(0);
  });

  test("sem a sessão do gateway, 401", async () => {
    expect((await call("POST", "/api/tasks/sleep-night", { body: night })).status).toBe(401);
  });
});

describe("GET /api/artifacts/:id de uma noite de sono: previousNight", () => {
  const nightOf = (date: string, score: number) => ({ date, trackedSleepTime: 195, score, awakenings: score });
  const read = async (userId: string, artifactId: string) =>
    (await call("GET", `/api/artifacts/${artifactId}`, { headers: session(userId) })).json as { previousNight?: unknown };

  test("traz a noite certa a 1 e 3 dias e nada a 8 dias; as listas não trazem o campo", async () => {
    const userId = newUser();
    const dec1 = (await save(userId, nightOf("2026-12-01", 40))).json as Saved;
    const dec4 = (await save(userId, nightOf("2026-12-04", 44))).json as Saved;
    const dec12 = (await save(userId, nightOf("2026-12-12", 50))).json as Saved;
    const dec2 = (await save(userId, nightOf("2026-12-02", 41))).json as Saved;

    // 1 dia: 12/02 -> 12/01.
    expect(await read(userId, dec2.artifactId)).toMatchObject({ previousNight: { date: "2026-12-01", data: { score: 40 } } });
    // 3 dias: 12/04 -> a mais próxima antes dele, 12/02 (e não 12/01).
    expect(await read(userId, dec4.artifactId)).toMatchObject({ previousNight: { date: "2026-12-02", data: { score: 41 } } });
    // 8 dias: 12/12 -> 12/04 está a 8 dias.
    expect((await read(userId, dec12.artifactId)).previousNight).toBeNull();
    expect((await read(userId, dec1.artifactId)).previousNight).toBeNull();

    const list = await call("GET", "/api/artifacts", { headers: session(userId) });
    for (const item of list.json as object[]) expect(item).not.toHaveProperty("previousNight");
  });

  test("a exatamente 7 dias a noite anterior entra", async () => {
    const userId = newUser();
    await save(userId, nightOf("2026-12-01", 40));
    const dec8 = (await save(userId, nightOf("2026-12-08", 44))).json as Saved;

    expect(await read(userId, dec8.artifactId)).toMatchObject({ previousNight: { date: "2026-12-01", data: { score: 40 } } });
  });

  test("a noite sem data e a noite de outro dono dão nulo", async () => {
    const userId = newUser();
    const other = newUser();
    await save(other, nightOf("2026-12-01", 40));
    const today = (await save(userId, nightOf("2026-12-02", 41))).json as Saved;
    const legacy = await call("POST", "/api/artifacts", { headers: session(userId), body: { type: "sleep", data: { trackedSleepTime: 200, score: 30 } } });

    expect((await read(userId, today.artifactId)).previousNight).toBeNull();
    expect((await read(userId, (legacy.json as { artifactId: string }).artifactId)).previousNight).toBeNull();
  });

  test("é calculada na leitura: editar a noite anterior muda o comparativo", async () => {
    const userId = newUser();
    await save(userId, nightOf("2026-12-01", 40));
    const today = (await save(userId, nightOf("2026-12-02", 41))).json as Saved;
    await save(userId, { ...nightOf("2026-12-01", 40), score: 70, deepMinutes: 90 }, { "idempotency-key": "corrigida" });

    expect(await read(userId, today.artifactId)).toMatchObject({ previousNight: { date: "2026-12-01", data: { score: 70, deepMinutes: 90 } } });
  });
});
