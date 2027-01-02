import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openAgentsDatabase } from "@repo/agents/store";
import { ACCESS_KEY_ROUTES, accessKeyAllows, RUN_DELETE_ROUTES } from "@repo/contracts/access-key";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApiTestApp, type ApiTestApp } from "../testing/create-api-test-app";
import { DECLARED_API_OPERATIONS } from "./declared-operations";
import { as } from "../testing/auth-badges";

/**
 * O alcance da chave de acesso (ADR 0060) sobre as rotas de verdade: a API e percorrida inteira, e so a lista fechada abre.
 * Uma rota nova nasce fora da lista e cai aqui com 403.
 */


const listed = new Set(ACCESS_KEY_ROUTES.map((route) => `${route.method} ${route.path}`));
const concrete = (path: string) => path.replace(/:\w+/g, "x1");

let ctx: SqliteTestContext;
let app: ApiTestApp;
let dir: string;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  dir = mkdtempSync(join(tmpdir(), "access-key-routes-"));
  const agentsDatabasePath = join(dir, "agents.sqlite");
  // O `agents.db` migrado antes, como o supervisor faz: sem ele as rotas de tarefa agendada nao atendem.
  openAgentsDatabase(agentsDatabasePath).close();
  app = await createApiTestApp({ API_DATABASE_PATH: ctx.path }, { agentsDatabasePath });
}, 120_000);

afterAll(async () => {
  await app?.close();
  await ctx?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const call = (method: string, path: string, headers: Record<string, string> = {}) =>
  fetch(`${app.url}${path}`, {
    method,
    headers: {
      ...as("pessoa-1"),
      ...(method === "GET" ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    ...(method === "GET" || method === "DELETE" ? {} : { body: "{}" }),
  });

describe("o alcance da chave de acesso", () => {
  it("toda rota da lista existe na API", () => {
    const declared = new Set(DECLARED_API_OPERATIONS.map((operation) => `${operation.method} ${operation.path}`));
    expect([...listed].filter((route) => !declared.has(route))).toEqual([]);
  });

  it("o casamento do auth, por caminho, abre exatamente as rotas da lista entre as declaradas", () => {
    for (const operation of DECLARED_API_OPERATIONS) {
      expect(accessKeyAllows(operation.method, concrete(operation.path)), `${operation.method} ${operation.path}`).toBe(
        listed.has(`${operation.method} ${operation.path}`),
      );
    }
  });

  it.each(DECLARED_API_OPERATIONS.map((operation) => [operation.method, operation.path] as const))(
    "%s %s",
    async (method, path) => {
      const response = await call(method, concrete(path), as("pessoa-1", { credential: "access-key" }));
      await response.body?.cancel();

      // Fora da lista, 403; na lista, qualquer outra resposta.
      expect(response.status === 403, `status ${response.status}`).toBe(!listed.has(`${method} ${path}`));
    },
  );

  it.each(DECLARED_API_OPERATIONS.filter(({ method }) => method === "DELETE").map(({ path }) => path))("o token por execucao so apaga o que a lista dele diz: %s", async (path) => {
    const response = await call("DELETE", concrete(path), as("pessoa-1", { credential: "run-token", runId: "run-1" }));
    await response.body?.cancel();

    expect(response.status === 403, `status ${response.status}`).toBe(!RUN_DELETE_ROUTES.some((route) => route.path === path));
  });

  it("um tipo de credencial que a API nao conhece nunca vira sessao", async () => {
    expect((await call("GET", "/api/tasks", as("pessoa-1", { credential: "outra" as never }))).status).toBe(403);
    expect((await call("GET", "/api/tasks", as("pessoa-1"))).status).toBe(200);
    expect((await call("POST", "/api/transcription-worker/next", as("pessoa-1", { credential: "access-key", permission: "transcription:work" }))).status).toBe(403);
  });
});
