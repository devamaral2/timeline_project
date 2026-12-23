import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedPerson, signIn, type SeededPerson } from "../../testing/access-key-fixtures";
import { forwardedBadge } from "../../testing/badges";
import { createTestApp, type TestApp } from "../../testing/create-test-app";
import { startFakeHttpServer, type FakeHttpServer } from "../../testing/fake-http-server";

/**
 * O token por execucao no gateway (ADR 0061, spec #431): com o destino do MCP do app, ele entra no `/mcp` e na mesma lista
 * fechada de rotas da chave de acesso, agindo como a pessoa da execucao; a execucao que a API registra sai do token.
 */

const TTL_MS = 600_000;

let upstream: FakeHttpServer;
let mcp: FakeHttpServer;
let app: TestApp;
let now: number;
let ana: SeededPerson;

beforeEach(async () => {
  upstream = await startFakeHttpServer(() => ({ status: 200, body: "ok" }));
  mcp = await startFakeHttpServer(() => ({ status: 200, body: "mcp" }));
  now = Date.now();
  app = await createTestApp(
    { API_SERVICE_URL: upstream.url, MCP_SERVICE_URL: mcp.url },
    { ensureSigningKey: true, clock: { now: () => new Date(now) } },
  );
  ana = await seedPerson(app.core.database, "ana");
});

afterEach(async () => {
  await app.close();
  await upstream.close();
  await mcp.close();
});

async function runToken(overrides: { userId?: string; runId?: string; destination?: "app-mcp" | "computer" } = {}): Promise<string> {
  const issued = await app.core.issueRunToken.execute({
    userId: overrides.userId ?? ana.id,
    runId: overrides.runId ?? "run-1",
    projectId: "projeto-1",
    role: "organizador",
    destination: overrides.destination ?? "app-mcp",
  });
  return issued.token;
}

function call(method: string, path: string, token: string, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${app.url}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(method === "GET" ? {} : { "content-type": "application/json" }), ...headers },
    ...(method === "GET" ? {} : { body: "{}" }),
  });
}

const own = { "idempotency-key": "run-1:call-1" };

describe("o token por execucao nas rotas da API", () => {
  it("age como a pessoa da execucao, com a execucao do token, sem papel de administradora e sem levar o token a API", async () => {
    const admin = await seedPerson(app.core.database, "admin", ["admin"]);
    const response = await call("POST", "/api/tasks", await runToken({ userId: admin.id }), {
      ...own,
      "x-auth-user-id": ana.id,
      "x-auth-admin": "true",
      "x-braid-run-id": "execucao-inventada",
    });

    expect(response.status).toBe(200);
    const headers = upstream.requests[0]?.headers;
    // Quem o cracha diz que e: a pessoa e a execucao do token, nunca administradora, nunca o que o cliente escreveu.
    expect(await forwardedBadge(upstream.requests[0], app.core.signingKeyService)).toMatchObject({ userId: admin.id, credential: "run-token", runId: "run-1", admin: false, sessionId: undefined });
    expect(headers?.["idempotency-key"]).toBe("run-1:call-1");
    expect(headers?.["x-auth-user-id"]).toBeUndefined();
    expect(headers?.["x-auth-admin"]).toBeUndefined();
    expect(headers?.authorization).toBeUndefined();
  });

  it("leva a API o modelo que o agente da execucao declarou", async () => {
    await call("POST", "/api/tasks", await runToken(), { ...own, "x-braid-model": "claude-opus-5-5", "x-braid-model-provider": "anthropic" });

    expect(upstream.requests[0]?.headers["x-braid-model"]).toBe("claude-opus-5-5");
    expect(upstream.requests[0]?.headers["x-braid-model-provider"]).toBe("anthropic");
  });

  it("le sem chave de idempotencia", async () => {
    expect((await call("GET", "/api/tasks/tracked", await runToken())).status).toBe(200);
  });

  it.each([
    ["sem chave", undefined],
    ["com a chave de outra execucao", "run-2:call-1"],
    ["com uma chave que so comeca pelo id da execucao", "run-10:call-1"],
  ])("escrita %s e recusada sem chegar a API", async (_, key) => {
    const response = await call("POST", "/api/tasks", await runToken(), key ? { "idempotency-key": key } : {});

    expect(response.status).toBe(403);
    expect(upstream.requests).toHaveLength(0);
  });

  it.each([
    ["DELETE", "/api/tasks/t-1"],
    ["DELETE", "/api/artifacts/a-1"],
    ["GET", "/api/agent-runs"],
    ["POST", "/api/requests"],
    // Ativar, rodar e editar uma tarefa agendada sao da pessoa (ADR 0081).
    ["POST", "/api/requests/scheduled/s-1/activation"],
    ["POST", "/api/requests/scheduled/s-1/runs"],
    ["PUT", "/api/requests/scheduled/s-1"],
    ["GET", "/api/ai/connections"],
    ["GET", "/api/vault/secrets"],
    ["POST", "/api/transcription-worker/next"],
    ["GET", "/auth/me"],
    ["GET", "/auth/access-keys"],
  ])("fora da lista da chave de acesso e recusado: %s %s", async (method, path) => {
    const response = await call(method, path, await runToken(), own);

    expect([401, 403]).toContain(response.status);
    expect(upstream.requests).toHaveLength(0);
  });

  it("o papel da pessoa continua valendo: quem so le nao escreve", async () => {
    const reader = await seedPerson(app.core.database, "leitora", ["viewer"]);
    const token = await runToken({ userId: reader.id });

    expect((await call("GET", "/api/tasks/tracked", token)).status).toBe(200);
    expect((await call("POST", "/api/tasks", token, own)).status).toBe(403);
  });
});

describe.each([
  ["no /api", (token: string) => call("POST", "/api/tasks", token, own), () => upstream],
  ["no /mcp", (token: string) => call("POST", "/mcp", token, own), () => mcp],
])("o que e recusado %s", (_, send, destination) => {
  const refused = async (token: string) => {
    expect((await send(token)).status).toBe(401);
    expect(destination().requests).toHaveLength(0);
  };

  it("o token com destino ao computador", async () => {
    await refused(await runToken({ destination: "computer" }));
  });

  it("o token vencido", async () => {
    const token = await runToken();
    now += TTL_MS + 1_000;

    await refused(token);
  });

  it("o token de uma pessoa suspensa depois da emissao", async () => {
    const token = await runToken();
    await app.core.database.query("UPDATE users SET status = 'suspended' WHERE id = $1", [ana.id]);

    await refused(token);
  });

  it("o token com a assinatura trocada", async () => {
    const [header, payload] = (await runToken()).split(".");
    const [, , signature] = (await runToken({ runId: "run-2" })).split(".");

    await refused(`${header}.${payload}.${signature}`);
  });
});

describe("o token por execucao no /mcp", () => {
  it("vai ao MCP com o token e a chave de idempotencia, sem identidade inventada pelo cliente", async () => {
    const token = await runToken();

    const response = await call("POST", "/mcp", token, { ...own, "x-braid-run-id": "inventada", "x-auth-user-id": "outra" });

    expect(response.status).toBe(200);
    const headers = mcp.requests[0]?.headers;
    expect(headers?.authorization).toBe(`Bearer ${token}`);
    expect(headers?.["idempotency-key"]).toBe("run-1:call-1");
    expect(headers?.["x-auth-user-id"]).toBeUndefined();
    // O MCP recebe o cracha dele (audiencia `mcp`), com a pessoa e a execucao do token; o da API nao o abre.
    expect(await forwardedBadge(mcp.requests[0], app.core.signingKeyService, "mcp")).toMatchObject({ userId: ana.id, credential: "run-token", runId: "run-1" });
    expect(await forwardedBadge(mcp.requests[0], app.core.signingKeyService, "api")).toBeUndefined();
  });

  it("o token da sessao continua sem entrar", async () => {
    const { accessToken } = await signIn(app, ana);

    expect((await call("POST", "/mcp", accessToken)).status).toBe(401);
    expect(mcp.requests).toHaveLength(0);
  });
});
