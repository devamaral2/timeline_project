import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openAgentsDatabase } from "@repo/agents/store";
import { ACCESS_KEY_ROUTES, accessKeyAllows, CREDENTIAL_HEADER } from "@repo/contracts/access-key";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createApiTestApp, type ApiTestApp } from "../testing/create-api-test-app";
import { DECLARED_API_OPERATIONS } from "./declared-operations";

/**
 * O alcance da chave de acesso (ADR 0060) sobre as rotas de verdade: a API e percorrida inteira, e so a lista fechada abre.
 * Uma rota nova nasce fora da lista e cai aqui com 403.
 */

const GATEWAY_KEY = "access-key-gateway-key-with-32-characters";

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
  app = await createApiTestApp({ API_DATABASE_PATH: ctx.path, AUTH_INTERNAL_SERVICE_KEY: GATEWAY_KEY }, { agentsDatabasePath });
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
      "x-auth-gateway-key": GATEWAY_KEY,
      "x-auth-user-id": "pessoa-1",
      ...(method === "GET" ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    ...(method === "GET" || method === "DELETE" ? {} : { body: "{}" }),
  });

describe("o alcance da chave de acesso", () => {
  test("toda rota da lista existe na API", () => {
    const declared = new Set(DECLARED_API_OPERATIONS.map((operation) => `${operation.method} ${operation.path}`));
    expect([...listed].filter((route) => !declared.has(route))).toEqual([]);
  });

  test("o casamento do auth, por caminho, abre exatamente as rotas da lista entre as declaradas", () => {
    for (const operation of DECLARED_API_OPERATIONS) {
      expect(accessKeyAllows(operation.method, concrete(operation.path)), `${operation.method} ${operation.path}`).toBe(
        listed.has(`${operation.method} ${operation.path}`),
      );
    }
  });

  test.each(DECLARED_API_OPERATIONS.map((operation) => [operation.method, operation.path] as const))(
    "%s %s",
    async (method, path) => {
      const response = await call(method, concrete(path), { [CREDENTIAL_HEADER]: "access-key" });
      await response.body?.cancel();

      // Fora da lista, 403; na lista, qualquer outra resposta.
      expect(response.status === 403, `status ${response.status}`).toBe(!listed.has(`${method} ${path}`));
    },
  );

  test("um tipo de credencial que a API nao conhece nunca vira sessao", async () => {
    expect((await call("GET", "/api/tasks", { [CREDENTIAL_HEADER]: "outra" })).status).toBe(403);
    expect((await call("GET", "/api/tasks", { [CREDENTIAL_HEADER]: "session" })).status).toBe(200);
    expect((await call("POST", "/api/transcription-worker/next", { [CREDENTIAL_HEADER]: "access-key", "x-auth-permissions": "transcription:work" })).status).toBe(403);
  });
});
