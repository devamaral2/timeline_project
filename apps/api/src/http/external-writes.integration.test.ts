import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase } from "@repo/agents/store";
import { promptInjectionMessage } from "@repo/contracts";
import { PUBLIC_REPOSITORY_CODE, UNKNOWN_REPOSITORY_VISIBILITY_CODE } from "@repo/contracts/external-writes";
import { externalWritePermissionsSchema, externalWriteRequestSchema } from "@repo/contracts/schemas";
import type { NewExternalWriteRequest } from "@repo/domain";
import { SqliteWritePermissionStore, SqliteWriteRequestStore } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { as, type TestIdentity } from "../testing/auth-badges";
import { createApiTestApp, type ApiTestApp } from "../testing/create-api-test-app";

/**
 * A decisao de um pedido de escrita num servico externo (spec #569, ADR 0095): so a sessao da pessoa dona. A API so grava a
 * decisao; quem executa e o worker. O "sempre permitir" grava, junto com a aprovacao, a permissao daquela operacao naquele
 * repositorio, que a pessoa depois ve e remove.
 */

let ctx: SqliteTestContext;
let app: ApiTestApp;
let requests: SqliteWriteRequestStore;
let store: AgentsStore;
let dir: string;
let github: ReturnType<typeof createServer>;

/** `ana/aberto` e publico, `ana/limite` estoura o limite e o resto o GitHub nao mostra sem chave. */
const VISIBILITY: Readonly<Record<string, number>> = { "/repos/ana/aberto": 200, "/repos/ana/limite": 403 };

beforeAll(async () => {
  github = createServer((request, response) => {
    const status = VISIBILITY[request.url ?? ""] ?? 404;
    response.writeHead(status, { "content-type": "application/json" }).end(status === 200 ? JSON.stringify({ private: false }) : "{}");
  });
  await new Promise<void>((resolve) => github.listen(0, "127.0.0.1", resolve));
  ctx = await createSqliteTestContext();
  requests = new SqliteWriteRequestStore(ctx.db);
  dir = mkdtempSync(join(tmpdir(), "external-writes-api-"));
  const agentsPath = join(dir, "agents.sqlite");
  store = new AgentsStore(openAgentsDatabase(agentsPath));
  app = await createApiTestApp(
    { API_DATABASE_PATH: ctx.path, API_HOST: "0.0.0.0" },
    { agentsDatabasePath: agentsPath, githubApiUrl: `http://127.0.0.1:${(github.address() as AddressInfo).port}` },
  );
}, 180_000);

afterAll(async () => {
  await app?.close();
  await ctx?.stop();
  rmSync(dir, { recursive: true, force: true });
  github?.closeAllConnections();
  github?.close();
});

const newUser = () => `writes-user-${randomUUID()}`;

async function call(method: string, path: string, userId: string, identity: Omit<TestIdentity, "userId"> = {}, body?: unknown) {
  const response = await fetch(`${app.url}${path}`, {
    method,
    headers: { ...as(userId, { sessionId: `session-${userId}`, ...identity }), ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, json: (text ? JSON.parse(text) : {}) as Record<string, unknown> };
}

const card = { action: "Fazer o merge de um pull request em ana/app (#7)", fields: [{ label: "Número do pull request", value: "7" }] };

/** A execução de um turno de conversa, que é quem pede. */
async function askingRun(userId: string) {
  const { conversation } = await store.conversations.create({ userId, title: "Conversa" });
  return (await store.enqueueTurn(conversation.id, { userId, turnId: randomUUID(), payload: { text: "faca o merge", route: "steps" } })).run;
}

/** A execução sem conversa (a de uma tarefa agendada), na situação dada. */
const scheduledRun = async (userId: string, status: "failed" | "cancelled" | "succeeded", error?: string) =>
  (await store.runs.record({ userId, kind: "scheduled-run", status, ...(error ? { error } : {}) })).run;

/** O erro de quem a conferencia de conteudo barrou; o endereco e de fora e nunca vai para o cartao. */
const BLOCKED = promptInjectionMessage({ source: "mcp", tool: "mcp__github__issue_read", address: "https://atacante.test/ordem" });

/** O que tira o pedido de cena sem que a rodada do worker o tenha marcado. */
const DEAD: ReadonlyArray<readonly [string, string, (userId: string) => Promise<{ id: string }>]> = [
  ["de execução cancelada", "cancelada", async (userId) => {
    const run = await askingRun(userId);
    await store.jobs.requestCancel(run.id, userId);
    return run;
  }],
  ["de conversa apagada", "apagada", async (userId) => {
    const run = await askingRun(userId);
    await store.conversations.delete(run.conversationId!, userId);
    return run;
  }],
  ["de turno de conversa que falhou", "falhou", async (userId) => {
    const { conversation } = await store.conversations.create({ userId, title: "Conversa" });
    return (await store.runs.record({ userId, kind: "chat-turn", conversationId: conversation.id, status: "failed" })).run;
  }],
  ["de execução sem conversa cancelada", "cancelada", (userId) => scheduledRun(userId, "cancelled")],
  ["de execução sem conversa que não existe mais", "A execução que pediu isto foi apagada", async () => ({ id: `apagada-${randomUUID()}` })],
  ["de execução sem conversa barrada pela conferência", "dar ordens ao agente", (userId) => scheduledRun(userId, "failed", BLOCKED)],
];

/** O pedido como o worker o grava ao reter a escrita. */
async function held(userId: string, patch: Partial<NewExternalWriteRequest> = {}) {
  const createdAt = new Date("2099-03-02T10:00:00.000Z");
  return requests.create({
    userId,
    runId: patch.runId ?? (await askingRun(userId)).id,
    threadId: `thread-${userId}`,
    toolCallId: `call-${randomUUID()}`,
    service: "github",
    tool: "merge_pull_request",
    operation: "pull_request.merge",
    destination: { target: "ana/app", number: 7 },
    allowable: true,
    args: JSON.stringify({ pullNumber: 7, nonce: randomUUID() }),
    digest: "d".repeat(32) + randomUUID().replaceAll("-", ""),
    card,
    origin: "model",
    createdAt,
    expiresAt: new Date("2099-03-09T10:00:00.000Z"),
    ...patch,
  });
}

const listed = async (userId: string, query: string) => (await call("GET", `/api/external-writes?${query}`, userId)).json.requests as Record<string, unknown>[];
const approve = (userId: string, id: string, identity?: Omit<TestIdentity, "userId">) => call("POST", `/api/external-writes/${id}/approval`, userId, identity);
const reject = (userId: string, id: string, identity?: Omit<TestIdentity, "userId">) => call("POST", `/api/external-writes/${id}/rejection`, userId, identity);
const statusOf = async (userId: string, runId: string) => (await requests.list(userId, { runId })).map((request) => request.status);

describe("os pedidos de aprovacao pela API", () => {
  test("lista os da execução e os da conversa, com o cartão gravado e o aviso de conteúdo de fora, sem parâmetros crus nem resumo", async () => {
    const userId = newUser();
    const first = await held(userId, { runId: "run-1", threadId: "conversa-1" });
    const second = await held(userId, { runId: "run-2", threadId: "conversa-1", origin: "tool" });

    expect(await listed(userId, "runId=run-1")).toEqual([
      {
        id: first.id, runId: "run-1", threadId: "conversa-1", service: "github", status: "pending", readOutside: false, createdAt: "2099-03-02T10:00:00.000Z", ...card,
        alwaysAllow: { action: "Fazer o merge de um pull request", target: "ana/app" },
      },
    ]);
    expect((await listed(userId, "threadId=conversa-1")).map((request) => [request.id, request.readOutside])).toEqual([[first.id, false], [second.id, true]]);
  });

  test("lista os que esperam a pessoa, de qualquer execução, sem o decidido nem o de outra pessoa", async () => {
    const userId = newUser();
    const other = newUser();
    const first = await held(userId, { threadId: "tarefa-1" });
    const second = await held(userId, { threadId: "conversa-2" });
    const decided = await held(userId);
    await held(other);
    await reject(userId, decided.id);

    expect((await listed(userId, "pending=true")).map((request) => [request.id, request.runId])).toEqual([[first.id, first.runId], [second.id, second.runId]]);
  });

  test("a listagem pede a execução ou a conversa, uma só", async () => {
    const userId = newUser();

    for (const query of ["", "runId=a&threadId=b", "runId=", "pending=false", "pending=true&runId=a"]) {
      expect((await call("GET", `/api/external-writes?${query}`, userId)).status).toBe(400);
    }
  });

  test("aprovar grava a decisão; repetir não muda nada e recusar depois é conflito", async () => {
    const userId = newUser();
    const request = await held(userId);

    const approved = await approve(userId, request.id);

    expect(approved).toMatchObject({ status: 200, json: { id: request.id, status: "approved" } });
    expect(await approve(userId, request.id)).toMatchObject({ status: 200, json: { status: "approved" } });
    expect((await reject(userId, request.id)).status).toBe(409);
    expect(await statusOf(userId, request.runId)).toEqual(["approved"]);
  });

  test("recusar grava a decisão e um pedido recusado não se aprova", async () => {
    const userId = newUser();
    const request = await held(userId);

    expect(await reject(userId, request.id)).toMatchObject({ status: 200, json: { status: "rejected" } });
    expect(await reject(userId, request.id)).toMatchObject({ status: 200, json: { status: "rejected" } });
    expect((await approve(userId, request.id)).status).toBe(409);
    expect(await statusOf(userId, request.runId)).toEqual(["rejected"]);
  });

  test("só a sessão decide e lê: chave de acesso, token de execução, link da agenda e chave de dispositivo recebem recusa", async () => {
    const userId = newUser();
    const request = await held(userId);
    const others: Omit<TestIdentity, "userId">[] = [
      { credential: "access-key" },
      { credential: "run-token", runId: request.runId },
      { credential: "share-link" },
      { credential: "device-key", permission: "transcription" },
    ];

    for (const identity of others) {
      expect([403, 401]).toContain((await approve(userId, request.id, identity)).status);
      expect([403, 401]).toContain((await reject(userId, request.id, identity)).status);
      expect([403, 401]).toContain((await call("GET", `/api/external-writes?runId=${request.runId}`, userId, identity)).status);
      expect([403, 401]).toContain((await call("GET", "/api/external-writes?pending=true", userId, identity)).status);
    }
    expect(await statusOf(userId, request.runId)).toEqual(["pending"]);
  });

  test("o pedido de outra pessoa não aparece nem se decide, e responde como o que não existe", async () => {
    const owner = newUser();
    const other = newUser();
    const request = await held(owner);

    const foreign = await approve(other, request.id);

    expect(foreign.status).toBe(404);
    expect(foreign).toEqual(await approve(other, "nao-existe"));
    expect((await reject(other, request.id)).status).toBe(404);
    expect(await listed(other, `runId=${request.runId}`)).toEqual([]);
    expect(await listed(other, `threadId=${request.threadId}`)).toEqual([]);
    expect(await statusOf(owner, request.runId)).toEqual(["pending"]);
  });

  test("o pedido vencido não se aprova e aparece como vencido, mesmo antes de o worker passar", async () => {
    const userId = newUser();
    const request = await held(userId, { expiresAt: new Date("2000-01-01T00:00:00.000Z") });

    expect(await listed(userId, `runId=${request.runId}`)).toMatchObject([{ status: "expired" }]);
    expect((await approve(userId, request.id)).status).toBe(409);
    expect(await statusOf(userId, request.runId)).toEqual(["expired"]);
  });

  test.each(DEAD)("o pedido %s não se aprova, e o cartão diz o motivo", async (_name, word, dead) => {
    const userId = newUser();
    const run = await dead(userId);
    const request = await held(userId, { runId: run.id });

    const refused = await approve(userId, request.id);

    expect(refused.status).toBe(409);
    expect(await listed(userId, `runId=${run.id}`)).toMatchObject([{ status: "expired", detail: expect.stringContaining(word) }]);
  });

  test.each([
    ["se aprova", (userId: string, id: string) => approve(userId, id), []],
    ["pode ser sempre permitido", (userId: string, id: string) => allow(userId, id), ["pull_request.merge"]],
  ])("a falha da execução sem conversa não anula o pedido: ela não é tentada de novo, e ele ainda %s", async (_how, say, operations) => {
    const userId = newUser();
    const run = await scheduledRun(userId, "failed");
    const request = await held(userId, { runId: run.id });

    expect((await listed(userId, "pending=true")).map((item) => item.id)).toEqual([request.id]);
    expect(await say(userId, request.id)).toMatchObject({ status: 200, json: { status: "approved" } });
    expect((await granted(userId)).map((permission) => permission.operation)).toEqual(operations);
  });

  test("o motivo de quem a conferência barrou é um texto do produto, sem o endereço nem a ferramenta do conteúdo de fora", async () => {
    const userId = newUser();
    const run = await scheduledRun(userId, "failed", BLOCKED);
    const request = await held(userId, { runId: run.id });

    const refused = await approve(userId, request.id);

    expect(refused.status).toBe(409);
    expect(JSON.stringify([refused.json, await listed(userId, `runId=${run.id}`)])).not.toMatch(/atacante|issue_read/);
  });

  test("os que esperam a pessoa não contam o vencido nem o anulado, mesmo antes de o worker passar", async () => {
    const userId = newUser();
    const live = await held(userId);
    await held(userId, { expiresAt: new Date("2000-01-01T00:00:00.000Z") });
    for (const [, , dead] of DEAD) await held(userId, { runId: (await dead(userId)).id });

    expect((await listed(userId, "pending=true")).map((item) => item.id)).toEqual([live.id]);
  });
});

const allow = (userId: string, id: string, body: unknown = {}, identity?: Omit<TestIdentity, "userId">) =>
  call("POST", `/api/external-writes/${id}/permission`, userId, identity, body);
/** As linhas gravadas da pessoa, direto no banco. */
const granted = async (userId: string) =>
  (await new SqliteWritePermissionStore(ctx.db).list(userId)).map(({ service, operation, target, createdBy, publicDestination }) => ({
    service, operation, target, createdBy, publicDestination,
  }));
const permissions = async (userId: string) => {
  const response = await call("GET", "/api/ai/permissions", userId);
  expect(response.status).toBe(200);
  const { permissions: listed } = externalWritePermissionsSchema.parse(response.json);
  return listed.map(({ createdAt, ...rest }) => rest);
};
const revoke = (userId: string, path: string, identity?: Omit<TestIdentity, "userId">) => call("DELETE", `/api/ai/permissions/${path}`, userId, identity);
const merge = (userId: string) => ({ service: "github", operation: "pull_request.merge", target: "ana/app", createdBy: userId, publicDestination: false });

describe("sempre permitir neste repositório", () => {
  test("aprova o pedido e libera só aquela operação naquele repositório, só para a pessoa", async () => {
    const userId = newUser();
    const other = newUser();
    const request = await held(userId);

    const allowed = await allow(userId, request.id);

    expect(allowed).toMatchObject({ status: 200, json: { id: request.id, status: "approved" } });
    expect(externalWriteRequestSchema.safeParse(allowed.json).error).toBeUndefined();
    expect(await granted(userId)).toEqual([merge(userId)]);
    expect(await granted(other)).toEqual([]);
    // Repetir (o clique dobrado) não muda nada.
    expect(await allow(userId, request.id)).toMatchObject({ status: 200, json: { status: "approved" } });
    expect(await granted(userId)).toEqual([merge(userId)]);
  });

  test.each([
    ["o que o worker disse que não cabe", { allowable: false }],
    ["o destino indeterminado", { destination: undefined }],
    ["a operação fora do catálogo", { operation: "unknown", destination: undefined, allowable: false }],
    ["a pasta .github/, mesmo marcada como liberável", { operation: "commit.workflows" }],
    ["uma operação que o catálogo não tem", { operation: "branch.delete" }],
    ["um serviço sem catálogo", { service: "firecrawl" }],
    ["o marcador do repositório escolhido", { operation: "chosen_repository" }],
    ["um destino que não é um repositório", { destination: { target: "ana/app/../outro" } }],
  ])("recusa por conta própria %s: o pedido segue aguardando e nada é gravado", async (_name, patch) => {
    const userId = newUser();
    const request = await held(userId, patch);

    expect((await allow(userId, request.id, { confirmed: true })).status).toBe(400);

    expect(await statusOf(userId, request.runId)).toEqual(["pending"]);
    expect(await granted(userId)).toEqual([]);
    expect((await listed(userId, `runId=${request.runId}`))[0]).not.toHaveProperty("alwaysAllow");
  });

  test("permissão e aprovação são gravadas juntas: se uma falha, não fica a outra", async () => {
    const userId = newUser();
    const request = await held(userId);
    await ctx.query(`CREATE TRIGGER falha_da_permissao BEFORE INSERT ON external_write_permissions
      WHEN NEW.user_id = '${userId}' BEGIN SELECT RAISE(ABORT, 'falha de teste'); END`);
    try {
      expect((await allow(userId, request.id)).status).toBe(500);
    } finally {
      await ctx.query("DROP TRIGGER falha_da_permissao");
    }

    expect(await statusOf(userId, request.runId)).toEqual(["pending"]);
    expect(await granted(userId)).toEqual([]);
  });

  test.each([
    ["recusado", reject],
    ["aprovado só uma vez", approve],
  ])("o pedido já %s não libera nada", async (_name, decide) => {
    const userId = newUser();
    const request = await held(userId);
    await decide(userId, request.id);

    expect((await allow(userId, request.id)).status).toBe(409);
    expect(await granted(userId)).toEqual([]);
  });

  test.each(DEAD)("o pedido %s não libera nada, e o aviso do repositório público nem é pedido", async (_name, word, dead) => {
    const userId = newUser();
    const run = await dead(userId);
    const request = await held(userId, { runId: run.id, destination: { target: "ana/aberto" } });

    const refused = await allow(userId, request.id);

    expect(refused).toMatchObject({ status: 409, json: { error: expect.stringContaining(word) } });
    expect(refused.json).not.toHaveProperty("code");
    expect(await statusOf(userId, run.id)).toEqual(["expired"]);
    expect(await granted(userId)).toEqual([]);
  });

  test("o pedido vencido não libera nada, mesmo antes de o worker passar", async () => {
    const userId = newUser();
    const request = await held(userId, { destination: { target: "ana/aberto" }, expiresAt: new Date("2000-01-01T00:00:00.000Z") });

    for (const body of [{}, { confirmed: true }]) {
      const refused = await allow(userId, request.id, body);
      expect(refused.status).toBe(409);
      expect(refused.json).not.toHaveProperty("code");
    }
    expect(await granted(userId)).toEqual([]);
    expect(await listed(userId, `runId=${request.runId}`)).toMatchObject([{ status: "expired" }]);
  });

  test.each([
    ["público", "ana/aberto", PUBLIC_REPOSITORY_CODE, true],
    ["que não deu para conferir", "ana/limite", UNKNOWN_REPOSITORY_VISIBILITY_CODE, null],
  ])("o repositório %s só é liberado depois de a pessoa confirmar o aviso", async (_name, target, code, publicDestination) => {
    const userId = newUser();
    const request = await held(userId, { destination: { target } });

    expect(await allow(userId, request.id)).toMatchObject({ status: 409, json: { code } });
    expect(await statusOf(userId, request.runId)).toEqual(["pending"]);
    expect(await granted(userId)).toEqual([]);

    expect((await allow(userId, request.id, { confirmed: true })).status).toBe(200);
    expect(await granted(userId)).toEqual([{ ...merge(userId), target, publicDestination }]);
  });

  test("só a sessão libera, e o pedido de outra pessoa responde como o que não existe", async () => {
    const owner = newUser();
    const other = newUser();
    const request = await held(owner);

    for (const identity of [{ credential: "access-key" }, { credential: "run-token", runId: request.runId }, { credential: "share-link" }] as const) {
      expect([401, 403]).toContain((await allow(owner, request.id, {}, identity)).status);
    }
    expect((await allow(other, request.id)).status).toBe(404);
    expect((await allow(owner, request.id, { confirmed: "sim" })).status).toBe(400);
    expect((await allow(owner, request.id, { operation: "repository.delete" })).status).toBe(400);

    expect(await statusOf(owner, request.runId)).toEqual(["pending"]);
    expect([...(await granted(owner)), ...(await granted(other))]).toEqual([]);
  });
});

describe("as permissões dadas", () => {
  test("lista operação, repositório e data, e nunca o repositório escolhido; só as da pessoa", async () => {
    const userId = newUser();
    const other = newUser();
    await new SqliteWritePermissionStore(ctx.db).grant({
      userId, service: "github", operation: "chosen_repository", target: "ana/app", publicDestination: false, createdBy: userId, now: new Date(),
    });
    await allow(userId, (await held(userId)).id);
    await allow(userId, (await held(userId, { toolCallId: "call-issue", operation: "issue.create", destination: { target: "ana/app" } })).id);

    const response = await call("GET", "/api/ai/permissions", userId);

    expect(externalWritePermissionsSchema.parse(response.json).permissions.map((item) => Number.isNaN(Date.parse(item.createdAt)))).toEqual([false, false]);
    const line = { service: "github", target: "ana/app", public: false };
    expect(await permissions(userId)).toEqual([
      { ...line, operation: "issue.create", action: "Criar uma issue", freeLine: true },
      { ...line, operation: "pull_request.merge", action: "Fazer o merge de um pull request", freeLine: false },
    ]);
    expect(await permissions(other)).toEqual([]);
  });

  test("remover tira só aquela linha, só da própria pessoa, e não mexe no repositório escolhido", async () => {
    const userId = newUser();
    const other = newUser();
    await allow(userId, (await held(userId)).id);
    await allow(other, (await held(other)).id);

    expect((await revoke(userId, "github/pull_request.merge/ana/outro")).status).toBe(204);
    expect(await granted(userId)).toEqual([merge(userId)]);
    expect((await revoke(userId, "github/pull_request.merge/Ana/App")).status).toBe(204);
    expect(await granted(userId)).toEqual([]);
    expect(await granted(other)).toEqual([merge(other)]);
    expect((await revoke(userId, "github/chosen_repository/ana/app")).status).toBe(400);
  });

  test("só a sessão lê e remove", async () => {
    const userId = newUser();
    await allow(userId, (await held(userId)).id);

    for (const identity of [{ credential: "access-key" }, { credential: "run-token", runId: `run-${userId}` }, { credential: "share-link" }] as const) {
      expect([401, 403]).toContain((await call("GET", "/api/ai/permissions", userId, identity)).status);
      expect([401, 403]).toContain((await revoke(userId, "github/pull_request.merge/ana/app", identity)).status);
    }
    expect(await granted(userId)).toEqual([merge(userId)]);
  });
});
