import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { type ClaudeCodeAgentConfig, type ClaudeCodeChat, type ClaudeCodeReply, emptyUsage } from "@repo/claude-code";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createApiTestApp, trustAuth, type ApiTestApp } from "../../apps/api/src/testing/create-api-test-app";
import { type Person, seedPerson, signIn } from "../../apps/auth/src/testing/access-key-fixtures";
import { createTestApp, type TestApp } from "../../apps/auth/src/testing/create-test-app";
import { type McpConfig, readConfig } from "../../apps/mcp/src/config";
import { createMcpHttpServer } from "../../apps/mcp/src/server";
import { Client, StreamableHTTPClientTransport } from "../../apps/mcp/src/testing/mcp-client";
import {
  CLAUDE_CODE_OFF_MESSAGE,
  CLAUDE_CODE_OWNER_ONLY_MESSAGE,
  createClaudeCodeProviderTurn,
} from "../../apps/worker/src/agents/chat-turn/claude-code/claude-code-turn";
import { createRunTokenIssuer, type RunTokenIssuer } from "../../apps/worker/src/agents/run-token/run-token-issuer";
import { RUN_USER_INACTIVE_MESSAGE } from "../../apps/worker/src/agents/run-token/run-token-issuer";
import { createFauxModel, openRoleHarness, startHoldingProxy, waitFor, type HoldingProxy, type RoleHarness } from "./harness";

/**
 * As ferramentas do app com o token por execucao do auth (ADR 0061, #467), com as pecas de verdade: o agente no worker, o auth
 * (porta publica e interna), o MCP do app e a API (`worker → auth → MCP → auth → API`). Sem segredo combinado entre o worker e o
 * MCP, e o relogio do token e movido pelo teste.
 */

const ANA = "user-ana";
const BRUNO = "user-bruno";

let harness: RoleHarness;
let dir: string;
let api: ApiTestApp;
let auth: TestApp;
let mcp: Server;
let mcpConfig: McpConfig;
let agents: AgentsStore;
let ana: Person;
let bruno: Person;
/** A chave de acesso de ANA que a maquina de teste guarda como a do dono. */
let ownerKey: string;
let proxy: HoldingProxy | undefined;
let flaky: FlakyProxy | undefined;

/** Quanto o relogio do token (worker, auth e MCP) esta adiantado. */
let skew = 0;
const now = () => Date.now() + skew;

const listen = async (server: Server): Promise<string> => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};
const close = (server: Server) =>
  new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });

interface FlakyProxy {
  url: string;
  /** Derruba a conexao de todo pedido por `ms`. */
  cut(ms: number): void;
  dropped(): number;
  close(): Promise<void>;
}

/** Um auth que some por um instante: a conexao e derrubada antes de o pedido chegar a ele. */
async function startFlakyProxy(upstream: string): Promise<FlakyProxy> {
  let until = 0;
  let dropped = 0;
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    if (Date.now() < until) {
      dropped += 1;
      return void request.socket.destroy();
    }
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      void (async () => {
        const headers: Record<string, string> = {};
        for (const [name, value] of Object.entries(request.headers)) {
          if (typeof value === "string" && !["host", "content-length", "connection"].includes(name)) headers[name] = value;
        }
        const answer = await fetch(`${upstream}${request.url}`, {
          method: request.method,
          headers,
          ...(request.method === "POST" ? { body: Buffer.concat(chunks) } : {}),
        });
        const out: Record<string, string> = {};
        answer.headers.forEach((value, name) => {
          if (!["content-length", "content-encoding", "transfer-encoding", "connection"].includes(name)) out[name] = value;
        });
        response.writeHead(answer.status, out).end(Buffer.from(await answer.arrayBuffer()));
      })().catch(() => response.destroy());
    });
  });
  const url = await listen(server);
  const cut = (ms: number) => {
    until = Date.now() + ms;
  };
  return { url, cut, dropped: () => dropped, close: () => close(server) };
}

/** Quantos tokens o auth emitiu para o worker, por execucao. */
const issued = new Map<string, number>();
function issuer(): RunTokenIssuer {
  return createRunTokenIssuer({
    url: auth.internalUrl as string,
    now,
    fetch: async (input, init) => {
      const response = await fetch(input, init);
      const runId = (JSON.parse(String(init?.body)) as { runId: string }).runId;
      if (response.ok) issued.set(runId, (issued.get(runId) ?? 0) + 1);
      return response;
    },
  });
}

type Context = { messages: { role: string; isError?: boolean; toolName?: string; content: string | { type: string; text?: string }[] }[] };
type Model = Awaited<ReturnType<typeof createFauxModel>>;
/** Um passo do roteiro: a ferramenta a chamar (o que veio antes ja respondido) ou o texto final. */
type Step = (results: Result[]) => { tool: string; args: Record<string, unknown> } | string | Promise<{ tool: string; args: Record<string, unknown> } | string>;
interface Result {
  isError: boolean;
  text: string;
  json: Record<string, unknown>;
}

const textOf = (content: Context["messages"][number]["content"]): string => (typeof content === "string" ? content : content.map((block) => block.text ?? "").join(""));
const resultsOf = (context: Context): Result[] =>
  context.messages
    .filter((message) => message.role === "toolResult")
    .map((message) => {
      // Sem a moldura do conteudo de fora (ADR 0080): o roteiro le os ids do resultado.
      const value = textOf(message.content).replace(/^<conteudo origem="[^"]*">\n([\s\S]*)\n<\/conteudo>$/, "$1");
      let json: Record<string, unknown> = {};
      try {
        json = JSON.parse(value) as Record<string, unknown>;
      } catch {
        // Um erro da ferramenta e texto puro.
      }
      return { isError: message.isError === true, text: value, json };
    });

/** O roteiro do modelo: cada rodada olha os resultados que ja tem e diz a proxima chamada. `who` separa execucoes simultaneas. */
function script(model: Model, plans: Record<string, Step>): void {
  const { faux, ai } = model;
  let call = 0;
  const respond = async (context: Context) => {
    const asked = context.messages.map((message) => textOf(message.content)).join("\n");
    const who = Object.keys(plans).find((key) => asked.includes(key)) as string;
    const next = await (plans[who] as Step)(resultsOf(context));
    if (typeof next === "string") return ai.fauxAssistantMessage(next);
    call += 1;
    return ai.fauxAssistantMessage([ai.fauxToolCall(next.tool, next.args, { id: `call-${who}-${call}` })], { stopReason: "toolUse" });
  };
  faux.setResponses(Array.from({ length: 60 }, () => respond as never));
}

/** O passo a passo de uma lista de chamadas: a chamada `n` recebe os `n` resultados anteriores. */
const inOrder =
  (...calls: ((results: Result[]) => { tool: string; args: Record<string, unknown> } | Promise<{ tool: string; args: Record<string, unknown> }>)[]): Step =>
  async (results) => {
    const next = calls[results.length];
    return next ? next(results) : "pronto";
  };

const call = (tool: string, args: Record<string, unknown> = {}) => () => ({ tool, args });

const workerOptions = (model: Model, authMcpUrl = `${auth.url}/mcp`) => harness.options(model, { environment: { runTokenIssuer: issuer(), authMcpUrl } });

interface Row {
  name: string;
  user_id: string;
  run: string | null;
}
const rows = (table: "tasks" | "artifacts" | "projects", like: string): Row[] =>
  harness.app.database.handle
    .prepare(`SELECT name, user_id, created_by_run_id AS run FROM ${table} WHERE name LIKE ? ORDER BY name`)
    .all(like) as unknown as Row[];

/** Uma chave de acesso de verdade da pessoa, pela porta publica do auth. */
async function createAccessKey(person: Person): Promise<{ id: string; key: string }> {
  const response = await fetch(`${auth.url}/auth/access-keys`, {
    method: "POST",
    headers: { authorization: `Bearer ${person.accessToken}`, "content-type": "application/json" },
    body: JSON.stringify({ name: "dono da maquina" }),
  });
  if (response.status !== 201) throw new Error(`access key creation failed with ${response.status}`);
  return (await response.json()) as { id: string; key: string };
}

const jobOf = (runId: string) => harness.store.jobs.forRun(runId);

beforeAll(async () => {
  harness = await openRoleHarness();
  dir = mkdtempSync(join(tmpdir(), "run-token-"));
  const trust = trustAuth();
  api = await createApiTestApp({ API_DATABASE_PATH: harness.app.path }, { agentsDatabasePath: harness.temp.path, alsoTrust: trust.keys, badgeClock: now });
  agents = new AgentsStore(openUpToDateAgentsDatabase(harness.temp.path));
  // O MCP nao tem segredo proprio: com o token do auth ele so fala com o auth.
  mcpConfig = readConfig({ AUTH_SERVICE_URL: "http://127.0.0.1:1" });
  mcp = createMcpHttpServer(mcpConfig, undefined, { now });
  auth = await createTestApp(
    { API_SERVICE_URL: api.url, MCP_SERVICE_URL: await listen(mcp) },
    { ensureSigningKey: true, internalPort: 0, clock: { now: () => new Date(now()) } },
  );
  mcpConfig.AUTH_SERVICE_URL = auth.url;
  trust.follow(auth.url);
  ana = await signIn(auth, await seedPerson(auth.core.database, "ana"));
  bruno = await signIn(auth, await seedPerson(auth.core.database, "bruno"));
  // A maquina guarda a chave de acesso do dono (ADR 0037): quem e o dono, o auth diz.
  ownerKey = (await createAccessKey(ana)).key;
}, 120_000);

afterEach(async () => {
  skew = 0;
  await proxy?.close();
  await flaky?.close();
  proxy = undefined;
  flaky = undefined;
});

afterAll(async () => {
  await auth?.close();
  await close(mcp);
  agents?.database.close();
  await api?.close();
  await harness?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe("as ferramentas do app com o token por execução do auth", () => {
  it("uma execução cria e altera tarefa, artefato, projeto e tarefa agendada, e cada item guarda a execução", async () => {
    const model = await createFauxModel();
    let seen: Result[] = [];
    const plan = inOrder(
      call("create_project", { name: "Criado Casa" }),
      (results) => ({ tool: "create_task", args: { name: "Criado tarefa", status: "todo", projectId: results[0]?.json.id } }),
      (results) => ({ tool: "get_task", args: { id: results[1]?.json.taskId } }),
      (results) => ({ tool: "update_task", args: { taskId: results[1]?.json.taskId, expectedRevision: results[2]?.json.revision, name: "Criado tarefa alterada" } }),
      call("create_artifact", { name: "Criado nota", body: "antes" }),
      (results) => ({ tool: "get_artifact", args: { id: results[4]?.json.artifactId } }),
      (results) => ({ tool: "update_artifact", args: { artifactId: results[4]?.json.artifactId, expectedRevision: results[5]?.json.revision, body: "depois" } }),
      call("apply_changes", { tasks: [{ name: "Criado lote", status: "todo", project: "Criado pelo lote" }] }),
      call("create_scheduled_task", { name: "Criado resumo", instruction: "Resuma o dia", mode: "repeat", frequency: "daily", time: "07:00", date: "2099-03-02" }),
      call("save_sleep_night", { date: "2026-12-02", trackedSleepTime: 400, score: 80, bedtime: "23:00", wakeTime: "06:00" }),
      call("save_workout", { type: "free_training", startedAt: "2027-03-02T07:00:00-03:00", durationSeconds: 600 }),
    );
    script(model, {
      "faca isso": async (results) => {
        seen = results;
        return plan(results);
      },
    });
    const id = await harness.enqueue({ userId: ANA });

    const run = await harness.settle(id, workerOptions(model));

    expect(seen.filter((result) => result.isError).map((result) => result.text)).toEqual([]);
    expect(run).toMatchObject({ status: "succeeded", result: { text: "pronto" } });
    expect(rows("tasks", "Criado%")).toEqual([
      { name: "Criado lote", user_id: ANA, run: id },
      { name: "Criado tarefa alterada", user_id: ANA, run: id },
    ]);
    expect(rows("artifacts", "Criado nota")).toEqual([{ name: "Criado nota", user_id: ANA, run: id }]);
    expect(rows("projects", "Criado%")).toEqual([
      { name: "Criado Casa", user_id: ANA, run: id },
      { name: "Criado pelo lote", user_id: ANA, run: id },
    ]);
    expect(rows("artifacts", "Noite%").map((row) => row.run)).toEqual([id]);
    expect(rows("artifacts", "Treino livre%").map((row) => row.run)).toEqual([id]);
    expect(rows("tasks", "Dormir").map((row) => row.run)).toEqual([id]);
    const [scheduled] = await agents.schedules.states(ANA);
    expect(scheduled?.schedule.meta).toMatchObject({ createdByRunId: id });
  });

  it("duas pessoas, duas execuções ao mesmo tempo: nenhuma lê nem altera os dados da outra", async () => {
    const model = await createFauxModel();
    const taskIds = new Map<string, (id: unknown) => void>();
    const created = Object.fromEntries(["ana", "bruno"].map((name) => [name, new Promise((resolve) => taskIds.set(name, resolve))])) as Record<string, Promise<unknown>>;
    const seen: Record<string, Result[]> = {};
    const plan = (self: string, other: string): Step => {
      const steps = inOrder(
        call("create_task", { name: `Segredo de ${self}`, status: "todo" }),
        async (results) => {
          taskIds.get(self)?.(results[0]?.json.taskId);
          return { tool: "get_task", args: { id: await created[other] } };
        },
        async () => ({ tool: "update_task", args: { taskId: await created[other], expectedRevision: 1, name: `invadida por ${self}` } }),
        call("list_tracked_tasks"),
      );
      return (results) => {
        seen[self] = results;
        return steps(results);
      };
    };
    script(model, { "pedido de ana": plan("ana", "bruno"), "pedido de bruno": plan("bruno", "ana") });
    const hers = await harness.enqueue({ userId: ANA, text: "pedido de ana" });
    const his = await harness.enqueue({ userId: BRUNO, text: "pedido de bruno" });
    const options = workerOptions(model);

    const workers = [harness.worker(options), harness.worker(options)];
    for (const worker of workers) await worker.tick();
    await Promise.all(workers.map((worker) => worker.idle()));

    for (const id of [hers, his]) expect((await harness.store.runs.get(id))?.status).toBe("succeeded");
    for (const [self, other] of [
      ["ana", "bruno"],
      ["bruno", "ana"],
    ] as const) {
      const [, read, write, list] = seen[self] as Result[];
      expect(read?.isError, read?.text).toBe(true);
      expect(write?.isError, write?.text).toBe(true);
      expect(list?.text).toContain(`Segredo de ${self}`);
      expect(list?.text).not.toContain(`Segredo de ${other}`);
    }
    expect(rows("tasks", "Segredo%")).toEqual([
      { name: "Segredo de ana", user_id: ANA, run: hers },
      { name: "Segredo de bruno", user_id: BRUNO, run: his },
    ]);
  });

  it("uma execução que passa de três validades usa as ferramentas do começo ao fim", async () => {
    const model = await createFauxModel();
    let seen: Result[] = [];
    const later = (n: number) => () => {
      skew += 700_000;
      return { tool: "create_task", args: { name: `Longa ${n}`, status: "todo" } };
    };
    const plan = inOrder(later(1), later(2), later(3), later(4), call("list_tracked_tasks"));
    script(model, {
      "faca isso": (results) => {
        seen = results;
        return plan(results);
      },
    });
    const id = await harness.enqueue({ userId: ANA });

    const run = await harness.settle(id, workerOptions(model));

    expect(seen.filter((result) => result.isError).map((result) => result.text)).toEqual([]);
    expect(run.status).toBe("succeeded");
    expect(rows("tasks", "Longa%").map((row) => row.name)).toEqual(["Longa 1", "Longa 2", "Longa 3", "Longa 4"]);
    expect(issued.get(id)).toBeGreaterThanOrEqual(4);
  });

  it("suspender a pessoa no meio encerra a execução com o motivo, sem nova tentativa", async () => {
    const model = await createFauxModel();
    const plan = inOrder(call("create_task", { name: "Antes da suspensao", status: "todo" }), async () => {
      await auth.core.database.query("UPDATE users SET status = 'suspended' WHERE id = $1", [BRUNO]);
      return { tool: "create_task", args: { name: "Depois da suspensao", status: "todo" } };
    });
    script(model, { "faca isso": plan });
    const id = await harness.enqueue({ userId: BRUNO });

    try {
      const run = await harness.settle(id, workerOptions(model));

      expect(run).toMatchObject({ status: "failed", error: expect.stringContaining(RUN_USER_INACTIVE_MESSAGE) });
      expect(await jobOf(id)).toMatchObject({ attempts: 1 });
      expect(rows("tasks", "%da suspensao").map((row) => row.name)).toEqual(["Antes da suspensao"]);
    } finally {
      await auth.core.database.query("UPDATE users SET status = 'active' WHERE id = $1", [BRUNO]);
    }
  });

  it("um auth fora do ar por um instante atrasa a chamada, e a execução segue", async () => {
    flaky = await startFlakyProxy(auth.url);
    const model = await createFauxModel();
    let seen: Result[] = [];
    const plan = inOrder(call("create_task", { name: "Antes da queda", status: "todo" }), () => {
      flaky?.cut(600);
      return { tool: "create_task", args: { name: "Durante a queda", status: "todo" } };
    });
    script(model, {
      "faca isso": (results) => {
        seen = results;
        return plan(results);
      },
    });
    const id = await harness.enqueue({ userId: ANA });

    const run = await harness.settle(id, workerOptions(model, `${flaky.url}/mcp`));

    expect(seen.filter((result) => result.isError).map((result) => result.text)).toEqual([]);
    expect(run.status).toBe("succeeded");
    expect(flaky.dropped()).toBeGreaterThan(0);
    expect(await jobOf(id)).toMatchObject({ attempts: 1 });
    expect(rows("tasks", "%queda").map((row) => row.name)).toEqual(["Antes da queda", "Durante a queda"]);
  });

  it("retomar depois de uma queda do worker não duplica o que já foi gravado", async () => {
    proxy = await startHoldingProxy(`${auth.url}/mcp`, "create_task");
    const model = await createFauxModel();
    const plan = inOrder(call("create_task", { name: "Uma vez so", status: "todo" }));
    script(model, { "faca isso": plan });
    const id = await harness.enqueue({ userId: ANA });
    const options = workerOptions(model, proxy.url);

    const workerA = harness.worker(options);
    await workerA.tick();
    await waitFor(() => (proxy?.held() ?? 0) === 1);
    await harness.expireLease();
    const workerB = harness.worker(options);
    await workerB.tick();
    await workerB.idle();
    const done = await harness.store.runs.get(id);
    proxy.release();
    await workerA.idle();

    expect(done?.status).toBe("succeeded");
    expect(rows("tasks", "Uma vez so")).toEqual([{ name: "Uma vez so", user_id: ANA, run: id }]);
  });
});

describe("o claude_code com o token por execução do auth", () => {
  const CHOICE = { provider: "claude_code", model: "haiku", effort: "low" } as const;
  const env = (key: string = ownerKey) => ({ BRAID_OWNER_ACCESS_KEY: key, BRAID_CLAUDE_CODE: "on", AUTH_INTERNAL_URL: auth.internalUrl, AUTH_SERVICE_URL: auth.url });
  const reply: ClaudeCodeReply = {
    text: "feito",
    trace: { route: "model", status: "done", startedAt: "2026-12-12T00:00:00.000Z", fields: [], entries: [] },
    model: "haiku",
    usage: emptyUsage(),
    costUsd: 0,
  };

  /** Um `claude` de mentira que usa o MCP que recebeu, como o de verdade: um cliente MCP com os cabecalhos da configuracao. */
  async function claudeTurn(
    use: (tool: (name: string, args: Record<string, unknown>) => Promise<Result>, config: ClaudeCodeAgentConfig) => Promise<void>,
    key: string = ownerKey,
  ) {
    let config: ClaudeCodeAgentConfig | undefined;
    let toolUse = 0;
    const provider = createClaudeCodeProviderTurn({
      env: () => env(key),
      createIssuer: () => issuer(),
      createAgent: (given): ClaudeCodeChat => {
        config = given;
        return {
          owner: given.owner,
          chat: async () => {
            const client = new Client({ name: "claude-de-mentira", version: "0.0.0" });
            await client.connect(
              new StreamableHTTPClientTransport(new URL(given.agenda?.url as string), {
                requestInit: { headers: { authorization: `Bearer ${given.agenda?.token}` } },
              }),
            );
            await use(async (name, args) => {
              toolUse += 1;
              const result = await client.callTool({ name, arguments: args, _meta: { "claudecode/toolUseId": `toolu_${toolUse}` } });
              const value = (result.content as { text: string }[])[0]?.text ?? "";
              return { isError: result.isError === true, text: value, json: result.isError ? {} : (JSON.parse(value) as Record<string, unknown>) };
            }, given);
            await client.close();
            return reply;
          },
        };
      },
    });
    const { conversation } = await harness.store.conversations.create({ userId: ANA, title: "Conversa" });
    const { run } = await harness.store.enqueueTurn(conversation.id, { userId: ANA, turnId: `c-${Math.random()}`, payload: { text: "crie", route: "model", model: CHOICE } });
    // Os destinos e a roteadora sao os de producao: a rota `model` entrega o turno ao provedor `claude_code`.
    const done = await harness.settle(run.id, { providers: [provider] });
    return { done, runId: run.id, config: () => config as ClaudeCodeAgentConfig };
  }

  it("usa as ferramentas do app pelo auth, além de três validades, e o que grava guarda a execução", async () => {
    const results: Result[] = [];
    const { done, runId, config } = await claudeTurn(async (tool, given) => {
      for (const n of [1, 2, 3, 4]) {
        skew += 700_000;
        results.push(await tool("create_task", { name: `Claude ${n}`, status: "todo" }));
      }
      results.push(await tool("create_project", { name: "Claude projeto" }));
      results.push(await tool("set_conversation_project", { project: "Claude projeto" }));
      // O relay do turno so aceita quem tem o segredo dele.
      expect((await fetch(given.agenda?.url as string, { method: "POST", body: "{}" })).status).toBe(401);
    });

    expect(results.filter((result) => result.isError).map((result) => result.text)).toEqual([]);
    expect(done).toMatchObject({ status: "succeeded", result: { text: "feito" } });
    expect(rows("tasks", "Claude %").map((row) => row.run)).toEqual([runId, runId, runId, runId]);
    expect(rows("projects", "Claude projeto")).toEqual([{ name: "Claude projeto", user_id: ANA, run: runId }]);
    // Acabado o turno, o relay fecha.
    await expect(fetch(config().agenda?.url as string, { method: "POST" })).rejects.toThrow();
    expect(config().system).not.toContain("idempotencyKey");
  });

  it("o dono e quem o auth diz para a chave guardada: a chave de outra pessoa deixa o turno de ANA de fora", async () => {
    const { key } = await createAccessKey(bruno);
    let opened = false;

    const { done } = await claudeTurn(async () => {
      opened = true;
    }, key);

    expect(opened).toBe(false);
    expect(done).toMatchObject({ status: "failed", error: expect.stringContaining(CLAUDE_CODE_OWNER_ONLY_MESSAGE) });
    expect(JSON.stringify(done)).not.toContain(key);
  });

  it("revogar a chave desliga o Claude Code (falha fechada), e a chave nao aparece no erro", async () => {
    const { id, key } = await createAccessKey(ana);
    const revoked = await fetch(`${auth.url}/auth/access-keys/${id}`, { method: "DELETE", headers: { authorization: `Bearer ${ana.accessToken}` } });
    expect(revoked.status).toBe(204);
    let opened = false;

    const { done } = await claudeTurn(async () => {
      opened = true;
    }, key);

    expect(opened).toBe(false);
    expect(done).toMatchObject({ status: "failed", error: expect.stringContaining(CLAUDE_CODE_OFF_MESSAGE) });
    expect(JSON.stringify(done)).not.toContain(key);
  });

  it("suspender a pessoa no meio encerra o turno com o motivo", async () => {
    try {
      const { done, runId } = await claudeTurn(async (tool) => {
        await tool("create_task", { name: "Claude antes", status: "todo" });
        await auth.core.database.query("UPDATE users SET status = 'suspended' WHERE id = $1", [ANA]);
        await tool("create_task", { name: "Claude depois", status: "todo" }).catch(() => undefined);
      });

      expect(done).toMatchObject({ status: "failed", error: expect.stringContaining(RUN_USER_INACTIVE_MESSAGE) });
      expect(await jobOf(runId)).toMatchObject({ attempts: 1 });
      expect(rows("tasks", "Claude depois")).toEqual([]);
    } finally {
      await auth.core.database.query("UPDATE users SET status = 'active' WHERE id = $1", [ANA]);
    }
  });
});
