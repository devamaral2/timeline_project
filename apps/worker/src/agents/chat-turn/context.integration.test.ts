import { DEFAULT_EFFORT, type ModelSelection, ModelUnavailableError, RunFailedError } from "@repo/agents";
import { AgentsStore } from "@repo/agents/store";
import { createFauxModel, openTempAgentsDatabase, type TempAgentsDatabase } from "@repo/agents/testing";
import { AgentWorkspace } from "@repo/domain";
import { SqliteArtifactRepository, SqliteEntityBatchWriter, SqliteProjectQuery, SqliteTaskCardQuery, SqliteTaskRepository } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { z } from "zod";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import type { ChatTurnPayload, ProviderTurn } from "./destination";
import { createTurnContext, type TurnContextInput } from "./context";
import { createProviderRegistry } from "./registry";

/**
 * O `TurnContext` sobre um `agents.db` e um `app.db` de verdade: o que cada destino encontra pronto (historico, modelo,
 * dominio, escrita das atualizacoes) e que nada disso deixa o worker escrever sem a posse do job.
 */
let app: SqliteTestContext;
let workspace: AgentWorkspace;
let temp: TempAgentsDatabase;
let store: AgentsStore;

beforeAll(async () => {
  app = await createSqliteTestContext();
  workspace = new AgentWorkspace({
    tasks: new SqliteTaskRepository(app.db),
    artifacts: new SqliteArtifactRepository(app.db),
    taskCards: new SqliteTaskCardQuery(app.db),
    projects: new SqliteProjectQuery(app.db),
    batchWriter: new SqliteEntityBatchWriter(app.db),
  });
}, 60_000);
afterAll(async () => {
  await app?.stop();
});
beforeEach(async () => {
  await app.reset();
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database);
});
afterEach(() => temp.cleanup());

const payload = (text: string, extra: Partial<ChatTurnPayload> = {}): ChatTurnPayload => ({ text, route: "steps", ...extra });
const anthropicTurn: ProviderTurn = { providers: ["anthropic"], run: async () => ({ text: "anthropic" }) };

/** Enfileira um turno na conversa, pega o job e monta o contexto, como o worker faz. */
async function turnContext(conversationId: string | undefined, turn: ChatTurnPayload, turnId: string, extra: Partial<TurnContextInput> = {}) {
  const enqueued = conversationId
    ? await store.enqueueTurn(conversationId, { userId: "u1", turnId, payload: turn })
    : await store.enqueueRun({ userId: "u1", kind: "chat-turn", payload: turn });
  const [job] = await store.jobs.claim(["chat-turn"], 1);
  if (!job) throw new Error("no job claimed");
  const controller = new AbortController();
  const ctx = createTurnContext({
    job: { store, job, run: enqueued.run, fence: { jobId: job.id, fencingToken: job.fencingToken }, signal: controller.signal },
    turn,
    workspace,
    appDatabase: app.database,
    providers: createProviderRegistry([anthropicTurn]),
    ...extra,
  });
  return { ctx, job, run: enqueued.run, controller, fence: { jobId: job.id, fencingToken: job.fencingToken } };
}

/** Fecha o turno em andamento (o unico pego) com o resultado dado, liberando o proximo da conversa. */
async function finishTurn(job: { id: string; fencingToken: number }, outcome: Parameters<AgentsStore["jobs"]["complete"]>[1]) {
  await store.jobs.complete({ jobId: job.id, fencingToken: job.fencingToken }, outcome);
}

describe("history", () => {
  test("devolve a pergunta e a resposta dos turnos que terminaram, do mais antigo ao mais novo, e so deles", async () => {
    const { conversation } = await store.conversations.create({ userId: "u1" });
    const first = await turnContext(conversation.id, payload("primeira"), "t1");
    await finishTurn(first.job, { status: "succeeded", result: { text: "resposta 1" } });
    const second = await turnContext(conversation.id, payload("segunda"), "t2");
    await finishTurn(second.job, { status: "failed", error: "quebrou", retryable: false });
    const third = await turnContext(conversation.id, payload("terceira"), "t3");
    await finishTurn(third.job, { status: "succeeded", result: { text: "resposta 3" } });
    const current = await turnContext(conversation.id, payload("quarta"), "t4");

    expect(await current.ctx.history()).toEqual([
      { role: "user", text: "primeira" },
      { role: "assistant", text: "resposta 1" },
      { role: "user", text: "terceira" },
      { role: "assistant", text: "resposta 3" },
    ]);
  });

  test("guarda so as ultimas 20 trocas", async () => {
    const { conversation } = await store.conversations.create({ userId: "u1" });
    for (let index = 1; index <= 22; index += 1) {
      const turn = await turnContext(conversation.id, payload(`pergunta ${index}`), `t${index}`);
      await finishTurn(turn.job, { status: "succeeded", result: { text: `resposta ${index}` } });
    }
    const current = await turnContext(conversation.id, payload("agora"), "t23");

    const history = await current.ctx.history();
    expect(history).toHaveLength(40);
    expect(history[0]).toEqual({ role: "user", text: "pergunta 3" });
    expect(history.at(-1)).toEqual({ role: "assistant", text: "resposta 22" });
  });

  test("fora de uma conversa nao ha historico", async () => {
    const alone = await turnContext(undefined, payload("solto"), "x");
    expect(await alone.ctx.history()).toEqual([]);
  });
});

describe("setPhase", () => {
  test("grava o estado fino na execucao", async () => {
    const { ctx, run } = await turnContext(undefined, payload("oi"), "x");
    await ctx.setPhase("routing");
    expect((await store.runs.get(run.id))?.phase).toBe("routing");
  });
});

describe("model", () => {
  const fallback: ModelSelection = { provider: "openrouter", model: "x/padrao" };

  test("a escolha do usuario vence o padrao do ambiente, que entra com o esforco padrao", async () => {
    const chosen = { provider: "anthropic", model: "claude-opus-5-5", effort: "max" } as const;
    const withChoice = await turnContext(undefined, payload("oi", { route: "model", model: chosen }), "a", { fallback });
    expect(withChoice.ctx.model.requested).toEqual(chosen);
    expect(withChoice.ctx.model.fallback).toEqual({ ...fallback, effort: DEFAULT_EFFORT });
    expect(withChoice.ctx.model.choice).toEqual(chosen);
    await finishTurn(withChoice.job, { status: "cancelled" });

    const withoutChoice = await turnContext(undefined, payload("oi"), "b", { fallback });
    expect(withoutChoice.ctx.model.requested).toBeUndefined();
    expect(withoutChoice.ctx.model.choice).toEqual({ ...fallback, effort: DEFAULT_EFFORT });
  });

  test("sem escolha nem padrao, resolver recusa sem nova tentativa e diz o que falta", async () => {
    const { ctx } = await turnContext(undefined, payload("oi"), "a");
    expect(ctx.model.choice).toBeUndefined();
    const failure = await ctx.model.resolve().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(RunFailedError);
    expect((failure as RunFailedError).retryable).toBe(false);
    expect((failure as RunFailedError).message).toMatch(/AGENT_LLM_PROVIDER/);
  });

  test("resolver devolve o modelo do pi com o esforco da escolha; um modelo indisponivel falha sem nova tentativa", async () => {
    const { model, streamFn } = await createFauxModel();
    const seen: ModelSelection[] = [];
    const resolveModel = async (selection: ModelSelection) => {
      seen.push(selection);
      if (selection.model === "nao-existe") throw new ModelUnavailableError("sem credencial");
      return { model, streamFn };
    };
    const { ctx } = await turnContext(undefined, payload("oi", { route: "model", model: { provider: "openai", model: "gpt-x", effort: "low" } }), "a", { resolveModel });

    const resolved = await ctx.model.resolve();
    expect(resolved.effort).toBe("low");
    expect(resolved.model).toBe(model);
    expect(seen).toEqual([{ provider: "openai", model: "gpt-x" }]);

    const failure = await ctx.model.resolve({ provider: "openai", model: "nao-existe", effort: "high" }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(RunFailedError);
    expect((failure as RunFailedError).retryable).toBe(false);
    expect((failure as RunFailedError).message).toBe("sem credencial");
  });

  test("resolver padrao aceita modelo do OpenRouter fora do catalogo do pi e recusa desconhecido de outro provedor", async () => {
    const previousOpenRouter = process.env.OPENROUTER_API_KEY;
    const previousAnthropic = process.env.ANTHROPIC_API_KEY;
    process.env.OPENROUTER_API_KEY = "sk-or-test";
    process.env.ANTHROPIC_API_KEY = "sk-ant-test";
    try {
      const { ctx } = await turnContext(
        undefined,
        payload("oi", { route: "model", model: { provider: "openrouter", model: "deepseek/deepseek-v4.1-flash-1214", effort: "medium" } }),
        "unlisted-openrouter",
      );

      const resolved = await ctx.model.resolve();
      expect(resolved.model.provider).toBe("openrouter");
      expect(resolved.model.id).toBe("deepseek/deepseek-v4.1-flash-1214");

      const rejected = await ctx.model.resolve({ provider: "anthropic", model: "claude-inexistente", effort: "medium" }).catch((error: unknown) => error);
      expect(rejected).toBeInstanceOf(RunFailedError);
      expect((rejected as RunFailedError).retryable).toBe(false);
      expect((rejected as RunFailedError).message).toMatch(/not in the catalog/);
    } finally {
      if (previousOpenRouter === undefined) delete process.env.OPENROUTER_API_KEY;
      else process.env.OPENROUTER_API_KEY = previousOpenRouter;
      if (previousAnthropic === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = previousAnthropic;
    }
  });
});

describe("providers", () => {
  test("o contexto entrega o registro de turnos de provedor", async () => {
    const { ctx } = await turnContext(undefined, payload("oi"), "a");
    expect(ctx.providers.require("anthropic")).toBe(anthropicTurn);
    expect(() => ctx.providers.require("claude_code")).toThrow(RunFailedError);
  });
});

describe("domain", () => {
  test("a capability vem ligada ao usuario, a execucao e ao projeto do turno: o que cria leva created_by_run_id", async () => {
    const { ctx, run } = await turnContext(undefined, payload("oi"), "a");
    const capability = ctx.domain.capability();
    const create = capability.tools?.find((tool) => tool.name === "create_task");
    if (!create) throw new Error("create_task ausente");

    await create.execute("call-1", { name: "Marcar o dentista" }, ctx.signal);

    const rows = await app.query<{ name: string; user_id: string; created_by_run_id: string }>("SELECT name, user_id, created_by_run_id FROM tasks");
    expect(rows.rows).toEqual([{ name: "Marcar o dentista", user_id: "u1", created_by_run_id: run.id }]);
    expect(ctx.domain.workspace).toBe(workspace);
  });

  test("o que a ferramenta cria e registrado no log do turno como entity.touched, e repetir a chamada nao duplica", async () => {
    const { ctx, run } = await turnContext(undefined, payload("oi"), "a");
    const create = ctx.domain.capability().tools?.find((tool) => tool.name === "create_task");
    if (!create) throw new Error("create_task ausente");

    await create.execute("call-1", { name: "Ligar para o banco" }, ctx.signal);
    await create.execute("call-1", { name: "Ligar para o banco" }, ctx.signal);

    const touched = (await store.log.read(run.id)).filter((entry) => entry.type === "entity.touched");
    expect(touched.map((entry) => entry.payload)).toMatchObject([{ kind: "task", operation: "create", linkedTo: [] }]);
  });
});

describe("runAgent", () => {
  test("roda o agente do pi com a posse do job e o cancelamento do turno, e devolve o texto", async () => {
    const { faux, model, streamFn, ai } = await createFauxModel();
    faux.setResponses([ai.fauxAssistantMessage("Oi, tudo bem.")]);
    const { ctx, run } = await turnContext(undefined, payload("oi"), "a");

    const result = await ctx.runAgent({ model, streamFn, instructions: "seja breve", prompt: "oi" });

    expect(result.text).toBe("Oi, tudo bem.");
    const transcript = (await store.log.read(run.id)).filter((entry) => entry.type === "message");
    expect(transcript.length).toBeGreaterThanOrEqual(2);
  });

  test("um worker que perdeu o job nao grava a conversa do agente", async () => {
    const { faux, model, streamFn, ai } = await createFauxModel();
    faux.setResponses([ai.fauxAssistantMessage("tarde demais")]);
    const { ctx, job, run } = await turnContext(undefined, payload("oi"), "a");
    await finishTurn(job, { status: "cancelled" });

    await expect(ctx.runAgent({ model, streamFn, instructions: "x", prompt: "oi" })).rejects.toThrow();
    expect((await store.log.read(run.id)).filter((entry) => entry.type === "message")).toEqual([]);
  });
});

describe("completeStructured", () => {
  test("grava a atualizacao usage da chamada na execucao do turno", async () => {
    const { faux, model, streamFn, ai } = await createFauxModel();
    faux.setResponses([ai.fauxAssistantMessage('{"destination":"agenda"}')]);
    const { ctx, run } = await turnContext(undefined, payload("oi"), "a");

    const result = await ctx.completeStructured({
      model: { model, streamFn },
      system: "x",
      messages: [{ role: "user", content: "marque" }],
      schema: z.object({ destination: z.string() }),
    });

    expect(result.value).toEqual({ destination: "agenda" });
    expect((await store.log.read(run.id)).filter((entry) => entry.type === "usage")).toHaveLength(1);
  });

  test("respeita o cancelamento do turno", async () => {
    const { faux, model, streamFn, ai } = await createFauxModel();
    faux.setResponses([ai.fauxAssistantMessage('{"destination":"agenda"}')]);
    const { ctx, controller } = await turnContext(undefined, payload("oi"), "a");
    controller.abort(new Error("cancelado"));

    await expect(
      ctx.completeStructured({ model: { model, streamFn }, system: "x", messages: [{ role: "user", content: "y" }], schema: z.object({ destination: z.string() }) }),
    ).rejects.toThrow();
  });
});
