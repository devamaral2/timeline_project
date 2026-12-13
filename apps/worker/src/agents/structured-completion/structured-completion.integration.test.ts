import { ModelUnavailableError, RunCancelledError, RunFailedError, StructuredCompletionError } from "@repo/agents";
import { AgentsStore } from "@repo/agents/store";
import { createFauxModel, openTempAgentsDatabase, type TempAgentsDatabase } from "@repo/agents/testing";
import { rawSpokenCommandSchema } from "@repo/voice";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { resolveConfiguredModel, structuredCompletionFor, toRunFailure } from "./structured-completion";

/**
 * A porta `StructuredCompletion` dos pacotes de IA sobre o `completeStructured` do runtime: o que os handlers de voz e de
 * alimento recebem para falar com o modelo, com a execucao e a posse do job ja ligadas.
 */
let temp: TempAgentsDatabase;
let store: AgentsStore;

beforeEach(() => {
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database);
});
afterEach(() => temp.cleanup());

async function startRun() {
  const { run } = await store.enqueueRun({ userId: "u1", kind: "voice", payload: { transcript: "x" } });
  const [job] = await store.jobs.claim(["voice"], 1);
  if (!job) throw new Error("no job");
  return { run, fence: { jobId: job.id, fencingToken: job.fencingToken } };
}

const RAW = {
  type: "common", routineName: "Estudar", foodInputText: "", sleepHours: null, sleepScore: null, workoutKind: "free",
  workoutDurationMinutes: null, workoutCalories: null, workoutDistanceKm: null, startTimeOfDay: "", startOffsetMinutes: null,
  durationMinutes: null, endTimeOfDay: "", placeName: "",
};

describe("structuredCompletionFor", () => {
  test("devolve o valor conferido com o schema do pacote de voz, o modelo que respondeu, e grava o usage na execucao", async () => {
    const { run, fence } = await startRun();
    const resolved = await createFauxModel();
    resolved.faux.setResponses([resolved.ai.fauxAssistantMessage(JSON.stringify(RAW))]);

    const complete = structuredCompletionFor({ model: resolved, store, runId: run.id, fence, signal: new AbortController().signal });
    const answer = await complete({ system: "regras", prompt: "comecei a estudar", schema: rawSpokenCommandSchema, toolName: "task_command" });

    expect(answer.value).toEqual(RAW);
    expect(answer.model).toBe(resolved.model.id);
    expect(answer.provider).toBe(resolved.model.provider);
    const updates = await store.log.read(run.id);
    expect(updates.filter((entry) => entry.type === "usage")).toHaveLength(1);
  });

  test("o modelo recebe o prompt como mensagem do usuario e o system como instrucao", async () => {
    const { run, fence } = await startRun();
    const resolved = await createFauxModel();
    const seen: unknown[] = [];
    resolved.faux.setResponses([
      (context: unknown) => {
        seen.push(context);
        return resolved.ai.fauxAssistantMessage('{"ok":true}');
      },
    ]);

    const complete = structuredCompletionFor({ model: resolved, store, runId: run.id, fence, signal: new AbortController().signal });
    await complete({ system: "SISTEMA", prompt: "PEDIDO", schema: z.object({ ok: z.boolean() }), toolName: "t" });

    const text = JSON.stringify(seen[0]);
    expect(text).toContain("SISTEMA");
    expect(text).toContain("PEDIDO");
  });

  test("a execucao cancelada aborta a chamada com o cancelamento, e nao como falha", async () => {
    const { run, fence } = await startRun();
    const resolved = await createFauxModel();
    resolved.faux.setResponses([resolved.ai.fauxAssistantMessage('{"ok":true}')]);
    const controller = new AbortController();
    controller.abort(new RunCancelledError());

    const complete = structuredCompletionFor({ model: resolved, store, runId: run.id, fence, signal: controller.signal });

    await expect(complete({ system: "s", prompt: "p", schema: z.object({ ok: z.boolean() }), toolName: "t" })).rejects.toBeInstanceOf(RunCancelledError);
  });

  test("uma resposta que o schema nunca aceita vira falha sem nova tentativa", async () => {
    const { run, fence } = await startRun();
    const resolved = await createFauxModel();
    resolved.faux.setResponses([resolved.ai.fauxAssistantMessage('{"ok":"nao"}'), resolved.ai.fauxAssistantMessage('{"ok":"nao"}')]);

    const complete = structuredCompletionFor({ model: resolved, store, runId: run.id, fence, signal: new AbortController().signal });
    const failure = await complete({ system: "s", prompt: "p", schema: z.object({ ok: z.boolean() }), toolName: "t" }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RunFailedError);
    expect((failure as RunFailedError).retryable).toBe(false);
  });
});

describe("toRunFailure", () => {
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 };

  test.each([
    ["timeout", true],
    ["provider", false],
    ["invalid", false],
    ["overflow", false],
  ] as const)("a falha %s do modelo vira RunFailedError com retryable do proprio erro (%s)", (code, retryable) => {
    const mapped = toRunFailure(new StructuredCompletionError(code, "falhou", usage, retryable));
    expect(mapped).toBeInstanceOf(RunFailedError);
    expect((mapped as RunFailedError).retryable).toBe(retryable);
  });

  test("o modelo que nao existe nao tem nova tentativa; o resto passa como estava", () => {
    const unavailable = toRunFailure(new ModelUnavailableError("sem chave"));
    expect(unavailable).toBeInstanceOf(RunFailedError);
    expect((unavailable as RunFailedError).retryable).toBe(false);

    const other = new RunCancelledError();
    expect(toRunFailure(other)).toBe(other);
  });
});

describe("resolveConfiguredModel", () => {
  test("sem provedor ou modelo no ambiente a execucao falha dizendo o que falta, sem nova tentativa", async () => {
    for (const config of [{}, { provider: "openrouter" }, { model: "x" }]) {
      const failure = await resolveConfiguredModel(config).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(RunFailedError);
      expect((failure as RunFailedError).retryable).toBe(false);
      expect((failure as RunFailedError).message).toMatch(/AGENT_LLM_PROVIDER/);
    }
  });

  test("um modelo fora do catalogo e recusado com a razao, sem nova tentativa", async () => {
    const failure = await resolveConfiguredModel({ provider: "openrouter", model: "nao/existe" }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(RunFailedError);
    expect((failure as RunFailedError).retryable).toBe(false);
    expect((failure as RunFailedError).message).toMatch(/not in the catalog/);
  });

  test("devolve o modelo que o resolvedor do ambiente entrega", async () => {
    const resolved = await createFauxModel();
    const got = await resolveConfiguredModel({ provider: "teste", model: "faux", resolveModel: async () => resolved });
    expect(got.model).toBe(resolved.model);
  });
});
