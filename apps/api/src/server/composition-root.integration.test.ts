import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { Logger } from "@repo/runtime";
import { documentedOperations } from "../common/openapi-operations";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { as, testAuthKeys, withBadges } from "../testing/auth-badges";
import { createApiRuntime, type ApiRuntime } from "./composition-root";
import { declaredOperationKey } from "./declared-operations";

/**
 * O runtime como o `main.ts` o monta: as rotas na ordem certa, startup e shutdown explicitos. A API nao roda fila nem
 * trabalho de IA (o apps/worker o faz): subir e fechar so mexe nos arquivos de skills, no servidor e no banco.
 */

let ctx: SqliteTestContext;

async function newRuntime(): Promise<ApiRuntime> {
  const runtime = await createApiRuntime({
    authKeys: testAuthKeys,
    databasePath: ctx.path,
    logger: { warn() {}, error() {} },
  });
  // A API de verdade registra as rotas; o `as(...)` do teste vira cracha assinado no `inject` da instancia.
  withBadges(runtime.fastify);
  return runtime;
}

beforeAll(async () => {
  ctx = await createSqliteTestContext();
}, 120_000);

afterAll(async () => {
  await ctx?.stop();
});

describe("composition root", () => {
  test("o log do processo sai sem os segredos de formato conhecido", async () => {
    const runtime = await newRuntime();
    // Inventado; o prefixo vai montado para nao parecer uma chave de verdade a quem varre o repositorio.
    const token = ["gh", "p_", "Q7mZ2vK9pL4xT8wR3nB6yH1cJ5dS0aG2eUfV"].join("");
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      new Logger("Teste").warn(`falhou com ${token}`, new Error(token));
      expect(JSON.stringify(log.mock.calls)).not.toContain(token.slice(4));
      expect(log.mock.calls[0]?.[0]).toBe("[Teste] falhou com [REDACTED:api_key]");
    } finally {
      log.mockRestore();
      await runtime.close();
    }
  });

  test("serve as operacoes dos pedidos, com as estaticas antes das parametrizadas", async () => {
    const runtime = await newRuntime();
    try {
      const keys = runtime.routes.map(declaredOperationKey);
      for (const key of [
        "POST /api/requests",
        "POST /api/requests/edit",
        "POST /api/requests/model",
        "GET /api/requests/model/options",
        "POST /api/requests/voice",
        "GET /api/requests",
        "GET /api/requests/{requestId}",
        "POST /api/requests/{requestId}/cancel",
        "POST /api/tasks",
        "POST /api/tasks/daily-reading",
        "POST /api/tasks/transcription-requests",
        "POST /api/transcription-worker/next",
        "POST /api/transcription-worker/lease",
        "POST /api/transcription-worker/deliver",
        "GET /api/projects",
        "GET /api/projects/mark-catalog",
      ]) {
        expect(keys, key).toContain(key);
      }
      // A leitura condicional e declarada na rota (`entityTag`) e no documento (`conditional`): as mesmas operacoes.
      expect(runtime.routes.filter((route) => "entityTag" in route && route.entityTag).map(declaredOperationKey).sort()).toEqual(
        Object.entries(documentedOperations).filter(([, doc]) => doc.conditional).map(([key]) => key).sort(),
      );
      expect(keys.indexOf("GET /api/projects/mark-catalog")).toBeLessThan(keys.indexOf("GET /api/projects/{projectId}"));
      expect(keys.indexOf("GET /api/requests/model/options")).toBeLessThan(keys.indexOf("GET /api/requests/{requestId}"));
      expect(keys.indexOf("POST /api/tasks/daily-reading")).toBeLessThan(keys.indexOf("GET /api/tasks/{taskId}"));
      expect(keys.indexOf("POST /api/tasks/transcription-requests")).toBeLessThan(
        keys.indexOf("GET /api/tasks/{taskId}"),
      );

      await runtime.start();
    } finally {
      await runtime.close();
    }
  });

  test("em producao a API nao serve a propria documentacao, nem a quem traz o cracha: 404", async () => {
    const before = process.env.NODE_ENV;
    const answers: Record<string, number[]> = {};
    try {
      for (const nodeEnv of ["development", "production"]) {
        process.env.NODE_ENV = nodeEnv;
        const runtime = await newRuntime();
        try {
          answers[nodeEnv] = await Promise.all(
            ["/docs", "/openapi.json"].map(async (url) => (await runtime.fastify.inject({ method: "GET", url, headers: as("ana") })).statusCode),
          );
        } finally {
          await runtime.close();
        }
      }
    } finally {
      process.env.NODE_ENV = before;
    }

    expect(answers).toEqual({ development: [200, 200], production: [404, 404] });
  });

  test("a API nao tem fila: nao expoe worker de jobs nem registro de handlers", async () => {
    const runtime = await newRuntime();
    try {
      expect(Object.keys(runtime)).not.toContain("jobs");
      expect(Object.keys(runtime)).not.toContain("requestOperations");
    } finally {
      await runtime.close();
    }
  });

  test("o shutdown e idempotente", async () => {
    const runtime = await newRuntime();
    await runtime.start();

    await runtime.close();
    await runtime.close();
  });
});
