import { request as httpRequest } from "node:http";
import { RUN_DELETE_ALLOWED, RUN_DELETE_HEADER } from "@repo/contracts/access-key";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedPerson, signIn, type SeededPerson } from "../../testing/access-key-fixtures";
import { forwardedBadge } from "../../testing/badges";
import { createTestApp, type TestApp } from "../../testing/create-test-app";
import { startFakeHttpServer, type FakeHttpServer } from "../../testing/fake-http-server";

/**
 * O token por execucao no gateway (ADR 0061, spec #431): com o destino do MCP do app, ele entra no `/mcp` e na mesma lista
 * fechada de rotas da chave de acesso, agindo como a pessoa da execucao; a execucao que a API registra sai do token. Ele so vale
 * com a execucao viva (ADR 0087): o worker avisa pela porta interna e o cancelamento da pessoa corta na propria resposta da API.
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
    { ensureSigningKey: true, internalPort: 0, clock: { now: () => new Date(now) } },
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

/** Uma chave de acesso da pessoa, criada pela sessao dela. */
async function accessKeyOf(person: SeededPerson): Promise<string> {
  const { accessToken } = await signIn(app, person);
  const response = await fetch(`${app.url}/auth/access-keys`, {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: JSON.stringify({ name: "Claude Code" }),
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as { key: string }).key;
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
    ["DELETE", "/api/tasks"],
    ["DELETE", "/api/requests/scheduled/s-1"],
    ["DELETE", "/api/ai/agents/ag-1"],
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
  ])("fora da lista do token e recusado: %s %s", async (method, path) => {
    const response = await call(method, path, await runToken(), own);

    expect([401, 403]).toContain(response.status);
    expect(upstream.requests).toHaveLength(0);
  });

  it("apaga uma tarefa, um artefato ou uma serie (ADR 0102), so com a chave de idempotencia da execucao; a chave de acesso nunca apaga", async () => {
    const paths = ["/api/tasks/t-1", "/api/artifacts/a-1", "/api/recurrences/r-1"];
    const remove = (path: string, token: string, headers: Record<string, string> = {}) =>
      fetch(`${app.url}${path}`, { method: "DELETE", headers: { authorization: `Bearer ${token}`, ...headers } }).then(({ status }) => status);
    const reader = await seedPerson(app.core.database, "leitora", ["viewer"]);
    const key = await accessKeyOf(ana);

    for (const path of paths) {
      expect(await remove(path, await runToken()), path).toBe(403);
      expect(await remove(path, await runToken({ userId: reader.id }), own), path).toBe(403);
      expect(await remove(path, key, own), path).toBe(403);
    }
    expect(upstream.requests).toHaveLength(0);

    for (const path of paths) expect(await remove(path, await runToken(), own), path).toBe(200);
    expect(upstream.requests.map(({ method, path }) => [method, path])).toEqual(paths.map((path) => ["DELETE", path]));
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

  it("o pedido de mostrar as ferramentas de apagar so passa com o token da execucao, e so com o valor certo", async () => {
    const key = await accessKeyOf(ana);

    await call("POST", "/mcp", key, { ...own, [RUN_DELETE_HEADER]: RUN_DELETE_ALLOWED });
    await call("POST", "/mcp", await runToken(), { ...own, [RUN_DELETE_HEADER]: "sim" });
    await call("POST", "/mcp", await runToken(), { ...own, [RUN_DELETE_HEADER]: RUN_DELETE_ALLOWED });

    expect(mcp.requests.map(({ headers }) => headers[RUN_DELETE_HEADER])).toEqual([undefined, undefined, RUN_DELETE_ALLOWED]);
  });

  it("o token da sessao continua sem entrar", async () => {
    const { accessToken } = await signIn(app, ana);

    expect((await call("POST", "/mcp", accessToken)).status).toBe(401);
    expect(mcp.requests).toHaveLength(0);
  });
});

/** O aviso do worker pela porta interna (ADR 0087). */
function notice(body: object): Promise<Response> {
  return fetch(`${app.internalUrl}/internal/run-tokens/revoke`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function stopped(resumable: boolean, overrides: { userId?: string; runId?: string } = {}): Promise<void> {
  const response = await notice({ userId: overrides.userId ?? ana.id, runId: overrides.runId ?? "run-1", resumable });
  expect(response.status).toBe(204);
}

const write = async (token: string, path = "/api/tasks") => (await call("POST", path, token, own)).status;
const read = async (token: string) => (await call("GET", "/api/tasks/tracked", token)).status;

describe("o token de uma execucao que acabou", () => {
  it("e recusado na API e no /mcp, na escrita e na leitura, sem chegar a eles", async () => {
    const token = await runToken();
    expect(await write(token)).toBe(200);

    await stopped(false);

    expect(await write(token)).toBe(401);
    expect(await write(token, "/mcp")).toBe(401);
    expect(await read(token)).toBe(401);
    expect(upstream.requests).toHaveLength(1);
    expect(mcp.requests).toHaveLength(0);
  });

  it("os dois tokens que convivem na renovacao valem enquanto ela vive e caem juntos no fim", async () => {
    const before = await runToken();
    now += 400_000;
    const after = await runToken();
    expect([await write(before), await write(after)]).toEqual([200, 200]);

    await stopped(false);

    expect([await write(before), await write(after)]).toEqual([401, 401]);
  });

  it("o fim de uma execucao nao toca as outras, nem a de outra pessoa com o mesmo id", async () => {
    const bia = await seedPerson(app.core.database, "bia");
    const other = await runToken({ runId: "run-2" });
    const mine = await runToken();

    await stopped(false, { userId: bia.id });

    expect(await write(mine)).toBe(200);
    await stopped(false);
    expect((await call("POST", "/api/tasks", other, { "idempotency-key": "run-2:call-1" })).status).toBe(200);
  });

  it("nem um token emitido depois do fim entra, e um aviso atrasado de volta a fila nao o reabre", async () => {
    await stopped(false);
    await stopped(true);
    now += 60_000;

    expect(await write(await runToken())).toBe(401);
  });

  it("sem o aviso (o canal caiu), o token vence sozinho em no maximo 10 minutos", async () => {
    const token = await runToken();

    now += TTL_MS - 1_000;
    expect(await write(token)).toBe(200);
    now += 1_000;
    expect(await write(token)).toBe(401);
  });

  it("a revogacao que chega enquanto o corpo e lido ainda recusa, na API e no /mcp, sem encaminhar nada", async () => {
    const url = new URL(app.url);
    const slow = (path: string, token: string, runId: string) =>
      new Promise<number>((resolve, reject) => {
        const req = httpRequest(
          {
            hostname: url.hostname,
            port: url.port,
            path,
            method: "POST",
            headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "idempotency-key": `${runId}:call-1` },
          },
          (res) => {
            res.resume();
            res.on("end", () => resolve(res.statusCode ?? 0));
          },
        );
        req.on("error", reject);
        req.write('{"parte":');
        setTimeout(() => {
          stopped(false, { runId }).then(
            () => req.end('"fim"}'),
            reject,
          );
        }, 100);
      });

    for (const [path, dest] of [["/api/tasks", upstream], ["/mcp", mcp]] as const) {
      const runId = `run-corpo-${path.slice(1).replaceAll("/", "-")}`;
      const token = await runToken({ runId });
      const before = dest.requests.length;

      expect(await slow(path, token, runId)).toBe(401);
      expect(dest.requests.length).toBe(before);
    }
  });
});

describe("a execucao que devolve a vez e e retomada", () => {
  it("o token de antes e recusado, e o da retomada vale, mesmo pedido no mesmo segundo", async () => {
    const before = await runToken();

    await stopped(true);
    const resumed = await runToken();

    expect(await write(before)).toBe(401);
    expect(await write(resumed)).toBe(200);
    expect(await write(resumed, "/mcp")).toBe(200);
  });

  it("um aviso que chega atrasado derruba o token da retomada, e o seguinte volta a valer", async () => {
    await stopped(true);
    now += 2_000;
    const resumed = await runToken();
    await stopped(true);

    expect(await write(resumed)).toBe(401);
    expect(await write(await runToken())).toBe(200);
  });

  it("parar, retomar e parar de novo no mesmo segundo ainda derruba o token da retomada", async () => {
    await stopped(true);
    const resumed = await runToken();

    await stopped(true);

    expect(await write(resumed)).toBe(401);
    expect(await write(await runToken())).toBe(200);
  });

  it("acabada depois de retomada, nada mais dela vale", async () => {
    await stopped(true);
    const resumed = await runToken();

    await stopped(false);

    expect(await write(resumed)).toBe(401);
  });
});

describe("o aviso na porta interna", () => {
  it.each([
    ["sem dizer se volta", { userId: "ana", runId: "run-1" }],
    ["sem a pessoa", { runId: "run-1", resumable: false }],
    ["com campo a mais", { userId: "ana", runId: "run-1", resumable: false, extra: 1 }],
  ])("fora do formato (%s) e 400", async (_, body) => {
    expect((await notice(body)).status).toBe(400);
  });

  it("nao existe na porta publica", async () => {
    const response = await fetch(`${app.url}/internal/run-tokens/revoke`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: ana.id, runId: "run-1", resumable: false }),
    });

    expect(response.status).toBe(404);
    expect(await write(await runToken())).toBe(200);
  });
});

/** A API diz na resposta a execucao que o pedido da pessoa cancelou, e o auth corta o token antes de responder (ADR 0087). */
describe("o cancelamento pedido pela pessoa", () => {
  const answerCancelled = (status: number) =>
    upstream.respondWith((request) =>
      request.path.endsWith("/cancel") ? { status, body: "{}", headers: { "x-braid-run-cancelled": "run-1" } } : { status: 200, body: "ok" },
    );

  async function cancel(path = "/api/requests/conversa-1/cancel"): Promise<Response> {
    const { accessToken } = await signIn(app, ana);
    return call("POST", path, accessToken);
  }

  it.each([["/api/requests/conversa-1/cancel"], ["/api/agent-runs/run-1/cancel"]])("corta o token na hora, sem o worker: %s", async (path) => {
    answerCancelled(200);
    const token = await runToken();

    const response = await cancel(path);

    expect(response.status).toBe(200);
    // O aviso e do auth: quem pediu o cancelamento nao o recebe.
    expect(response.headers.get("x-braid-run-cancelled")).toBeNull();
    expect(await write(token)).toBe(401);
  });

  it("uma recusa da API nao corta nada", async () => {
    answerCancelled(409);
    const token = await runToken();

    const response = await cancel();

    expect(response.status).toBe(409);
    expect(response.headers.get("x-braid-run-cancelled")).toBeNull();
    expect(await write(token)).toBe(200);
  });

  it("so corta a execucao de quem pediu", async () => {
    answerCancelled(200);
    const bia = await seedPerson(app.core.database, "bia");
    const token = await runToken({ userId: bia.id });

    await cancel();

    expect(await write(token)).toBe(200);
  });
});
