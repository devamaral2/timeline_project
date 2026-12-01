import { expect, test, vi } from "vitest";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import type { SaveWhatsAppSummaryUseCase } from "./save-whatsapp-summary.usecase";
import { saveWhatsAppSummaryRoute } from "./save-whatsapp-summary.route";

const KEY = "gateway-key-with-at-least-32-characters";
const session = { "x-auth-gateway-key": KEY, "x-auth-user-id": "owner-1" };

const summary = {
  title: "Conversas de hoje",
  markdown: "## Pedem resposta\n\n### Família\nDe: Mãe · 09:12\nConfirmar o almoço.",
};

function setup(result = { taskId: "t1", artifactId: "a1", taskCreated: true, artifactCreated: true }) {
  const execute = vi.fn(async () => result);
  const app = createFastifyInstance();
  registerApiRoutes(app, [saveWhatsAppSummaryRoute({ execute } as unknown as SaveWhatsAppSummaryUseCase)], {
    authInternalServiceKey: KEY,
    idempotencyStore: new InMemoryIdempotencyStore(),
    logger: { warn() {}, error() {} },
  });
  return { app, execute };
}

async function post(app: ReturnType<typeof setup>["app"], body: unknown, headers: Record<string, string> = {}) {
  const response = await app.inject({
    method: "POST",
    url: "/api/tasks/daily-reading/whatsapp-summary",
    headers: { ...session, "content-type": "application/json", ...headers },
    payload: typeof body === "string" ? body : JSON.stringify(body),
  });
  return { status: response.statusCode, body: response.body ? JSON.parse(response.body) : undefined };
}

test("POST /api/tasks/daily-reading/whatsapp-summary entrega o resumo e a identidade ao caso de uso", async () => {
  const { app, execute } = setup();

  const response = await post(app, summary);

  expect(response.status).toBe(200);
  expect(response.body).toEqual({ taskId: "t1", artifactId: "a1", taskCreated: true, artifactCreated: true });
  expect(execute).toHaveBeenCalledWith(summary, { userId: "owner-1" }, undefined);
  await app.close();
});

test("os cabeçalhos do modelo viram o modelo que escreveu o resumo", async () => {
  const { app, execute } = setup();

  await post(app, summary, { "x-braid-model-provider": "openai", "x-braid-model": "gpt-6.2-sol" });

  expect(execute).toHaveBeenCalledWith(summary, { userId: "owner-1" }, { provider: "openai", model: "gpt-6.2-sol" });
  await app.close();
});

test.each([
  ["sem título", { markdown: "## Grupo\ntexto" }],
  ["sem markdown", { title: "Conversas de hoje", markdown: "   " }],
  ["campo desconhecido", { ...summary, extra: true }],
])("recusa o corpo %s com 400 sem chamar o caso de uso", async (_case, body) => {
  const { app, execute } = setup();

  const response = await post(app, body);

  expect(response.status).toBe(400);
  expect(typeof (response.body as { error: string }).error).toBe("string");
  expect(execute).not.toHaveBeenCalled();
  await app.close();
});
