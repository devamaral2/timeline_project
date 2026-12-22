import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { createFauxModel } from "@repo/agents/testing";
import type { ProjectDto } from "@repo/contracts";
import { type ClaudeCodeChat, ClaudeCodeError, type ClaudeCodeReply, type ClaudeCodeTurnInput, emptyUsage } from "@repo/claude-code";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { AgentsStoreRequestSource, RequestReadModel } from "../../apps/api/src/api-core/requests/compat";
import { createClaudeCodeProviderTurn } from "../../apps/worker/src/agents/chat-turn/claude-code/claude-code-turn";
import { type ApiWorkerSeam, startApiWorkerSeam } from "../integration/api-worker-seam";

/**
 * O turno `claude_code` de ponta a ponta na costura API + worker, com um Claude Code de mentira no lugar do `claude`: o worker
 * pega o `chat-turn`, o provedor conduz o agente e grava o rastro no `agents.db`, e a API entrega o log (`/updates`) e a forma
 * compativel (`RequestDto`). Os destinos sao os de producao: a rota `model` vai ao destino `model` (S12), que entrega o turno ao
 * provedor `claude_code`; so o `claude` e de mentira.
 */
let seam: ApiWorkerSeam;
const stores: AgentsStore[] = [];
const OWNER = "claude-owner";
const PROJECT = "PC00000000000000000000001";
const PERSONAL: ProjectDto = { id: PROJECT, name: "diario", personal: true, glyph: "wave", glyphChosen: false, hue: null };
const CHOICE = { provider: "claude_code", model: "haiku", effort: "low" } as const;

beforeAll(async () => {
  // Lease folgado: a API e o worker dividem a thread do teste.
  seam = await startApiWorkerSeam({ leaseMs: 6000 });
}, 120_000);
afterEach(() => seam.stopWorkers());
afterAll(async () => {
  for (const store of stores) store.database.close();
  await seam.close();
});

function enqueuer() {
  const store = new AgentsStore(openUpToDateAgentsDatabase(seam.agentsPath));
  stores.push(store);
  return store;
}

const reply = (text: string): ClaudeCodeReply => ({
  text,
  trace: { route: "model", status: "done", startedAt: "2026-12-12T00:00:00.000Z", fields: [], entries: [] },
  model: "claude-haiku-5-5",
  usage: { ...emptyUsage(), input: 120, output: 30, calls: 2 },
  costUsd: 0.0123,
});

function turns(script: (input: ClaudeCodeTurnInput) => Promise<ClaudeCodeReply>, env: Record<string, string> = { BRAID_OWNER_ACCESS_KEY: `bak_${OWNER}`, BRAID_CLAUDE_CODE: "on" }) {
  const seen: ClaudeCodeTurnInput[] = [];
  const providers = [
    createClaudeCodeProviderTurn({
      env: () => env,
      // O auth de mentira: a chave `bak_<usuario>` e do `<usuario>`.
      owner: { resolve: async () => env.BRAID_OWNER_ACCESS_KEY?.replace(/^bak_/, "") },
      createAgent: (config): ClaudeCodeChat => ({
        owner: config.owner,
        chat: async (input) => {
          seen.push(input);
          return script(input);
        },
      }),
    }),
  ];
  // Os destinos e a roteadora sao os de producao: a rota `model` vai ao destino `model`, que entrega o turno a este provedor.
  return { seen, chatTurn: { providers } };
}

test("o turno do Claude Code grava o rastro, o consumo e quem respondeu; a API o entrega e a forma compativel o le", async () => {
  const store = enqueuer();
  const { seen, chatTurn } = turns(async (input) => {
    await input.onSession?.("sess-seam");
    await input.observer?.assistantMessage?.({ text: "Vou ver a agenda.", toolCalls: [{ id: "toolu_1", name: "mcp__braid__list_agenda_tasks" }] });
    await input.observer?.toolStarted?.({ id: "toolu_1", name: "mcp__braid__list_agenda_tasks", label: "Listou a agenda", input: { day: "amanhã" } });
    await input.observer?.toolFinished?.({ id: "toolu_1", name: "mcp__braid__list_agenda_tasks", label: "Listou a agenda", isError: false });
    await input.observer?.assistantMessage?.({ text: "Nada amanhã.", toolCalls: [] });
    return reply("Nada amanhã.");
  });
  const { conversation } = await store.conversations.create({ userId: OWNER, projectId: PROJECT, title: "Ja tem nome" });
  const { run } = await store.enqueueTurn(conversation.id, { userId: OWNER, turnId: "c1", payload: { text: "o que tenho amanhã?", route: "model", model: CHOICE } });

  await seam.startWorker({ resolved: await createFauxModel(), chatTurn });
  const done = await seam.finished(OWNER, run.id);

  expect(done.status).toBe("succeeded");
  expect(seen).toHaveLength(1);
  expect(seen[0]).toMatchObject({ text: "o que tenho amanhã?", selection: CHOICE });
  expect((await store.runs.get(run.id))?.result).toEqual({ text: "Nada amanhã." });
  expect((await store.conversations.get(conversation.id, OWNER))?.meta).toMatchObject({ claudeSessionId: "sess-seam" });

  // O log como a API o entrega: a conversa do pi chega reduzida a papel, texto e chamadas.
  const page = await seam.call<{ items: { type: string; data: Record<string, unknown> }[] }>(OWNER, "GET", `/api/agent-runs/${run.id}/updates?after=0&limit=500`);
  const items = page.json.items.filter((item) => item.type !== "run.queued");
  expect(items.map((item) => item.type)).toEqual(["answered.by", "message", "tool.started", "tool.finished", "message", "usage", "answered.by", "run.finished"]);
  expect(items[0]?.data).toEqual({ provider: "claude_code", model: "haiku", effort: "low" });
  expect(items[1]?.data).toEqual({ role: "assistant", text: "Vou ver a agenda.", toolCalls: [{ id: "toolu_1", name: "mcp__braid__list_agenda_tasks" }] });
  expect(items[2]?.data).toEqual({ toolCallId: "toolu_1", name: "mcp__braid__list_agenda_tasks", args: { day: "amanhã" } });
  expect(items[3]?.data).toEqual({ toolCallId: "toolu_1", name: "mcp__braid__list_agenda_tasks", isError: false });
  expect(items[4]?.data).toEqual({ role: "assistant", text: "Nada amanhã." });
  expect(items[5]?.data).toEqual({
    provider: "claude_code",
    model: "claude-haiku-5-5",
    inputTokens: 120,
    outputTokens: 30,
    costUsd: 0.0123,
    round: 1,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  });
  expect(items[6]?.data).toEqual({ provider: "claude_code", model: "claude-haiku-5-5", effort: "low" });

  // A forma compativel: a resposta, quem respondeu, o consumo e a ferramenta no rastro.
  const model = new RequestReadModel(new AgentsStoreRequestSource(store), {
    project: async () => PERSONAL,
    createdByRun: async () => ({ tasks: [], artifacts: [] }),
    describe: async () => new Map(),
  });
  const lookup = await model.get(OWNER, conversation.id);
  if (!lookup.found) throw new Error(`pedido nao encontrado: ${lookup.reason}`);
  expect(lookup.request).toMatchObject({ status: "completed", message: "Nada amanhã." });
  expect(lookup.request.trace?.entries.filter((entry) => entry.kind === "tool").map((entry) => [entry.id, entry.source, entry.status])).toEqual([
    ["toolu_1", "mcp__braid__list_agenda_tasks", "done"],
  ]);
  expect(lookup.request.trace?.fields).toEqual(expect.arrayContaining([{ label: "Modelo", value: "claude-haiku-5-5" }, { label: "Tokens de entrada", value: "120" }]));
});

test("o turno seguinte da conversa retoma a sessao do Claude Code, sem mandar o historico", async () => {
  const store = enqueuer();
  const { seen, chatTurn } = turns(async (input) => {
    await input.onSession?.(input.resume ?? "sess-1");
    return reply(`resposta a ${input.text}`);
  });
  const { conversation } = await store.conversations.create({ userId: OWNER, projectId: PROJECT, title: "Ja tem nome" });
  const first = await store.enqueueTurn(conversation.id, { userId: OWNER, turnId: "r1", payload: { text: "um", route: "model", model: CHOICE } });
  const second = await store.enqueueTurn(conversation.id, { userId: OWNER, turnId: "r2", payload: { text: "dois", route: "model", model: CHOICE } });

  await seam.startWorker({ resolved: await createFauxModel(), chatTurn });
  await seam.finished(OWNER, first.run.id);
  await seam.finished(OWNER, second.run.id);

  expect(seen.map((input) => [input.text, input.resume])).toEqual([["um", undefined], ["dois", "sess-1"]]);
});

test("a falha do Claude Code fecha a execucao sem nova tentativa; o pedido de outra pessoa nem chega a ele", async () => {
  const store = enqueuer();
  const { seen, chatTurn } = turns(async () => {
    throw new ClaudeCodeError("Rate limit");
  });
  const failing = await store.enqueueRun({ userId: OWNER, kind: "chat-turn", payload: { text: "oi", route: "model", model: CHOICE } });
  const stranger = await store.enqueueRun({ userId: "outra-pessoa", kind: "chat-turn", payload: { text: "oi", route: "model", model: CHOICE } });

  await seam.startWorker({ resolved: await createFauxModel(), chatTurn });
  const failed = await seam.finished(OWNER, failing.run.id);
  const refused = await seam.finished("outra-pessoa", stranger.run.id);

  expect(failed.status).toBe("failed");
  expect((await store.runs.get(failing.run.id))?.error).toBe("Rate limit");
  expect((await store.jobs.forRun(failing.run.id))?.attempts).toBe(1);
  expect(refused.status).toBe("failed");
  expect((await store.runs.get(stranger.run.id))?.error).toMatch(/só atende o dono/);
  expect(seen.map((input) => input.text)).toEqual(["oi"]);
});
