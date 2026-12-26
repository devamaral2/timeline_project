import { LOCAL_CHAT_LIMITS, DAILY_READING_MARKDOWN_MAX } from "@repo/contracts/schemas";
import type { FastifyInstance } from "fastify";
import { describe, expect, test } from "vitest";
import type { ApiRoute, ApiRouteOperation } from "../http/api-route";
import { FOOD_TEXT_CHARS, MAX_LIST_ITEMS, MAX_TEXT_CHARS } from "../http/input-limits";
import { InMemoryIdempotencyStore } from "../http/idempotency/testing/in-memory-idempotency-store";
import { as, registerApiRoutes } from "../testing/auth-badges";
import { DECLARED_API_OPERATIONS } from "./declared-operations";
import { createFastifyInstance } from "./route-registrar";

/**
 * O teto de cada campo que chega a API, conferido no registrador, por onde passa toda rota (#546). Os tetos proprios de uma
 * rota sao os da operacao declarada, e aqui ela e montada com um handler de mentira.
 */
const session = as("user-1");

function appFor(operation: Partial<ApiRouteOperation> = {}): FastifyInstance {
  // O teto do corpo e o de verdade: o da operacao ou o padrao da API.
  const app = createFastifyInstance();
  const route: ApiRoute = { authentication: "gateway-session", status: 200, method: "POST", path: "/api/things", ...operation, handler: () => ({ ok: true }) };
  registerApiRoutes(app, [route], { idempotencyStore: new InMemoryIdempotencyStore(), logger: { warn() {}, error() {} } });
  return app;
}

async function send(app: FastifyInstance, payload: unknown, url = "/api/things") {
  const response = await app.inject({ method: "POST", url, headers: session, payload: payload as object });
  return { status: response.statusCode, body: response.json() as { error?: string } };
}

const text = (size: number) => "a".repeat(size);
const list = (size: number) => Array.from({ length: size }, () => "a");

describe("o teto dos campos", () => {
  test("todo texto e toda lista tem um teto, em qualquer profundidade", async () => {
    const app = appFor();

    expect((await send(app, { note: text(MAX_TEXT_CHARS), things: list(MAX_LIST_ITEMS) })).status).toBe(200);
    expect(await send(app, { a: { b: [{ note: text(MAX_TEXT_CHARS + 1) }] } })).toEqual({
      status: 400,
      body: { error: `O campo "note" passou do máximo de ${MAX_TEXT_CHARS} caracteres.` },
    });
    expect(await send(app, { a: { things: list(MAX_LIST_ITEMS + 1) } })).toEqual({
      status: 400,
      body: { error: `O campo "things" passou do máximo de ${MAX_LIST_ITEMS} itens.` },
    });
    await app.close();
  });

  test("nome e etiquetas tem teto menor, e cada item de uma lista vale como o campo dela", async () => {
    const app = appFor();

    expect((await send(app, { name: text(1_000), tags: list(200) })).status).toBe(200);
    expect((await send(app, { name: text(1_001) })).status).toBe(400);
    expect((await send(app, { tags: [text(201)] })).status).toBe(400);
    expect((await send(app, { tags: list(201) })).status).toBe(400);
    await app.close();
  });

  test("a query tambem tem teto", async () => {
    const app = appFor();

    expect((await send(app, {}, `/api/things?q=${text(2_048)}`)).status).toBe(200);
    expect(await send(app, {}, `/api/things?q=${text(2_049)}`)).toEqual({
      status: 400,
      body: { error: 'O campo "q" passou do máximo de 2048 caracteres.' },
    });
    await app.close();
  });

  test("o corpo aninhado demais e recusado antes de estourar a pilha", async () => {
    const app = appFor();
    let nested: unknown = "fim";
    for (let level = 0; level < 40; level += 1) nested = [nested];

    expect(await send(app, { nested })).toEqual({ status: 400, body: { error: "O corpo tem níveis demais." } });
    await app.close();
  });

  const longFood = text(FOOD_TEXT_CHARS);
  const document = text(250_000);
  test.each([
    ["POST /api/tasks/daily-reading", { markdown: text(DAILY_READING_MARKDOWN_MAX) }],
    ["POST /api/tasks/daily-reading/whatsapp-summary", { markdown: text(DAILY_READING_MARKDOWN_MAX) }],
    ["PUT /api/requests/local/:sessionId", { turns: [{ message: text(LOCAL_CHAT_LIMITS.messageChars), answer: text(LOCAL_CHAT_LIMITS.answerChars) }] }],
    ["POST /api/agent/changes", { notes: [{ content: text(100_000) }], tasks: [{ description: text(100_000) }] }],
    ["POST /api/agent/changes", { tasks: [{ foods: longFood }] }],
    ["POST /api/tasks", { artifacts: [{ data: { body: document } }] }],
    ["PATCH /api/tasks/:taskId", { artifacts: [{ data: { body: document } }] }],
    ["POST /api/tasks", { description: text(100_000), artifacts: [{ data: { inputText: longFood } }] }],
    ["POST /api/artifacts", { data: { body: document } }],
    ["POST /api/artifacts", { data: { inputText: longFood } }],
    ["PATCH /api/artifacts/:artifactId", { data: { body: document } }],
    ["PATCH /api/artifacts/:artifactId", { data: { description: longFood } }],
    ["POST /api/recurrences", { template: { description: text(100_000), artifacts: [{ data: { inputText: longFood } }] } }],
    ["PATCH /api/recurrences/:recurrenceId", { template: { artifacts: [{ data: { body: document } }] } }],
    ["POST /api/transcription-worker/deliver", { result: { segments: Array.from({ length: 20_000 }, () => ({ text: "fala" })) } }],
    ["POST /api/transcription-worker/deliver", { result: { segments: [{ text: text(2 * 1024 * 1024) }] } }],
    ["PUT /api/deploy-report/runs/:runId/steps/:stepId/log", { text: text(64 * 1024) }],
  ])("o maior uso de %s passa", async (key, body) => {
    const operation = DECLARED_API_OPERATIONS.find((entry) => `${entry.method} ${entry.path}` === key);
    expect(operation).toBeDefined();
    const app = appFor({ inputLimits: operation?.inputLimits, bodyLimit: operation?.bodyLimit });

    expect((await send(app, body)).status).toBe(200);
    await app.close();
  });

  test.each([
    ["POST /api/agent/changes", { tasks: [{ foods: text(FOOD_TEXT_CHARS + 1) }] }],
    ["POST /api/tasks", { artifacts: [{ data: { inputText: text(FOOD_TEXT_CHARS + 1) } }] }],
    ["POST /api/artifacts", { data: { inputText: text(FOOD_TEXT_CHARS + 1) } }],
    ["POST /api/recurrences", { template: { artifacts: [{ data: { inputText: text(FOOD_TEXT_CHARS + 1) } }] } }],
  ])("o texto de alimento acima do teto em %s e recusado", async (key, body) => {
    const operation = DECLARED_API_OPERATIONS.find((entry) => `${entry.method} ${entry.path}` === key);
    const app = appFor({ inputLimits: operation?.inputLimits, bodyLimit: operation?.bodyLimit });

    expect((await send(app, body)).status).toBe(400);
    await app.close();
  });
});
