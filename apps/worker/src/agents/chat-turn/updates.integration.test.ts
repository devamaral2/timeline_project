import { LeaseLostError, RunCancelledError } from "@repo/agents";
import { AgentsStore, type JobFence } from "@repo/agents/store";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "@repo/agents/testing";
import { SECRET_PLACEHOLDER, SecretMask } from "@repo/runtime";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { TouchedEntity as PortEntity } from "../domain-capability/run-updates-port";
import { createTurnUpdates } from "./updates";

/**
 * O escritor de atualizacoes do turno sobre um `agents.db` de verdade: o que ele grava, o que recusa e como protege o
 * log de um worker que perdeu o job.
 */
let temp: TempAgentsDatabase;
let store: AgentsStore;
beforeEach(() => {
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database);
});
afterEach(() => temp.cleanup());

async function startRun() {
  const { run } = await store.enqueueRun({ userId: "u1", kind: "chat-turn", payload: {} });
  const [job] = await store.jobs.claim(["chat-turn"], 1);
  if (!job) throw new Error("no job");
  const fence: JobFence = { jobId: job.id, fencingToken: job.fencingToken };
  return { run, fence };
}

const logOf = async (runId: string) => (await store.log.read(runId)).filter((entry) => !entry.type.startsWith("run."));
const shape = (entries: { type: string; payload: unknown }[]) => entries.map((entry) => [entry.type, entry.payload]);

test("write grava o dado do tipo como payload, em ordem", async () => {
  const { run, fence } = await startRun();
  const updates = createTurnUpdates({ store, runId: run.id, fence, signal: new AbortController().signal });

  await updates.write("progress", { text: "Consultando" });
  await updates.write("title", { text: "Dentista" });
  await updates.write("answered.by", { provider: "openrouter", model: "x/y", effort: "high" });

  expect(shape(await logOf(run.id))).toEqual([
    ["progress", { text: "Consultando" }],
    ["title", { text: "Dentista" }],
    ["answered.by", { provider: "openrouter", model: "x/y", effort: "high" }],
  ]);
});

test("um dado fora do esquema do tipo e recusado e nada e gravado", async () => {
  const { run, fence } = await startRun();
  const updates = createTurnUpdates({ store, runId: run.id, fence, signal: new AbortController().signal });

  await expect(updates.write("progress", { text: "" })).rejects.toThrow();
  await expect(updates.write("usage", { provider: "faux", model: "m", inputTokens: 1, outputTokens: 1, costUsd: 0 } as never)).rejects.toThrow();
  expect(await logOf(run.id)).toEqual([]);
});

test("um tipo que e do runtime (ciclo da execucao, conversa do pi) nao pode ser escrito por um destino", async () => {
  const { run, fence } = await startRun();
  const updates = createTurnUpdates({ store, runId: run.id, fence, signal: new AbortController().signal });

  await expect(updates.write("run.finished" as never, { status: "succeeded" } as never)).rejects.toThrow(/run.finished/);
  await expect(updates.write("message" as never, { role: "assistant", text: "oi" } as never)).rejects.toThrow(/message/);
  expect(await logOf(run.id)).toEqual([]);
});

test("um worker com o lease perdido nao grava: o fence e conferido em toda escrita", async () => {
  const { run, fence } = await startRun();
  const stale = createTurnUpdates({ store, runId: run.id, fence: { ...fence, fencingToken: fence.fencingToken + 1 }, signal: new AbortController().signal });

  await expect(stale.write("progress", { text: "atrasado" })).rejects.toBeInstanceOf(LeaseLostError);
  await expect(stale.recordTouched({ runId: run.id, toolCallId: "c", entities: [{ kind: "task", id: "t1", operation: "create", linkedTo: [] }] })).rejects.toBeInstanceOf(LeaseLostError);
  expect(await logOf(run.id)).toEqual([]);
});

test("withStep abre e fecha o mesmo passo como completed e devolve o que a funcao devolveu", async () => {
  const { run, fence } = await startRun();
  const updates = createTurnUpdates({ store, runId: run.id, fence, signal: new AbortController().signal });

  const value = await updates.withStep({ id: "s1", agent: "query", label: "Consultar" }, async () => 42);

  expect(value).toBe(42);
  expect(shape(await logOf(run.id))).toEqual([
    ["step.started", { id: "s1", agent: "query", label: "Consultar", status: "running" }],
    ["step.finished", { id: "s1", agent: "query", label: "Consultar", status: "completed" }],
  ]);
});

test("withStep fecha como failed quando a funcao lanca, e o erro sobe", async () => {
  const { run, fence } = await startRun();
  const updates = createTurnUpdates({ store, runId: run.id, fence, signal: new AbortController().signal });

  await expect(updates.withStep({ id: "s1", agent: "entity", label: "Gravar" }, async () => { throw new Error("quebrou"); })).rejects.toThrow("quebrou");

  const entries = await logOf(run.id);
  expect(entries.map((entry) => entry.type)).toEqual(["step.started", "step.finished"]);
  expect(entries[1]?.payload).toMatchObject({ id: "s1", status: "failed" });
});

test("withStep fecha como cancelled quando o cancelamento derrubou a funcao", async () => {
  const { run, fence } = await startRun();
  const controller = new AbortController();
  const updates = createTurnUpdates({ store, runId: run.id, fence, signal: controller.signal });

  await expect(
    updates.withStep({ id: "s1", agent: "agent", label: "Rodar" }, async () => {
      controller.abort(new RunCancelledError());
      throw new RunCancelledError();
    }),
  ).rejects.toBeInstanceOf(RunCancelledError);

  expect((await logOf(run.id))[1]?.payload).toMatchObject({ status: "cancelled" });
});

test("o passo aberto fecha uma vez so, com o codigo de erro e o resultado que quem fechou deu", async () => {
  const { run, fence } = await startRun();
  const updates = createTurnUpdates({ store, runId: run.id, fence, signal: new AbortController().signal });

  const step = await updates.startStep({ id: "q", agent: "query", label: "Consulta" });
  await step.finish("completed", { result: { columns: ["n"], rows: [[1]], truncated: false } });
  await step.finish("failed", { errorCode: "late" });

  const entries = await logOf(run.id);
  expect(entries).toHaveLength(2);
  expect(entries[1]?.payload).toMatchObject({ status: "completed", result: { columns: ["n"], rows: [[1]], truncated: false } });
});

test("withStep nao grava o fim do passo de um worker que perdeu o lease, e o erro da funcao e o que sobe", async () => {
  const { run, fence } = await startRun();
  const updates = createTurnUpdates({ store, runId: run.id, fence, signal: new AbortController().signal });

  await expect(
    updates.withStep({ id: "s", agent: "a", label: "l" }, async () => {
      await store.jobs.complete(fence, { status: "succeeded", result: {} });
      throw new Error("quebrou");
    }),
  ).rejects.toThrow("quebrou");

  expect((await logOf(run.id)).map((entry) => entry.type)).toEqual(["step.started"]);
});

test("recordTouched grava uma vez por (tipo, id, operacao) e uma nova montagem do escritor (nova tentativa) nao duplica", async () => {
  const { run, fence } = await startRun();
  const signal = new AbortController().signal;
  const first = createTurnUpdates({ store, runId: run.id, fence, signal });
  const task: PortEntity = { kind: "task", id: "t1", operation: "create", linkedTo: [{ kind: "artifact", id: "a1" }] };
  const record = (updates: typeof first, ...entities: PortEntity[]) => updates.recordTouched({ runId: run.id, toolCallId: "call", entities });

  await record(first, task);
  await record(first, task);
  await record(first, { ...task, operation: "update" });

  const retry = createTurnUpdates({ store, runId: run.id, fence, signal });
  await record(retry, task);
  await record(retry, { kind: "artifact", id: "a1", artifactType: "food", operation: "create", linkedTo: [] });

  const entries = (await logOf(run.id)).filter((entry) => entry.type === "entity.touched");
  expect(entries.map((entry) => entry.payload)).toEqual([
    task,
    { ...task, operation: "update" },
    { kind: "artifact", id: "a1", artifactType: "food", operation: "create", linkedTo: [] },
  ]);
});

test("recordTouched (a porta da capability de dominio) registra cada entidade tocada sem repetir", async () => {
  const { run, fence } = await startRun();
  const updates = createTurnUpdates({ store, runId: run.id, fence, signal: new AbortController().signal });
  const entities: PortEntity[] = [{ kind: "task", id: "t1", operation: "create", linkedTo: [] }];
  const input = { runId: run.id, toolCallId: "call-1", entities };

  await updates.recordTouched(input);
  await updates.recordTouched(input);

  expect((await logOf(run.id)).map((entry) => entry.type)).toEqual(["entity.touched"]);
  await expect(updates.recordTouched({ ...input, runId: "outra" })).rejects.toThrow(/outra/);
});

test("a mascara da execucao tira a chave da atualizacao e do passo antes de gravar", async () => {
  const { run, fence } = await startRun();
  const KEY = "ck_chave_de_mentira_0123456789";
  const mask = new SecretMask();
  mask.add(KEY);
  const updates = createTurnUpdates({ store, runId: run.id, fence, signal: new AbortController().signal, mask });

  await updates.write("progress", { text: `Consultando com ${KEY}` });
  await updates.withStep({ id: "s1", agent: "query", label: `Buscar ${KEY}` }, async (step) => {
    await step.finish("completed", { result: { columns: ["chave"], rows: [[KEY]], truncated: false } });
  });

  const stored = JSON.stringify(await logOf(run.id));
  expect(stored).not.toContain(KEY);
  expect(stored).toContain(SECRET_PLACEHOLDER);
});
