import { AgentsStore } from "@repo/agents/store";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "@repo/agents/testing";
import type { VaultKeyName } from "@repo/contracts/vault";
import { SqliteVaultKeyStore, SqliteWriteRequestStore } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { Logger, SECRET_PLACEHOLDER } from "@repo/runtime";
import { generateVaultKeyPair } from "@repo/vault/keygen";
import { loadVaultKeyring } from "@repo/vault/open";
import { loadVaultPublicKey, sealSecret } from "@repo/vault/seal";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { MCP_CONFIG_FILE } from "../general-agent/environment";
import { readMcpConfigFile } from "../general-agent/mcp/config";
import { loadPiMcp } from "../general-agent/mcp/pi-mcp";
import { type FakeHttpResult, type FakeHttpServer, startFakeHttpMcp } from "../general-agent/mcp/testing/fake-http-server";
import { enqueueRoleTurn } from "../general-agent/testing";
import { createRunKeys } from "../run-keys/run-keys";
import { requestDigest } from "./approval";
import { createApprovedWrites, type ApprovedWritesOptions } from "./executor";

/**
 * O pedido aprovado (spec #569, ADR 0095): o worker executa exatamente o gravado, sem modelo, uma vez so, com a chave atual do
 * Vault. O `app.db`, o `agents.db` e o vault sao os de verdade; o GitHub e um MCP de mentira em `127.0.0.1`.
 */

const pair = generateVaultKeyPair(1);
const publicKey = loadVaultPublicKey(pair.publicKey);
const keyring = loadVaultKeyring(pair.privateKey);

const KEY = "chave-ana-github-0123456789";
const ARGS = { owner: "ana", repo: "app", pullNumber: 7, commit_title: "Fecha o login", expectedHeadSha: "a".repeat(40) };

let app: SqliteTestContext;
let temp: TempAgentsDatabase;
let store: AgentsStore;
let vault: SqliteVaultKeyStore;
let requests: SqliteWriteRequestStore;
let github: FakeHttpServer;
/** O que chegou a ferramenta, e com que chave. */
let called: { args: Record<string, unknown>; key: string }[];
/** O que o GitHub de mentira responde a escrita. */
let respond: (args: Record<string, unknown>) => FakeHttpResult | Promise<FakeHttpResult>;
let denied: number | undefined;

beforeAll(async () => {
  app = await createSqliteTestContext();
  vault = new SqliteVaultKeyStore(app.db);
  requests = new SqliteWriteRequestStore(app.db);
}, 60_000);
afterAll(async () => {
  await app?.stop();
});

beforeEach(async () => {
  await app.reset();
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database);
  called = [];
  denied = undefined;
  respond = () => ({ content: [{ type: "text", text: `merge feito com ${KEY}` }] });
  github = await startFakeHttpMcp(
    [
      {
        name: "merge_pull_request",
        call: (args) => {
          called.push({ args, key: String(github.headers.at(-1)?.authorization).replace("Bearer ", "") });
          return respond(args);
        },
      },
    ],
    { deny: () => denied },
  );
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await github.close();
  temp.cleanup();
});

async function saveKey(userId: string, value: string, name: VaultKeyName = "github"): Promise<void> {
  const now = new Date();
  await vault.saveCandidate({ userId, name, sealed: sealSecret(publicKey, { userId, name }, value), lastFour: value.slice(-4), now, limit: { max: 50, windowMs: 3_600_000 } });
  for (const due of await vault.claimDue({ now: new Date(), leaseUntil: new Date(Date.now() + 60_000), limit: 10 })) await vault.accept(due.id, new Date());
}

async function executor(patch: Partial<ApprovedWritesOptions> = {}) {
  const real = readMcpConfigFile(MCP_CONFIG_FILE, (await loadPiMcp()).validateMcpServerConfig);
  return createApprovedWrites({
    requests,
    store,
    openKeys: createRunKeys({ store: vault, keyring, logger: new Logger("Worker") }),
    servers: new Map([["github", { ...real.get("github")!, url: github.url }]]),
    logger: new Logger("Worker"),
    ...patch,
  });
}

/** O pedido como o turno o grava, de uma execucao que existe. */
async function held(userId = "ana", args: Record<string, unknown> = ARGS) {
  const runId = await enqueueRoleTurn(store, { userId, text: "faca o merge" });
  const text = JSON.stringify(args);
  const createdAt = new Date();
  return requests.create({
    userId,
    runId,
    threadId: `conversa-${userId}`,
    toolCallId: "call-0",
    service: "github",
    tool: "merge_pull_request",
    operation: "pull_request.merge",
    destination: { target: "ana/app", number: 7 },
    allowable: true,
    args: text,
    digest: requestDigest({ userId, service: "github", tool: "merge_pull_request", args: text }),
    card: { action: "Fazer o merge de um pull request em ana/app (#7)", fields: [] },
    origin: "model",
    createdAt,
    expiresAt: new Date(createdAt.getTime() + 60_000),
  });
}

const approve = (userId: string, id: string) => requests.decide({ userId, id, decision: "approve", now: new Date() });
const current = async (request: { userId: string; runId: string }) => (await requests.list(request.userId, { runId: request.runId }))[0]!;
const writesOf = async (runId: string) => (await store.log.read(runId)).filter((entry) => entry.type === "external.write").map((entry) => entry.payload);
const entry = { toolCallId: "call-0", service: "github", tool: "merge_pull_request", operation: "pull_request.merge", destination: { target: "ana/app", number: 7 }, authorizedBy: "approval" };

describe("o pedido aprovado", () => {
  test("e executado exatamente como foi gravado, com o resultado sem a chave e o log dizendo que a aprovacao o liberou", async () => {
    await saveKey("ana", KEY);
    const request = await held();
    await approve("ana", request.id);

    await (await executor()).round();

    expect(called).toEqual([{ args: ARGS, key: KEY }]);
    expect(await current(request)).toMatchObject({ status: "done", detail: `merge feito com ${SECRET_PLACEHOLDER}` });
    expect(await writesOf(request.runId)).toEqual([
      { ...entry, outcome: "sent" },
      { ...entry, outcome: "done" },
    ]);
    expect(JSON.stringify([await current(request), await store.log.read(request.runId)])).not.toContain(KEY);
  });

  test("nada chega ao GitHub sem aprovacao, e o recusado nunca chega", async () => {
    await saveKey("ana", KEY);
    const pending = await held();
    const rejected = await held();
    await requests.decide({ userId: "ana", id: rejected.id, decision: "reject", now: new Date() });

    await (await executor()).round();

    expect(github.headers).toEqual([]);
    expect((await current(pending)).status).toBe("pending");
    expect((await current(rejected)).status).toBe("rejected");
  });

  test("duas aprovacoes ao mesmo tempo, com duas rodadas ao mesmo tempo, executam uma vez", async () => {
    await saveKey("ana", KEY);
    const request = await held();
    await Promise.all([approve("ana", request.id), approve("ana", request.id)]);
    const first = await executor();
    const second = await executor();

    await Promise.all([first.round(), second.round(), first.round()]);

    expect(called).toHaveLength(1);
    expect((await current(request)).status).toBe("done");
  });

  test("o worker que caiu antes de chamar deixa o resultado desconhecido, e ninguem chama depois", async () => {
    await saveKey("ana", KEY);
    const request = await held();
    await approve("ana", request.id);
    // O worker que morreu: pegou o pedido e nunca voltou.
    await requests.claimApproved({ now: new Date(Date.now() - 120_000), leaseUntil: new Date(Date.now() - 60_000), limit: 1 });

    const next = await executor();
    await next.round();
    await next.round();

    expect(called).toEqual([]);
    expect((await current(request)).status).toBe("unknown");
  });

  test("o worker que cai no meio da chamada deixa o resultado desconhecido, e a acao nao se repete", async () => {
    await saveKey("ana", KEY);
    const request = await held();
    await approve("ana", request.id);
    const arrived = new Promise<void>((resolve) => {
      respond = () => (resolve(), new Promise<never>(() => undefined));
    });
    const dying = await executor();
    const running = dying.round();
    await arrived;

    // O prazo dele passou: outro worker assume a varredura.
    const next = await executor({ clock: () => new Date(Date.now() + 60 * 60_000) });
    await next.round();

    expect((await current(request)).status).toBe("unknown");
    expect(called).toHaveLength(1);
    await dying.stop();
    await running;
    expect((await current(request)).status).toBe("unknown");
    expect(await writesOf(request.runId)).toEqual([{ ...entry, outcome: "sent" }]);
  });

  test("a chamada sem resposta no prazo fica desconhecida, e nao falha", async () => {
    await saveKey("ana", KEY);
    const request = await held();
    await approve("ana", request.id);
    respond = () => new Promise<never>(() => undefined);

    await (await executor({ callTimeoutMs: 200 })).round();

    expect((await current(request)).status).toBe("unknown");
    expect(called).toHaveLength(1);
  });

  test("o parametro trocado no banco nao confere com o resumo aprovado: nada sai", async () => {
    await saveKey("ana", KEY);
    const request = await held();
    await approve("ana", request.id);
    await app.query("UPDATE external_write_requests SET args = $1 WHERE id = $2", [JSON.stringify({ ...ARGS, pullNumber: 8 }), request.id]);

    await (await executor()).round();

    expect(github.headers).toEqual([]);
    expect(await current(request)).toMatchObject({ status: "failed", detail: expect.stringContaining("não confere") });
  });

  test("usa a chave que a pessoa tem na hora de executar, e sem chave nao chama", async () => {
    await saveKey("ana", KEY);
    const rotated = "chave-nova-ana-9876543210";
    const first = await held();
    await saveKey("ana", rotated);
    await approve("ana", first.id);

    await (await executor()).round();

    expect(called.map((call) => call.key)).toEqual([rotated]);

    const second = await held("bia");
    await approve("bia", second.id);

    await (await executor()).round();

    expect(called).toHaveLength(1);
    expect(await current(second)).toMatchObject({ status: "failed", detail: expect.stringContaining("chave") });
  });

  test("a chave recusada pelo servico vira falha que diz o que fazer, e o erro do servico nao a repete", async () => {
    await saveKey("ana", KEY);
    const request = await held();
    await approve("ana", request.id);
    denied = 401;

    await (await executor()).round();

    const failed = await current(request);
    expect(failed).toMatchObject({ status: "failed", detail: expect.stringContaining("recusou a sua chave") });
    expect(failed.detail).not.toContain(KEY);
    expect(called).toEqual([]);
  });

  test("o erro que o GitHub devolve vira falha, com o motivo dele", async () => {
    await saveKey("ana", KEY);
    const request = await held();
    await approve("ana", request.id);
    respond = () => ({ content: [{ type: "text", text: "Head branch was modified. Review and try the merge again." }], isError: true });

    await (await executor()).round();

    expect(await current(request)).toMatchObject({ status: "failed", detail: expect.stringContaining("Head branch was modified") });
    expect(await writesOf(request.runId)).toEqual([
      { ...entry, outcome: "sent" },
      { ...entry, outcome: "failed" },
    ]);
  });

  test("sem o log da execucao a chamada nao sai", async () => {
    await saveKey("ana", KEY);
    const request = await held();
    await approve("ana", request.id);
    await app.query("UPDATE external_write_requests SET run_id = 'execucao-apagada' WHERE id = $1", [request.id]);

    await (await executor()).round();

    expect(called).toEqual([]);
    expect((await current({ userId: "ana", runId: "execucao-apagada" })).status).toBe("failed");
  });
});
