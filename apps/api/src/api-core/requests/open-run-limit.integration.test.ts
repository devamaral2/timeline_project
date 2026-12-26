import { MAX_OPEN_RUNS_PER_USER, MAX_PENDING_TRANSCRIPTIONS_PER_USER } from "@repo/agents/store";
import { OPEN_RUN_LIMIT_CODE } from "@repo/contracts";
import { sql } from "@repo/sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RefreshComposioToolkitGuideUseCase } from "../../features/composio-connections/composio-connections.usecase";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { AgentsStoreScheduledTasks } from "../../infrastructure/agents/agents-store-scheduled-tasks";
import { createFastifyInstance } from "../../server/route-registrar";
import { as, registerApiRoutes } from "../../testing/auth-badges";
import { AgentsStoreTranscriptionRuns, createTranscriptionRunsPort } from "../transcription/agents-store-transcription-runs";
import { StartStandaloneRequests } from "./start-standalone-requests";
import { ChatCreationKit } from "./testing/chat-creation-kit";
import { StandaloneCreationKit } from "./testing/standalone-creation-kit";

/**
 * O teto de execucoes abertas por pessoa, pela borda HTTP e por toda forma de a pessoa pedir ao agente: `429`, o texto para
 * ela, o `code` proprio, e nada e criado. As do proprio sistema nao contam.
 */
const actor = { userId: "ana", email: "ana@example.com" } as never;
const admin = { userId: "ana", email: "ana@example.com", admin: true } as never;
const VIDEO = { url: "https://www.youtube.com/watch?v=abc123def45", videoId: "abc123def45", day: "2026-12-23" };
const refused = {
  error: expect.stringContaining(`${MAX_OPEN_RUNS_PER_USER} pedidos em andamento`),
  code: OPEN_RUN_LIMIT_CODE,
  limit: MAX_OPEN_RUNS_PER_USER,
};

let kit: StandaloneCreationKit;
let chat: ChatCreationKit;

beforeEach(() => {
  kit = new StandaloneCreationKit();
  chat = new ChatCreationKit({ withKey: ["ana"] });
  kit.tasks.set("t1", { id: "t1", userId: "ana", projectId: null });
});
afterEach(() => {
  kit.close();
  chat.close();
});

async function fill(store: StandaloneCreationKit["store"], userId = "ana"): Promise<void> {
  for (let index = 0; index < MAX_OPEN_RUNS_PER_USER; index++) await store.enqueueRun({ userId, kind: "chat-turn" });
}

const rows = async (store: StandaloneCreationKit["store"]) =>
  (await store.database.get<{ n: number }>(sql`SELECT count(*) AS n FROM agent_runs`))?.n;

/** A recusa como o cliente a le: a criacao chamada por dentro de uma rota registrada como as da API. */
async function overHttp(create: () => Promise<unknown>) {
  const app = createFastifyInstance();
  registerApiRoutes(app, [{ method: "POST", path: "/api/pedido", status: 202, authentication: "gateway-session", handler: create }], {
    idempotencyStore: new InMemoryIdempotencyStore(),
    logger: { warn() {}, error() {} },
  });
  const response = await app.inject({ method: "POST", url: "/api/pedido", headers: as("ana"), payload: {} });
  await app.close();
  return { status: response.statusCode, body: response.statusCode < 300 ? undefined : (response.json() as unknown) };
}

const reserve = async () => ({ credential: "own" }) as const;

const standalone: [string, () => Promise<unknown>][] = [
  ["a frase de voz", () => kit.starts.startVoice({ transcript: "correr amanha", clientMessageId: "v1" }, actor)],
  ["a edicao de um item", () => kit.starts.startEdit({ userId: "ana", text: "mude", entityType: "task", entityId: "t1" }, actor)],
  ["o pedido de alteracao de um arquivo", () => kit.starts.startAgentFileEdit({ path: "hermes/skills/agenda/SKILL.md", request: "mude", clientMessageId: "f1" }, admin)],
  ["a execucao solta do agente", () => kit.runtime.createRun({ userId: "ana", prompt: "oi", usage: { credential: "own" } })],
  [
    "o turno de uma conversa",
    async () => {
      const { conversation } = await kit.store.conversations.create({ userId: "ana", kind: "chat", externalKey: "c" });
      return kit.runtime.createTurn({ userId: "ana", conversationId: conversation.id, prompt: "oi", usage: { credential: "own" } });
    },
  ],
  ["o 'Executar agora'", async () => {
    const tasks = new AgentsStoreScheduledTasks(kit.store, reserve);
    const schedule = await kit.store.schedules.create({ userId: "ana", agent: { name: "t", config: { instruction: "faca" } }, schedule: { type: "daily", time: "08:00" }, nextRunAt: null });
    return tasks.startRun("ana", schedule.agentId, 20);
  }],
  [
    "a atualizacao do guia de uma conexao",
    () =>
      new RefreshComposioToolkitGuideUseCase(
        { forUser: async () => ({ getToolkit: async () => ({ slug: "gmail" }) }) } as never,
        kit.store,
      ).execute("ana", "gmail"),
  ],
];

describe.each(standalone)("%s", (_name, create) => {
  it("responde 429 com o texto e o codigo, e nada e criado", async () => {
    await fill(kit.store);

    expect(await overHttp(create)).toEqual({ status: 429, body: refused });
    expect(await rows(kit.store)).toBe(MAX_OPEN_RUNS_PER_USER);
  });
});

const chatRequests: [string, () => Promise<unknown>][] = [
  ["o pedido do chat", () => chat.starts.start({ userId: "ana", text: "oi", clientMessageId: "m1" }, actor)],
  ["a mensagem com o modelo", () => chat.starts.startModel({ userId: "ana", text: "oi", clientMessageId: "m1", model: { provider: "groq", model: "gpt-oss", effort: "low" } }, actor)],
];

describe.each(chatRequests)("%s", (_name, create) => {
  it("responde 429 e nao deixa conversa vazia", async () => {
    await fill(chat.store);

    expect(await overHttp(create)).toEqual({ status: 429, body: refused });
    expect(await chat.store.conversations.list("ana")).toEqual([]);
  });
});

describe("os videos esperando transcricao tem contagem propria", () => {
  const byApi = () => new AgentsStoreTranscriptionRuns(kit.store, reserve).open("ana", VIDEO);
  const askVideos = async () => {
    const runs = new AgentsStoreTranscriptionRuns(kit.store, reserve);
    for (let index = 0; index < MAX_PENDING_TRANSCRIPTIONS_PER_USER; index++) {
      await runs.open("ana", { ...VIDEO, videoId: `v${String(index).padStart(10, "0")}` });
    }
  };

  it("o video a mais responde 429 dizendo que sao videos esperando transcricao, e nada e criado", async () => {
    await askVideos();

    expect(await overHttp(byApi)).toEqual({
      status: 429,
      body: {
        error: expect.stringContaining(`${MAX_PENDING_TRANSCRIPTIONS_PER_USER} vídeos esperando transcrição`),
        code: OPEN_RUN_LIMIT_CODE,
        limit: MAX_PENDING_TRANSCRIPTIONS_PER_USER,
      },
    });
    expect(await rows(kit.store)).toBe(MAX_PENDING_TRANSCRIPTIONS_PER_USER);
  });

  it("os videos pendentes nao seguram a conversa", async () => {
    await askVideos();

    expect((await overHttp(standalone[0]?.[1] as () => Promise<unknown>)).status).toBe(202);
  });

  it("as execucoes abertas nao seguram o video", async () => {
    await fill(kit.store);

    expect((await overHttp(byApi)).status).toBe(202);
  });

  it("o pedido feito pelo agente leva o mesmo texto ao modelo", async () => {
    await askVideos();

    await expect(createTranscriptionRunsPort(kit.store, reserve).open("ana", VIDEO)).rejects.toThrow("vídeos esperando transcrição");
  });
});

it("o teto de uma pessoa nao segura a outra", async () => {
  await fill(kit.store, "bia");

  expect((await overHttp(standalone[0]?.[1] as () => Promise<unknown>)).status).toBe(202);
});
