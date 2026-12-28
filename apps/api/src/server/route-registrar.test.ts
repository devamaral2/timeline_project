import { describe, expect, test } from "vitest";
import type { FastifyInstance } from "fastify";
import { TaskNotFoundError, TaskOwnershipError, TaskValidationError } from "@repo/domain";
import type { IdempotencyStore } from "@repo/domain";
import { LlmUnavailableError } from "../api-core/agent/errors/agent.errors";
import { HttpError } from "../common/http-errors";
import type { ApiRoute } from "../http/api-route";
import { InMemoryIdempotencyStore } from "../http/idempotency/testing/in-memory-idempotency-store";
import { idempotencyRequestHash } from "../http/idempotency/idempotency-key";
import { DECLARED_API_OPERATIONS } from "./declared-operations";
import { createFastifyInstance } from "./route-registrar";
import { as, asAdmin, registerApiRoutes } from "../testing/auth-badges";

const session = as("user-1");

const silentLogger = { warn() {}, error() {} };

function appWith(routes: readonly ApiRoute[], options: { store?: IdempotencyStore; bodyLimit?: number } = {}) {
  const app = createFastifyInstance({ bodyLimit: options.bodyLimit });
  registerApiRoutes(app, routes, {
    idempotencyStore: options.store ?? new InMemoryIdempotencyStore(),
    logger: silentLogger,
  });
  return app;
}

function route(overrides: Partial<ApiRoute> & Pick<ApiRoute, "method" | "path" | "handler">): ApiRoute {
  return { status: 200, authentication: "gateway-session", ...overrides };
}

async function json(response: Awaited<ReturnType<FastifyInstance["inject"]>>): Promise<unknown> {
  return response.body ? JSON.parse(response.body) : undefined;
}

describe("registrador declarativo", () => {
  test("declara metodo, caminho, status e handler, e entrega parametros, query, corpo e identidade", async () => {
    const app = appWith([
      route({
        method: "PATCH",
        path: "/api/things/:id",
        status: 200,
        handler: ({ params, query, body, actor }) => ({ params, query, body, actor }),
      }),
    ]);

    const response = await app.inject({
      method: "PATCH",
      url: "/api/things/thing-1?verbose=true",
      headers: session,
      payload: { name: "novo" },
    });

    expect(response.statusCode).toBe(200);
    expect(await json(response)).toEqual({
      params: { id: "thing-1" },
      query: { verbose: "true" },
      body: { name: "novo" },
      actor: { userId: "user-1", credential: "session" },
    });
    await app.close();
  });

  test("a rota estatica vence a parametrizada, e o trailing slash encontra a mesma rota", async () => {
    const app = appWith([
      route({ method: "GET", path: "/api/tasks/:taskId", handler: ({ params }) => ({ kind: "task", params }) }),
      route({ method: "GET", path: "/api/tasks/tracked", handler: () => ({ kind: "tracked" }) }),
    ]);

    expect(await json(await app.inject({ method: "GET", url: "/api/tasks/tracked", headers: session }))).toEqual({
      kind: "tracked",
    });
    expect(await json(await app.inject({ method: "GET", url: "/api/tasks/tracked/", headers: session }))).toEqual({
      kind: "tracked",
    });
    expect(await json(await app.inject({ method: "GET", url: "/api/tasks/abc/", headers: session }))).toEqual({
      kind: "task",
      params: { taskId: "abc" },
    });
    await app.close();
  });

  test("204 responde sem corpo nem content-type", async () => {
    const app = appWith([route({ method: "DELETE", path: "/api/things/:id", status: 204, handler: () => undefined })]);

    const response = await app.inject({ method: "DELETE", url: "/api/things/1", headers: session });

    expect(response.statusCode).toBe(204);
    expect(response.body).toBe("");
    expect(response.headers["content-type"]).toBeUndefined();
    await app.close();
  });

  test("a rota que declara 204 quando o handler nao devolve nada responde 200 quando ha resultado", async () => {
    const app = appWith([
      route({
        method: "POST",
        path: "/api/queue/next",
        statusWhenEmpty: 204,
        handler: ({ query }) => (query.empty === "1" ? undefined : { id: "job-1" }),
      }),
    ]);

    const empty = await app.inject({ method: "POST", url: "/api/queue/next?empty=1", headers: session });
    expect(empty.statusCode).toBe(204);
    expect(empty.body).toBe("");
    expect(empty.headers["content-type"]).toBeUndefined();

    const filled = await app.inject({ method: "POST", url: "/api/queue/next", headers: session });
    expect(filled.statusCode).toBe(200);
    expect(await json(filled)).toEqual({ id: "job-1" });
    await app.close();
  });
});

describe("identidade", () => {
  const secure = [route({ method: "GET", path: "/api/secure", handler: () => ({ ok: true }) })];

  test("sem cracha responde 401, e o cabecalho de identidade solto nao identifica ninguem (ADR 0070)", async () => {
    const app = appWith(secure);

    const missing = await app.inject({ method: "GET", url: "/api/secure" });
    expect(missing.statusCode).toBe(401);
    expect(await json(missing)).toEqual({ error: "Unauthorized" });

    const loose = await app.inject({ method: "GET", url: "/api/secure", headers: { "x-auth-user-id": "user-1", "x-auth-credential": "session", "x-auth-gateway-key": "x".repeat(40) } });
    expect(loose.statusCode).toBe(401);

    const unknown = await app.inject({ method: "GET", url: "/api/nao-existe" });
    expect(unknown.statusCode).toBe(401);

    expect((await app.inject({ method: "GET", url: "/api/secure", headers: session })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/nao-existe", headers: session })).statusCode).toBe(404);

    await app.close();
  });

  test("a chave de dispositivo nao serve numa rota de sessao, e a rota do servico local exige a permissao dele", async () => {
    const app = appWith([
      ...secure,
      route({
        method: "POST",
        path: "/api/worker/next",
        authentication: "transcription-device-key",
        handler: ({ actor }) => ({ actor }),
      }),
    ]);

    const deviceOnSession = await app.inject({
      method: "GET",
      url: "/api/secure",
      headers: as("user-1", { credential: "device-key", permission: "transcription:work" }),
    });
    expect(deviceOnSession.statusCode).toBe(403);

    const sessionOnWorker = await app.inject({ method: "POST", url: "/api/worker/next", headers: session });
    expect(sessionOnWorker.statusCode).toBe(403);

    const worker = await app.inject({
      method: "POST",
      url: "/api/worker/next",
      headers: as("user-1", { credential: "device-key", permission: "transcription:work" }),
    });
    expect(worker.statusCode).toBe(200);
    expect(await json(worker)).toEqual({ actor: { userId: "user-1", credential: "device-key", permissions: ["transcription:work"] } });

    await app.close();
  });
});

describe("erros e compatibilidade HTTP", () => {
  test("o dominio vira o status e o corpo `{ error }`, e o inesperado e 500", async () => {
    const app = appWith([
      route({
        method: "GET",
        path: "/api/missing",
        handler: () => {
          throw new TaskNotFoundError("Task not found: missing");
        },
      }),
      route({
        method: "GET",
        path: "/api/invalid",
        handler: () => {
          throw new TaskValidationError("Task requires a name");
        },
      }),
      route({
        method: "GET",
        path: "/api/boom",
        handler: () => {
          throw new Error("boom");
        },
      }),
    ]);

    const missing = await app.inject({ method: "GET", url: "/api/missing", headers: session });
    expect(missing.statusCode).toBe(404);
    expect(await json(missing)).toEqual({ error: "Task not found" });

    const invalid = await app.inject({ method: "GET", url: "/api/invalid", headers: session });
    expect(invalid.statusCode).toBe(400);
    expect(await json(invalid)).toEqual({ error: "Task requires a name" });

    const boom = await app.inject({ method: "GET", url: "/api/boom", headers: session });
    expect(boom.statusCode).toBe(500);
    expect(await json(boom)).toEqual({ error: "Algo deu errado no servidor. Tente de novo." });

    await app.close();
  });

  test("o recurso de outra pessoa responde como o que nao existe, e o log diz qual dos dois aconteceu", async () => {
    const avisos: string[] = [];
    const app = createFastifyInstance({});
    const falha = (error: Error) => () => {
      throw error;
    };
    registerApiRoutes(app, [
      route({ method: "GET", path: "/api/alheia", handler: falha(new TaskOwnershipError()) }),
      route({ method: "GET", path: "/api/inexistente", handler: falha(new TaskNotFoundError("Task not found: a1")) }),
    ], { idempotencyStore: new InMemoryIdempotencyStore(), logger: { warn: (message) => avisos.push(message), error() {} } });

    const alheia = await app.inject({ method: "GET", url: "/api/alheia", headers: session });
    const inexistente = await app.inject({ method: "GET", url: "/api/inexistente", headers: session });

    expect([alheia.statusCode, alheia.body]).toEqual([404, inexistente.body]);
    expect(avisos).toEqual(["404 — Only the task owner can modify it", "404 — Task not found: a1"]);
    await app.close();
  });

  test("JSON malformado preserva a mensagem, corpo vazio de JSON vira objeto e content-type estranho deixa o corpo ausente", async () => {
    const app = appWith([route({ method: "POST", path: "/api/echo", handler: ({ body }) => ({ body }) })]);

    const malformed = await app.inject({
      method: "POST",
      url: "/api/echo",
      headers: { ...session, "content-type": "application/json" },
      payload: "{oops",
    });
    expect(malformed.statusCode).toBe(400);
    expect(await json(malformed)).toEqual({
      error: "Expected property name or '}' in JSON at position 1 (line 1 column 2)",
    });

    const empty = await app.inject({
      method: "POST",
      url: "/api/echo",
      headers: { ...session, "content-type": "application/json" },
      payload: "",
    });
    expect(empty.statusCode).toBe(200);
    expect(await json(empty)).toEqual({ body: {} });

    const text = await app.inject({
      method: "POST",
      url: "/api/echo",
      headers: { ...session, "content-type": "text/plain" },
      payload: '{"name":"tarefa"}',
    });
    expect(text.statusCode).toBe(200);
    expect(await json(text)).toEqual({});

    await app.close();
  });

  test("query repetida chega como lista e o corpo acima do teto preserva o 500 da linha de base", async () => {
    const app = appWith(
      [route({ method: "POST", path: "/api/echo", handler: ({ query, body }) => ({ query, body }) })],
      { bodyLimit: 64 },
    );

    const repeated = await app.inject({
      method: "POST",
      url: "/api/echo?from=2026-01-01T00:00:00Z&from=2026-01-02T00:00:00Z",
      headers: session,
      payload: {},
    });
    expect(await json(repeated)).toMatchObject({ query: { from: ["2026-01-01T00:00:00Z", "2026-01-02T00:00:00Z"] } });

    const tooLarge = await app.inject({
      method: "POST",
      url: "/api/echo",
      headers: { ...session, "content-type": "application/json" },
      payload: JSON.stringify({ body: "a".repeat(256) }),
    });
    expect(tooLarge.statusCode).toBe(500);
    expect(await json(tooLarge)).toEqual({ error: "request entity too large" });

    await app.close();
  });
});

describe("erro nao previsto", () => {
  test("responde um texto generico e guarda o detalhe so no log; o erro intencional mantem a mensagem", async () => {
    const logged: string[] = [];
    const app = createFastifyInstance();
    const fail = (path: string, error: Error) =>
      route({ method: "GET", path, handler: () => Promise.reject(error) });
    registerApiRoutes(
      app,
      [
        fail("/api/unexpected", new Error("SQLITE_ERROR: no such column: secret_column")),
        fail("/api/intended", new HttpError(500, "O arquivo nao pode ser gravado")),
        fail("/api/unavailable", new LlmUnavailableError("O modelo nao respondeu")),
      ],
      { idempotencyStore: new InMemoryIdempotencyStore(), logger: { warn() {}, error: (message: string) => void logged.push(message) } },
    );

    const get = async (url: string) => json(await app.inject({ method: "GET", url, headers: session }));

    expect(await get("/api/unexpected")).toEqual({ error: "Algo deu errado no servidor. Tente de novo." });
    expect(logged).toEqual(["SQLITE_ERROR: no such column: secret_column"]);
    expect(await get("/api/intended")).toEqual({ error: "O arquivo nao pode ser gravado" });
    expect(await get("/api/unavailable")).toEqual({ error: "O modelo nao respondeu" });
    await app.close();
  });
});

describe("o teto do corpo por rota", () => {
  const echo = ({ body }: { body: unknown }) => ({ size: (body as { text: string }).text.length });
  const post = (app: FastifyInstance, url: string, size: number) =>
    app.inject({ method: "POST", url, headers: session, payload: { text: "a".repeat(size) } });

  test("o corpo grande so entra na rota que declara um teto maior", async () => {
    // O teto do campo e outro (`input-limits.test.ts`): aqui ele fica largo, para medir o do corpo.
    const inputLimits = { text: { text: 2 * 1024 * 1024 } };
    const app = appWith([
      route({ method: "POST", path: "/api/small", inputLimits, handler: echo }),
      route({ method: "POST", path: "/api/large", bodyLimit: 1024 * 1024, inputLimits, handler: echo }),
    ]);

    const fits = await post(app, "/api/small", 200 * 1024);
    expect(await json(fits)).toEqual({ size: 200 * 1024 });

    const refused = await post(app, "/api/small", 300 * 1024);
    expect(refused.statusCode).toBe(500);
    expect(await json(refused)).toEqual({ error: "request entity too large" });

    const accepted = await post(app, "/api/large", 900 * 1024);
    expect(await json(accepted)).toEqual({ size: 900 * 1024 });

    const beyond = await post(app, "/api/large", 1100 * 1024);
    expect(await json(beyond)).toEqual({ error: "request entity too large" });
    await app.close();
  });

  test("so as rotas que precisam declaram um teto proprio, e nenhuma passa do da entrega da transcricao", () => {
    const declared = DECLARED_API_OPERATIONS.flatMap((operation) =>
      operation.bodyLimit === undefined ? [] : [[`${operation.method} ${operation.path}`, operation.bodyLimit]],
    );

    expect(Object.fromEntries(declared)).toEqual({
      "POST /api/tasks/daily-reading": 1024 * 1024,
      "POST /api/tasks/daily-reading/whatsapp-summary": 1024 * 1024,
      "POST /api/transcription-worker/deliver": 4 * 1024 * 1024,
      "PUT /api/deploy-report/runs/:runId/steps/:stepId/log": 512 * 1024,
      "PUT /api/requests/local/:sessionId": 512 * 1024,
      "POST /api/ai/machines/:machineId/turns": 512 * 1024,
      "PUT /api/ai/machines/:machineId": 64 * 1024,
      "PUT /api/local-models/:machineId": 64 * 1024,
      "PUT /api/local-models/:machineId/sessions/:sessionId": 512 * 1024,
    });
  });

  test("o pedido que nao chega inteiro a tempo e cortado", async () => {
    const app = createFastifyInstance();
    await app.ready();

    expect(app.server.requestTimeout).toBe(60_000);
    await app.close();
  });
});

describe("idempotencia declarada", () => {
  function setup() {
    const store = new InMemoryIdempotencyStore();
    let calls = 0;
    const app = appWith(
      [
        route({
          method: "POST",
          path: "/api/things",
          status: 201,
          idempotent: true,
          handler: async () => ({ id: `thing-${++calls}` }),
        }),
      ],
      { store },
    );
    return { app, store, calls: () => calls };
  }

  test("a primeira execucao cria, o replay devolve a mesma resposta com Idempotent-Replayed e não executa de novo", async () => {
    const { app, calls } = setup();
    const headers = { ...session, "idempotency-key": "criar-thing" };

    const first = await app.inject({ method: "POST", url: "/api/things", headers, payload: { name: "x" } });
    expect(first.statusCode).toBe(201);
    expect(first.headers["idempotent-replayed"]).toBeUndefined();
    expect(await json(first)).toEqual({ id: "thing-1" });

    const replay = await app.inject({ method: "POST", url: "/api/things", headers, payload: { name: "x" } });
    expect(replay.statusCode).toBe(201);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(await json(replay)).toEqual({ id: "thing-1" });
    expect(calls()).toBe(1);

    await app.close();
  });

  test("uma edicao sem corpo (204) tambem repete: o replay responde 204 sem executar de novo, mesmo com a chave guardada como o SQLite a guarda", async () => {
    // O `SqliteIdempotencyStore` guarda a resposta em JSON e trata `NULL` como "em andamento": uma resposta `undefined` nao pode ir como esta.
    class NullIsInProgressStore extends InMemoryIdempotencyStore {
      override async complete(input: Parameters<IdempotencyStore["complete"]>[0]): Promise<void> {
        await super.complete(input);
        const entry = this.entries.get(`${input.userId}|${input.scope}|${input.key}`);
        if (entry && (input.response === undefined || input.response === null)) entry.done = false;
      }
    }
    let calls = 0;
    const app = appWith(
      [route({ method: "PATCH", path: "/api/things/:thingId", status: 204, idempotent: true, handler: () => void ++calls })],
      { store: new NullIsInProgressStore() },
    );
    const headers = { ...session, "idempotency-key": "editar" };
    const edit = (payload: object) => app.inject({ method: "PATCH", url: "/api/things/a", headers, payload });

    const first = await edit({ expectedRevision: 1, name: "x" });
    const replay = await edit({ expectedRevision: 1, name: "x" });

    expect([first.statusCode, replay.statusCode]).toEqual([204, 204]);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body).toBe("");
    expect(calls).toBe(1);
    // Outro corpo na mesma chave continua recusado.
    expect((await edit({ expectedRevision: 1, name: "y" })).statusCode).toBe(422);

    await app.close();
  });

  test("a mesma chave em outro alvo do mesmo caminho e 422, nao a resposta do primeiro", async () => {
    let calls = 0;
    const app = appWith(
      [route({ method: "POST", path: "/api/things/:thingId/runs", status: 202, idempotent: true, handler: () => ({ run: ++calls }) })],
      { store: new InMemoryIdempotencyStore() },
    );
    const headers = { ...session, "idempotency-key": "rodar" };
    const run = (thingId: string) => app.inject({ method: "POST", url: `/api/things/${thingId}/runs`, headers });

    expect(await json(await run("a"))).toEqual({ run: 1 });
    expect((await run("b")).statusCode).toBe(422);
    expect(await json(await run("a"))).toEqual({ run: 1 });
    expect(calls).toBe(1);

    await app.close();
  });

  test("mesma chave com outro corpo e 422, chave invalida e 400 e execucao em andamento e 409", async () => {
    const { app, store } = setup();
    const headers = { ...session, "idempotency-key": "criar-thing" };
    await app.inject({ method: "POST", url: "/api/things", headers, payload: { name: "x" } });

    const mismatch = await app.inject({ method: "POST", url: "/api/things", headers, payload: { name: "y" } });
    expect(mismatch.statusCode).toBe(422);
    expect(await json(mismatch)).toEqual({ error: "Idempotency-Key was already used with a different request" });

    const invalid = await app.inject({
      method: "POST",
      url: "/api/things",
      headers: { ...session, "idempotency-key": "chave com espaço" },
      payload: { name: "x" },
    });
    expect(invalid.statusCode).toBe(400);
    expect(await json(invalid)).toEqual({ error: "Invalid Idempotency-Key" });

    const scope = "/api/things";
    const key = "em-andamento";
    const body = { name: "x" };
    await store.claim({
      userId: "user-1",
      scope,
      key,
      requestHash: idempotencyRequestHash(body),
    });
    const inProgress = await app.inject({
      method: "POST",
      url: "/api/things",
      headers: { ...session, "idempotency-key": key },
      payload: body,
    });
    expect(inProgress.statusCode).toBe(409);
    expect(await json(inProgress)).toEqual({ error: "A request with this Idempotency-Key is in progress" });

    await app.close();
  });

  test("quando o handler falha a chave e liberada e pode ser usada de novo", async () => {
    const store = new InMemoryIdempotencyStore();
    let calls = 0;
    const app = appWith(
      [
        route({
          method: "POST",
          path: "/api/things",
          status: 201,
          idempotent: true,
          handler: () => {
            calls += 1;
            if (calls === 1) throw new TaskNotFoundError("Project not found");
            return { id: "thing-1" };
          },
        }),
      ],
      { store },
    );
    const headers = { ...session, "idempotency-key": "tentar-de-novo" };

    const failed = await app.inject({ method: "POST", url: "/api/things", headers, payload: { name: "x" } });
    expect(failed.statusCode).toBe(404);

    const retried = await app.inject({ method: "POST", url: "/api/things", headers, payload: { name: "x" } });
    expect(retried.statusCode).toBe(201);
    expect(await json(retried)).toEqual({ id: "thing-1" });
    expect(calls).toBe(2);

    await app.close();
  });
});

describe("quem administra (#461)", () => {
  const admin = asAdmin("user-1");
  const ping = route({ method: "GET", path: "/api/ping", handler: () => ({ ok: true }) });

  function withAdminHook(onAdmin: (userId: string) => Promise<void>) {
    const app = createFastifyInstance();
    registerApiRoutes(app, [ping], { idempotencyStore: new InMemoryIdempotencyStore(), logger: silentLogger, onAdmin });
    return app;
  }

  test("a requisicao de quem tem o papel avisa o gancho antes da rota; a de quem nao tem, nao", async () => {
    const seen: string[] = [];
    const app = withAdminHook(async (userId) => void seen.push(userId));

    expect((await app.inject({ method: "GET", url: "/api/ping", headers: admin })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/ping", headers: session })).statusCode).toBe(200);

    expect(seen).toEqual(["user-1"]);
    await app.close();
  });

  test("uma falha do gancho nao derruba a requisicao", async () => {
    const app = withAdminHook(async () => {
      throw new Error("banco fora");
    });

    const response = await app.inject({ method: "GET", url: "/api/ping", headers: admin });

    expect(response.statusCode).toBe(200);
    expect(await json(response)).toEqual({ ok: true });
    await app.close();
  });
});

describe("o cache e o tipo das respostas", () => {
  const headersOf = (response: Awaited<ReturnType<FastifyInstance["inject"]>>) => [
    response.statusCode,
    response.headers["cache-control"],
    response.headers["x-content-type-options"],
  ];

  test("por padrao nada se guarda e o tipo nao se adivinha: no sucesso, no erro e na recusa", async () => {
    const app = appWith([
      route({ method: "GET", path: "/api/things", handler: () => [] }),
      route({ method: "DELETE", path: "/api/things", status: 204, handler: () => undefined }),
      route({ method: "GET", path: "/api/boom", handler: () => { throw new Error("boom"); } }),
    ]);
    const get = (url: string, headers: Record<string, string> = session) => app.inject({ method: "GET", url, headers });

    expect(headersOf(await get("/api/things"))).toEqual([200, "no-store", "nosniff"]);
    expect(headersOf(await app.inject({ method: "DELETE", url: "/api/things", headers: session }))).toEqual([204, "no-store", "nosniff"]);
    expect(headersOf(await get("/api/things", {}))).toEqual([401, "no-store", "nosniff"]);
    expect(headersOf(await get("/api/nao-existe"))).toEqual([404, "no-store", "nosniff"]);
    expect(headersOf(await get("/api/boom"))).toEqual([500, "no-store", "nosniff"]);
    await app.close();
  });

  test("o caminho que nao se decodifica tambem sai assim, sem devolver o que chegou", async () => {
    const app = appWith([route({ method: "GET", path: "/api/things", handler: () => [] })]);

    const response = await app.inject({ method: "GET", url: "/%E0%A4%A", headers: session });

    expect(headersOf(response)).toEqual([400, "no-store", "nosniff"]);
    expect(response.json()).toEqual({ error: "Bad Request" });
    await app.close();
  });

  test("a leitura com ETag mantem a regra dela, no 200 e no 304", async () => {
    const app = appWith([route({ method: "GET", path: "/api/things", handler: () => ["a"], entityTag: () => "versao" })]);

    expect(headersOf(await app.inject({ method: "GET", url: "/api/things", headers: session }))).toEqual([200, "private, no-cache", "nosniff"]);
    expect(headersOf(await app.inject({ method: "GET", url: "/api/things", headers: { ...session, "if-none-match": '"versao"' } }))).toEqual([
      304,
      "private, no-cache",
      "nosniff",
    ]);
    await app.close();
  });
});
