import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { DEPLOY_LOG_RETENTION_MS, DEPLOY_STALE_AFTER_MS, SweepDeployRunsUseCase } from "../api-core/deploy/deploy-lifecycle";
import { SqliteDeployRuns } from "../infrastructure/persistence/deploy/sqlite-deploy-runs";
import { createSqliteTestContext, type SqliteTestContext } from "../infrastructure/persistence/testing/sqlite-test-context";
import { createApiTestApp, type ApiTestApp } from "../testing/create-api-test-app";

/**
 * O relato de deploy do pipeline local pelo Fastify, com SQLite de verdade (spec #249, ticket #250): o instantaneo da
 * execucao cria a tarefa de deploy na primeira chamada e a atualiza nas seguintes, e a chave de dispositivo do
 * pipeline so consegue isso.
 */

const GATEWAY_KEY = "deploy-report-gateway-key-32-bytes";
let ctx: SqliteTestContext;
let app: ApiTestApp;

const session = (userId: string): Record<string, string> => ({
  "x-auth-gateway-key": GATEWAY_KEY,
  "x-auth-user-id": userId,
  "x-auth-session-id": `session-${userId}`,
});

const device = (userId: string, permissions = "deploy:report"): Record<string, string> => ({
  "x-auth-gateway-key": GATEWAY_KEY,
  "x-auth-user-id": userId,
  "x-auth-device-key-id": "device-key-1",
  "x-auth-permissions": permissions,
});

const newUser = () => `deploy-user-${randomUUID()}`;
const newRun = () => `run-${randomUUID()}`;

interface Response {
  status: number;
  json: unknown;
}

async function call(method: string, path: string, options: { headers?: Record<string, string>; body?: unknown } = {}): Promise<Response> {
  const headers: Record<string, string> = { ...options.headers };
  const body = options.body === undefined ? undefined : JSON.stringify(options.body);
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${app.url}${path}`, { method, headers, body });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : undefined };
}

const step = (id: string, state: string, extra: Record<string, unknown> = {}) => ({
  id, name: id, state, light: false, startedAt: "2026-12-04T13:00:10.000Z", finishedAt: null, note: null, logBytes: 0, ...extra,
});

const snapshot = (overrides: Record<string, unknown> = {}) => ({
  commit: "09a2a336f", message: "Merge pull request #248", trigger: "timer", startedAt: "2026-12-04T13:00:05.000Z",
  finishedAt: null, status: "running", conclusion: null,
  sessions: [
    { id: "checks", title: "Verificações", steps: [step("lint", "passed", { finishedAt: "2026-12-04T13:00:40.000Z" }), step("typecheck", "running")] },
    { id: "publish", title: "Publicação e deploy", steps: [step("deploy", "pending", { startedAt: null })] },
  ],
  ...overrides,
});

const report = (userId: string, runId: string, body: unknown, headers = device(userId)) =>
  call("PUT", `/api/deploy-report/runs/${runId}`, { headers, body });

const taskOf = async (userId: string, taskId: string) => (await call("GET", `/api/tasks/${taskId}`, { headers: session(userId) })).json as {
  id: string; name: string; kind: string; actor: string; status: string; situation?: string; startedAt?: string; finishedAt?: string;
  project: { personal: boolean };
};

const tasksOfKind = async (userId: string) =>
  ((await call("GET", "/api/tasks/tracked", { headers: session(userId) })).json as { id: string; kind: string }[]).filter((card) => card.kind === "deploy");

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

describe("a tarefa de deploy nasce e se atualiza pelo relato", () => {
  test("o primeiro instantâneo cria a tarefa de agente em execução, com o nome pelo horário do início no fuso das tarefas", async () => {
    const user = newUser();

    const first = await report(user, newRun(), snapshot());

    expect(first.status).toBe(200);
    const { taskId, created } = first.json as { taskId: string; created: boolean };
    expect(created).toBe(true);
    const task = await taskOf(user, taskId);
    expect(task).toMatchObject({
      kind: "deploy", actor: "agent", status: "running", name: "Deploy braid 04/12/2026 10:00:05", startedAt: "2026-12-04T13:00:05.000Z",
      project: { personal: true },
    });
    expect(task.situation).toBeUndefined();
  });

  test("repetir o mesmo instantâneo não duplica: a mesma tarefa, sem criar de novo", async () => {
    const user = newUser();
    const runId = newRun();

    const first = (await report(user, runId, snapshot())).json as { taskId: string };
    const again = await report(user, runId, snapshot());

    expect(again.status).toBe(200);
    expect(again.json).toEqual({ taskId: first.taskId, created: false });
    expect(await tasksOfKind(user)).toHaveLength(1);
  });

  test("o instantâneo terminal já aceito não é substituído, nem por um atrasado com o mesmo status; o repetido idêntico segue 200", async () => {
    const user = newUser();
    const runId = newRun();
    const { taskId } = (await report(user, runId, snapshot())).json as { taskId: string };
    const accepted = snapshot({ status: "completed", finishedAt: "2026-12-04T13:09:00.000Z", conclusion: "Implantado." });
    await report(user, runId, accepted);

    const detailOf = async () =>
      (await call("GET", `/api/tasks/${taskId}/deploy`, { headers: session(user) })).json as { status: string; conclusion: string; finishedAt: string };
    const delayed = await report(user, runId, snapshot({ status: "completed", finishedAt: "2026-12-04T13:05:00.000Z", conclusion: "atrasado" }));
    expect(delayed.status).toBe(200);
    expect(delayed.json).toEqual({ taskId, created: false });
    expect(await detailOf()).toMatchObject({ status: "completed", conclusion: "Implantado.", finishedAt: "2026-12-04T13:09:00.000Z" });

    const failedLate = await report(user, runId, snapshot({ status: "failed", finishedAt: "2026-12-04T13:10:00.000Z", conclusion: "falhou" }));
    expect(failedLate.status).toBe(200);
    expect(await detailOf()).toMatchObject({ status: "completed", conclusion: "Implantado." });

    const repeated = await report(user, runId, accepted);
    expect(repeated.status).toBe(200);
    expect(repeated.json).toEqual({ taskId, created: false });
    expect(await detailOf()).toMatchObject({ status: "completed", conclusion: "Implantado.", finishedAt: "2026-12-04T13:09:00.000Z" });
    expect((await taskOf(user, taskId)).status).toBe("completed");
  });

  test("o usuário não edita nem apaga a tarefa de deploy pelas rotas de tarefa humana", async () => {
    const user = newUser();
    const { taskId } = (await report(user, newRun(), snapshot())).json as { taskId: string };

    const patched = await call("PATCH", `/api/tasks/${taskId}`, { headers: session(user), body: { taskId, name: "x", expectedRevision: 1 } });
    expect(patched.status).toBe(400);
    expect((await call("DELETE", `/api/tasks/${taskId}`, { headers: session(user) })).status).toBe(404);

    expect((await tasksOfKind(user)).map((card) => card.id)).toEqual([taskId]);
  });

  test("o nome é fixo: os instantâneos seguintes não o mudam, nem se o início vier diferente", async () => {
    const user = newUser();
    const runId = newRun();
    const { taskId } = (await report(user, runId, snapshot())).json as { taskId: string };

    await report(user, runId, snapshot({ startedAt: "2026-12-04T15:30:00.000Z" }));

    expect((await taskOf(user, taskId)).name).toBe("Deploy braid 04/12/2026 10:00:05");
  });

  test("o status da tarefa segue o do pipeline: concluído passa a completed, sem situação, e uma etapa leve com aviso não derruba", async () => {
    const user = newUser();
    const runId = newRun();
    const { taskId } = (await report(user, runId, snapshot())).json as { taskId: string };

    const done = snapshot({
      status: "completed", finishedAt: "2026-12-04T13:09:00.000Z", conclusion: "Deploy concluído.",
      sessions: [{ id: "build", title: "Unit e build", steps: [step("apk", "warning", { light: true, note: "APK não gerado" }), step("web", "passed")] }],
    });
    expect((await report(user, runId, done)).status).toBe(200);

    const task = await taskOf(user, taskId);
    expect(task).toMatchObject({ status: "completed", finishedAt: "2026-12-04T13:09:00.000Z" });
    expect(task.situation).toBeUndefined();
  });

  test.each([
    ["failed", "Falhou em e2e."],
    ["interrupted", "O pipeline foi interrompido."],
  ])("o pipeline que termina %s leva a tarefa ao mesmo status", async (status, conclusion) => {
    const user = newUser();
    const runId = newRun();
    const { taskId } = (await report(user, runId, snapshot())).json as { taskId: string };

    await report(user, runId, snapshot({ status, conclusion, finishedAt: "2026-12-04T13:05:00.000Z" }));

    const task = await taskOf(user, taskId);
    expect(task.status).toBe(status);
    expect(task.situation).toBeUndefined();
  });

  test("o interrupted que o pipeline relata entra sem esperar o log (o pipeline que morreu não o completa), e repeti-lo segue 200", async () => {
    const user = newUser();
    const runId = newRun();
    const { taskId } = (await report(user, runId, snapshot())).json as { taskId: string };
    const interrupted = snapshot({
      status: "interrupted", conclusion: "O pipeline foi interrompido.", finishedAt: "2026-12-04T13:05:00.000Z",
      sessions: [{ id: "gate", title: "Verificações", steps: [step("lint", "stopped", { logBytes: 500 }), step("typecheck", "pending")] }],
    });

    expect((await report(user, runId, interrupted)).status).toBe(200);
    expect((await report(user, runId, interrupted)).status).toBe(200);

    expect(await taskOf(user, taskId)).toMatchObject({ status: "interrupted", finishedAt: "2026-12-04T13:05:00.000Z" });
    const detail = (await call("GET", `/api/tasks/${taskId}/deploy`, { headers: session(user) })).json as {
      status: string; sessions: { steps: { id: string; state: string }[] }[];
    };
    expect(detail.status).toBe("interrupted");
    expect(detail.sessions[0]?.steps.map((each) => [each.id, each.state])).toEqual([["lint", "stopped"], ["typecheck", "pending"]]);
  });

  test("a execução que terminou não volta a rodar por um instantâneo atrasado", async () => {
    const user = newUser();
    const runId = newRun();
    const { taskId } = (await report(user, runId, snapshot())).json as { taskId: string };
    await report(user, runId, snapshot({ status: "completed", finishedAt: "2026-12-04T13:09:00.000Z", conclusion: "ok" }));

    const late = await report(user, runId, snapshot());

    expect(late.status).toBe(200);
    expect((await taskOf(user, taskId)).status).toBe("completed");
  });

  test("o instantâneo atrasado também não substitui o guardado da execução que terminou", async () => {
    const user = newUser();
    const runId = newRun();
    await report(user, runId, snapshot());
    await report(user, runId, snapshot({ status: "completed", finishedAt: "2026-12-04T13:09:00.000Z", conclusion: "ok" }));

    await report(user, runId, snapshot());

    const stored = await ctx.query<{ snapshot: string | { status: string } }>(
      "SELECT snapshot FROM deploy_runs WHERE user_id = $1 AND run_id = $2",
      [user, runId],
    );
    const kept = typeof stored.rows[0]?.snapshot === "string" ? JSON.parse(stored.rows[0].snapshot) : stored.rows[0]?.snapshot;
    expect(kept?.status).toBe("completed");
  });

  test("duas execuções do mesmo commit, com identidades diferentes, viram duas tarefas", async () => {
    const user = newUser();

    const a = (await report(user, newRun(), snapshot())).json as { taskId: string };
    const b = (await report(user, newRun(), snapshot())).json as { taskId: string };

    expect(a.taskId).not.toBe(b.taskId);
    expect(await tasksOfKind(user)).toHaveLength(2);
  });

  test("a mesma identidade de execução em donos diferentes são tarefas de cada dono", async () => {
    const runId = newRun();
    const [one, two] = [newUser(), newUser()];

    const a = (await report(one, runId, snapshot())).json as { taskId: string; created: boolean };
    const b = (await report(two, runId, snapshot())).json as { taskId: string; created: boolean };

    expect(b.created).toBe(true);
    expect(a.taskId).not.toBe(b.taskId);
    expect(await tasksOfKind(one)).toHaveLength(1);
  });

  test("um instantâneo inválido é 400 e não cria tarefa", async () => {
    const user = newUser();

    expect((await report(user, newRun(), snapshot({ status: "queued" }))).status).toBe(400);
    expect((await report(user, newRun(), { ...snapshot(), extra: 1 })).status).toBe(400);
    expect((await report(user, newRun(), undefined)).status).toBe(400);
    expect(await tasksOfKind(user)).toHaveLength(0);
  });
});

describe("onde a tarefa de deploy aparece", () => {
  test("na lista de tarefas acompanhadas, e nunca na agenda nem na lista de pedidos", async () => {
    const user = newUser();
    const { taskId } = (await report(user, newRun(), snapshot())).json as { taskId: string };

    expect((await tasksOfKind(user)).map((card) => card.id)).toEqual([taskId]);
    const agenda = (await call("GET", "/api/tasks", { headers: session(user) })).json as { items: { id: string }[] };
    expect(agenda.items.map((card) => card.id)).not.toContain(taskId);
    const requests = (await call("GET", "/api/requests", { headers: session(user) })).json as { id: string }[];
    expect(requests.map((request) => request.id)).not.toContain(taskId);
    expect((await call("GET", `/api/requests/${taskId}`, { headers: session(user) })).status).toBe(404);
    expect((await call("POST", `/api/requests/${taskId}/cancel`, { headers: session(user) })).status).toBe(404);
    expect((await taskOf(user, taskId)).status).toBe("running");
  });

  test("não aceita ser pedida como tipo da agenda", async () => {
    const user = newUser();
    expect((await call("GET", "/api/tasks?kind=deploy", { headers: session(user) })).status).toBe(400);
  });
});

describe("a leitura do detalhe de deploy da tarefa", () => {
  const readDeploy = (userId: string, taskId: string, headers = session(userId)) =>
    call("GET", `/api/tasks/${taskId}/deploy`, { headers });

  test("o dono lê o instantâneo que o pipeline relatou, sem texto de log", async () => {
    const user = newUser();
    const body = snapshot();
    const { taskId } = (await report(user, newRun(), body)).json as { taskId: string };

    const read = await readDeploy(user, taskId);

    expect(read.status).toBe(200);
    expect(read.json).toEqual(body);
  });

  test("mostra o instantâneo mais novo, e o da execução que terminou não volta atrás", async () => {
    const user = newUser();
    const runId = newRun();
    const { taskId } = (await report(user, runId, snapshot())).json as { taskId: string };
    const done = snapshot({ status: "failed", finishedAt: "2026-12-04T13:05:00.000Z", conclusion: "Falhou em typecheck." });

    await report(user, runId, done);
    await report(user, runId, snapshot());

    expect(((await readDeploy(user, taskId)).json as { status: string }).status).toBe("failed");
  });

  test("outro usuário recebe a mesma resposta da leitura de tarefa de outro usuário", async () => {
    const owner = newUser();
    const other = newUser();
    const { taskId } = (await report(owner, newRun(), snapshot())).json as { taskId: string };

    const taskRead = await call("GET", `/api/tasks/${taskId}`, { headers: session(other) });
    const deployRead = await readDeploy(other, taskId);

    expect(taskRead.status).toBe(403);
    expect(deployRead).toEqual(taskRead);
  });

  test("uma tarefa que não existe ou que não é de deploy não tem detalhe de deploy", async () => {
    const user = newUser();
    const created = await call("POST", "/api/tasks", {
      headers: { ...session(user), "idempotency-key": `k-${randomUUID()}` },
      body: { name: "Comum" },
    });
    const plainId = (created.json as { taskId: string }).taskId;

    const missing = await readDeploy(user, "nao-existe");
    expect(missing.status).toBe(404);
    expect(missing).toEqual(await call("GET", "/api/tasks/nao-existe", { headers: session(user) }));
    expect((await readDeploy(user, plainId)).status).toBe(404);
  });

  test("a chave de dispositivo do deploy não lê o detalhe", async () => {
    const user = newUser();
    const { taskId } = (await report(user, newRun(), snapshot())).json as { taskId: string };

    expect((await readDeploy(user, taskId, device(user))).status).toBe(403);
  });
});

describe("quem pode relatar", () => {
  test("a sessão comum e a chave sem a permissão de deploy são 403, e sem credencial é 401", async () => {
    const user = newUser();

    expect((await report(user, newRun(), snapshot(), session(user))).status).toBe(403);
    expect((await report(user, newRun(), snapshot(), device(user, "transcription:work"))).status).toBe(403);
    expect((await call("PUT", `/api/deploy-report/runs/${newRun()}`, { body: snapshot() })).status).toBe(401);
    expect(await tasksOfKind(user)).toHaveLength(0);
  });

  test("a chave de deploy não lê nem altera tarefas, nem reserva transcrição", async () => {
    const user = newUser();
    const { taskId } = (await report(user, newRun(), snapshot())).json as { taskId: string };
    const key = device(user);

    expect((await call("GET", "/api/tasks", { headers: key })).status).toBe(403);
    expect((await call("GET", "/api/tasks/tracked", { headers: key })).status).toBe(403);
    expect((await call("GET", `/api/tasks/${taskId}`, { headers: key })).status).toBe(403);
    expect((await call("PATCH", `/api/tasks/${taskId}`, { headers: key, body: { name: "x", expectedRevision: 1 } })).status).toBe(403);
    expect((await call("DELETE", `/api/tasks/${taskId}`, { headers: key })).status).toBe(403);
    expect((await call("POST", "/api/transcription-worker/next", { headers: key })).status).toBe(403);
    expect((await taskOf(user, taskId)).status).toBe("running");
  });

  test("a chave de transcrição não relata deploy, e a rota de deploy não tem outros verbos", async () => {
    const user = newUser();

    expect((await call("POST", `/api/deploy-report/runs/${newRun()}`, { headers: device(user), body: snapshot() })).status).toBe(404);
    expect((await call("GET", `/api/deploy-report/runs/${newRun()}`, { headers: device(user) })).status).toBe(404);
  });
});

/** O relogio do caso de uso da varredura: o runtime nao o expoe, entao o teste varre o mesmo arquivo com a hora que quiser. */
const sweepAt = (at: Date) => new SweepDeployRunsUseCase(new SqliteDeployRuns(ctx.db), () => at).execute();
const afterStale = () => new Date(Date.now() + DEPLOY_STALE_AFTER_MS + 60_000);

describe("a execução parada vira interrompida e fica final", () => {
  test("a tarefa e o detalhe mostram interrompido, com as etapas que rodavam paradas e a leitura de tarefa sem situação", async () => {
    const user = newUser();
    const runId = newRun();
    const { taskId } = (await report(user, runId, snapshot())).json as { taskId: string };

    await sweepAt(afterStale());

    const task = await taskOf(user, taskId);
    expect(task.status).toBe("interrupted");
    expect(task.situation).toBeUndefined();
    expect(task.finishedAt).toBeDefined();
    const detail = (await call("GET", `/api/tasks/${taskId}/deploy`, { headers: session(user) })).json as {
      status: string; finishedAt: string | null; sessions: { steps: { id: string; state: string }[] }[];
    };
    expect(detail.status).toBe("interrupted");
    expect(detail.finishedAt).not.toBeNull();
    expect(detail.sessions[0]?.steps.map((each) => [each.id, each.state])).toEqual([["lint", "passed"], ["typecheck", "stopped"]]);
    expect(detail.sessions[1]?.steps.map((each) => each.state)).toEqual(["pending"]);
  });

  test("o relato tardio (o computador voltou) não a reabre: 410, e a tarefa e o instantâneo ficam como estavam", async () => {
    const user = newUser();
    const runId = newRun();
    const { taskId } = (await report(user, runId, snapshot())).json as { taskId: string };
    await sweepAt(afterStale());

    const lateRunning = await report(user, runId, snapshot());
    const lateEnd = await report(user, runId, snapshot({ status: "completed", finishedAt: "2026-12-04T13:09:00.000Z", conclusion: "ok" }));

    expect(lateRunning.status).toBe(410);
    expect(lateEnd.status).toBe(410);
    expect(lateRunning.json).toMatchObject({ error: expect.any(String) });
    expect((await taskOf(user, taskId)).status).toBe("interrupted");
    const detail = (await call("GET", `/api/tasks/${taskId}/deploy`, { headers: session(user) })).json as { status: string };
    expect(detail.status).toBe("interrupted");
  });

  test("o pedaço de log tardio também é 410 e não anexa nada, e o instantâneo interrompido repetido não desfaz a reescrita", async () => {
    const user = newUser();
    const runId = newRun();
    const { taskId } = (await report(user, runId, snapshot())).json as { taskId: string };
    await call("PUT", `/api/deploy-report/runs/${runId}/steps/typecheck/log`, { headers: device(user), body: { offset: 0, bytes: 3, text: "abc" } });
    await sweepAt(afterStale());

    const late = await call("PUT", `/api/deploy-report/runs/${runId}/steps/typecheck/log`, { headers: device(user), body: { offset: 3, bytes: 3, text: "def" } });
    const again = await report(user, runId, snapshot({ status: "interrupted", finishedAt: "2026-12-04T13:20:00.000Z" }));

    expect(late.status).toBe(410);
    expect(again.status).toBe(200);
    const read = (await call("GET", `/api/tasks/${taskId}/deploy/steps/typecheck/log`, { headers: session(user) })).json as { chunks: { text: string }[]; nextOffset: number };
    expect(read.chunks.map((chunk) => chunk.text)).toEqual(["abc"]);
    expect(read.nextOffset).toBe(3);
    const detail = (await call("GET", `/api/tasks/${taskId}/deploy`, { headers: session(user) })).json as {
      sessions: { steps: { id: string; logBytes: number }[] }[];
    };
    expect(detail.sessions[0]?.steps.find((each) => each.id === "typecheck")?.logBytes).toBe(3);
  });

  test("a execução que terminou não é tocada pela varredura, e o relato repetido dela segue 200", async () => {
    const user = newUser();
    const runId = newRun();
    const { taskId } = (await report(user, runId, snapshot())).json as { taskId: string };
    const end = snapshot({ status: "completed", finishedAt: "2026-12-04T13:09:00.000Z", conclusion: "ok" });
    await report(user, runId, end);

    await sweepAt(afterStale());

    expect((await taskOf(user, taskId)).status).toBe("completed");
    expect((await report(user, runId, end)).status).toBe(200);
  });

  test("o pipeline que volta abre uma nova execução, com outra tarefa", async () => {
    const user = newUser();
    const first = (await report(user, newRun(), snapshot())).json as { taskId: string };
    await sweepAt(afterStale());

    const next = (await report(user, newRun(), snapshot())).json as { taskId: string; created: boolean };

    expect(next.created).toBe(true);
    expect(next.taskId).not.toBe(first.taskId);
    expect((await taskOf(user, next.taskId)).status).toBe("running");
  });
});

describe("a retenção do texto dos logs", () => {
  test("o pedaço novo de uma execução cujo log já foi removido é 410 e nada é guardado nem lido", async () => {
    const user = newUser();
    const runId = newRun();
    const { taskId } = (await report(user, runId, snapshot())).json as { taskId: string };
    const logUrl = `/api/deploy-report/runs/${runId}/steps/typecheck/log`;
    await call("PUT", logUrl, { headers: device(user), body: { offset: 0, bytes: 3, text: "abc" } });
    const done = snapshot({ status: "completed", finishedAt: "2026-12-04T13:09:00.000Z", conclusion: "ok" });
    done.sessions[0]?.steps.splice(0, 2, step("lint", "passed", { finishedAt: "2026-12-04T13:00:40.000Z" }), step("typecheck", "passed", { logBytes: 3 }));
    await report(user, runId, done);
    await sweepAt(new Date(Date.parse("2026-12-04T13:09:00.000Z") + DEPLOY_LOG_RETENTION_MS + 60_000));

    const late = await call("PUT", logUrl, { headers: device(user), body: { offset: 3, bytes: 3, text: "def" } });

    expect(late.status).toBe(410);
    expect(late.json).toMatchObject({ error: expect.stringMatching(/removid/) });
    const read = (await call("GET", `/api/tasks/${taskId}/deploy/steps/typecheck/log`, { headers: session(user) })).json;
    expect(read).toEqual({ chunks: [], nextOffset: 3, cut: false, running: false, removed: true });
  });

  test("passados 30 dias do fim a leitura diz removido, e a tarefa e o instantâneo seguem", async () => {
    const user = newUser();
    const runId = newRun();
    const { taskId } = (await report(user, runId, snapshot())).json as { taskId: string };
    await call("PUT", `/api/deploy-report/runs/${runId}/steps/typecheck/log`, { headers: device(user), body: { offset: 0, bytes: 3, text: "abc" } });
    const done = snapshot({ status: "completed", finishedAt: "2026-12-04T13:09:00.000Z", conclusion: "ok" });
    done.sessions[0]?.steps.splice(0, 2, step("lint", "passed", { finishedAt: "2026-12-04T13:00:40.000Z" }), step("typecheck", "passed", { logBytes: 3 }));
    await report(user, runId, done);
    const url = `/api/tasks/${taskId}/deploy/steps/typecheck/log`;

    await sweepAt(new Date(Date.parse("2026-12-04T13:09:00.000Z") + DEPLOY_LOG_RETENTION_MS - 60_000));
    expect((await call("GET", url, { headers: session(user) })).json).toMatchObject({ removed: false, chunks: [{ text: "abc" }] });

    await sweepAt(new Date(Date.parse("2026-12-04T13:09:00.000Z") + DEPLOY_LOG_RETENTION_MS + 60_000));
    expect((await call("GET", url, { headers: session(user) })).json).toEqual({ chunks: [], nextOffset: 3, cut: false, running: false, removed: true });
    expect((await taskOf(user, taskId)).status).toBe("completed");
    expect(((await call("GET", `/api/tasks/${taskId}/deploy`, { headers: session(user) })).json as { status: string }).status).toBe("completed");
  });
});
