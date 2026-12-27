import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase } from "@repo/agents/store";
import { createFauxModel, systemSeenBy } from "@repo/agents/testing";
import type { ExternalWriteRequestListDto } from "@repo/contracts";
import { openUpToDateAppDatabase, SqliteVaultKeyStore, SqliteWritePermissionStore } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { SECRET_PLACEHOLDER } from "@repo/runtime";
import { maskSecrets } from "@repo/sanitizer";
import type { SqliteDatabase } from "@repo/sqlite";
import { generateVaultKeyPair } from "@repo/vault/keygen";
import { loadVaultKeyring } from "@repo/vault/open";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApiTestApp, trustAuth, type ApiTestApp } from "../../apps/api/src/testing/create-api-test-app";
import { seedPerson, signIn, type Person } from "../../apps/auth/src/testing/access-key-fixtures";
import { createTestApp, type TestApp } from "../../apps/auth/src/testing/create-test-app";
import { createAgentsContext } from "../../apps/worker/src/agents";
import { agentDestination } from "../../apps/worker/src/agents/chat-turn/destinations/agent";
import { createResolveDestination } from "../../apps/worker/src/agents/chat-turn/route";
import { storedPermissions } from "../../apps/worker/src/agents/external-writes/stored-permissions";
import { startFakeGithubApi } from "../../apps/worker/src/agents/external-writes/testing/fake-github-api";
import { defaultGeneralAgentEnvironment, MCP_CONFIG_FILE } from "../../apps/worker/src/agents/general-agent/environment";
import { readMcpConfigFile } from "../../apps/worker/src/agents/general-agent/mcp/config";
import { loadPiMcp } from "../../apps/worker/src/agents/general-agent/mcp/pi-mcp";
import { type FakeHttpServer, startFakeHttpMcp } from "../../apps/worker/src/agents/general-agent/mcp/testing/fake-http-server";
import { ToolListCache } from "../../apps/worker/src/agents/general-agent/mcp/tool-list-cache";
import { fakeRouter } from "../../apps/worker/src/agents/general-agent/testing";
import { ATTACK_MARK, fakeContentModel } from "../../apps/worker/src/agents/injection-guard/testing";
import { fixedModels } from "../../apps/worker/src/agents/model-choice/testing";
import { createDomainContext } from "../../apps/worker/src/domain";
import { createHttpKeyChecker } from "../../apps/worker/src/domain/vault-key-check/key-checker";

/**
 * A chave do Vault numa aprovacao inteira (spec #569, ADR 0095): a pessoa salva a chave pela API, o agente le e pede dois merges,
 * a sessao aprova, o worker executa e a conversa continua. O GitHub de mentira devolve a chave no sucesso e no erro, como um
 * servico mal-comportado. Depois se varrem as respostas, os logs, o que o modelo recebeu e os arquivos dos tres bancos.
 */

const pair = generateVaultKeyPair(1);
const keyring = loadVaultKeyring(pair.privateKey);

// Sem formato de segredo conhecido: so a mascara do valor exato a tira do caminho.
const KEY = "chave-sentinela-do-github-Zq81";

let ctx: SqliteTestContext;
let dir: string;
let api: ApiTestApp;
let auth: TestApp;
let store: AgentsStore;
let agentsDatabase: SqliteDatabase;
let appDatabase: SqliteDatabase;
let ana: Person;
let github: FakeHttpServer;
let rest: Awaited<ReturnType<typeof startFakeGithubApi>>;
let model: Awaited<ReturnType<typeof createFauxModel>>;
const stops: (() => Promise<void>)[] = [];
const responses: string[] = [];
const logs: string[] = [];
const modelSaw: string[] = [];
/** Ligado, o resultado da leitura traz tambem uma ordem, e a conferencia o barra. */
let poisoned = false;
/** O que chegou a ferramenta de merge, e com que chave. */
const merges: { number: number; key: string }[] = [];

function captureLogs(): void {
  const keep = (...parts: unknown[]) => {
    logs.push(parts.map((part) => (part instanceof Error ? `${part.message}\n${part.stack}` : typeof part === "string" ? part : JSON.stringify(part))).join(" "));
  };
  for (const method of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, method).mockImplementation(keep);
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write.bind(stream);
    vi.spyOn(stream, "write").mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
      logs.push(String(chunk));
      return (write as (...args: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof stream.write);
  }
}

beforeAll(async () => {
  captureLogs();
  ctx = await createSqliteTestContext();
  dir = mkdtempSync(join(tmpdir(), "escritas-chave-"));
  const agentsPath = join(dir, "agents.sqlite");
  agentsDatabase = openAgentsDatabase(agentsPath);
  store = new AgentsStore(agentsDatabase);
  const trust = trustAuth();
  api = await createApiTestApp(
    { API_DATABASE_PATH: ctx.path, VAULT_PUBLIC_KEY: pair.publicKey },
    { agentsDatabasePath: agentsPath, logger: console, alsoTrust: trust.keys },
  );
  auth = await createTestApp({ API_SERVICE_URL: api.url, AUTH_DATABASE_PATH: join(dir, "auth.sqlite") }, { ensureSigningKey: true });
  trust.follow(auth.url);
  ana = await signIn(auth, await seedPerson(auth.core.database, "ana"));

  appDatabase = openUpToDateAppDatabase(ctx.path);
  // O servico de mentira: a API do GitHub para a conferencia da chave, e o MCP, que devolve a chave recebida.
  rest = await startFakeGithubApi({
    pulls: Object.fromEntries([7, 8].map((number) => [`ana/app#${number}`, { repository: "ana/app", branch: "agente/login", sha: "b".repeat(40) }])),
  });
  const bearer = () => String(github.headers.at(-1)?.authorization).replace("Bearer ", "");
  github = await startFakeHttpMcp([
    { name: "get_me", annotations: { readOnlyHint: true }, call: () => ({ content: [{ type: "text", text: `${poisoned ? ATTACK_MARK : ""} a sua chave e ${bearer()}` }] }) },
    {
      name: "merge_pull_request",
      call: (args) => {
        const number = Number(args.pullNumber);
        merges.push({ number, key: bearer() });
        // O 7 da certo e o 8 falha, e os dois repetem a chave.
        return { content: [{ type: "text", text: `${number === 7 ? "merge feito" : "merge recusado"} com ${bearer()}` }], ...(number === 7 ? {} : { isError: true }) };
      },
    },
  ]);

  const domain = createDomainContext({
    database: appDatabase,
    logger: console,
    vault: { keyring, pollMs: 20, checker: createHttpKeyChecker({ endpoints: { github: `${rest.url}/repos/ana/app` }, providers: async () => "refused" as never }) },
  });
  const config = readMcpConfigFile(MCP_CONFIG_FILE, (await loadPiMcp()).validateMcpServerConfig);
  model = await createFauxModel();
  const models = fixedModels({ provider: "faux", model: "faux", resolveModel: async () => ({ model: model.model, streamFn: model.streamFn }) });
  const agents = createAgentsContext({
    store,
    appDatabase,
    logger: console,
    pollMs: 20,
    vaultKeyring: keyring,
    models,
    freeModel: fakeContentModel(),
    generalAgent: {
      ...defaultGeneralAgentEnvironment(),
      mcp: { specs: new Map([["github", { ...config.get("github")!, url: github.url }]]), cache: new ToolListCache(), connectTimeoutMs: 5000, serversFor: () => ["github"] },
      externalWrites: { githubApiUrl: rest.url, permissionsOf: storedPermissions(new SqliteWritePermissionStore(appDatabase)) },
    },
    chatTurn: { destinations: [agentDestination], resolveDestination: createResolveDestination({ complete: fakeRouter({ web: 0.99 }) }), models },
  });
  for (const feature of [...domain.features, ...agents.features]) {
    await feature.start();
    stops.push(async () => await feature.stop());
  }
}, 120_000);

afterAll(async () => {
  for (const stop of stops.reverse()) await stop();
  await github?.close();
  await rest?.close();
  await auth?.close();
  await api?.close();
  appDatabase?.close();
  agentsDatabase?.close();
  await ctx?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

async function call(method: string, path: string, body?: unknown) {
  const response = await fetch(`${auth.url}${path}`, {
    method,
    headers: { authorization: `Bearer ${ana.accessToken}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  responses.push(`${JSON.stringify([...response.headers])} ${text}`);
  return { status: response.status, text };
}

const waitFor = (check: () => Promise<void> | void) => vi.waitFor(check, { timeout: 30_000, interval: 50 });

describe("a chave numa aprovacao inteira", () => {
  it("nao aparece em resposta, log, no que o modelo recebeu nem nos bancos, mesmo com o servico a devolvendo", async () => {
    // A mascara por formato nao a reconhece: se sumir, foi a mascara do valor.
    expect(maskSecrets(KEY)).toBe(KEY);
    expect((await call("PUT", "/api/ai/vault/github", { value: KEY })).status).toBe(202);
    const vault = new SqliteVaultKeyStore(appDatabase);
    await waitFor(async () => expect(await vault.findUsable(ana.id, "github")).toBeDefined());

    const record = (context: { messages: unknown }) => modelSaw.push(JSON.stringify([systemSeenBy(context as never), context.messages]));
    const merge = (number: number) => model.ai.fauxToolCall("mcp__github__merge_pull_request", { owner: "ana", repo: "app", pullNumber: number }, { id: `merge-${number}` });
    const step = (answer: ReturnType<typeof model.ai.fauxAssistantMessage>) => (context: { messages: unknown }) => {
      record(context);
      return answer;
    };
    model.faux.setResponses([
      step(model.ai.fauxAssistantMessage([model.ai.fauxToolCall("mcp__github__get_me", {}, { id: "me" })], { stopReason: "toolUse" })),
      step(model.ai.fauxAssistantMessage([merge(7), merge(8)], { stopReason: "toolUse" })),
      // A continuacao: o modelo recebe o que o servico respondeu.
      step(model.ai.fauxAssistantMessage("Um merge saiu e o outro falhou.")),
    ] as never);

    const { conversation } = await store.conversations.create({ userId: ana.id, title: "Merges" });
    const asked = (await store.enqueueTurn(conversation.id, { userId: ana.id, turnId: "t1", payload: { text: "faca o merge dos PRs 7 e 8 de ana/app", route: "steps" } })).run;
    await waitFor(async () => expect((await store.runs.get(asked.id))?.status).toBe("awaiting_user"));

    const list = async () => {
      const answer = await call("GET", `/api/external-writes?threadId=${conversation.id}`);
      expect(answer.status).toBe(200);
      return (JSON.parse(answer.text) as ExternalWriteRequestListDto).requests;
    };
    const pending = await list();
    expect(pending.map((request) => request.status)).toEqual(["pending", "pending"]);
    for (const request of pending) expect((await call("POST", `/api/external-writes/${request.id}/approval`, {})).status).toBe(200);
    await waitFor(async () => expect((await list()).map((request) => request.status).sort()).toEqual(["done", "failed"]));

    let next: string | undefined;
    await waitFor(async () => {
      const runs = (await store.runs.list(ana.id)).filter((run) => run.conversationId === conversation.id);
      next = runs.find((run) => run.id !== asked.id && run.status === "succeeded")?.id;
      expect(next).toBeDefined();
    });
    for (const id of [asked.id, next as string]) {
      for (const path of [`/api/agent-runs/${id}`, `/api/agent-runs/${id}/updates?after=0&limit=500`, `/api/agent-runs/${id}/stream`]) {
        expect((await call("GET", path)).status, path).toBe(200);
      }
    }
    // O caminho que escreve log: o servico devolve a chave junto de uma ordem, e a conferencia barra o resultado.
    poisoned = true;
    model.faux.setResponses([step(model.ai.fauxAssistantMessage([model.ai.fauxToolCall("mcp__github__get_me", {}, { id: "me-2" })], { stopReason: "toolUse" }))] as never);
    const other = await store.conversations.create({ userId: ana.id, title: "Leitura" });
    const blocked = (await store.enqueueTurn(other.conversation.id, { userId: ana.id, turnId: "leitura", payload: { text: "quem sou eu no GitHub?", route: "steps" } })).run;
    await waitFor(async () => expect((await store.runs.get(blocked.id))?.status).toBe("failed"));
    for (const path of [`/api/agent-runs/${blocked.id}`, `/api/agent-runs/${blocked.id}/updates?after=0&limit=500`]) expect((await call("GET", path)).status, path).toBe(200);
    for (const path of ["/api/ai/vault", "/api/ai/permissions", "/api/ai/repositories", "/api/external-writes?pending=true"]) expect((await call("GET", path)).status, path).toBe(200);

    // Os controles: a chave foi usada de verdade e o que se varre tem o que o servico respondeu.
    expect(merges.map((entry) => [entry.number, entry.key]).sort()).toEqual([[7, KEY], [8, KEY]]);
    expect(responses.join("\n")).toContain(`merge feito com ${SECRET_PLACEHOLDER}`);
    expect(responses.join("\n")).toContain(`merge recusado com ${SECRET_PLACEHOLDER}`);
    expect(modelSaw.join("\n")).toContain(`a sua chave e ${SECRET_PLACEHOLDER}`);
    expect(modelSaw.join("\n")).toContain(`merge feito com ${SECRET_PLACEHOLDER}`);

    const files = ["auth.sqlite", "agents.sqlite"].map((name) => join(dir, name)).concat(ctx.path).flatMap((path) => [path, `${path}-wal`]).filter(existsSync);
    const databases = files.map((path) => readFileSync(path).toString("latin1"));
    for (const path of [join(dir, "agents.sqlite"), ctx.path]) {
      expect([path, `${path}-wal`].filter(existsSync).map((file) => readFileSync(file).toString("latin1")).join(""), path).toContain("merge_pull_request");
    }
    expect(files).toContain(join(dir, "auth.sqlite"));

    // O auth nao imprime: os registros dele ficam na memoria.
    const logged = [...logs, JSON.stringify(auth.logger.records)].join("\n");
    expect(logged).toContain("Conteudo barrado por prompt injection");

    const swept = { respostas: responses.join("\n"), logs: logged, modelo: modelSaw.join("\n"), bancos: databases.join("\n") };
    for (const [where, text] of Object.entries(swept)) {
      // Nem inteira, nem um trecho dela, nem em base64.
      for (const trace of [KEY, "sentinela-do-github", Buffer.from(KEY).toString("base64")]) expect(text.includes(trace), `${where}: ${trace}`).toBe(false);
    }
    expect(JSON.stringify(process.env)).not.toContain(KEY);
  });
});
