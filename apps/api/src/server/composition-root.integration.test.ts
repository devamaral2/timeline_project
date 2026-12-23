import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { documentedOperations } from "../common/openapi-operations";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { createApiRuntime, type ApiRuntime } from "./composition-root";
import { declaredOperationKey } from "./declared-operations";

/**
 * O runtime como o `main.ts` o monta: as rotas na ordem certa, startup e shutdown explicitos. A API nao roda fila nem
 * trabalho de IA (o apps/worker o faz): subir e fechar so mexe nos arquivos de skills, no servidor e no banco.
 */

const GATEWAY_KEY = "worker-gateway-key-with-32-characters!!";
let ctx: SqliteTestContext;

function newRuntime(): Promise<ApiRuntime> {
  return createApiRuntime({
    databasePath: ctx.path,
    authInternalServiceKey: GATEWAY_KEY,
    logger: { warn() {}, error() {} },
  });
}

beforeAll(async () => {
  ctx = await createSqliteTestContext();
}, 120_000);

afterAll(async () => {
  await ctx?.stop();
});

describe("composition root", () => {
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
