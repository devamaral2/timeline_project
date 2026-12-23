import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AgentCapability, type AnyAgentTool, runAgent } from "@repo/agents";
import { AgentsStore, openAgentsDatabase, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { createFauxModel } from "@repo/agents/testing";
import { sanitizeEntries } from "@repo/sanitizer";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createReportedRunsFeature } from "./reported-runs";
import { OUTSIDE_CONTENT_REMOVED_MARK, OUTSIDE_CONTENT_RETENTION_MS } from "./remove-outside-content";

/**
 * A retencao do conteudo de fora (spec #534) como o worker a roda: a varredura das execucoes relatadas sobre o `agents.db` de
 * verdade, com uma execucao de agente que leu um e-mail e uma pagina. So a encerrada ha 30 dias muda, e so no que veio de fora.
 */
const EMAIL = "corpo do e-mail recebido";
const PAGE = "texto da pagina lida";
const OWN = "tarefa: pagar o aluguel";
const DAY = 24 * 60 * 60_000;
const start = Date.UTC(2026, 9, 1, 12, 0, 0);

let dir: string;
let store: AgentsStore;
let storeClock: number;
let sweepClock: number;
const warnings: string[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "worker-outside-content-"));
  const path = join(dir, "agents.sqlite");
  openAgentsDatabase(path).close();
  storeClock = start;
  sweepClock = start;
  warnings.length = 0;
  store = new AgentsStore(openUpToDateAgentsDatabase(path), { now: () => new Date(storeClock) });
});
afterEach(() => {
  store.database.close();
  rmSync(dir, { recursive: true, force: true });
});

const tool = (name: string, result: string): AnyAgentTool => ({
  name,
  label: name,
  description: name,
  parameters: { type: "object", properties: {} },
  execute: async () => ({ content: [{ type: "text", text: result }], details: { raw: result } }),
});
const capability: AgentCapability = { name: "teste", tools: [tool("read_email", EMAIL), tool("web_read", PAGE), tool("list_tasks", OWN)] };

/** Uma execucao que le o e-mail, a pagina e as tarefas, e responde. `finish: false`: fica aberta, com o job ainda no worker. */
async function readingRun(options: { finish?: boolean } = {}) {
  const { run } = await store.enqueueRun({ userId: "u1", kind: "agent", payload: { prompt: "leia" } });
  const [job] = await store.jobs.claim(["agent"], 1);
  if (!job) throw new Error("no job");
  const fence = { jobId: job.id, fencingToken: job.fencingToken };
  const { faux, model, streamFn, ai } = await createFauxModel();
  faux.setResponses([
    ai.fauxAssistantMessage(
      [ai.fauxToolCall("read_email", {}, { id: "c1" }), ai.fauxToolCall("web_read", {}, { id: "c2" }), ai.fauxToolCall("list_tasks", {}, { id: "c3" })],
      { stopReason: "toolUse" },
    ),
    ai.fauxAssistantMessage("Li tudo."),
  ]);
  const result = await runAgent({ store, runId: run.id, fence, prompt: "leia", model, streamFn, capabilities: [capability] });
  await store.log.append(run.id, sanitizeEntries([{ type: "usage", payload: { provider: "openai", model: "faux", inputTokens: 10, outputTokens: 2, costUsd: 0.01 } }]), fence);
  if (options.finish !== false) await store.jobs.complete(fence, { status: "succeeded", result: { text: result.text } });
  return run.id;
}

const logOf = async (runId: string) => JSON.stringify(await store.log.read(runId));

/** Liga a varredura num relogio `age` depois do comeco, ate `check` valer, e a desliga. */
async function sweep(age: number, check: () => Promise<boolean>) {
  sweepClock = start + age;
  const feature = createReportedRunsFeature({ store, logger: { warn: (message) => warnings.push(message), error() {} }, intervalMs: 5, clock: () => new Date(sweepClock) });
  await feature.start();
  const deadline = Date.now() + 5_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`a condicao nao veio a tempo ${warnings.join(" ")}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  // Mais algumas voltas: o que nao deve mudar teve a chance de mudar.
  await new Promise((resolve) => setTimeout(resolve, 30));
  await feature.stop();
}

test("so depois de 30 dias de encerrada sai o que veio de fora; a conversa, o gasto e o que e do app ficam", async () => {
  expect(OUTSIDE_CONTENT_RETENTION_MS).toBe(30 * DAY);
  const runId = await readingRun();
  const before = await store.log.read(runId);

  await sweep(29 * DAY, async () => true);
  expect(await store.log.read(runId)).toEqual(before);

  await sweep(31 * DAY, async () => !(await logOf(runId)).includes(EMAIL));
  const after = await store.log.read(runId);
  const log = JSON.stringify(after);
  expect(log).not.toContain(EMAIL);
  expect(log).not.toContain(PAGE);
  expect(log).toContain(OWN);
  expect(after).toHaveLength(before.length);
  expect(after.map((row) => [row.seq, row.type, row.createdAt])).toEqual(before.map((row) => [row.seq, row.type, row.createdAt]));
  const messages = (await store.log.transcript(runId)) as { role: string; toolName?: string; toolCallId?: string; content: unknown; details?: unknown }[];
  const results = messages.filter((message) => message.role === "toolResult");
  expect(results.map((message) => [message.toolName, message.toolCallId, message.content])).toEqual([
    ["read_email", "c1", [{ type: "text", text: OUTSIDE_CONTENT_REMOVED_MARK }]],
    ["web_read", "c2", [{ type: "text", text: OUTSIDE_CONTENT_REMOVED_MARK }]],
    ["list_tasks", "c3", [{ type: "text", text: OWN }]],
  ]);
  expect(results[0]).not.toHaveProperty("details");
  const conversation = (rows: typeof after) => rows.filter((row) => row.type !== "message" || (row.payload as { message: { role: string } }).message.role !== "toolResult");
  expect(conversation(after)).toEqual(conversation(before));
  expect(await store.runs.get(runId)).toMatchObject({ status: "succeeded", result: { text: "Li tudo." } });
});

test("a execucao aberta, e a parada numa pergunta, ficam inteiras por mais velhas que sejam", async () => {
  const open = await readingRun({ finish: false });
  const asked = await readingRun({ finish: false });
  const job = await store.jobs.forRun(asked);
  if (!job) throw new Error("no job");
  await store.jobs.complete({ jobId: job.id, fencingToken: job.fencingToken }, { status: "succeeded", result: {}, awaitingUser: true });
  const done = await readingRun();
  const before = { open: await logOf(open), asked: await logOf(asked) };

  await sweep(90 * DAY, async () => !(await logOf(done)).includes(EMAIL));

  expect(await logOf(open)).toBe(before.open);
  expect(await logOf(asked)).toBe(before.asked);
});
