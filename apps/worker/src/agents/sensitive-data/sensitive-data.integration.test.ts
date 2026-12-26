import { mkdtempSync, rmSync } from "node:fs";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { createFauxModel } from "@repo/agents/testing";
import { parseAgentRunPayload } from "@repo/contracts/agent-runs";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { Logger } from "@repo/runtime";
import { SANITIZER_MAX_CHARS } from "@repo/sanitizer";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi, type MockInstance } from "vitest";
import { Artifact } from "@repo/domain";
import { SqliteArtifactRepository } from "@repo/domain/persistence";
import { pendingFoodData } from "@repo/domain/testing";
import { createAgentHandlers, createAgentsContext } from "..";
import { fixedModels } from "../model-choice/testing";
import { createFreeModel } from "../free-model/free-model";
import { chatTitleOf } from "../chat-turn/title/provisional-title";
import { CHAT_TITLE_TOOL } from "../chat-turn/prompts/chat-title";

/**
 * O sanitizador no worker (#446): o pedido com dado sensivel falha antes de qualquer chamada externa, em todo tipo de
 * execucao que leva o texto de uma pessoa a um modelo. O contexto `agents` e o de producao (handlers, destinos, roteadora,
 * titulo e lugares de verdade): a prova de que nada saiu e o vigia do `fetch` e de toda conexao TCP, mais o modelo
 * roteirizado sem nenhuma chamada.
 */
let app: SqliteTestContext;
let dir: string;
let store: AgentsStore;
let faux: Awaited<ReturnType<typeof createFauxModel>>;
const logged: string[] = [];
const logger = { warn: (message: string) => logged.push(message), error: (message: string) => logged.push(message) };
const resolveModel = vi.fn(async () => ({ model: faux.model, streamFn: faux.streamFn }));
let fetchSpy: MockInstance;
let connectSpy: MockInstance;

const USER = "u1";
// Valores sinteticos, montados aqui para nenhum deles aparecer inteiro no repositorio.
const PASSWORD = ["Tigre", "#2024"].join("");
const CARD = ["4111", "1111", "1111", "1111"].join(" ");
const TOKEN = ["ghp", "_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join("");
const PASSWORD_REQUEST = `a senha do banco é ${PASSWORD}, confere o extrato`;
/** Onde nada ouve: a roteadora de producao, desviada para ca, faz a chamada (os vigias a veem) e nao recebe resposta. */
const DEAD_END = "http://127.0.0.1:65123";

beforeAll(async () => {
  app = await createSqliteTestContext();
}, 60_000);
beforeEach(async () => {
  await app.reset();
  dir = mkdtempSync(join(tmpdir(), "worker-sensitive-data-"));
  const path = join(dir, "agents.sqlite");
  openAgentsDatabase(path).close();
  store = new AgentsStore(openUpToDateAgentsDatabase(path), { retryDelayMs: () => 0 });
  faux = await createFauxModel();
  logged.length = 0;
  resolveModel.mockClear();
  vi.stubEnv("AGENT_FILES_DIR", dir);
  fetchSpy = vi.spyOn(globalThis, "fetch");
  connectSpy = vi.spyOn(Socket.prototype, "connect");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  store.database.close();
  rmSync(dir, { recursive: true, force: true });
});
afterAll(async () => {
  await app?.stop();
});

const until = async (check: () => Promise<boolean>, timeoutMs = 10_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("a condicao nao veio a tempo");
};

test("o log do worker sai sem os segredos de formato conhecido, depois de o contexto ser montado", async () => {
  const printed = vi.spyOn(console, "warn").mockImplementation(() => {});
  await host(async () => {
    new Logger("Teste").warn(`falhou com ${TOKEN}`);
  });
  expect(printed).toHaveBeenCalledWith("[Teste] falhou com [REDACTED:api_key]");
});

const finished = async (runId: string) => {
  await until(async () => ["succeeded", "failed", "cancelled"].includes((await store.runs.get(runId))?.status ?? ""));
  const run = await store.runs.get(runId);
  if (!run) throw new Error("run sumiu");
  return run;
};

async function host(run: () => Promise<void>) {
  const context = createAgentsContext({
    store,
    appDatabase: app.database,
    logger,
    pollMs: 10,
    // Quem pede a edicao do arquivo do agente administra (#461).
    isAdmin: async (userId) => userId === USER,
    models: fixedModels({ provider: "teste", model: "faux", resolveModel }),
    chatTurn: { models: fixedModels({ provider: "teste", model: "faux", resolveModel }) },
    scheduled: { sweepMs: 20 },
    freeModel: createFreeModel({ apiKey: "chave-de-teste", fetch: (_url, init) => globalThis.fetch(DEAD_END, init) }),
  });
  for (const feature of context.features) await feature.start();
  try {
    await run();
  } finally {
    for (const feature of [...context.features].reverse()) await feature.stop();
  }
}

const enqueue = async (kind: string, payload: Record<string, unknown>) => (await store.enqueueRun({ userId: USER, kind, payload })).run;

async function conversation(title?: string) {
  const { conversation: created } = await store.conversations.create({ userId: USER, kind: "chat", ...(title ? { title } : {}) });
  return created.id;
}

async function turn(kind: string, conversationId: string, payload: Record<string, unknown>, turnId = "t1") {
  return (await store.enqueueTurn(conversationId, { userId: USER, kind, turnId, payload })).run;
}

const chatTurn = async (payload: Record<string, unknown>) => turn("chat-turn", await conversation(), payload);

/** Um alimento que nasceu pendente (a pessoa o escreveu, ou o agente a partir do que ela disse), e a execucao que o calcula. */
async function pendingFood(description: string, name = "Almoço") {
  const food = await new SqliteArtifactRepository(app.db).save(Artifact.create({ userId: USER, type: "food", name, data: pendingFoodData(description) }));
  return { food, run: await enqueue("food-generation", { artifactId: food.id, expectedRevision: food.revision, name: food.name, description }) };
}

const NEVER = new Date("2099-01-01T00:00:00Z");
async function scheduled(instruction: string, name = "resumo") {
  const { agentId } = await store.schedules.create({
    userId: USER,
    agent: { name, config: { instruction } },
    projectId: undefined,
    schedule: {},
    nextRunAt: NEVER,
  });
  const started = await store.schedules.startExecution(agentId, USER);
  if (started.outcome !== "started") throw new Error("nao comecou");
  return { agentId, run: started.run };
}

/** Nada saiu do processo: nem HTTP, nem conexao alguma, nem uma chamada (ou credencial) de modelo. */
function expectNothingLeft() {
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(connectSpy).not.toHaveBeenCalled();
  expect(resolveModel).not.toHaveBeenCalled();
  expect(faux.faux.state.callCount).toBe(0);
}

/** A execucao falhou com o tipo do dado, numa tentativa so, e o valor nao esta no erro, no log da execucao nem no do worker. */
async function expectRefused(runId: string, kind: string, value: string) {
  const run = await finished(runId);
  expect(run.status).toBe("failed");
  expect(run.error).toBe(`sensitive_data: the request carries a sensitive value (${kind})`);
  expect((await store.jobs.forRun(runId))?.attempts).toBe(1);
  const updates = await store.log.read(runId);
  expect(JSON.stringify(updates)).not.toContain(value);
  expect(JSON.stringify([run.result, run.error, run.meta])).not.toContain(value);
  expect(logged.join("\n")).not.toContain(value);
  return run;
}

describe("o pedido com dado sensivel nao sai do worker", () => {
  test.each<[string, () => Promise<{ id: string }>, string, string]>([
    ["turno por passos", () => chatTurn({ text: PASSWORD_REQUEST, route: "steps" }), "password", PASSWORD],
    ["turno no modo modelo", () => chatTurn({ text: `paga com o cartão ${CARD}`, route: "model" }), "card", CARD],
    [
      "turno no modo modelo do Claude Code",
      () => chatTurn({ text: `use o token ${TOKEN}`, route: "model", model: { provider: "claude_code", model: "opus", effort: "high" } }),
      "api_key",
      TOKEN,
    ],
    ["turno com o prefixo fallback:", () => chatTurn({ text: `fallback: ${PASSWORD_REQUEST}`, route: "steps" }), "password", PASSWORD],
    ["turno com /email", () => chatTurn({ text: `/email ${PASSWORD_REQUEST}`, route: "steps" }), "password", PASSWORD],
    ["turno com /compact", () => chatTurn({ text: `/compact guarde que ${PASSWORD_REQUEST}`, route: "steps" }), "password", PASSWORD],
    ["voz", () => enqueue("voice", { transcript: PASSWORD_REQUEST }), "password", PASSWORD],
    ["edicao de item", () => enqueue("entity-edit", { text: PASSWORD_REQUEST, entityType: "task", entityId: "nao-existe" }), "password", PASSWORD],
    ["edicao de arquivo de agente", () => enqueue("agent-file-edit", { path: "hermes/skills/cafe/SKILL.md", request: PASSWORD_REQUEST }), "password", PASSWORD],
    ["execucao avulsa", () => enqueue("general-agent", { prompt: PASSWORD_REQUEST }), "password", PASSWORD],
    [
      "turno de execucao avulsa",
      async () => turn("general-agent", await conversation(), { prompt: PASSWORD_REQUEST }),
      "password",
      PASSWORD,
    ],
  ])("%s", async (_name, make, kind, value) => {
    const run = await make();

    await host(async () => {
      await expectRefused(run.id, kind, value);
    });

    expectNothingLeft();
  });

  test.each([
    ["a descricao", `arroz, feijao e a senha ${PASSWORD}`, "Almoço"],
    ["o nome", "arroz e feijao", `Almoço, a senha é ${PASSWORD}`],
  ])("alimento (%s): falha antes do modelo e o alimento fica falho, nao pendente", async (_what, description, name) => {
    const { food, run } = await pendingFood(description, name);

    await host(async () => {
      await expectRefused(run.id, "password", PASSWORD);
    });

    expectNothingLeft();
    const stored = await new SqliteArtifactRepository(app.db).findById(food.id);
    expect((stored?.data as { generation?: { status?: string } } | undefined)?.generation?.status).toBe("failed");
  });

  test("alimento: o mesmo pedido sem o valor passa e chama o modelo", async () => {
    faux.faux.setResponses([faux.ai.fauxAssistantMessage("{}")]);
    const { run } = await pendingFood("arroz e feijao");

    await host(async () => {
      expect((await finished(run.id)).error ?? "").not.toContain("sensitive_data");
    });

    expect(resolveModel).toHaveBeenCalled();
  });

  test.each([
    ["a instrucao da tarefa", PASSWORD_REQUEST, "resumo"],
    ["o nome da tarefa, que vai para o prompt de sistema", "Confira o extrato.", PASSWORD_REQUEST],
  ])("execucao agendada (%s): falha e a tarefa nao e rearmada", async (_name, instruction, name) => {
    const { agentId, run } = await scheduled(instruction, name);

    await host(async () => {
      const failed = await expectRefused(run.id, "password", PASSWORD);
      expect(failed.meta).toMatchObject({ noRetry: true });
      // A varredura assenta o fim da execucao (sweepMs 20): depois dela nao ha nova tentativa armada.
      await until(async () => (await store.schedules.unsettled(10)).length === 0);
      expect((await store.schedules.get(agentId, USER))?.retryAt).toBeNull();
    });

    expectNothingLeft();
  });

  test("texto acima do tamanho que o sanitizador confere e recusado pelo tamanho, sem seguir sem conferencia", async () => {
    const { run } = await scheduled("a".repeat(SANITIZER_MAX_CHARS + 1));
    // A do clique o contrato ja recusa pelo tamanho; a do horario marcado e lida da tarefa, e so o sanitizador a mede.
    await store.runs.setPayload(run.id, { trigger: "schedule", attempt: 1, scheduledFor: null });

    await host(async () => {
      const failed = await finished(run.id);
      expect(failed.status).toBe("failed");
      expect(failed.error).toBe(`invalid_input: the text is longer than ${SANITIZER_MAX_CHARS} characters`);
      expect(failed.meta).toMatchObject({ noRetry: true });
    });

    expectNothingLeft();
  });

  test("controle: o mesmo pedido sem o valor passa e e visto pelos vigias", async () => {
    faux.faux.setResponses([faux.ai.fauxAssistantMessage("Ok."), faux.ai.fauxAssistantMessage("Ok."), faux.ai.fauxAssistantMessage("Ok.")]);
    const run = await chatTurn({ text: "qual senha eu devo trocar?", route: "steps" });

    await host(async () => {
      expect((await finished(run.id)).error ?? "").not.toContain("sensitive_data");
    });

    expect(fetchSpy).toHaveBeenCalled();
    expect(connectSpy).toHaveBeenCalled();
    expect(resolveModel).toHaveBeenCalled();
  });
});

test("o sanitizador confere textos maiores do que os contratos das execucoes aceitam", () => {
  const long = "a".repeat(SANITIZER_MAX_CHARS + 1);
  const payloads: [string, Record<string, unknown>][] = [
    ["chat-turn", { text: long, route: "steps" }],
    ["voice", { transcript: long }],
    ["entity-edit", { text: long, entityType: "task", entityId: "a" }],
    ["agent-file-edit", { path: "a", request: long }],
    ["general-agent", { prompt: long }],
  ];
  for (const [kind, payload] of payloads) expect(parseAgentRunPayload(kind, payload)?.success, kind).toBe(false);
});

test("o turno seguinte a um recusado nao leva o texto dele ao modelo do titulo, e o titulo provisorio com o valor sai", async () => {
  const seen: string[] = [];
  const answer = (context: unknown) => {
    const text = JSON.stringify(context);
    seen.push(text);
    return text.includes(CHAT_TITLE_TOOL)
      ? faux.ai.fauxAssistantMessage([faux.ai.fauxToolCall(CHAT_TITLE_TOOL, { title: "Extrato do banco" }, { id: "title" })], { stopReason: "toolUse" })
      : faux.ai.fauxAssistantMessage("Ok.");
  };
  // A roteadora cai (nada ouve na porta) e o agente geral responde; o titulo e pedido antes dele.
  faux.faux.setResponses([answer, answer] as never);
  const conversationId = await conversation(chatTitleOf(PASSWORD_REQUEST));
  const refused = await turn("chat-turn", conversationId, { text: PASSWORD_REQUEST, route: "steps" }, "t1");

  await host(async () => {
    await expectRefused(refused.id, "password", PASSWORD);
    const next = await turn("chat-turn", conversationId, { text: "e o extrato de ontem?", route: "steps" }, "t2");
    expect((await finished(next.id)).status).toBe("succeeded");
  });

  expect(seen.length).toBeGreaterThan(0);
  expect(seen.join("\n")).not.toContain(PASSWORD);
  expect((await store.conversations.get(conversationId, USER))?.title).toBe("Extrato do banco");
});

/**
 * Todo tipo de execucao que o worker atende esta numa lista: ou leva o texto de uma pessoa a um modelo (e tem o teste acima,
 * que prova que nada sai), ou nao leva, e o motivo esta escrito. Um tipo novo quebra este teste ate entrar numa das duas.
 */
test("todo tipo de execucao do worker leva ou nao leva texto da pessoa a um modelo, e esta dito qual", () => {
  const handlers = createAgentHandlers({ store, appDatabase: app.database, logger, models: fixedModels({ provider: "teste", model: "faux", resolveModel }) });
  const checked = ["chat-turn", "voice", "entity-edit", "agent-file-edit", "general-agent", "scheduled-run", "food-generation"];
  const withoutPersonText: Record<string, string> = {
    "transcription-format": "o modelo le a fala de um video que a pessoa mandou transcrever, e nao o que ela escreveu: o pedido e so o endereco do video",
    "toolkit-guide": "o prompt e a descricao do servico que o catalogo do Composio devolve; da pessoa vem so o nome do servico, que o catalogo confere",
  };
  expect([...checked, ...Object.keys(withoutPersonText)].sort()).toEqual(Object.keys(handlers).sort());
  for (const reason of Object.values(withoutPersonText)) expect(reason.length).toBeGreaterThan(20);
});
