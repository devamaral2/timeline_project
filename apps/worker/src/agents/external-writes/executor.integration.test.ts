import { AgentWorker, awaitingUser, RunFailedError } from "@repo/agents";
import { AgentsStore } from "@repo/agents/store";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "@repo/agents/testing";
import type { VaultKeyName } from "@repo/contracts/vault";
import { SqliteVaultKeyStore, SqliteWritePermissionStore, SqliteWriteRequestStore } from "@repo/domain/persistence";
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
import { ASK_USER_META_KEY } from "../chat-turn/ask-user/ask-user";
import { createRunKeys } from "../run-keys/run-keys";
import { createWriteApproval, requestDigest } from "./approval";
import { catalogOf } from "./catalogs";
import { createApprovedWrites, type ApprovedWritesOptions } from "./executor";
import { startFakeGithubApi } from "./testing/fake-github-api";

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
/** A API do GitHub de mentira: o commit de cada pull request, que o worker confere antes do merge. */
let api: Awaited<ReturnType<typeof startFakeGithubApi>>;
let pulls: Record<string, { repository: string; branch: string; sha: string; base?: string; pendingReview?: string }>;
let refs: Record<string, string>;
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
  const write = (args: Record<string, unknown>) => {
    called.push({ args, key: String(github.headers.at(-1)?.authorization).replace("Bearer ", "") });
    return respond(args);
  };
  github = await startFakeHttpMcp(
    ["merge_pull_request", "pull_request_review_write", "actions_run_trigger"].map((name) => ({ name, call: write })),
    { deny: () => denied },
  );
  const head = { repository: "ana/app", branch: "agente/login", sha: "a".repeat(40) };
  pulls = { "ana/app#7": head, "ana/app#8": { ...head }, "bia/app#7": { ...head, repository: "bia/app" } };
  refs = { "ana/app@heads/main": "c".repeat(40), "ana/app@tags/v1": "d".repeat(40) };
  api = await startFakeGithubApi({ pulls, refs });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await github.close();
  await api.close();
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
    githubApiUrl: api.url,
    reserve: async () => ({ credential: "own" as const }),
    ...patch,
  });
}

/** O turno de conversa que vai pedir: a execucao na fila, ainda sem ter acabado. */
async function asking(userId = "ana") {
  const runId = await enqueueRoleTurn(store, { userId, text: "faca o merge" });
  return (await store.runs.get(runId))!;
}

/** Roda o que esta na fila com um agente que so devolve `end`: e como o turno acaba. */
async function endTurn(end: () => unknown = () => awaitingUser({ text: "Preciso do seu sim" })): Promise<void> {
  const worker = new AgentWorker({ store, handlers: { "chat-turn": async () => end() }, heartbeatMs: 0 });
  await worker.tick();
  await worker.idle();
  await worker.shutdown();
}

/** O pedido como o turno o grava. */
function pend(run: { id: string; userId: string; threadId: string }, { args = ARGS as Record<string, unknown>, toolCallId = "call-0" } = {}) {
  const text = JSON.stringify(args);
  const createdAt = new Date();
  const number = Number(args.pullNumber);
  const pinned = JSON.stringify({ head: "a".repeat(40), base: "main" });
  return requests.create({
    userId: run.userId,
    runId: run.id,
    threadId: run.threadId,
    toolCallId,
    service: "github",
    tool: "merge_pull_request",
    operation: "pull_request.merge",
    destination: { target: `${String(args.owner)}/app`, number },
    allowable: true,
    args: text,
    pinned,
    digest: requestDigest({ userId: run.userId, service: "github", tool: "merge_pull_request", args: text, pinned }),
    card: { action: `Fazer o merge de um pull request em ${String(args.owner)}/app (#${number})`, fields: [] },
    origin: "model",
    createdAt,
    expiresAt: new Date(createdAt.getTime() + 60_000),
  });
}

/** O pedido de um turno que ja acabou aguardando a pessoa. */
async function held(userId = "ana", args: Record<string, unknown> = ARGS) {
  const request = await pend(await asking(userId), { args });
  await endTurn();
  return request;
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

  test("quando o pedido aparece como feito, o log ja diz o desfecho: quem o rele nessa hora ve", async () => {
    await saveKey("ana", KEY);
    const request = await held();
    await approve("ana", request.id);
    const settle = requests.settle.bind(requests);
    let logAtSettle: unknown[] = [];
    const spy = vi.spyOn(requests, "settle").mockImplementation(async (input) => {
      logAtSettle = await writesOf(request.runId);
      return settle(input);
    });

    await (await executor()).round();
    spy.mockRestore();

    expect(logAtSettle).toEqual([{ ...entry, outcome: "sent" }, { ...entry, outcome: "done" }]);
    expect((await current(request)).status).toBe("done");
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

  const toolError = (text: string): FakeHttpResult => ({ content: [{ type: "text", text }], isError: true });
  test.each<[string, FakeHttpResult]>([
    ["o prazo que o servidor conta como erro", toolError("failed to merge: PUT https://api.github.com/repos/ana/app/pulls/7/merge: 504  []")],
    ["o 502 da API GraphQL", toolError('non-200 OK status code: 502 Bad Gateway body: ""')],
    ["o prazo da chamada do servidor ao GitHub", toolError('Post "https://api.github.com/graphql": context deadline exceeded')],
    ["o erro interno do protocolo", { error: { code: -32603, message: "internal error" } }],
    ["a resposta que nao se entende", { content: "oi" } as unknown as FakeHttpResult],
  ])("%s deixa o resultado desconhecido, e nao falha", async (_name, answer) => {
    await saveKey("ana", KEY);
    const request = await held();
    await approve("ana", request.id);
    respond = () => answer;

    await (await executor()).round();

    expect(called).toHaveLength(1);
    expect((await current(request)).status).toBe("unknown");
    expect(await writesOf(request.runId)).toEqual([{ ...entry, outcome: "sent" }]);
  });

  test.each<[string, FakeHttpResult]>([
    ["o parametro recusado", { error: { code: -32602, message: "invalid params" } }],
    ["a validacao do GitHub", toolError("PUT https://api.github.com/repos/ana/app/pulls/7/merge: 422 Validation Failed []")],
  ])("%s vira falha", async (_name, answer) => {
    await saveKey("ana", KEY);
    const request = await held();
    await approve("ana", request.id);
    respond = () => answer;

    await (await executor()).round();

    expect((await current(request)).status).toBe("failed");
  });

  test("sem o log da execucao a chamada nao sai", async () => {
    await saveKey("ana", KEY);
    const request = await held();
    await approve("ana", request.id);
    vi.spyOn(store.log, "append").mockRejectedValue(new Error("disco cheio"));

    await (await executor()).round();

    expect(called).toEqual([]);
    expect((await current(request)).status).toBe("failed");
  });
});

describe("o pedido que deixa de valer (#573)", () => {
  const later = () => new Date(Date.now() + 60 * 60_000);

  test("o vencido nao pode mais ser aprovado, a execucao deixa de aguardar e nada continua sozinho", async () => {
    await saveKey("ana", KEY);
    const request = await held();

    const decided = await requests.decide({ userId: "ana", id: request.id, decision: "approve", now: later() });
    await (await executor({ clock: later })).round();

    expect(decided).toMatchObject({ changed: false, request: { status: "expired" } });
    expect(called).toEqual([]);
    expect(await continuations(request)).toEqual([]);
    expect((await store.runs.get(request.runId))?.status).toBe("succeeded");
  });

  test("o que venceu sem ninguem abrir o cartao a rodada do worker da por vencido", async () => {
    const request = await held();

    await (await executor({ clock: later })).round();

    expect((await current(request)).status).toBe("expired");
  });

  test.each([
    ["cancelada", async (run: { id: string; userId: string }) => void (await store.jobs.requestCancel(run.id, run.userId))],
    ["falhou", async () => endTurn(() => Promise.reject(new RunFailedError("prompt injection", false)))],
    ["foi apagada", async (run: { conversationId: string | null; userId: string }) => void (await store.conversations.delete(run.conversationId!, run.userId))],
  ] as const)("o pedido de uma execucao que %s nao roda nem pode ser aprovado", async (word, kill) => {
    await saveKey("ana", KEY);
    const run = await asking();
    const approved = await pend(run);
    const pending = await pend(run, { args: { ...ARGS, pullNumber: 8 }, toolCallId: "call-1" });
    await approve("ana", approved.id);
    await kill(run);

    const next = await executor();
    await next.round();
    await next.round();

    expect(called).toEqual([]);
    for (const request of [approved, pending]) {
      expect((await requests.find("ana", request.id))).toMatchObject({ status: "expired", detail: expect.stringContaining(word) });
    }
    expect(await requests.decide({ userId: "ana", id: pending.id, decision: "approve", now: new Date() })).toMatchObject({ changed: false });
    expect(await continuations(approved)).toEqual([]);
  });
});

describe("o agente continua depois da decisao (#573)", () => {
  async function twoRequests() {
    const run = await asking();
    const first = await pend(run);
    const second = await pend(run, { args: { ...ARGS, pullNumber: 8 }, toolCallId: "call-1" });
    await endTurn();
    return { run, first, second };
  }

  test("so depois de todos os pedidos do turno decididos e terminados, uma execucao nova continua a conversa", async () => {
    await saveKey("ana", KEY);
    const { run, first, second } = await twoRequests();
    const writes = await executor();

    await approve("ana", first.id);
    await writes.round();

    expect(await continuations(first)).toEqual([]);
    expect((await store.runs.get(run.id))?.status).toBe("awaiting_user");

    await requests.decide({ userId: "ana", id: second.id, decision: "reject", now: new Date() });
    await writes.round();
    await writes.round();

    expect(await continuations(first)).toMatchObject([
      { status: "queued", conversationId: run.conversationId, payload: { route: "steps", continues: run.id } },
    ]);
    expect((await store.runs.get(run.id))?.status).toBe("succeeded");
  });

  test("o turno que tambem perguntou segue aguardando a resposta depois que a conversa continua", async () => {
    const run = await asking();
    await store.runs.setMeta(run.id, { [ASK_USER_META_KEY]: { question: "Em qual branch?" } }, { userId: run.userId });
    const request = await pend(run);
    await endTurn();
    await requests.decide({ userId: "ana", id: request.id, decision: "reject", now: new Date() });

    await (await executor()).round();
    await endTurn(() => ({}));

    expect(await continuations(request)).toMatchObject([{ status: "succeeded" }]);
    expect((await store.runs.get(run.id))?.status).toBe("awaiting_user");
    const answer = await store.enqueueTurn(run.conversationId!, { userId: "ana", turnId: "resposta", payload: { text: "na main", route: "steps" }, answers: run.id });
    expect(answer.created).toBe(true);
    expect((await store.runs.get(run.id))?.status).toBe("succeeded");
  });

  test("decisoes simultaneas e rodadas de dois workers ao mesmo tempo abrem uma continuacao so", async () => {
    await saveKey("ana", KEY);
    const { first, second } = await twoRequests();
    const one = await executor();
    const other = await executor();

    await Promise.all([approve("ana", first.id), approve("ana", second.id)]);
    await Promise.all([one.round(), other.round(), one.round()]);
    await Promise.all([one.round(), other.round()]);

    expect(called).toHaveLength(2);
    expect(await continuations(first)).toHaveLength(1);
  });

  test("recusas simultaneas vistas por dois workers ao mesmo tempo abrem uma continuacao so", async () => {
    const { first, second } = await twoRequests();
    const one = await executor();
    const other = await executor();

    await Promise.all([first, second].map((request) => requests.decide({ userId: "ana", id: request.id, decision: "reject", now: new Date() })));
    await Promise.all([one.round(), other.round(), one.round(), other.round()]);

    expect(await continuations(first)).toHaveLength(1);
  });

  test("o worker que cai entre abrir a continuacao e marcar os pedidos nao abre outra", async () => {
    const request = await held();
    await requests.decide({ userId: "ana", id: request.id, decision: "reject", now: new Date() });
    const mark = vi.spyOn(requests, "markContinued").mockRejectedValueOnce(new Error("o worker caiu"));

    await (await executor()).round();
    expect(await continuations(request)).toHaveLength(1);
    // O outro worker refaz o que ficou sem marca; depois disso nao ha mais o que continuar.
    await (await executor()).round();
    await (await executor()).round();

    expect(await continuations(request)).toHaveLength(1);
    expect(mark).toHaveBeenCalledTimes(2);
  });

  test("aprovado com o turno que pediu ainda rodando: a acao e a continuacao esperam ele acabar", async () => {
    await saveKey("ana", KEY);
    const run = await asking();
    const request = await pend(run);
    await approve("ana", request.id);
    const writes = await executor();

    await writes.round();

    expect(called).toEqual([]);
    expect((await current(request)).status).toBe("approved");

    await endTurn();
    await writes.round();

    expect(called).toHaveLength(1);
    expect(await continuations(request)).toHaveLength(1);
    expect((await store.runs.get(run.id))?.status).toBe("succeeded");
  });

  test("a mensagem enviada antes segue a conversa; a decisao depois abre uma continuacao so e nao fecha a pergunta de outro turno", async () => {
    await saveKey("ana", KEY);
    const request = await held();
    const asked = (await store.runs.get(request.runId))!;
    const message = await store.enqueueTurn(asked.conversationId!, { userId: "ana", turnId: "t-2", payload: { text: "e o resto?", route: "steps" } });
    await endTurn(() => awaitingUser({ text: "Qual resto?" }));
    const writes = await executor();

    await writes.round();

    expect((await current(request)).status).toBe("pending");
    expect(await continuations(request)).toEqual([]);

    await approve("ana", request.id);
    await writes.round();
    await writes.round();

    expect(await continuations(request)).toHaveLength(1);
    expect((await store.runs.get(message.run.id))?.status).toBe("awaiting_user");
  });

  test("sem vaga gratis a continuacao nasce recusada, com o motivo, e nao e tentada de novo", async () => {
    const request = await held();
    await requests.decide({ userId: "ana", id: request.id, decision: "reject", now: new Date() });
    const writes = await executor({ reserve: async () => ({ credential: "free", provider: "openrouter", model: "gratis", limit: 0 }) });

    await writes.round();
    await writes.round();

    expect(await continuations(request)).toMatchObject([{ status: "failed", error: expect.stringContaining("free_limit_reached") }]);
  });
});

describe("o merge do commit que a pessoa viu (#573)", () => {
  test("o pull request que mudou depois do pedido nao e unido, e o cartao diz o motivo", async () => {
    await saveKey("ana", KEY);
    const request = await held();
    await approve("ana", request.id);
    pulls["ana/app#7"]!.sha = "b".repeat(40);

    await (await executor()).round();

    expect(called).toEqual([]);
    expect(await current(request)).toMatchObject({ status: "failed", detail: expect.stringContaining("mudou") });
    expect(await writesOf(request.runId)).toEqual([{ ...entry, outcome: "failed" }]);
  });

  test("sem conseguir conferir o commit atual, o merge nao sai", async () => {
    await saveKey("ana", KEY);
    const request = await held();
    await approve("ana", request.id);
    delete pulls["ana/app#7"];

    await (await executor()).round();

    expect(called).toEqual([]);
    expect(await current(request)).toMatchObject({ status: "failed", detail: expect.stringContaining("conferir") });
  });
});

/** O pedido como a regra o faz, lendo o GitHub de mentira: com o estado preso e o cartao. O turno acaba aguardando. */
async function requested(tool: string, args: Record<string, unknown>) {
  const run = await asking();
  const catalog = catalogOf("github", { githubApiUrl: api.url, token: KEY, refused: async () => undefined })!;
  const ask = createWriteApproval({ requests, run: { id: run.id, userId: run.userId, threadId: run.threadId, conversationId: run.conversationId }, origin: async () => "model" });
  await ask({ toolCallId: "call-0", service: "github", tool, args, call: await catalog.classify(tool, args), catalog });
  await endTurn();
  return (await requests.list(run.userId, { runId: run.id }))[0]!;
}
/** Aprova, roda e devolve o pedido como ficou. */
async function approved(request: { id: string; userId: string; runId: string }) {
  await approve("ana", request.id);
  await (await executor()).round();
  return current(request);
}

const MERGE = { owner: "ana", repo: "app", pullNumber: 7 };
const APPROVE = { owner: "ana", repo: "app", pullNumber: 7, method: "create", event: "APPROVE", body: "ok" };
const DISPATCH = { owner: "ana", repo: "app", method: "run_workflow", workflow_id: "ci.yml", ref: "main" };
const sha = (letter: string) => letter.repeat(40);

describe("o estado que a aprovacao prende", () => {
  beforeEach(async () => {
    await saveKey("ana", KEY);
  });

  test("o cartao do merge mostra o commit e a branch de destino, e com tudo igual o merge sai", async () => {
    const request = await requested("merge_pull_request", MERGE);

    expect(request.card.fields).toEqual(
      expect.arrayContaining([
        { label: "Commit do pull request", value: sha("a") },
        { label: "Branch de destino (base)", value: "main" },
      ]),
    );
    expect(await approved(request)).toMatchObject({ status: "done" });
    expect(called[0]!.args).toEqual({ ...MERGE, expectedHeadSha: sha("a") });
  });

  test("a branch de destino trocada depois do pedido nao e unida, e o cartao diz o que mudou", async () => {
    const request = await requested("merge_pull_request", MERGE);
    pulls["ana/app#7"]!.base = "release";

    expect(await approved(request)).toMatchObject({ status: "failed", detail: expect.stringMatching(/branch de destino.*`main`.*`release`/) });
    expect(called).toEqual([]);
  });

  test("o pedido gravado sem o estado preso nao roda", async () => {
    const run = await asking();
    const text = JSON.stringify(ARGS);
    const createdAt = new Date();
    const request = await requests.create({
      userId: "ana", runId: run.id, threadId: run.threadId, toolCallId: "call-0", service: "github", tool: "merge_pull_request",
      operation: "pull_request.merge", destination: { target: "ana/app", number: 7 }, allowable: true, args: text, pinned: undefined,
      digest: requestDigest({ userId: "ana", service: "github", tool: "merge_pull_request", args: text, pinned: undefined }),
      card: { action: "merge", fields: [] }, origin: "model", createdAt, expiresAt: new Date(createdAt.getTime() + 60_000),
    });
    await endTurn();

    expect(await approved(request)).toMatchObject({ status: "failed", detail: expect.stringContaining("conferir") });
    expect(called).toEqual([]);
  });

  test("a aprovacao de revisao sem commit leva o commit que o cartao mostrou", async () => {
    const request = await requested("pull_request_review_write", APPROVE);

    expect(request.card.fields).toContainEqual({ label: "Commit do pull request", value: sha("a") });
    expect(await approved(request)).toMatchObject({ status: "done" });
    expect(called[0]!.args).toEqual({ ...APPROVE, commitID: sha("a") });
  });

  test("o pull request que mudou depois do pedido nao e aprovado", async () => {
    const request = await requested("pull_request_review_write", APPROVE);
    pulls["ana/app#7"]!.sha = sha("b");

    expect(await approved(request)).toMatchObject({ status: "failed", detail: expect.stringContaining("mudou") });
    expect(called).toEqual([]);
  });

  test.each([
    ["de outro commit", { commitID: "b".repeat(40) }],
    ["que nao e um commit inteiro", { commitID: "aaaaaaa" }],
  ])("a aprovacao de revisao %s nao vira pedido", async (_name, more) => {
    await expect(requested("pull_request_review_write", { ...APPROVE, ...more })).rejects.toThrow(/mudou/);
  });

  test("a aprovacao da revisao pendente prende o commit dela, mostra o aviso dos rascunhos e nao sai se o PR mudar", async () => {
    pulls["ana/app#7"]!.pendingReview = sha("a");
    const request = await requested("pull_request_review_write", { ...MERGE, method: "submit_pending", event: "APPROVE" });

    expect(request.card.fields).toEqual(
      expect.arrayContaining([{ label: "Commit do pull request", value: sha("a") }, { label: "Aviso", value: expect.stringContaining("rascunho") }]),
    );
    pulls["ana/app#7"]!.sha = sha("b");
    expect(await approved(request)).toMatchObject({ status: "failed", detail: expect.stringContaining("mudou") });
    expect(called).toEqual([]);
  });

  test("enviar a revisao pendente como comentario avisa que os rascunhos vao junto", async () => {
    const request = await requested("pull_request_review_write", { ...MERGE, method: "submit_pending", event: "COMMENT" });

    expect(request.card.action).toContain("revisão pendente");
    expect(request.card.fields).toContainEqual({ label: "Aviso", value: expect.stringContaining("rascunho") });
  });

  test.each([
    ["de um commit que ja nao e o ultimo", "b".repeat(40)],
    ["que nao se acha", undefined],
  ])("a revisao pendente %s nao vira pedido de aprovacao", async (_name, pending) => {
    if (pending) pulls["ana/app#7"]!.pendingReview = pending;

    await expect(requested("pull_request_review_write", { ...MERGE, method: "submit_pending", event: "APPROVE" })).rejects.toThrow(/revisão pendente/);
  });

  test.each([
    ["main", "c"],
    ["refs/heads/main", "c"],
    ["v1", "d"],
    ["refs/tags/v1", "d"],
  ])("disparar um workflow em %s mostra o commit, e sai se ele continua o mesmo", async (ref, letter) => {
    const request = await requested("actions_run_trigger", { ...DISPATCH, ref });

    expect(request.card.fields).toContainEqual({ label: "Commit que vai rodar", value: sha(letter) });
    expect(await approved(request)).toMatchObject({ status: "done" });
    expect(called[0]!.args).toEqual({ ...DISPATCH, ref });
  });

  test("a referencia que andou depois do pedido nao dispara o workflow", async () => {
    const request = await requested("actions_run_trigger", DISPATCH);
    refs["ana/app@heads/main"] = sha("e");

    expect(await approved(request)).toMatchObject({ status: "failed", detail: expect.stringContaining("mudou") });
    expect(called).toEqual([]);
  });

  test.each([
    ["que nao existe", "sumida", () => undefined],
    ["que e branch e tag ao mesmo tempo", "main", () => (refs["ana/app@tags/main"] = "d".repeat(40))],
  ])("a referencia %s nao vira pedido", async (_name, ref, arrange) => {
    arrange();

    await expect(requested("actions_run_trigger", { ...DISPATCH, ref })).rejects.toThrow(/referência/);
  });
});

/** O "sempre permitir" como a API o grava: a aprovacao e a permissao, numa transacao so. */
const allow = (userId: string, id: string, now = new Date()) =>
  requests.decide({ userId, id, decision: "approve", now, grant: { publicDestination: false } });
const permissionsOf = async (userId: string) => (await new SqliteWritePermissionStore(app.db).list(userId)).map(({ operation, target }) => ({ operation, target }));

describe("o sempre permitir aprova como uma aprovacao comum (#573, #574)", () => {
  test("a acao roda e a conversa continua uma vez so", async () => {
    await saveKey("ana", KEY);
    const request = await held();
    await allow("ana", request.id);
    const writes = await executor();

    await writes.round();
    await writes.round();

    expect(called).toHaveLength(1);
    expect(await continuations(request)).toMatchObject([{ status: "queued", payload: { continues: request.runId } }]);
    expect(await permissionsOf("ana")).toEqual([{ operation: "pull_request.merge", target: "ana/app" }]);
  });

  test("o vencido nao e aprovado nem libera nada", async () => {
    const request = await held();

    const decided = await allow("ana", request.id, new Date(Date.now() + 60 * 60_000));

    expect(decided).toMatchObject({ changed: false, request: { status: "expired" } });
    expect(await permissionsOf("ana")).toEqual([]);
  });
});

/** A execucao sem conversa (a de uma tarefa agendada) que vai pedir, e o fim dela. */
async function unattended() {
  return (await store.enqueueRun({ userId: "ana", kind: "scheduled-run", payload: {} })).run;
}
async function endRun(end: () => unknown): Promise<void> {
  const worker = new AgentWorker({ store, handlers: { "scheduled-run": async () => end() }, heartbeatMs: 0 });
  await worker.tick();
  await worker.idle();
  await worker.shutdown();
}
const fails = () => Promise.reject(new RunFailedError("o modelo caiu", false));

describe("o pedido de uma execucao sem conversa (#575)", () => {
  test.each([
    ["aprovado uma vez", (id: string) => approve("ana", id)],
    ["sempre permitido", (id: string) => allow("ana", id)],
  ])("a falha dela nao anula o %s, antes ou depois de acabar, e nenhuma execucao nova abre", async (_how, say) => {
    await saveKey("ana", KEY);
    const run = await unattended();
    const before = await pend(run);
    const after = await pend(run, { args: { ...ARGS, pullNumber: 8 }, toolCallId: "call-1" });
    await say(before.id);
    const writes = await executor();

    await writes.round();
    // Ainda rodando: a acao espera o fim dela.
    expect(called).toEqual([]);

    await endRun(fails);
    await writes.round();
    expect((await store.runs.get(run.id))?.status).toBe("failed");
    expect((await requests.find("ana", after.id))?.status).toBe("pending");

    await say(after.id);
    await writes.round();
    await writes.round();

    expect(called.map((call) => call.args.pullNumber)).toEqual([7, 8]);
    for (const request of [before, after]) expect((await requests.find("ana", request.id))?.status).toBe("done");
    expect((await store.runs.list("ana")).map((found) => found.id)).toEqual([run.id]);
  });

  test("a que acabou bem tambem roda o aprovado sem abrir execucao nova", async () => {
    await saveKey("ana", KEY);
    const run = await unattended();
    const request = await pend(run);
    await endRun(() => ({ text: "ok" }));
    await allow("ana", request.id);
    const writes = await executor();

    await writes.round();
    await writes.round();

    expect(called).toHaveLength(1);
    expect((await store.runs.list("ana")).map((found) => found.id)).toEqual([run.id]);
  });

  test.each([
    ["cancelada", async () => {
      const run = await unattended();
      await store.jobs.requestCancel(run.id, "ana");
      return run;
    }],
    ["apagada", async () => ({ id: "execucao-apagada", userId: "ana", threadId: "tarefa-apagada" })],
  ])("o da execucao %s e anulado, mesmo ja aprovado", async (word, dead) => {
    await saveKey("ana", KEY);
    const run = await dead();
    const approved = await pend(run);
    const pending = await pend(run, { args: { ...ARGS, pullNumber: 8 }, toolCallId: "call-1" });
    await approve("ana", approved.id);

    await (await executor()).round();

    expect(called).toEqual([]);
    for (const request of [approved, pending]) {
      expect(await requests.find("ana", request.id)).toMatchObject({ status: "expired", detail: expect.stringContaining(word) });
    }
  });
});

/** As execucoes que o worker abriu para continuar a conversa de um pedido. */
async function continuations(request: { userId: string; runId: string; threadId: string }) {
  const runs = await store.runs.list(request.userId, { conversationId: request.threadId, order: "asc" });
  return runs.filter((run) => (run.payload as { continues?: string }).continues !== undefined);
}
