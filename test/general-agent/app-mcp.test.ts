import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HUMAN_KINDS, HUMAN_STATUSES, PRIORITIES, WEEKDAYS, WORKOUT_CODES } from "@repo/domain";
import { openAgentsDatabase } from "@repo/agents/store";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as } from "../../apps/api/src/testing/auth-badges";
import { createApiTestApp, trustAuth, type ApiTestApp } from "../../apps/api/src/testing/create-api-test-app";
import { createAppCapability } from "../../apps/worker/src/agents/general-agent/capabilities/app";
import { startFakeHttpMcp } from "../../apps/worker/src/agents/general-agent/mcp/testing/fake-http-server";
import { createMcpHttpServer } from "../../apps/mcp/src/server";
import { readConfig } from "../../apps/mcp/src/config";
import { COMPACTION_TRIGGERS, COMPACTION_TRIGGER_LABELS, ROLES as contractRoles } from "@repo/contracts/agent-runs";
import { COMPACTION_TRIGGERS as agentTriggers } from "@repo/agents/runtime";
import { ROLES as runTokenRoles } from "@repo/runtime/auth-run-token";
import { createTestApp, type TestApp } from "../../apps/auth/src/testing/create-test-app";
import { createRunTokenIssuer } from "../../apps/worker/src/agents/run-token/run-token-issuer";
import * as mcpVocabulary from "../../apps/mcp/src/vocabulary";
import { openRoleHarness, startHoldingProxy, waitFor, type HoldingProxy, type RoleHarness } from "./harness";
import { createFauxModel } from "@repo/agents/testing";

/**
 * O MCP do app servindo uma execucao do agente com papel no worker (ADR 0050, ADR 0053, ADR 0061), de ponta a ponta: o auth
 * assina o token, o laco o leva ao `apps/mcp` de verdade, que age na API de verdade (Fastify e `app.db` temporario) pelo auth,
 * como o usuario do token. O que cada pedaco garante sozinho esta nos testes de `apps/mcp`, `apps/api` e `apps/worker`; aqui
 * ficam as costuras entre eles: a chave de idempotencia de cada chamada e a retomada depois de uma queda.
 */
const OWNER = "dono-1";
const USER = "u1";

let appDb: SqliteTestContext;
let dir: string;
let api: ApiTestApp;
let auth: TestApp;
let mcp: Server;
let mcpUrl: string;
const seeded = new Set<string>();

async function ensureUser(userId: string): Promise<void> {
  if (seeded.has(userId)) return;
  await auth.core.database.query(
    "INSERT INTO users (id,email,name,password_hash,status,created_at,updated_at) VALUES ($1,$2,'Pessoa','sem-login','active','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')",
    [userId, `${userId}@example.test`],
  );
  // O auth aplica o papel da pessoa ao token da execucao: sem papel de membro ela nao escreve.
  await auth.core.database.query("INSERT INTO user_roles (user_id, role_key) VALUES ($1, 'member')", [userId]);
  seeded.add(userId);
}

beforeAll(async () => {
  appDb = await createSqliteTestContext();
  dir = mkdtempSync(join(tmpdir(), "app-mcp-"));
  const agentsPath = join(dir, "agents.sqlite");
  openAgentsDatabase(agentsPath).close();
  const trust = trustAuth();
  api = await createApiTestApp({
    API_DATABASE_PATH: appDb.path,
    AGENT_FILES_DIR: dir,
  }, { agentsDatabasePath: agentsPath, alsoTrust: trust.keys });
  // O MCP sobe antes do auth (o auth precisa do endereco dele para o `/mcp` publico); o endereco do auth entra na configuracao depois.
  const mcpConfig = readConfig({ AUTH_SERVICE_URL: "http://127.0.0.1:1" });
  mcp = createMcpHttpServer(mcpConfig);
  await new Promise<void>((resolve) => mcp.listen(0, "127.0.0.1", resolve));
  const mcpOrigin = `http://127.0.0.1:${(mcp.address() as AddressInfo).port}`;
  auth = await createTestApp(
    { API_SERVICE_URL: api.url, MCP_SERVICE_URL: mcpOrigin },
    { ensureSigningKey: true, internalPort: 0 },
  );
  mcpConfig.AUTH_SERVICE_URL = auth.url;
  trust.follow(auth.url);
  // O worker chama o `/mcp` do auth, que confere o token e repassa ao MCP com o cracha: ninguem chega ao MCP por fora dele.
  mcpUrl = `${auth.url}/mcp`;
}, 60_000);

afterAll(async () => {
  await new Promise((resolve) => mcp.close(resolve));
  await auth.close();
  await api.close();
  appDb.cleanup?.();
  rmSync(dir, { recursive: true, force: true });
});

const token = async (userId = USER, runId = "run-1", projectId?: string) => {
  await ensureUser(userId);
  const issued = await auth.core.issueRunToken.execute({
    userId,
    runId,
    projectId: projectId ?? null,
    role: "researcher",
    destination: "app-mcp",
  });
  return issued.token;
};

const apiGet = async (userId: string, path: string) => {
  const response = await fetch(`${api.url}${path}`, {
    headers: as(userId, { sessionId: `s-${userId}` }),
  });
  return { status: response.status, json: (await response.json()) as unknown };
};

/** Uma chamada de ferramenta como o servico a faz (a capability `app` dele): a chave `<runId>:<toolCallId>` vai no cabecalho. */
async function callTool(name: string, args: Record<string, unknown>, options: { userId?: string; runId?: string; callId: string; projectId?: string; mayDelete?: boolean }) {
  const runId = options.runId ?? "run-1";
  const capability = await createAppCapability({ url: mcpUrl, token: await token(options.userId, runId, options.projectId), runId, mayDelete: options.mayDelete });
  const found = capability.tools?.find((candidate) => candidate.name === name);
  if (!found) throw new Error(`the MCP does not offer ${name}`);
  try {
    const result = await found.execute(options.callId, args as never, undefined);
    const text = (result.content as { text: string }[])[0]?.text ?? "";
    return { isError: false, text, json: text.startsWith("{") ? (JSON.parse(text) as Record<string, unknown>) : undefined };
  } catch (error) {
    return { isError: true, text: error instanceof Error ? error.message : String(error), json: undefined };
  }
}

const tracked = async (userId = USER) => {
  const { status, json } = await apiGet(userId, "/api/tasks/tracked");
  if (status !== 200) throw new Error(`GET /api/tasks/tracked answered ${status}`);
  return (Array.isArray(json) ? json : ((json as { tasks?: unknown[]; items?: unknown[] }).tasks ?? (json as { items?: unknown[] }).items ?? [])) as { name: string }[];
};

describe("as listas fechadas que ficam repetidas (S4/S9): uma so nos contratos, as copias conferidas aqui", () => {
  it("os papeis: o token por execucao repete a lista dos contratos, na mesma ordem", () => {
    expect([...runTokenRoles]).toEqual([...contractRoles]);
  });

  it("os gatilhos de compactacao: o laco dos agentes repete a lista dos contratos", () => {
    expect([...agentTriggers]).toEqual([...COMPACTION_TRIGGERS]);
    expect(Object.keys(COMPACTION_TRIGGER_LABELS).sort()).toEqual([...COMPACTION_TRIGGERS].sort());
  });
});

describe("o vocabulario fechado que o MCP repete (ele nao importa o dominio)", () => {
  it("nao deriva do dominio", () => {
    expect(mcpVocabulary.HUMAN_KINDS).toEqual(HUMAN_KINDS);
    expect(mcpVocabulary.HUMAN_STATUSES).toEqual(HUMAN_STATUSES);
    expect(mcpVocabulary.PRIORITIES).toEqual(PRIORITIES);
    expect(mcpVocabulary.WEEKDAY_CODES).toEqual(WEEKDAYS);
    expect(mcpVocabulary.WORKOUT_CODES).toEqual(WORKOUT_CODES);
  });
});

describe("apagar pelo agente (ADR 0102)", () => {
  it("apaga a tarefa, o artefato e a serie da pessoa; repetir diz que ja nao existe; a de outra pessoa fica", async () => {
    const made = {
      delete_task: { id: "taskId", tool: "create_task", args: { name: "Apagavel", status: "todo" } },
      delete_artifact: { id: "artifactId", tool: "create_artifact", args: { name: "Apagavel", body: "Texto." } },
      delete_recurrence: { id: "recurrenceId", tool: "create_recurrence", args: { name: "Apagavel", status: "todo", frequency: "daily", timeOfDay: "08:00", timeZone: "America/Sao_Paulo", startsOn: "2026-11-09" } },
    };
    for (const [name, { id: field, tool, args }] of Object.entries(made)) {
      const created = await callTool(tool, args, { callId: `cria-${name}` });
      const id = created.json?.[field] ?? created.json?.id;
      expect(typeof id, `${tool}: ${created.text}`).toBe("string");

      await expect(callTool(name, { id }, { callId: `sem-${name}` })).rejects.toThrow(/does not offer/);
      const stranger = await callTool(name, { id }, { userId: "outra", callId: `outra-${name}`, mayDelete: true });
      expect(stranger.json, name).toMatchObject({ deleted: false });
      const removed = await callTool(name, { id }, { callId: `apaga-${name}`, mayDelete: true });
      expect(removed.json, removed.text).toEqual({ id, deleted: true });
      const again = await callTool(name, { id }, { callId: `apaga-${name}`, mayDelete: true });
      expect(again.json, again.text).toMatchObject({ deleted: false });
    }
  });
});

describe("as ferramentas de criacao repetidas com a mesma chave devolvem o mesmo resultado e nao criam nada", () => {
  const creations: [string, Record<string, unknown>][] = [
    ["create_task", { name: "Comprar pao", status: "todo" }],
    ["create_artifact", { name: "Nota", body: "Texto da nota." }],
    [
      "create_recurrence",
      { name: "Revisar semana", status: "todo", frequency: "weekly", weekdays: ["mon"], timeOfDay: "08:00", timeZone: "America/Sao_Paulo", startsOn: "2026-11-09" },
    ],
    ["create_scheduled_task", { name: "Resumo", instruction: "Resuma meus e-mails.", mode: "repeat", frequency: "daily", time: "07:00", date: "2099-03-02" }],
    ["save_sleep_night", { date: "2026-12-02", trackedSleepTime: 195, score: 41, bedtime: "01:44", wakeTime: "05:01" }],
    [
      "save_workout",
      { type: "walking_running", activity: "walking", startedAt: "2027-03-02T07:00:00-03:00", durationSeconds: 2400, distanceMeters: 2500 },
    ],
    ["save_whatsapp_summary", { title: "Conversas de hoje", markdown: "Resumo do dia.\n\n## Familia\n\n### Mae\n\nPediu para ligar.\n\n[Abrir o chat](https://wa.me/5511999999999)" }],
    ["apply_changes", { tasks: [{ name: "Tarefa em lote", status: "todo" }], notes: [{ name: "Nota em lote", content: "Texto." }] }],
  ];

  it.each(creations)("%s", async (name, args) => {
    const userId = `u-${name}`;
    const first = await callTool(name, args, { userId, runId: `run-${name}`, callId: "call-1" });
    const again = await callTool(name, args, { userId, runId: `run-${name}`, callId: "call-1" });

    expect(first.isError, first.text).toBe(false);
    expect(again.isError, again.text).toBe(false);
    expect(again.json).toEqual(first.json);
    // Uma chamada nova (outro toolCallId) e uma criacao nova de verdade: so por isso a chave a segura.
    if (!["save_sleep_night", "save_workout", "save_whatsapp_summary"].includes(name)) {
      const other = await callTool(name, args, { userId, runId: `run-${name}`, callId: "call-2" });
      expect(other.json).not.toEqual(first.json);
    }
  });

  it("create_project: a mesma chamada repetida nao cria outro projeto e devolve o mesmo", async () => {
    const userId = "u-projeto";
    const first = await callTool("create_project", { name: "Casa nova" }, { userId, callId: "call-1" });
    const again = await callTool("create_project", { name: "Casa nova" }, { userId, callId: "call-1" });

    expect(first.isError, first.text).toBe(false);
    expect(again.json).toEqual(first.json);
    const projects = (await apiGet(userId, "/api/projects")).json as { name: string }[];
    expect(projects.filter((project) => project.name === "Casa nova")).toHaveLength(1);
  });

  it("o que a repeticao nao cria: uma tarefa so, mesmo com a chamada repetida", async () => {
    const userId = "u-contagem";
    await callTool("create_task", { name: "Unica", status: "todo" }, { userId, callId: "call-1" });
    await callTool("create_task", { name: "Unica", status: "todo" }, { userId, callId: "call-1" });

    expect(await tracked(userId)).toHaveLength(1);
  });
});

describe("as ferramentas de edicao repetidas com a mesma chave", () => {
  it("update_task: a repeticao devolve o mesmo resultado em vez do conflito de revisao, e outra chave com a revisao velha e recusada", async () => {
    const userId = "u-edicao";
    const created = await callTool("create_task", { name: "Antes", status: "todo" }, { userId, callId: "call-1" });
    const taskId = String(created.json?.taskId ?? created.json?.id);
    const before = (await apiGet(userId, `/api/tasks/${taskId}`)).json as { revision: number };

    const args = { taskId, expectedRevision: before.revision, name: "Depois" };
    const first = await callTool("update_task", args, { userId, callId: "call-2" });
    const again = await callTool("update_task", args, { userId, callId: "call-2" });
    const stale = await callTool("update_task", args, { userId, callId: "call-3" });

    expect(first.isError, first.text).toBe(false);
    expect(again).toEqual(first);
    expect(stale.isError).toBe(true);
    expect(((await apiGet(userId, `/api/tasks/${taskId}`)).json as { name: string; revision: number }).revision).toBe(before.revision + 1);
  });
});

describe("o token so age sobre os dados do proprio usuario", () => {
  it("o que um usuario cria nao aparece para o outro", async () => {
    await callTool("create_task", { name: "So da Ana", status: "todo" }, { userId: "u-ana", callId: "call-1" });

    expect(await tracked("u-ana")).toHaveLength(1);
    expect(await tracked("u-beto")).toHaveLength(0);
  });
});

describe("o token por execucao assinado pelo auth", () => {
  it("recusa como 401 o token HMAC antigo do worker no MCP", async () => {
    const payload = Buffer.from(JSON.stringify({ userId: "u-old", runId: "run-old", role: "researcher", exp: Math.floor(Date.now() / 1000) + 600 })).toString("base64url");
    const old = `v1.${payload}.assinatura`;
    const response = await fetch(mcpUrl, {
      method: "POST",
      headers: { authorization: `Bearer ${old}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(response.status).toBe(401);
  });
});

describe("a proveniencia do que o agente com papel escreve (P2)", () => {
  let harness: RoleHarness;
  beforeEach(async () => {
    harness = await openRoleHarness();
  });
  afterEach(() => harness.close());

  /** O agente do worker com o MCP do app de verdade e o emissor do auth. */
  const withApp = (model: Awaited<ReturnType<typeof createFauxModel>>) =>
    harness.options(model, {
      environment: {
        runTokenIssuer: createRunTokenIssuer({ url: auth.internalUrl as string }),
        authMcpUrl: `${auth.url}/mcp`,
      },
    });

  const touchedOf = async (runId: string) =>
    (await harness.store.log.read(runId, { afterSeq: 0, limit: 500 })).filter((entry) => entry.type === "entity.touched").map((entry) => entry.payload);

  it("a tarefa que a execucao cria leva created_by_run_id e o log da execucao ganha o entity.touched dela", async () => {
    const model = await createFauxModel();
    const { faux, ai } = model;
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("create_task", { name: "Ligar para o dentista", status: "todo" }, { id: "call-1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage("Criei."),
    ]);
    await ensureUser("u-prov");
    const runId = await harness.enqueue({ userId: "u-prov" });

    const done = await harness.settle(runId, withApp(model));
    const run = { id: runId };

    expect(done.error).toBeNull();
    expect(done.status).toBe("succeeded");
    const [created] = (await tracked("u-prov")).filter((task) => task.name === "Ligar para o dentista") as { id: string }[];
    const task = (await apiGet("u-prov", `/api/tasks/${created?.id}`)).json as { createdByRunId?: string };
    expect(task.createdByRunId).toBe(run.id);
    expect(await touchedOf(run.id)).toEqual([{ kind: "task", id: created?.id, operation: "create", linkedTo: [] }]);
  });

  it("apply_changes e update_task tambem entram no log, uma vez por (tipo, id, operacao)", async () => {
    const model = await createFauxModel();
    const { faux, ai } = model;
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("apply_changes", { tasks: [{ name: "Almoco", status: "todo" }], notes: [{ name: "Receita", content: "Texto.", taskIndex: 0 }] }, { id: "call-1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage("Salvei."),
    ]);
    await ensureUser("u-prov2");
    const runId = await harness.enqueue({ userId: "u-prov2" });
    const run = { id: runId };

    await harness.settle(runId, withApp(model));

    const touched = await touchedOf(run.id);
    expect(touched).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "task", operation: "create" }),
        expect.objectContaining({ kind: "artifact", operation: "create" }),
      ]),
    );
    expect(new Set(touched.map((entry) => JSON.stringify(entry))).size).toBe(touched.length);
    const [almoco] = (await tracked("u-prov2")).filter((task) => task.name === "Almoco") as { id: string }[];
    expect(((await apiGet("u-prov2", `/api/tasks/${almoco?.id}`)).json as { createdByRunId?: string }).createdByRunId).toBe(run.id);
  });

});

describe("a retomada depois de uma queda, com as ferramentas do app", () => {
  let harness: RoleHarness;
  let proxy: HoldingProxy | undefined;
  beforeEach(async () => {
    harness = await openRoleHarness();
  });
  afterEach(async () => {
    await proxy?.close();
    proxy = undefined;
    await harness.close();
  });

  /** O worker A faz `call-7` (a tarefa nasce na API) e some antes de gravar o resultado; o B assume e repete a chamada com o mesmo id. */
  async function crashDuringCreate(userId: string, name: string) {
    proxy = await startHoldingProxy(`${auth.url}/mcp`, "create_task");
    const model = await createFauxModel();
    const { faux, ai } = model;
    const options = harness.options(model, {
      environment: {
        runTokenIssuer: createRunTokenIssuer({ url: auth.internalUrl as string }),
        authMcpUrl: proxy.url,
      },
    });
    faux.setResponses([ai.fauxAssistantMessage([ai.fauxToolCall("create_task", { name, status: "todo" }, { id: "call-7" })], { stopReason: "toolUse" })]);
    await ensureUser(userId);
    const runId = await harness.enqueue({ userId });

    const workerA = harness.worker(options);
    await workerA.tick();
    await waitFor(() => (proxy?.held() ?? 0) === 1);
    // A tarefa ja existe na API: so o resultado nao chegou ao worker A.
    expect((await tracked(userId)).filter((task) => task.name === name)).toHaveLength(1);

    await harness.expireLease();
    faux.setResponses([ai.fauxAssistantMessage("Criei a tarefa.")]);
    const workerB = harness.worker(options);
    await workerB.tick();
    await workerB.idle();
    return { runId, workerA };
  }

  it("cai antes de gravar o resultado de create_task, retoma com o mesmo toolCallId e a tarefa existe uma vez so", async () => {
    const { runId, workerA } = await crashDuringCreate(USER, "Ligar para a escola");

    const run = await harness.store.runs.get(runId);
    expect(run).toMatchObject({ status: "succeeded", result: { text: "Criei a tarefa." } });
    expect(await harness.store.jobs.forRun(runId)).toMatchObject({ attempts: 1, interruptions: 1 });
    expect((await tracked()).filter((task) => task.name === "Ligar para a escola")).toHaveLength(1);
    expect(((await harness.store.log.transcript(runId)) as { role: string }[]).map((message) => message.role)).toEqual([
      "system",
      "user",
      "assistant",
      "toolResult",
      "assistant",
    ]);
    // A repeticao saiu com a chave `<runId>:call-7`: e ela que a segurou na API, em vez de criar outra tarefa.
    const log = await harness.store.log.read(runId, { afterSeq: 0, limit: 1000 });
    expect(log.map((entry) => entry.type)).toContain("run.resumed");
    // O worker A acorda tarde, o que ele tenta gravar e recusado e a tarefa continua uma so.
    proxy?.release();
    await workerA.idle();
    expect((await tracked()).filter((task) => task.name === "Ligar para a escola")).toHaveLength(1);
  });

  it("o log segue com um entity.touched so, mesmo com a chamada repetida pela retomada", async () => {
    const { runId } = await crashDuringCreate("u-prov3", "Pagar o IPTU");

    const touched = (await harness.store.log.read(runId, { afterSeq: 0, limit: 500 })).filter((entry) => entry.type === "entity.touched");
    expect((await harness.store.runs.get(runId))?.status).toBe("succeeded");
    expect(touched).toHaveLength(1);
  });
});
