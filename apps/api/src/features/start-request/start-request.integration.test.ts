import { requestSchema } from "@repo/contracts/schemas";
import { sanitizeEntries } from "@repo/sanitizer";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { toAgentRunDto } from "../../api-core/agent-runs/agent-run.dto";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { ChatCreationKit, asUser } from "../../api-core/requests/testing/chat-creation-kit";
import { createFastifyInstance } from "../../server/route-registrar";
import { registerApiRoutes } from "../../testing/auth-badges";
import { startRequestRoute } from "./start-request.route";

const CATALOG = [
  { id: "anthropic", name: "Anthropic", models: [{ id: "claude-haiku-5-5", name: "Haiku" }] },
  { id: "openai", name: "OpenAI", models: [{ id: "gpt-6.2-sol", name: "Sol" }] },
];
const route = () => startRequestRoute(kit.starts, async () => CATALOG, kit.offer);

/** `POST /api/requests` sobre o agents.db: as mesmas regras de entrada de antes da #352, o turno no lugar do pedido antigo. */
let kit: ChatCreationKit;
const body = { userId: "owner-1", text: "o que tenho amanhã?", context: { screen: "agenda" } };

function setup() {
  const app = createFastifyInstance();
  registerApiRoutes(app, [route()], { idempotencyStore: new InMemoryIdempotencyStore() });
  return app;
}

async function post(app: ReturnType<typeof setup>, payload: unknown, user = "owner-1") {
  const response = await app.inject({ method: "POST", url: "/api/requests", headers: asUser(user), payload: payload as string });
  return { status: response.statusCode, body: response.body ? JSON.parse(response.body) : undefined };
}

beforeEach(() => {
  kit = new ChatCreationKit();
});
afterEach(() => {
  vi.unstubAllEnvs();
  kit.close();
});

test("a operacao e a de sempre: o documento da API nao muda", () => {
  const { method, path, status, authentication } = route();
  expect({ method, path, status, authentication }).toEqual({ method: "POST", path: "/api/requests", status: 202, authentication: "gateway-session" });
});

test("responde 202 com o id da conversa, sem modelo nao confere chave de provedor, e o turno espera o worker", async () => {
  const app = setup();

  const response = await post(app, { ...body, clientMessageId: "m1" });

  expect(response.status).toBe(202);
  const conversation = await kit.store.conversations.get(response.body.requestId, "owner-1");
  expect(conversation?.kind).toBe("chat");
  expect(await kit.store.runs.list("owner-1", {})).toMatchObject([{ kind: "chat-turn", status: "queued", conversationId: conversation?.id }]);
  await app.close();
});

test("a segunda mensagem com a sessao responde o mesmo id, e reenviar o clientMessageId nao cria outro turno", async () => {
  const app = setup();
  const first = await post(app, { ...body, clientMessageId: "m1" });

  const second = await post(app, { ...body, text: "e agora?", sessionId: first.body.requestId, clientMessageId: "m2" });
  const retry = await post(app, { ...body, text: "e agora?", sessionId: first.body.requestId, clientMessageId: "m2" });

  expect([second.status, retry.status]).toEqual([202, 202]);
  expect(second.body).toEqual(first.body);
  expect(retry.body).toEqual(first.body);
  expect(await kit.store.runs.list("owner-1", {})).toHaveLength(2);
  await app.close();
});

test("aceita o modelo que o campo do chat mostra e o projectId opcional", async () => {
  const app = setup();
  const model = { provider: "anthropic", model: "claude-haiku-5-5", effort: "medium" };
  const projectId = "01ARZ3NDEKTSV4RRFFQ69G5FAV";

  const response = await post(app, { ...body, model, projectId });

  expect(response.status).toBe(202);
  const [turn] = await kit.store.runs.list("owner-1", {});
  expect(turn).toMatchObject({ projectId });
  expect(turn?.payload).toMatchObject({ route: "steps", model });
  await app.close();
});

test("o campo a mais do contexto some na validacao: o payload do turno e estrito e nao o recebe", async () => {
  const app = setup();

  expect((await post(app, { ...body, context: { screen: "agenda", entityId: "t1", extra: 1 } })).status).toBe(202);
  const [turn] = await kit.store.runs.list("owner-1", {});
  expect(turn?.payload).toEqual({ text: body.text, route: "steps", context: { screen: "agenda", entityId: "t1" } });
  await app.close();
});

test("sem a identidade do gateway e 401 antes de qualquer validacao", async () => {
  const app = setup();
  const response = await app.inject({ method: "POST", url: "/api/requests", payload: { garbage: true } });

  expect(response.statusCode).toBe(401);
  expect(await kit.store.runs.list("owner-1", {})).toEqual([]);
  await app.close();
});

test.each([
  ["de um provedor fora do catalogo", { provider: "azure", model: "gpt-6.2-sol", effort: "low" }],
  ["fora da lista do provedor", { provider: "anthropic", model: "claude-3", effort: "low" }],
  ["sem esforco", { provider: "anthropic", model: "claude-haiku-5-5" }],
])("recusa o modelo %s com 400", async (_label, model) => {
  const app = setup();

  expect((await post(app, { ...body, model })).status).toBe(400);
  expect(await kit.store.conversations.list("owner-1")).toEqual([]);
  await app.close();
});

test("um provedor sem chave e aceito: a falta dela e o erro proprio da execucao", async () => {
  const app = setup();

  expect((await post(app, { ...body, model: { provider: "openai", model: "gpt-6.2-sol", effort: "low" } })).status).toBe(202);
  await app.close();
});

test.each([
  ["texto vazio", { ...body, text: "   " }],
  ["projectId que nao e ulid", { ...body, projectId: "braid" }],
  ["sem texto", { userId: "owner-1" }],
  ["contexto com tela invalida", { ...body, context: { screen: "Agenda!" } }],
])("recusa %s com 400", async (_label, payload) => {
  const app = setup();

  expect((await post(app, payload as never)).status).toBe(400);
  expect(await kit.store.conversations.list("owner-1")).toEqual([]);
  await app.close();
});

test("outro usuario no corpo e 403; sessao de outro usuario e 404; projeto que nao e do usuario e 404", async () => {
  const app = setup();
  const theirs = await post(app, { ...body, userId: "other" }, "other");

  expect((await post(app, { ...body, userId: "other" })).status).toBe(403);
  expect((await post(app, { ...body, sessionId: theirs.body.requestId })).status).toBe(404);
  expect((await post(app, { ...body, projectId: "01ARZ3NDEKTSV4RRFFQ69G5FAW" })).status).toBe(404);
  expect(await kit.store.runs.list("owner-1", {})).toEqual([]);
  await app.close();
});

describe("a pergunta do Roteador", () => {
  const QUESTION = "O que voce quer fazer com a viagem?";
  const OPTIONS = [
    { id: "1", text: "Pesquisar voos", agent: { id: "a1", name: "Pesquisador", icon: "search" } },
    { id: "2", text: "Marcar na agenda" },
  ];

  /** O pedido que o worker acabou numa pergunta: a fala no log e a pergunta com as opcoes nos metadados. */
  async function asked(app: ReturnType<typeof setup>) {
    const first = await post(app, { ...body, text: "veja a viagem", clientMessageId: "m1" });
    const worker = kit.worker();
    const [job] = await worker.jobs.claim(["chat-turn"], 1);
    if (!job) throw new Error("no job");
    const fence = { jobId: job.id, fencingToken: job.fencingToken };
    await worker.runs.setMeta(job.runId, { askUser: { question: QUESTION, options: OPTIONS } }, { userId: "owner-1" });
    await worker.log.append(
      job.runId,
      sanitizeEntries([
        {
          type: "routing.decision",
          payload: {
            destination: "ask", source: "router", label: "perguntar", confidence: 1, answers: {}, latencyMs: 1, model: "roteador-teste",
            question: { text: QUESTION, options: OPTIONS },
          },
        },
        { type: "message", payload: { message: { role: "assistant", content: [{ type: "text", text: QUESTION }] } } },
      ]),
      fence,
    );
    await worker.jobs.complete(fence, { status: "succeeded", result: { text: QUESTION }, awaitingUser: true });
    return { sessionId: first.body.requestId as string, runId: job.runId };
  }

  const read = async (id: string) => {
    const found = await kit.readModel.get("owner-1", id);
    if (!found.found) throw new Error("missing");
    return found.request;
  };
  const turns = () => kit.store.runs.list("owner-1", {});
  const tap = (sessionId: string, answerTo: { runId: string; optionId: string }, extra: Record<string, unknown> = {}) => ({
    ...body, text: "Marcar na agenda", sessionId, clientMessageId: "m2", answerTo, ...extra,
  });

  test("a leitura do pedido e a da execucao trazem a pergunta e as opcoes", async () => {
    const app = setup();
    const { sessionId, runId } = await asked(app);

    const request = await read(sessionId);

    expect(requestSchema.parse(request)).toEqual(request);
    expect(request).toMatchObject({ status: "waiting", message: QUESTION, options: OPTIONS });
    expect(request.turns?.at(-1)).toMatchObject({ status: "waiting", message: QUESTION, options: OPTIONS });
    const followed = await kit.runtime.readUpdates("owner-1", runId, 0, 100);
    expect(followed).toMatchObject({ updates: expect.arrayContaining([expect.objectContaining({ type: "routing.decision", data: expect.objectContaining({ question: { text: QUESTION, options: OPTIONS } }) })]) });
    const run = await kit.runtime.getRun("owner-1", runId);
    expect(run && toAgentRunDto(run)).toMatchObject({ status: "awaiting_user", meta: { askUser: { question: QUESTION, options: OPTIONS } } });
    await app.close();
  });

  test("a opcao tocada vira o proximo turno, com o texto gravado da opcao e a referencia; reenviar devolve o mesmo", async () => {
    const app = setup();
    const { sessionId, runId } = await asked(app);
    const answer = tap(sessionId, { runId, optionId: "2" }, { text: "outro texto qualquer" });

    const [sent, again] = [await post(app, answer), await post(app, answer)];

    expect([sent.status, again.status]).toEqual([202, 202]);
    expect(sent.body).toEqual({ requestId: sessionId });
    const runs = await turns();
    expect(runs).toHaveLength(2);
    expect(runs.map((run) => run.payload)).toContainEqual(
      expect.objectContaining({ text: "Marcar na agenda", route: "steps", answerTo: { runId, optionId: "2" } }),
    );
    await app.close();
  });

  test("a resposta escrita e um turno como outro, e depois dela a opcao nao vale mais", async () => {
    const app = setup();
    const { sessionId, runId } = await asked(app);

    expect((await post(app, { ...body, text: "so os hoteis", sessionId, clientMessageId: "m2" })).status).toBe(202);
    const late = await post(app, tap(sessionId, { runId, optionId: "2" }, { clientMessageId: "m3" }));

    expect(late.status).toBe(409);
    expect(await turns()).toHaveLength(2);
    await app.close();
  });

  test("a referencia tem de ser daquela pergunta, daquela conversa e daquela pessoa", async () => {
    const app = setup();
    const { sessionId, runId } = await asked(app);
    const other = await post(app, { ...body, clientMessageId: "o1" });
    const foreign = await post(app, { ...body, userId: "owner-2", clientMessageId: "f1" }, "owner-2");

    const refused = [
      await post(app, tap(sessionId, { runId, optionId: "3" })),
      await post(app, tap(sessionId, { runId: sessionId, optionId: "2" })),
      await post(app, tap(other.body.requestId, { runId, optionId: "2" })),
      await post(app, { ...tap(foreign.body.requestId, { runId, optionId: "2" }), userId: "owner-2" }, "owner-2"),
      await post(app, { ...tap(sessionId, { runId, optionId: "2" }), sessionId: undefined }),
    ];

    expect(refused.map((response) => response.status)).toEqual([404, 404, 404, 404, 400]);
    expect((await kit.store.runs.list("owner-1", {})).filter((run) => (run.payload as { answerTo?: unknown }).answerTo)).toEqual([]);
    await app.close();
  });
});

// O numero escrito aqui e o do ticket (#556): uma tabela de 200 linhas e 5 colunas, com folga.
test("a mensagem de 12.000 caracteres entra inteira no turno, e um a mais e recusado", async () => {
  const app = setup();
  const text = "á".repeat(12_000);

  expect((await post(app, { ...body, text })).status).toBe(202);
  expect((await post(app, { ...body, text: `${text}a` })).status).toBe(400);

  const runs = await kit.store.runs.list("owner-1", {});
  expect(runs.map((run) => (run.payload as { text: string }).text)).toEqual([text]);
  await app.close();
});
