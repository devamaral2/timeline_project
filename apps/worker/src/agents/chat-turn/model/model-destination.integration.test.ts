import { AgentWorker, CONTENT_RULE, frameContent, type JobHandler } from "@repo/agents";
import { AgentsStore, type AgentRun } from "@repo/agents/store";
import { openTempAgentsDatabase, systemSeenBy, type TempAgentsDatabase } from "@repo/agents/testing";
import { AgentWorkspace } from "@repo/domain";
import { SqliteArtifactRepository, SqliteCustomTypeRepository, SqliteEntityBatchWriter, SqliteProjectQuery, SqliteTaskCardQuery, SqliteTaskRepository } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { createChatTurnHandler, type ChatTurnHandlerOptions } from "../chat-turn";
import type { ChatTurnPayload, Destination, ModelProvider } from "../destination";
import { configDestination } from "../destinations/config";
import { modelDestination } from "../destinations/model";
import { createFauxProvider } from "./faux-providers";
import { runPiTurn } from "./pi-turn";
import { recordAnsweredBy, recordTurnUsage } from "./turn-log";
import { EMAIL_NOT_IN_CLAUDE_CODE, GMAIL_NOT_IN_CLAUDE_CODE } from "./model-mode";
import { createPersonModels, modelStateSources } from "../../model-choice/person-models";
import { fixedModels } from "../../model-choice/testing";

/**
 * O modo modelo (`route: "model"`) e a configuracao rodados pelo laco de verdade do worker, sobre `agents.db` e `app.db` de
 * verdade e o provedor roteirizado do pi com o id de cada provedor do seletor. O que o usuario escolheu
 * (`{provider, model, effort}`) chega ao modelo, a ferramenta de dominio escreve em `app.db`, e `answered.by` e `usage`
 * ficam no log, de onde a leitura compativel tira o responsavel e o rastro.
 */
let app: SqliteTestContext;
let workspace: AgentWorkspace;
let temp: TempAgentsDatabase;
let store: AgentsStore;
const workers: AgentWorker[] = [];

const PROJECT = "PA00000000000000000000001";
const PROVIDERS = ["anthropic", "openai", "openrouter"] as const satisfies readonly ModelProvider[];
type Faux = Awaited<ReturnType<typeof createFauxProvider>>;

beforeAll(async () => {
  app = await createSqliteTestContext();
  workspace = new AgentWorkspace({
    tasks: new SqliteTaskRepository(app.db),
    artifacts: new SqliteArtifactRepository(app.db),
    taskCards: new SqliteTaskCardQuery(app.db),
    projects: new SqliteProjectQuery(app.db),
    customTypes: new SqliteCustomTypeRepository(app.db),
    batchWriter: new SqliteEntityBatchWriter(app.db),
  });
}, 60_000);
afterAll(async () => {
  await app?.stop();
});
beforeEach(async () => {
  await app.reset();
  app.database.handle.exec(`INSERT INTO projects (id, user_id, name, personal, glyph) VALUES ('${PROJECT}', 'user-a', 'diario', 1, 'wave');`);
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { cancelPollMs: 20 });
});
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const worker of workers.splice(0)) await worker.shutdown();
  temp.cleanup();
});

function handlerFor(faux: Faux, options: Partial<ChatTurnHandlerOptions> = {}): JobHandler {
  return createChatTurnHandler({
    workspace,
    appDatabase: app.database,
    models: fixedModels({ provider: "anthropic", model: "faux-model", resolveModel: faux.resolveModel }),
    destinations: [modelDestination, configDestination],
    resolveDestination: (ctx) => (ctx.turn.route === "model" ? "model" : "config"),
    ...options,
  });
}

async function startWorker(handler: JobHandler) {
  const worker = new AgentWorker({ store, handlers: { "chat-turn": handler }, heartbeatMs: 0 });
  workers.push(worker);
  await worker.tick();
  return worker;
}

const modelTurn = (provider: ModelProvider, text = "oi", effort: "low" | "medium" | "high" | "max" = "high"): ChatTurnPayload => ({
  text,
  route: "model",
  model: { provider, model: "faux-model", effort },
});

async function runTurn(faux: Faux, payload: ChatTurnPayload, options: Partial<ChatTurnHandlerOptions> = {}, conversationId?: string): Promise<AgentRun> {
  const { run } = conversationId
    ? await store.enqueueTurn(conversationId, { userId: "user-a", turnId: `t-${Math.random()}`, payload })
    : await store.enqueueRun({ userId: "user-a", projectId: PROJECT, kind: "chat-turn", payload });
  const worker = await startWorker(handlerFor(faux, options));
  await worker.idle();
  const done = await store.runs.get(run.id);
  if (!done) throw new Error("run sumiu");
  return done;
}

const updatesOf = async (runId: string, type: string) => (await store.log.read(runId)).filter((entry) => entry.type === type).map((entry) => entry.payload);

describe("o modo modelo", () => {
  test.each(PROVIDERS)("%s: o turno vai ao modelo escolhido, a resposta e o texto e a execucao grava answered.by e usage", async (provider) => {
    const faux = await createFauxProvider(provider);
    let seen: { text: string; tools: string[]; user: string } | undefined;
    faux.faux.setResponses([
      (context) => {
        seen = { ...systemSeenBy(context), user: JSON.stringify(context.messages.filter((message) => message.role === "user")) };
        return faux.ai.fauxAssistantMessage("Oi! Como posso ajudar?");
      },
    ]);

    const run = await runTurn(faux, modelTurn(provider, "oi"));

    expect(run.status).toBe("succeeded");
    expect(run.result).toEqual({ text: "Oi! Como posso ajudar?" });
    expect(await updatesOf(run.id, "answered.by")).toEqual([{ provider, model: "faux-model", effort: "high" }]);
    const usage = (await updatesOf(run.id, "usage")) as { provider: string; model: string; inputTokens: number; outputTokens: number }[];
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ provider, model: "faux-model" });
    expect(usage[0]?.inputTokens).toBeGreaterThan(0);
    expect(usage[0]?.outputTokens).toBeGreaterThan(0);
    // O prompt fixo e as ferramentas de dominio; quem responde e a mensagem vao junto do pedido. A tarefa agendada (S26) é a ferramenta `create_scheduled_task` da capability de agendamento.
    expect(seen?.text).toContain("Braid");
    expect(seen?.text).toContain(CONTENT_RULE);
    expect(seen?.tools).toEqual(["apply_changes", "create_artifact", "create_scheduled_task", "create_task", "list_artifacts", "list_tasks", "update_artifact", "update_task"]);
    expect(seen?.user).toContain(`Você é o modelo faux-model, servido por`);
    expect(seen?.user).toContain("esforço alto");
    expect(seen?.user).toContain("Mensagem:\\noi");
  });

  test("um tipo de artefato pedido no modo modelo: o turno responde sem erro, com as telas no prompt e sem as ferramentas de tipos", async () => {
    const faux = await createFauxProvider("anthropic");
    let seen: ReturnType<typeof systemSeenBy> | undefined;
    faux.faux.setResponses([
      (context) => {
        seen = systemSeenBy(context);
        return faux.ai.fauxAssistantMessage("Aqui eu não crio tipos: peça ao assistente do app.");
      },
    ]);

    const run = await runTurn(faux, modelTurn("anthropic", "cria um tipo de artefato para as minhas escaladas"));

    expect(run.status).toBe("succeeded");
    expect(seen?.text).toContain("# Telas na resposta");
    expect(seen?.tools.filter((name) => /custom/.test(name))).toEqual([]);
  });

  test("o esforco escolhido vira o nivel de raciocinio do pi: igual ate o alto, e o maximo muda de nome no OpenRouter", async () => {
    const seen: Record<string, string | undefined> = {};
    for (const [provider, effort] of [["anthropic", "low"], ["openai", "medium"], ["anthropic", "high"], ["anthropic", "max"], ["openrouter", "max"]] as const) {
      const faux = await createFauxProvider(provider);
      faux.faux.setResponses([
        (_context, options) => {
          seen[`${provider}/${effort}`] = options?.reasoning;
          return faux.ai.fauxAssistantMessage("ok");
        },
      ]);
      expect((await runTurn(faux, modelTurn(provider, "oi", effort))).status).toBe("succeeded");
    }
    expect(seen).toEqual({
      "anthropic/low": "low",
      "openai/medium": "medium",
      "anthropic/high": "high",
      "anthropic/max": "max",
      "openrouter/max": "xhigh",
    });
  });

  test("um modelo que nao aceita o nivel pedido recebe o mais proximo que ele aceita (o pi limita o esforco)", async () => {
    const faux = await createFauxProvider("anthropic", { topLevels: false });
    let reasoning: string | undefined;
    faux.faux.setResponses([
      (_context, options) => {
        reasoning = options?.reasoning;
        return faux.ai.fauxAssistantMessage("ok");
      },
    ]);

    expect((await runTurn(faux, modelTurn("anthropic", "oi", "max"))).status).toBe("succeeded");

    expect(reasoning).toBe("high");
  });

  test("a capability de dominio escreve no app.db com a execucao, registra o que tocou e cada ida ao modelo vira um usage", async () => {
    const faux = await createFauxProvider("anthropic");
    faux.faux.setResponses([
      faux.ai.fauxAssistantMessage([faux.ai.fauxToolCall("create_task", { name: "Ligar para o dentista" }, { id: "call-1" })], { stopReason: "toolUse" }),
      faux.ai.fauxAssistantMessage("Criei a tarefa Ligar para o dentista."),
    ]);

    const run = await runTurn(faux, modelTurn("anthropic", "crie uma tarefa para ligar para o dentista"));

    expect(run.status).toBe("succeeded");
    const rows = (await app.query<{ id: string; name: string; created_by_run_id: string | null; user_id: string }>("SELECT id, name, created_by_run_id, user_id FROM tasks")).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: "Ligar para o dentista", created_by_run_id: run.id, user_id: "user-a" });
    expect(await updatesOf(run.id, "entity.touched")).toEqual([{ kind: "task", id: rows[0]?.id, operation: "create", linkedTo: [] }]);
    // A chamada que pediu a ferramenta e a que respondeu: duas idas ao modelo, duas atualizacoes de uso.
    const usages = await updatesOf(run.id, "usage");
    expect(usages).toHaveLength(2);
    expect(usages[0]).toMatchObject({ round: 1, cacheReadTokens: expect.any(Number), cacheWriteTokens: expect.any(Number) });
    expect(usages[1]).toMatchObject({ round: 2, cacheReadTokens: expect.any(Number), cacheWriteTokens: expect.any(Number) });
    const tools = (await store.log.read(run.id)).filter((entry) => entry.type === "tool.started" || entry.type === "tool.finished");
    expect(tools.map((entry) => [entry.type, (entry.payload as { name: string }).name])).toEqual([["tool.started", "create_task"], ["tool.finished", "create_task"]]);
  });

  test("a conversa anterior chega ao modelo, so o texto, e a execucao fica na conversa", async () => {
    const faux = await createFauxProvider("openai");
    const { conversation } = await store.conversations.create({ userId: "user-a" });
    faux.faux.setResponses([faux.ai.fauxAssistantMessage("Prazer, Rafael.")]);
    const first = await store.enqueueTurn(conversation.id, { userId: "user-a", turnId: "t1", payload: modelTurn("openai", "meu nome e Rafael") });
    await (await startWorker(handlerFor(faux))).idle();
    expect((await store.runs.get(first.run.id))?.status).toBe("succeeded");

    let user = "";
    faux.faux.setResponses([
      (context) => {
        user = JSON.stringify(context.messages.filter((message) => message.role === "user"));
        return faux.ai.fauxAssistantMessage("Rafael.");
      },
    ]);
    const second = await store.enqueueTurn(conversation.id, { userId: "user-a", turnId: "t2", payload: modelTurn("openai", "qual e meu nome?") });
    await (await startWorker(handlerFor(faux))).idle();

    expect((await store.runs.get(second.run.id))?.status).toBe("succeeded");
    const inJson = (text: string) => JSON.stringify(text).slice(1, -1);
    expect(user).toContain("# Conversa anterior");
    expect(user).toContain(inJson(frameContent("conversa anterior, pessoa", "meu nome e Rafael")));
    expect(user).toContain(inJson(frameContent("conversa anterior, agente", "Prazer, Rafael.")));
    expect(user).toContain("Mensagem:\\nqual e meu nome?");
  });

  test("cancelar no meio da resposta cancela a execucao", async () => {
    const faux = await createFauxProvider("anthropic", { tokensPerSecond: 5 });
    faux.faux.setResponses([faux.ai.fauxAssistantMessage("Uma resposta bem comprida que demora para chegar ao fim, palavra por palavra, para dar tempo de cancelar.")]);
    const { run } = await store.enqueueRun({ userId: "user-a", projectId: PROJECT, kind: "chat-turn", payload: modelTurn("anthropic") });
    const worker = await startWorker(handlerFor(faux));
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(await worker.cancel(run.id, "user-a")).toBe("requested");
    await worker.idle();

    expect((await store.runs.get(run.id))?.status).toBe("cancelled");
    expect(await updatesOf(run.id, "answered.by")).toHaveLength(1);
  });

  test("sem a chave do provedor o turno falha sem nova tentativa, com o erro proprio que diz qual provedor", async () => {
    vi.stubEnv("OPENAI_API_KEY", "sk-do-ambiente-nao-vale");
    // A porta de producao: o catalogo publicado e o vault, sem chave nenhuma.
    await store.providerCatalog.publish([{ id: "openai", name: "OpenAI", defaultModel: "gpt-6.2-sol", models: [{ id: "gpt-6.2-sol", name: "GPT", efforts: ["high"] }] }]);
    const faux = await createFauxProvider("openai");

    const run = await runTurn(faux, { ...modelTurn("openai"), model: { provider: "openai", model: "gpt-6.2-sol", effort: "high" } }, { models: createPersonModels(modelStateSources(store, app.database)) });

    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/^model_key_missing: .*OpenAI/);
    expect((await store.jobs.forRun(run.id))?.attempts).toBe(1);
    expect(await updatesOf(run.id, "answered.by")).toEqual([]);
  });
});

describe("a configuracao", () => {
  const configTurn: ChatTurnPayload = { text: "quero mudar a configuracao do app", route: "steps" };

  test("vai ao modo modelo com o padrao da pessoa, e responde como ele", async () => {
    const faux = await createFauxProvider("openrouter");
    let user = "";
    faux.faux.setResponses([
      (context) => {
        user = JSON.stringify(context.messages.filter((message) => message.role === "user"));
        return faux.ai.fauxAssistantMessage("As configuracoes ficam no menu.");
      },
    ]);

    const run = await runTurn(faux, configTurn, { models: fixedModels({ provider: "openrouter", model: "faux-model", resolveModel: faux.resolveModel }) });

    expect(run.status).toBe("succeeded");
    expect(run.result).toEqual({ text: "As configuracoes ficam no menu." });
    expect(await updatesOf(run.id, "answered.by")).toEqual([{ provider: "openrouter", model: "faux-model", effort: "medium" }]);
    expect(user).toContain("servido por OpenRouter");
  });

  test("segue a escolha da conversa, senao o padrao da pessoa", async () => {
    const faux = await createFauxProvider("anthropic");
    faux.faux.setResponses([faux.ai.fauxAssistantMessage("ok")]);

    const run = await runTurn(faux, { ...configTurn, model: { provider: "openai", model: "gpt-6.2-sol", effort: "max" } });

    expect(await updatesOf(run.id, "answered.by")).toEqual([{ provider: "openai", model: "gpt-6.2-sol", effort: "max" }]);
  });

  test("sem padrao nem escolha falha sem nova tentativa, e o Claude Code da assinatura nunca vale aqui", async () => {
    const faux = await createFauxProvider("anthropic");
    const choice = { provider: "claude_code", model: "default", effort: "low" } as const;

    for (const payload of [configTurn, { ...configTurn, model: choice }]) {
      const run = await runTurn(faux, payload, { models: fixedModels({}) });
      expect(run.status).toBe("failed");
      expect(run.error).toMatch(/^model_key_missing: /);
      expect((await store.jobs.forRun(run.id))?.attempts).toBe(1);
    }
  });
});

describe("a escolha do provedor", () => {
  test("claude_code vai ao turno do provedor dele, com o pedido e a conversa; o pi nao e chamado", async () => {
    const faux = await createFauxProvider("anthropic");
    const received: { provider: string; prompt: string; effort: string }[] = [];
    const providers = [
      {
        providers: ["claude_code" as const],
        async run(_ctx: unknown, request: { choice: { provider: string; effort: string }; prompt: string }) {
          received.push({ provider: request.choice.provider, prompt: request.prompt, effort: request.choice.effort });
          return { text: "resposta do claude code" };
        },
      },
    ];

    const run = await runTurn(
      faux,
      { text: "liste meus commits", route: "model", model: { provider: "claude_code", model: "default", effort: "low" } },
      { providers: providers as never },
    );

    expect(run.status).toBe("succeeded");
    expect(run.result).toEqual({ text: "resposta do claude code" });
    expect(received).toEqual([{ provider: "claude_code", prompt: "liste meus commits", effort: "low" }]);
  });

  test("/email no claude_code falha sem nova tentativa e sem chamar o provedor: o Gmail so liga nos modelos do pi", async () => {
    const faux = await createFauxProvider("anthropic");
    let called = 0;
    const providers = [
      {
        providers: ["claude_code" as const],
        async run() {
          called++;
          return { text: "nao devia" };
        },
      },
    ];

    const run = await runTurn(
      faux,
      { text: "/email resuma os nao lidos", route: "model", model: { provider: "claude_code", model: "default", effort: "low" } },
      { providers: providers as never },
    );

    expect(run.status).toBe("failed");
    expect(run.error).toBe(EMAIL_NOT_IN_CLAUDE_CODE);
    expect(called).toBe(0);
    expect((await store.jobs.forRun(run.id))?.attempts).toBe(1);
  });

  /** Um `claude_code` de mentira que conta as chamadas. */
  const countingClaudeCode = () => {
    const calls: string[] = [];
    const providers = [
      {
        providers: ["claude_code" as const],
        async run(_ctx: unknown, request: { prompt: string }) {
          calls.push(request.prompt);
          return { text: "nao devia" };
        },
      },
      { providers: ["anthropic" as const], run: runPiTurn },
    ];
    return { calls, providers: providers as never };
  };
  const CLAUDE_CODE = { route: "model" as const, model: { provider: "claude_code" as const, model: "default", effort: "low" as const } };

  test("na conversa com o Gmail o claude_code, que abre a web, nao roda", async () => {
    const faux = await createFauxProvider("anthropic");
    faux.faux.setResponses([faux.ai.fauxAssistantMessage("Nenhum email novo.")]);
    const { calls, providers } = countingClaudeCode();
    const { conversation } = await store.conversations.create({ userId: "user-a", title: "Com Gmail" });
    await runTurn(faux, { ...modelTurn("anthropic"), text: "/email ha algum email novo?" }, { providers }, conversation.id);

    const run = await runTurn(faux, { text: "pesquise o preco do dolar", ...CLAUDE_CODE }, { providers }, conversation.id);

    expect(run.status).toBe("failed");
    expect(run.error).toBe(GMAIL_NOT_IN_CLAUDE_CODE);
    expect(calls).toEqual([]);
    expect((await store.jobs.forRun(run.id))?.attempts).toBe(1);
  });

  test("o modo modelo do pi na conversa com o Gmail nao recebe web nem sub-agente", async () => {
    const faux = await createFauxProvider("anthropic");
    let tools: string[] = [];
    let system = "";
    faux.faux.setResponses([
      faux.ai.fauxAssistantMessage("Liguei."),
      (context: never) => {
        ({ tools, text: system } = systemSeenBy(context));
        return faux.ai.fauxAssistantMessage("Nao abro paginas aqui.");
      },
    ] as never);
    const { conversation } = await store.conversations.create({ userId: "user-a", title: "Com Gmail" });
    await runTurn(faux, { ...modelTurn("anthropic"), text: "/email" }, {}, conversation.id);

    const run = await runTurn(faux, { ...modelTurn("anthropic"), text: "abra o site example.com" }, {}, conversation.id);

    expect(run.status).toBe("succeeded");
    expect(tools).toContain("search_emails");
    expect(tools.filter((tool) => ["web_read", "web_search", "run_sub_agent"].includes(tool))).toEqual([]);
    expect(system).toContain("you cannot open web pages");
  });

  test("um provedor que nenhum turno serve falha sem nova tentativa", async () => {
    const faux = await createFauxProvider("anthropic");

    const run = await runTurn(faux, modelTurn("anthropic"), { providers: [] });

    expect(run.status).toBe("failed");
    expect((await store.jobs.forRun(run.id))?.attempts).toBe(1);
  });
});

describe("a nova tentativa", () => {
  test("repetir a gravacao de usage e answered.by depois do turno nao conta a mesma chamada duas vezes", async () => {
    const faux = await createFauxProvider("anthropic");
    faux.faux.setResponses([faux.ai.fauxAssistantMessage("ok")]);
    const choice = { provider: "anthropic", model: "faux-model", effort: "high" } as const;
    // Um turno que cai depois de gravar e volta (nova tentativa, retomada da transcricao) grava tudo de novo.
    const again: Destination = {
      name: "model",
      async run(ctx) {
        const outcome = await runPiTurn(ctx, { choice, prompt: "oi", history: [] });
        await recordAnsweredBy(ctx, choice);
        await recordTurnUsage(ctx, choice);
        return outcome;
      },
    };

    const run = await runTurn(faux, modelTurn("anthropic"), { destinations: [again] });

    expect(run.status).toBe("succeeded");
    expect(await updatesOf(run.id, "usage")).toHaveLength(1);
    expect(await updatesOf(run.id, "answered.by")).toHaveLength(1);
  });
});
