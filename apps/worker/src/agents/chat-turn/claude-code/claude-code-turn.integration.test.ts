import { AgentWorker, LeaseLostError, RunCancelledError, RunFailedError } from "@repo/agents";
import { CONTENT_RULE } from "@repo/runtime/content-frame";
import { AgentsStore } from "@repo/agents/store";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "@repo/agents/testing";
import type { MachineOwner } from "@repo/runtime/machine-owner";
import { type ClaudeCodeChat, ClaudeCodeError, type ClaudeCodeReply, type ClaudeCodeTurnInput, emptyUsage } from "@repo/claude-code";
import type { AgentWorkspace } from "@repo/domain";
import { type SqliteDatabase, sql } from "@repo/sqlite";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fixedModels } from "../../model-choice/testing";
import { createChatTurnHandler } from "../chat-turn";
import { createTurnContext } from "../context";
import type { ChatTurnPayload, ProviderTurnRequest, TurnContext } from "../destination";
import { createProviderRegistry } from "../registry";
import { CLAUDE_CODE_INTERRUPTED_MESSAGE, CLAUDE_CODE_OFF_MESSAGE, CLAUDE_CODE_OWNER_ONLY_MESSAGE, createClaudeCodeProviderTurn } from "./claude-code-turn";

/**
 * O turno do provedor `claude_code` sobre um `agents.db` de verdade e um Claude Code de mentira: o que o worker grava no log
 * da execucao, a sessao que fica na conversa e as regras do ADR 0037 (so o dono, o ambiente ligado, o turno interrompido nao
 * se repete).
 */
const OWNER = "dono";
const KEY = "bak_chave-do-dono-da-maquina";
const ENV = { BRAID_OWNER_ACCESS_KEY: KEY, BRAID_CLAUDE_CODE: "on" };
/** O auth de mentira: diz de quem e a chave da maquina (ou de ninguem, quando a recusa). */
const ownedBy = (userId: string | undefined): MachineOwner => ({ resolve: async () => userId });
const CHOICE = { provider: "claude_code", model: "haiku", effort: "low" } as const;
const REQUEST = (prompt: string): ProviderTurnRequest => ({ choice: CHOICE, prompt, history: [{ role: "user", text: "ignorado" }] });

let temp: TempAgentsDatabase;
let store: AgentsStore;

beforeEach(() => {
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { retryDelayMs: () => 0 });
});
afterEach(() => temp.cleanup());

const payload = (text: string): ChatTurnPayload => ({ text, route: "model", model: CHOICE });

/** Enfileira o turno, pega o job e monta o contexto, como o worker faz. */
async function turn(text: string, options: { conversationId?: string; turnId?: string; userId?: string } = {}) {
  const userId = options.userId ?? OWNER;
  const turnPayload = payload(text);
  const enqueued = options.conversationId
    ? await store.enqueueTurn(options.conversationId, { userId, turnId: options.turnId ?? text, payload: turnPayload })
    : await store.enqueueRun({ userId, kind: "chat-turn", payload: turnPayload });
  const [job] = await store.jobs.claim(["chat-turn"], 1);
  if (!job) throw new Error("no job claimed");
  const controller = new AbortController();
  const ctx: TurnContext = createTurnContext({
    job: { store, job, run: enqueued.run, fence: { jobId: job.id, fencingToken: job.fencingToken }, signal: controller.signal },
    turn: turnPayload,
    workspace: {} as AgentWorkspace,
    appDatabase: {} as SqliteDatabase,
    providers: createProviderRegistry([]),
    models: fixedModels({}),
    decision: await fixedModels({}).decide(userId, CHOICE),
  });
  return { ctx, run: enqueued.run, job, controller };
}

/** O log da execucao sem o ciclo do runtime (`run.queued`, `run.retry`...): so o que o turno escreveu. */
const log = async (runId: string) => (await store.log.read(runId)).filter((entry) => !entry.type.startsWith("run.")).map((entry) => ({ type: entry.type, payload: entry.payload as Record<string, unknown> }));
const types = async (runId: string) => (await log(runId)).map((entry) => entry.type);

const reply = (text: string, extra: Partial<ClaudeCodeReply> = {}): ClaudeCodeReply => ({
  text,
  trace: { route: "model", status: "done", startedAt: "2026-12-12T00:00:00.000Z", fields: [], entries: [] },
  model: "claude-haiku-5-5",
  usage: { ...emptyUsage(), input: 120, output: 30, calls: 2 },
  costUsd: 0.0123,
  ...extra,
});

/** Um Claude Code de mentira: `script` roda no lugar do `chat`; as entradas e a configuracao com que foi criado ficam anotadas. */
function fakeClaude(script: (input: ClaudeCodeTurnInput) => Promise<ClaudeCodeReply>) {
  const chat = vi.fn(script);
  const configs: Parameters<NonNullable<Parameters<typeof createClaudeCodeProviderTurn>[0]>["createAgent"] & {}>[0][] = [];
  const provider = (env: Record<string, string | undefined> = ENV, owner: MachineOwner = ownedBy(OWNER)) =>
    createClaudeCodeProviderTurn({
      env: () => env,
      owner,
      now: () => new Date("2026-12-12T15:00:00.000Z"),
      createAgent: (config) => {
        configs.push(config);
        return { owner: config.owner, chat } satisfies ClaudeCodeChat;
      },
    });
  return { chat, configs, provider };
}

describe("o turno", () => {
  test("o nivel, o Modo rapido e o Ultracode escolhidos chegam ao Claude Code", async () => {
    const claude = fakeClaude(async () => reply("ok"));
    const { ctx } = await turn("oi");
    const choice = { provider: "claude_code", model: "haiku", effort: "xhigh", fast: true, ultracode: true } as const;

    await claude.provider().run(ctx, { ...REQUEST("oi"), choice });

    expect(claude.chat.mock.calls[0]?.[0].selection).toEqual(choice);
  });

  test("o que o pedido gravado escolheu atravessa o worker ate o Claude Code", async () => {
    const claude = fakeClaude(async () => reply("ok"));
    const model = { provider: "claude_code", model: "haiku", effort: "xhigh", fast: true, ultracode: true } as const;
    const { run } = await store.enqueueRun({ userId: OWNER, kind: "chat-turn", payload: { text: "oi", route: "model", model } });
    const handler = createChatTurnHandler({
      workspace: {} as AgentWorkspace,
      appDatabase: {} as SqliteDatabase,
      models: fixedModels({}),
      providers: [claude.provider()],
      resolveDestination: () => "model",
    });
    const worker = new AgentWorker({ store, handlers: { "chat-turn": handler }, heartbeatMs: 0 });

    await worker.tick();
    await worker.idle();
    await worker.shutdown();

    expect((await store.runs.get(run.id))?.status).toBe("succeeded");
    expect(claude.chat.mock.calls[0]?.[0].selection).toEqual(model);
  });

  test("o Claude Code recebe a mensagem como foi escrita, sem historico; o log ganha o rastro, o consumo e quem respondeu, e o resultado e o texto", async () => {
    const claude = fakeClaude(async (input) => {
      await input.onSession?.("sess-1");
      await input.observer?.assistantMessage?.({ text: "Vou ver a agenda.", toolCalls: [{ id: "toolu_1", name: "mcp__braid__list_agenda_tasks" }] });
      await input.observer?.toolStarted?.({ id: "toolu_1", name: "mcp__braid__list_agenda_tasks", label: "Listou a agenda", input: { day: "amanhã" } });
      await input.observer?.toolFinished?.({ id: "toolu_1", name: "mcp__braid__list_agenda_tasks", label: "Listou a agenda", isError: false });
      await input.observer?.assistantMessage?.({ text: "Nada amanhã.", toolCalls: [] });
      return reply("Nada amanhã.");
    });
    const { conversation } = await store.conversations.create({ userId: OWNER });
    const { ctx, run } = await turn("/context o que tenho amanhã?", { conversationId: conversation.id });

    const outcome = await claude.provider().run(ctx, REQUEST("/context o que tenho amanhã?"));

    expect(outcome).toEqual({ text: "Nada amanhã." });
    const input = claude.chat.mock.calls[0]?.[0];
    expect(input).toMatchObject({ text: "/context o que tenho amanhã?", selection: CHOICE });
    expect(input).not.toHaveProperty("resume");
    expect(input?.context).toContain(`Esta conversa tem o id ${conversation.id}`);
    expect(input?.context).toContain("Você é o Claude Code da máquina do dono");
    expect(input?.context).toContain("2026");
    expect(input?.signal).toBe(ctx.signal);

    expect(await types(run.id)).toEqual(["answered.by", "message", "tool.started", "tool.finished", "message", "usage", "answered.by"]);
    const entries = await log(run.id);
    expect(entries[0]?.payload).toEqual({ provider: "claude_code", model: "haiku", effort: "low" });
    // O `message` e a mensagem do pi (a leitura da API a reduz a papel, texto e chamadas).
    expect(entries[1]?.payload).toMatchObject({
      message: { role: "assistant", content: [{ type: "text", text: "Vou ver a agenda." }, { type: "toolCall", id: "toolu_1", name: "mcp__braid__list_agenda_tasks" }] },
    });
    expect(entries[2]?.payload).toEqual({ toolCallId: "toolu_1", name: "mcp__braid__list_agenda_tasks", args: { day: "amanhã" } });
    expect(entries[3]?.payload).toEqual({ toolCallId: "toolu_1", name: "mcp__braid__list_agenda_tasks", isError: false });
    expect(entries[4]?.payload).toMatchObject({ message: { role: "assistant", content: [{ type: "text", text: "Nada amanhã." }] } });
    expect(entries[5]?.payload).toEqual({
      provider: "claude_code",
      model: "claude-haiku-5-5",
      inputTokens: 120,
      outputTokens: 30,
      costUsd: 0.0123,
      round: 1,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
    // O modelo que o `claude` diz ter usado fecha o log como quem respondeu.
    expect(entries[6]?.payload).toEqual({ provider: "claude_code", model: "claude-haiku-5-5", effort: "low" });
  });

  test("a sessao do Claude Code fica na conversa e o turno seguinte a retoma", async () => {
    const claude = fakeClaude(async (input) => {
      await input.onSession?.(input.resume ?? "sess-1");
      return reply("ok");
    });
    const { conversation } = await store.conversations.create({ userId: OWNER, meta: { review: "auto" } });
    const first = await turn("primeiro", { conversationId: conversation.id });
    await claude.provider().run(first.ctx, REQUEST("primeiro"));
    await store.jobs.complete({ jobId: first.job.id, fencingToken: first.job.fencingToken }, { status: "succeeded", result: { text: "ok" } });

    expect((await store.conversations.get(conversation.id, OWNER))?.meta).toEqual({ review: "auto", claudeSessionId: "sess-1" });

    const second = await turn("segundo", { conversationId: conversation.id });
    await claude.provider().run(second.ctx, REQUEST("segundo"));

    expect(claude.chat.mock.calls[1]?.[0]).toMatchObject({ text: "segundo", resume: "sess-1" });
  });

  test("sem conversa o turno nao retoma nada e a nota leva o id da execucao", async () => {
    const claude = fakeClaude(async () => reply("ok"));
    const { ctx, run } = await turn("solto");

    await claude.provider().run(ctx, REQUEST("solto"));

    const input = claude.chat.mock.calls[0]?.[0];
    expect(input).not.toHaveProperty("resume");
    expect(input?.context).toContain(`Esta conversa tem o id ${run.id}`);
  });

  test("a resposta que o Claude Code deu por comando local (sem mensagem do assistente) tambem vira a mensagem final do log", async () => {
    const claude = fakeClaude(async () => reply("Context Usage 12%"));
    const { ctx, run } = await turn("/context");

    await claude.provider().run(ctx, REQUEST("/context"));

    const entries = await log(run.id);
    expect(entries.map((entry) => entry.type)).toEqual(["answered.by", "message", "usage", "answered.by"]);
    expect(entries[1]?.payload).toMatchObject({ message: { role: "assistant", content: [{ type: "text", text: "Context Usage 12%" }] } });
  });
});

test("a entrada grande de uma ferramenta (um arquivo inteiro) entra no log so pelo comeco: o log vai ao cliente", async () => {
  const claude = fakeClaude(async (input) => {
    await input.observer?.toolStarted?.({ id: "toolu_w", name: "Write", label: "Escreveu um arquivo", input: { content: "x".repeat(10_000) } });
    return reply("ok");
  });
  const { ctx, run } = await turn("escreve");

  await claude.provider().run(ctx, REQUEST("escreve"));

  const started = (await log(run.id)).find((entry) => entry.type === "tool.started");
  const args = started?.payload.args as { truncated: string };
  expect(args.truncated).toHaveLength(4_000);
  expect(args.truncated.startsWith('{"content":"xxx')).toBe(true);
});

test("a entrada do consumo soma o cache lido e gravado, como no ramo do pi", async () => {
  const claude = fakeClaude(async () => reply("ok", { usage: { ...emptyUsage(), input: 100, output: 20, cacheRead: 50, cacheWrite: 7, calls: 1 } }));
  const { ctx, run } = await turn("oi");

  await claude.provider().run(ctx, REQUEST("oi"));

  const usage = (await log(run.id)).find((entry) => entry.type === "usage");
  expect(usage?.payload).toMatchObject({
    inputTokens: 157,
    outputTokens: 20,
    round: 1,
    cacheReadTokens: 50,
    cacheWriteTokens: 7,
    cacheTtlKind: "provider_managed",
  });
});

test("um tipo de artefato pedido no claude_code: o turno responde sem erro, com as telas no prompt e sem as ferramentas de tipos", async () => {
  const claude = fakeClaude(async () => reply("Por aqui eu não crio tipos."));
  const { ctx } = await turn("cria um tipo de artefato para as minhas escaladas");

  const outcome = await claude.provider().run(ctx, REQUEST("cria um tipo de artefato para as minhas escaladas"));

  expect(outcome).toEqual({ text: "Por aqui eu não crio tipos." });
  expect(claude.configs[0]?.system).toContain("# Telas na resposta");
  expect(claude.configs[0]?.system).not.toContain("create_custom_type");
});

describe("a agenda (MCP)", () => {
  test("com o emissor do auth, o Claude Code ve a agenda por um repasse local com o token da execucao", async () => {
    const claude = fakeClaude(async () => reply("ok"));
    const { ctx } = await turn("oi");
    const leased: unknown[] = [];
    const provider = createClaudeCodeProviderTurn({
      owner: ownedBy(OWNER),
      env: () => ({ ...ENV, AUTH_INTERNAL_URL: "http://auth-internal:3700", AUTH_SERVICE_URL: "http://auth.test:3002" }),
      now: () => new Date("2026-12-12T15:00:00.000Z"),
      createIssuer: () => ({
        lease: (request) => {
          leased.push(request);
          const refused = new AbortController();
          return { token: async () => "token-da-execucao", refused: refused.signal, close: () => refused.abort() };
        },
      }),
      createAgent: (config) => {
        claude.configs.push(config);
        return { owner: config.owner, chat: claude.chat } satisfies ClaudeCodeChat;
      },
    });

    await provider.run(ctx, REQUEST("oi"));

    expect(leased).toEqual([{ userId: OWNER, runId: ctx.run.id, projectId: null, role: "organizador", destination: "app-mcp" }]);
    expect(claude.configs[0]?.agenda?.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    expect(claude.configs[0]?.agenda?.token).toBeTruthy();
    expect(claude.configs[0]?.agenda?.token).not.toBe("token-da-execucao");
    expect(claude.configs[0]?.system).toContain("Você tem ferramentas que leem, criam e editam");
    expect(claude.configs[0]?.system).toContain(CONTENT_RULE);
  });

  test("sem o emissor do auth, ele nao ve a agenda e o prompt avisa", async () => {
    const claude = fakeClaude(async () => reply("ok"));
    const { ctx } = await turn("oi");

    await claude.provider().run(ctx, REQUEST("oi"));

    expect(claude.configs[0]?.agenda).toBeUndefined();
    expect(claude.configs[0]?.system).toContain("Neste ambiente você não tem acesso à agenda");
    expect(claude.configs[0]?.system).toContain(CONTENT_RULE);
  });
});

describe("quem pode e quando", () => {
  test.each([
    ["o provedor desligado (BRAID_CLAUDE_CODE=off)", { ...ENV, BRAID_CLAUDE_CODE: "off" }],
    ["sem a chave de acesso do dono", { BRAID_CLAUDE_CODE: "on" }],
    ["uma chave que nao e de acesso", { BRAID_CLAUDE_CODE: "on", BRAID_OWNER_ACCESS_KEY: "bdk_dispositivo" }],
    ["fora de desenvolvimento sem BRAID_CLAUDE_CODE", { BRAID_OWNER_ACCESS_KEY: KEY, NODE_ENV: "production" }],
  ])("%s: o turno falha sem nova tentativa e o claude nem abre", async (_name, env) => {
    const claude = fakeClaude(async () => reply("nao devia"));
    const { ctx, run } = await turn("oi");

    const failure = await claude.provider(env).run(ctx, REQUEST("oi")).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RunFailedError);
    expect(failure).toMatchObject({ message: CLAUDE_CODE_OFF_MESSAGE, retryable: false });
    expect(claude.chat).not.toHaveBeenCalled();
    expect(await types(run.id)).toEqual([]);
  });

  test("a chave recusada pelo auth (revogada, vencida) ou o auth fora do ar desligam: o dono de antes tambem fica sem, e a chave nao vai a erro nem a log", async () => {
    const claude = fakeClaude(async () => reply("nao devia"));
    const { ctx, run } = await turn("oi");

    const failure = await claude.provider(ENV, ownedBy(undefined)).run(ctx, REQUEST("oi")).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RunFailedError);
    expect(failure).toMatchObject({ message: CLAUDE_CODE_OFF_MESSAGE, retryable: false });
    expect(JSON.stringify([(failure as Error).message, (failure as Error).stack, await log(run.id)])).not.toContain(KEY);
    expect(claude.chat).not.toHaveBeenCalled();
    expect(await types(run.id)).toEqual([]);
  });

  test("o dono e o que o auth diz agora, a cada turno: a mesma maquina muda de dono sem reiniciar", async () => {
    const claude = fakeClaude(async () => reply("ok"));
    let current: string | undefined = OWNER;
    const owner: MachineOwner = { resolve: async () => current };

    await expect(claude.provider(ENV, owner).run((await turn("um")).ctx, REQUEST("um"))).resolves.toEqual({ text: "ok" });
    current = "outra-pessoa";
    const failure = await claude.provider(ENV, owner).run((await turn("dois")).ctx, REQUEST("dois")).catch((error: unknown) => error);
    expect(failure).toMatchObject({ message: CLAUDE_CODE_OWNER_ONLY_MESSAGE });
  });

  test("a chave do dono nao chega ao agente: so o dono e o resto do ambiente", async () => {
    const claude = fakeClaude(async () => reply("ok"));
    const { ctx } = await turn("oi");

    await claude.provider().run(ctx, REQUEST("oi"));

    expect(claude.configs[0]?.owner).toBe(OWNER);
    expect(JSON.stringify(claude.configs[0]?.env?.())).not.toContain(KEY);
  });

  test("so em desenvolvimento ele liga sozinho", async () => {
    const claude = fakeClaude(async () => reply("ok"));
    const { ctx } = await turn("oi");

    await expect(claude.provider({ BRAID_OWNER_ACCESS_KEY: KEY, NODE_ENV: "development" }).run(ctx, REQUEST("oi"))).resolves.toEqual({ text: "ok" });
  });

  test("o turno de outra pessoa (nao o dono desta maquina) falha sem chegar ao claude", async () => {
    const claude = fakeClaude(async () => reply("nao devia"));
    const { ctx, run } = await turn("oi", { userId: "outra-pessoa" });

    const failure = await claude.provider().run(ctx, REQUEST("oi")).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RunFailedError);
    expect(failure).toMatchObject({ message: CLAUDE_CODE_OWNER_ONLY_MESSAGE, retryable: false });
    expect(claude.chat).not.toHaveBeenCalled();
    expect(await types(run.id)).toEqual([]);
  });

  test("o turno que volta depois de entregue ao claude (o worker caiu no meio) termina com o aviso, sem repetir", async () => {
    const dying = fakeClaude(async () => {
      throw new Error("o processo caiu");
    });
    const { ctx, run, job } = await turn("oi");
    await dying.provider().run(ctx, REQUEST("oi")).catch(() => undefined);
    expect(dying.chat).toHaveBeenCalledOnce();

    // A nova tentativa do mesmo turno: o log ja diz que o claude recebeu a mensagem.
    await store.jobs.complete({ jobId: job.id, fencingToken: job.fencingToken }, { status: "failed", error: "o processo caiu", retryable: true });
    const claude = fakeClaude(async () => reply("ok"));
    const failure = await claude.provider().run(await claim(run.id), REQUEST("oi")).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RunFailedError);
    expect(failure).toMatchObject({ message: CLAUDE_CODE_INTERRUPTED_MESSAGE, retryable: false });
    expect(claude.chat).not.toHaveBeenCalled();
  });

  test("a tentativa que caiu antes de entregar a mensagem ao claude roda normalmente na nova", async () => {
    const { run, job } = await turn("oi");
    await store.jobs.complete({ jobId: job.id, fencingToken: job.fencingToken }, { status: "failed", error: "caiu antes", retryable: true });
    const claude = fakeClaude(async () => reply("ok"));

    await expect(claude.provider().run(await claim(run.id), REQUEST("oi"))).resolves.toEqual({ text: "ok" });
  });
});

/** O contexto de uma nova tentativa do mesmo turno: outro claim do job, com o fencing token novo. */
async function claim(runId: string): Promise<TurnContext> {
  const run = await store.runs.get(runId);
  const [job] = await store.jobs.claim(["chat-turn"], 1);
  if (!run || !job) throw new Error("the retry was not claimed");
  return createTurnContext({
    job: { store, job, run, fence: { jobId: job.id, fencingToken: job.fencingToken }, signal: new AbortController().signal },
    turn: payload("oi"),
    workspace: {} as AgentWorkspace,
    appDatabase: {} as SqliteDatabase,
    providers: createProviderRegistry([]),
    models: fixedModels({}),
    decision: await fixedModels({}).decide(OWNER, CHOICE),
  });
}

describe("o fim", () => {
  test("uma falha do Claude Code depois da entrega vira falha sem nova tentativa: repetir refaria os comandos dele", async () => {
    const claude = fakeClaude(async () => {
      throw new ClaudeCodeError("Rate limit");
    });
    const { ctx } = await turn("oi");

    const failure = await claude.provider().run(ctx, REQUEST("oi")).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RunFailedError);
    expect(failure).toMatchObject({ message: "Rate limit", retryable: false });
  });

  test("o cancelamento sobe como veio, e nada mais e gravado depois dele", async () => {
    const claude = fakeClaude(async (input) => {
      await new Promise((resolve) => input.signal.addEventListener("abort", resolve, { once: true }));
      await Promise.resolve(input.observer?.toolStarted?.({ id: "toolu_1", name: "Bash", label: "Rodou um comando", input: {} })).catch(() => undefined);
      throw new Error("abortado");
    });
    const { ctx, run, controller } = await turn("oi");
    const cancelled = new RunCancelledError();

    const running = claude.provider().run(ctx, REQUEST("oi")).catch((error: unknown) => error);
    await vi.waitFor(async () => expect(await types(run.id)).toContain("answered.by"));
    controller.abort(cancelled);

    expect(await running).toBe(cancelled);
  });

  test("um worker que perdeu o lease nao grava o rastro: a recusa sobe como LeaseLostError e o log fica como estava", async () => {
    const claude = fakeClaude(async (input) => {
      // Outro worker pegou o job: o fencing token andou.
      await temp.database.execute(sql`UPDATE agent_jobs SET fencing_token = fencing_token + 1`);
      await input.observer?.toolStarted?.({ id: "toolu_1", name: "Bash", label: "Rodou um comando", input: {} });
      return reply("nao devia");
    });
    const { ctx, run } = await turn("oi");

    const failure = await claude.provider().run(ctx, REQUEST("oi")).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(LeaseLostError);
    expect(await types(run.id)).toEqual(["answered.by"]);
  });
});

describe("a origem (ADR 0082)", () => {
  test.each([
    ["mcp__braid__list_agenda_tasks", "model"],
    ["mcp__braid__create_task", "model"],
    ["ToolSearch", "model"],
    ["TodoWrite", "model"],
    ["Agent", "model"],
    ["WebFetch", "tool"],
    ["Bash", "tool"],
    ["Read", "tool"],
    ["mcp__braid__search_places", "tool"],
    ["mcp__claude_ai_Gmail__get_thread", "tool"],
    ["mcp__outro__list_tasks", "tool"],
    ["FerramentaNova", "tool"],
  ])("antes de %s rodar, a execucao fica '%s'", async (name, origin) => {
    let seen: string | undefined;
    const { ctx, run } = await turn("oi");
    const claude = fakeClaude(async (input) => {
      await input.observer?.toolStarting?.(name);
      seen = await store.runs.originOf(run.id, OWNER);
      return reply("ok");
    });
    const provider = createClaudeCodeProviderTurn({
      owner: ownedBy(OWNER),
      env: () => ({ ...ENV, AUTH_INTERNAL_URL: "http://auth-internal:3700" }),
      createIssuer: () => ({
        lease: () => ({ token: async () => "token-da-execucao", refused: new AbortController().signal, close: () => undefined }),
      }),
      createAgent: (config) => ({ owner: config.owner, chat: claude.chat }) satisfies ClaudeCodeChat,
    });

    await provider.run(ctx, REQUEST("oi"));

    expect(seen).toBe(origin);
  });
});
