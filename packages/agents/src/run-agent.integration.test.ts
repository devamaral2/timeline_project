import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentsStore } from "./agents-store";
import type { AgentCapability } from "./capability";
import { LeaseLostError, RunCancelledError, RunFailedError } from "./errors";
import type { AnyAgentTool } from "./pi";
import { runAgent } from "./run-agent";
import type { SecretRedactor } from "./run-log-writer";
import { createFauxModel, systemSeenBy } from "./testing/faux";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing/temp-database";

const LEASE_MS = 1000;
let temp: TempAgentsDatabase;
let store: AgentsStore;
let clock: number;

beforeEach(() => {
  clock = Date.UTC(2026, 11, 11, 12, 0, 0);
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { now: () => new Date(clock), leaseMs: LEASE_MS, retryDelayMs: () => 0 });
});
afterEach(() => temp.cleanup());

interface Deferred<T = void> {
  promise: Promise<T>;
  resolve(value: T): void;
}
function deferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Enfileira uma execucao e pega o job, como o worker faz. */
async function startRun(kind = "agent") {
  const { run } = await store.enqueueRun({ userId: "u1", kind, payload: { prompt: "oi" } });
  const [job] = await store.jobs.claim([kind], 1);
  if (!job) throw new Error("no job");
  return { run, job, fence: { jobId: job.id, fencingToken: job.fencingToken } };
}

/** Pega o job de novo depois de o lease vencer: o worker que assume a execucao. */
async function takeOver() {
  clock += LEASE_MS + 1;
  await store.jobs.recover();
  const [job] = await store.jobs.claim(["agent"], 1);
  if (!job) throw new Error("no job to take over");
  return { job, fence: { jobId: job.id, fencingToken: job.fencingToken } };
}

function tool(name: string, execute: AnyAgentTool["execute"], extra: Partial<AnyAgentTool> = {}): AnyAgentTool {
  return {
    name,
    label: name,
    description: name,
    parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
    execute,
    ...extra,
  };
}
const text = (value: string) => ({ content: [{ type: "text" as const, text: value }], details: null });
const capabilityOf = (...tools: AnyAgentTool[]): AgentCapability => ({ name: "teste", tools });

const eventTypes = async (runId: string) => (await store.log.read(runId)).map((event) => event.type);

describe("execucao de um agente", () => {
  it("roda o ciclo completo e grava o log em ordem, com a mensagem do assistente antes da ferramenta", async () => {
    const { run, fence } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    const seenByTool: string[][] = [];
    const lookup = tool("lookup", async (id, params: { text: string }) => {
      // A ferramenta ja encontra a mensagem do assistente (com a chamada dela) gravada.
      seenByTool.push(await eventTypes(run.id));
      return text(`achei ${params.text} (${id})`);
    });
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("lookup", { text: "reuniao" }, { id: "call-1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage("Reuniao encontrada."),
    ]);

    const result = await runAgent({
      store,
      runId: run.id,
      fence,
      prompt: "ache a reuniao",
      model,
      streamFn,
      capabilities: [capabilityOf(lookup)],
    });

    expect(result).toMatchObject({ text: "Reuniao encontrada.", turns: 2, resumed: false });
    const events = await store.log.read(run.id);
    expect(events.map((event) => event.seq)).toEqual(events.map((_, index) => index + 1));
    const types = events.map((event) => event.type);
    expect(types.filter((type) => type !== "text")).toEqual([
      "run.queued",
      "message", // sistema
      "message", // usuario
      "message", // assistente, com a chamada
      "tool.started",
      "tool.finished",
      "message", // resultado da ferramenta
      "message", // assistente, a resposta
    ]);
    expect(seenByTool[0]).toEqual(["run.queued", "message", "message", "message", "tool.started"]);
    expect(await store.log.transcript(run.id)).toHaveLength(5);
  });

  it("chama onAssistantMessage a cada rodada antes da ferramenta e acumula cache no resultado", async () => {
    const { run, fence } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    const seenRounds: number[] = [];
    const roundsBeforeTool: number[] = [];
    const lookup = tool("lookup", async () => {
      roundsBeforeTool.push(seenRounds.length);
      return text("ok");
    });
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("lookup", { text: "a" }, { id: "c1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage("feito"),
    ]);

    const result = await runAgent({
      store,
      runId: run.id,
      fence,
      prompt: "va",
      model,
      streamFn,
      sessionId: "sess-cache",
      capabilities: [capabilityOf(lookup)],
      onAssistantMessage: (_message, round) => {
        seenRounds.push(round);
      },
    });

    expect(seenRounds).toEqual([1, 2]);
    expect(roundsBeforeTool).toEqual([1]);
    expect(result.usage.cacheRead).toBeGreaterThanOrEqual(0);
    expect(result.usage.cacheWrite).toBeGreaterThanOrEqual(0);
  });

  it("junta os deltas de texto em poucas linhas, que somadas dao a resposta", async () => {
    const { run, fence } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    const answer = "palavra ".repeat(200);
    faux.setResponses([ai.fauxAssistantMessage(answer)]);

    await runAgent({ store, runId: run.id, fence, prompt: "fale", model, streamFn, deltaFlushChars: 500 });

    const deltas = (await store.log.read(run.id)).filter((event) => event.type === "text");
    expect(deltas.map((event) => (event.payload as { delta: string }).delta).join("")).toBe(answer);
    expect(deltas.length).toBeLessThan(10);
  });

  it("uma resposta com erro do provedor nao entra na transcricao e a execucao falha, podendo repetir", async () => {
    const { run, fence } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    faux.setResponses([ai.fauxAssistantMessage("", { stopReason: "error", errorMessage: "provedor fora" })]);

    await expect(runAgent({ store, runId: run.id, fence, prompt: "oi", model, streamFn })).rejects.toThrow(
      new RunFailedError("provedor fora"),
    );

    const events = await store.log.read(run.id);
    expect(events.map((event) => event.type)).toContain("message.discarded");
    // So a transcricao boa: a mensagem de sistema (a regra do conteudo de fora vai em todo agente) e a do usuario.
    expect(await store.log.transcript(run.id)).toHaveLength(2);
  });

  it("o teto de turnos falha a execucao sem nova tentativa", async () => {
    const { run, fence } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    const noop = tool("noop", async () => text("ok"));
    faux.setResponses(
      [1, 2, 3].map((n) =>
        ai.fauxAssistantMessage([ai.fauxToolCall("noop", { text: "x" }, { id: `c${n}` })], { stopReason: "toolUse" }),
      ),
    );

    await expect(
      runAgent({ store, runId: run.id, fence, prompt: "loop", model, streamFn, capabilities: [capabilityOf(noop)], maxTurns: 2 }),
    ).rejects.toMatchObject({ name: "RunFailedError", retryable: false });
  });
});

describe("retomada depois de uma queda", () => {
  it("o worker que assume re-executa a chamada sem resposta com o mesmo toolCallId e termina a execucao", async () => {
    const { run, fence: fenceA } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    const calls: string[] = [];
    const hang = deferred();
    // A primeira vez a ferramenta nao volta (o processo caiu no meio); na segunda, responde.
    const slow = tool("slow", async (id) => {
      calls.push(id);
      if (calls.length === 1) await hang.promise;
      return text(`feito ${id}`);
    });
    const capabilities = [capabilityOf(slow)];
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("slow", { text: "x" }, { id: "call-1" })], { stopReason: "toolUse" }),
    ]);

    const workerA = runAgent({ store, runId: run.id, fence: fenceA, prompt: "va", model, streamFn, capabilities });
    const lostA = workerA.then(
      () => "terminou",
      (error: unknown) => error,
    );
    await waitFor(() => calls.length === 1);

    // O worker A some: o lease vence, e B assume.
    const { fence: fenceB } = await takeOver();
    faux.setResponses([ai.fauxAssistantMessage("Tudo certo.")]);
    const resultB = await runAgent({ store, runId: run.id, fence: fenceB, prompt: "va", model, streamFn, capabilities });
    await store.jobs.complete(fenceB, { status: "succeeded", result: resultB });

    expect(calls).toEqual(["call-1", "call-1"]);
    expect(resultB).toMatchObject({ text: "Tudo certo.", resumed: true });
    const transcript = (await store.log.transcript(run.id)) as { role: string; toolCallId?: string }[];
    expect(transcript.map((message) => message.role)).toEqual(["system", "user", "assistant", "toolResult", "assistant"]);
    expect(transcript[3]?.toolCallId).toBe("call-1");
    expect(await eventTypes(run.id)).toContain("run.resumed");

    // O worker A acorda tarde: o que ele tenta gravar e recusado e a execucao dele termina com a perda do lease.
    const before = await store.log.read(run.id);
    hang.resolve();
    expect(await lostA).toBeInstanceOf(LeaseLostError);
    expect(await store.log.read(run.id)).toEqual(before);
    expect(await store.runs.get(run.id)).toMatchObject({ status: "succeeded" });
  });

  it("o que `systemUpdate` devolve entre as rodadas vira mensagem de sistema, gravada, e o modelo a le na chamada seguinte", async () => {
    const { run, fence } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    const prompts: string[] = [];
    const answer = (message: ReturnType<typeof ai.fauxAssistantMessage>) => ((context: Parameters<typeof systemSeenBy>[0]) => (prompts.push(systemSeenBy(context).text), message)) as never;
    const call = (id: string) => answer(ai.fauxAssistantMessage([ai.fauxToolCall("t", { text: "x" }, { id })], { stopReason: "toolUse" }));
    faux.setResponses([call("c1"), call("c2"), answer(ai.fauxAssistantMessage("fim"))]);

    await runAgent({
      store, runId: run.id, fence, prompt: "va", model, streamFn, instructions: "BASE",
      capabilities: [capabilityOf(tool("t", async () => text("ok")))],
      systemUpdate: async (prompt) => (prompt.includes("REGRA NOVA") ? undefined : "REGRA NOVA"),
    });

    expect(prompts.map((prompt) => prompt.split("REGRA NOVA").length - 1)).toEqual([0, 1, 1]);
    const transcript = (await store.log.transcript(run.id)) as { role: string }[];
    expect(transcript.map((message) => message.role)).toEqual(["system", "user", "assistant", "toolResult", "system", "assistant", "toolResult", "assistant"]);
  });

  it("o erro de `systemUpdate` derruba a execucao como veio, sem chamar o modelo de novo", async () => {
    const { run, fence } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    faux.setResponses([ai.fauxAssistantMessage([ai.fauxToolCall("t", { text: "x" }, { id: "c1" })], { stopReason: "toolUse" }), ai.fauxAssistantMessage("nao devia")]);
    const refused = new Error("barrado");

    const running = runAgent({
      store, runId: run.id, fence, prompt: "va", model, streamFn,
      capabilities: [capabilityOf(tool("t", async () => text("ok")))],
      systemUpdate: async () => {
        throw refused;
      },
    });

    await expect(running).rejects.toBe(refused);
    expect(faux.state.callCount).toBe(1);
  });

  it("o cancelamento durante o `systemUpdate` termina a execucao como cancelada, e nao com o erro da leitura interrompida", async () => {
    const { run, fence } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    faux.setResponses([ai.fauxAssistantMessage([ai.fauxToolCall("t", { text: "x" }, { id: "c1" })], { stopReason: "toolUse" })]);
    const controller = new AbortController();
    const cancelled = new RunCancelledError();

    const running = runAgent({
      store, runId: run.id, fence, prompt: "va", model, streamFn, signal: controller.signal,
      capabilities: [capabilityOf(tool("t", async () => text("ok")))],
      systemUpdate: async (_prompt, signal) => {
        controller.abort(cancelled);
        signal?.throwIfAborted();
        return undefined;
      },
    });

    await expect(running).rejects.toBe(cancelled);
    expect(faux.state.callCount).toBe(1);
  });

  it("na retomada, `systemUpdate` roda antes da primeira chamada ao modelo", async () => {
    const { run, fence: fenceA } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    const hang = deferred();
    let calls = 0;
    const capabilities = [capabilityOf(tool("slow", async () => {
      calls += 1;
      if (calls === 1) await hang.promise;
      return text("feito");
    }))];
    faux.setResponses([ai.fauxAssistantMessage([ai.fauxToolCall("slow", { text: "x" }, { id: "c1" })], { stopReason: "toolUse" })]);
    const lost = runAgent({ store, runId: run.id, fence: fenceA, prompt: "va", model, streamFn, capabilities }).catch((error: unknown) => error);
    await waitFor(() => calls === 1);

    const { fence } = await takeOver();
    const prompts: string[] = [];
    faux.setResponses([((context: Parameters<typeof systemSeenBy>[0]) => (prompts.push(systemSeenBy(context).text), ai.fauxAssistantMessage("fim"))) as never]);
    await runAgent({ store, runId: run.id, fence, prompt: "va", model, streamFn, capabilities, systemUpdate: async (now) => (now.includes("REGRA NOVA") ? undefined : "REGRA NOVA") });
    hang.resolve();
    await lost;

    expect(prompts).toEqual([expect.stringContaining("REGRA NOVA")]);
  });

  it("uma ferramenta marcada replay never nao roda de novo: o modelo recebe o aviso", async () => {
    const { run, fence: fenceA } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    let runs = 0;
    const hang = deferred();
    const charge = tool(
      "charge",
      async () => {
        runs += 1;
        await hang.promise;
        return text("cobrado");
      },
      { replay: "never" },
    );
    const capabilities = [capabilityOf(charge)];
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("charge", { text: "x" }, { id: "call-1" })], { stopReason: "toolUse" }),
    ]);
    const workerA = runAgent({ store, runId: run.id, fence: fenceA, prompt: "cobre", model, streamFn, capabilities });
    workerA.catch(() => undefined);
    await waitFor(() => runs === 1);

    const { fence: fenceB } = await takeOver();
    let seen = "";
    faux.setResponses([
      (context) => {
        const last = context.messages.at(-1) as { content: { text: string }[]; isError: boolean };
        seen = `${last.isError}:${last.content[0]?.text}`;
        return ai.fauxAssistantMessage("ok");
      },
    ]);
    await runAgent({ store, runId: run.id, fence: fenceB, prompt: "cobre", model, streamFn, capabilities });

    expect(runs).toBe(1);
    expect(seen).toMatch(/^true:The call to charge was interrupted by a restart/);
    expect(seen).toContain("may have already taken effect");
    hang.resolve();
  });

  it("uma tentativa que falhou antes de qualquer resposta boa recomeca da mensagem do usuario", async () => {
    const { run, fence: fenceA } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    faux.setResponses([ai.fauxAssistantMessage("", { stopReason: "error", errorMessage: "queda de rede" })]);
    await expect(runAgent({ store, runId: run.id, fence: fenceA, prompt: "oi", model, streamFn })).rejects.toBeInstanceOf(
      RunFailedError,
    );

    const { fence: fenceB } = await takeOver();
    faux.setResponses([ai.fauxAssistantMessage("oi de volta")]);
    const result = await runAgent({ store, runId: run.id, fence: fenceB, prompt: "oi", model, streamFn });

    expect(result).toMatchObject({ text: "oi de volta", resumed: true });
    const roles = ((await store.log.transcript(run.id)) as { role: string }[]).map((message) => message.role);
    expect(roles).toEqual(["system", "user", "assistant"]);
  });

  it("uma execucao cuja resposta final ja foi gravada termina sem chamar o modelo de novo", async () => {
    const { run, fence: fenceA } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    faux.setResponses([ai.fauxAssistantMessage("pronto")]);
    await runAgent({ store, runId: run.id, fence: fenceA, prompt: "oi", model, streamFn });
    // A tentativa caiu depois da resposta e antes de fechar o job.
    const { fence: fenceB } = await takeOver();
    const callsBefore = faux.state.callCount;

    const result = await runAgent({ store, runId: run.id, fence: fenceB, prompt: "oi", model, streamFn });

    expect(result).toMatchObject({ text: "pronto", resumed: true });
    expect(faux.state.callCount).toBe(callsBefore);
  });

  it("a resposta vazia por falta de espaco falha com o motivo, tambem na retomada que ja a encontra gravada", async () => {
    const { run, fence: fenceA } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    faux.setResponses([ai.fauxAssistantMessage([], { stopReason: "length" })]);
    const noRoom = { name: "RunFailedError", retryable: false, message: expect.stringMatching(/^model_no_room: /) };

    await expect(runAgent({ store, runId: run.id, fence: fenceA, prompt: "oi", model, streamFn })).rejects.toMatchObject(noRoom);
    const { fence: fenceB } = await takeOver();
    await expect(runAgent({ store, runId: run.id, fence: fenceB, prompt: "oi", model, streamFn })).rejects.toMatchObject(noRoom);

    expect(faux.state.callCount).toBe(1);
  });

  it("o worker que perdeu o lease antes de gravar a resposta nao executa a ferramenta", async () => {
    const { run, fence: fenceA } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    const release = deferred();
    let executed = 0;
    const sideEffect = tool("side_effect", async () => {
      executed += 1;
      return text("feito");
    });
    faux.setResponses([
      async () => {
        await release.promise;
        return ai.fauxAssistantMessage([ai.fauxToolCall("side_effect", { text: "x" }, { id: "call-1" })], {
          stopReason: "toolUse",
        });
      },
    ]);
    const workerA = runAgent({
      store,
      runId: run.id,
      fence: fenceA,
      prompt: "va",
      model,
      streamFn,
      capabilities: [capabilityOf(sideEffect)],
    });
    const outcomeA = workerA.then(
      () => "terminou",
      (error: unknown) => error,
    );
    await waitFor(() => faux.state.callCount === 1);

    await takeOver();
    release.resolve();

    expect(await outcomeA).toBeInstanceOf(LeaseLostError);
    expect(executed).toBe(0);
  });
});

describe("cancelamento", () => {
  it("o AbortSignal chega a ferramenta em andamento e a execucao termina cancelada, sem gravar mais nada", async () => {
    const { run, fence } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    const controller = new AbortController();
    let toolSignal: AbortSignal | undefined;
    let started = false;
    const waits = tool("waits", async (_id, _params, signal) => {
      toolSignal = signal;
      started = true;
      await new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
      return text("interrompida");
    });
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("waits", { text: "x" }, { id: "call-1" })], { stopReason: "toolUse" }),
    ]);
    const running = runAgent({
      store,
      runId: run.id,
      fence,
      signal: controller.signal,
      prompt: "espere",
      model,
      streamFn,
      capabilities: [capabilityOf(waits)],
    });
    const outcome = running.then(
      () => "terminou",
      (error: unknown) => error,
    );
    await waitFor(() => started);
    const before = await store.log.read(run.id);

    controller.abort(new RunCancelledError());

    expect(await outcome).toBeInstanceOf(RunCancelledError);
    expect(toolSignal?.aborted).toBe(true);
    const types = (await store.log.read(run.id)).slice(before.length).map((event) => event.type);
    expect(types).not.toContain("message");
  });

  it("o cancelamento que chega enquanto a transcricao e lida nao deixa o modelo nem as ferramentas rodarem", async () => {
    const { run, fence } = await startRun();
    const { faux, model, streamFn } = await createFauxModel();
    const controller = new AbortController();
    const transcript = store.log.transcript.bind(store.log);
    store.log.transcript = async (runId) => {
      const messages = await transcript(runId);
      controller.abort(new RunCancelledError());
      return messages;
    };

    await expect(
      runAgent({ store, runId: run.id, fence, signal: controller.signal, prompt: "oi", model, streamFn }),
    ).rejects.toBeInstanceOf(RunCancelledError);
    expect(faux.state.callCount).toBe(0);
  });

  it("um signal ja abortado nem chama o modelo", async () => {
    const { run, fence } = await startRun();
    const { faux, model, streamFn } = await createFauxModel();
    const controller = new AbortController();
    controller.abort(new RunCancelledError());

    await expect(
      runAgent({ store, runId: run.id, fence, signal: controller.signal, prompt: "oi", model, streamFn }),
    ).rejects.toBeInstanceOf(RunCancelledError);
    expect(faux.state.callCount).toBe(0);
  });
});

async function waitFor(condition: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("waitFor: timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("segredos da execucao", () => {
  const KEY = "ck_live_0123456789abcdef";

  it("a chave partida entre os pedacos da resposta, e no corte do texto juntado, nao chega ao log nem ao resultado", async () => {
    const { run, fence } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    // A forma da `SecretMask` de `@repo/runtime`, para um segredo so.
    const mask: SecretRedactor = {
      text: (value) => value.split(KEY).join("[oculta]"),
      holdback: (value) => Array.from({ length: KEY.length }, (_, length) => length).reverse().find((length) => length > 0 && value.endsWith(KEY.slice(0, length))) ?? 0,
      deep: <T,>(value: T): T => JSON.parse(JSON.stringify(value).split(KEY).join("[oculta]")) as T,
    };
    // Varias posicoes da chave em relacao ao corte de `deltaFlushChars`, e os deltas do provedor roteirizado cortando dentro dela.
    const answer = Array.from({ length: 12 }, (_, index) => `${"x".repeat(index + 3)} ${KEY}`).join(" ");
    faux.setResponses([ai.fauxAssistantMessage(answer)]);

    const result = await runAgent({ store, runId: run.id, fence, model, streamFn, instructions: "i", capabilities: [], active: [], prompt: "oi", deltaFlushChars: 10, redact: mask });

    const log = await store.log.read(run.id);
    const streamed = log.filter((event) => event.type === "text").map((event) => (event.payload as { delta: string }).delta);
    expect(streamed.length).toBeGreaterThan(1);
    expect(streamed.join("")).toBe(mask.text(answer));
    expect(result.text).toBe(mask.text(answer));
    expect(JSON.stringify(log)).not.toContain(KEY);
  });
});

describe("segredos de formato conhecido no registro", () => {
  // Inventados; o prefixo vai montado para nao parecer uma chave de verdade a quem varre o repositorio.
  const TOKEN = ["gh", "p_", "Q7mZ2vK9pL4xT8wR3nB6yH1cJ5dS0aG2eUfV"].join("");
  const MARK = "[REDACTED:api_key]";
  const PERSONAL = "CPF 529.982.247-25, cartao 4111 1111 1111 1111";

  it("o token de uma saida de ferramenta nao e gravado nem na chamada seguinte dela, e o dado pessoal fica", async () => {
    const { run, fence } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    const lookup = tool("lookup", async () => text(`token=${TOKEN}\n${PERSONAL}`));
    let live = "";
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("lookup", { text: "a" }, { id: "c1" })], { stopReason: "toolUse" }),
      (context) => {
        live = JSON.stringify(context.messages);
        return ai.fauxAssistantMessage([ai.fauxToolCall("lookup", { text: `use ${TOKEN}` }, { id: "c2" })], { stopReason: "toolUse" });
      },
      ai.fauxAssistantMessage(`o token e ${TOKEN} e o ${PERSONAL}`),
    ]);

    const result = await runAgent({ store, runId: run.id, fence, prompt: "va", model, streamFn, capabilities: [capabilityOf(lookup)], deltaFlushChars: 5 });

    // O modelo desta tentativa ve o que a ferramenta devolveu; o registro, nao.
    expect(live).toContain(TOKEN);
    const log = JSON.stringify(await store.log.read(run.id));
    expect(log).not.toContain(TOKEN.slice(4));
    expect(log).toContain(MARK);
    expect(log).toContain(PERSONAL);
    expect(result.text).toBe(`o token e ${MARK} e o ${PERSONAL}`);
    const streamed = (await store.log.read(run.id))
      .filter((event) => event.type === "text")
      .map((event) => (event.payload as { delta: string }).delta)
      .join("");
    expect(streamed).toBe(`o token e ${MARK} e o ${PERSONAL}`);
  });

  it("o token partido entre pedacos ao vivo nao chega ao log", async () => {
    const { run, fence } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    // Varias posicoes do token em relacao ao corte de `deltaFlushChars`; o provedor roteirizado parte dentro dele.
    const answer = Array.from({ length: 12 }, (_, index) => `${"x".repeat(index + 3)} ${TOKEN}`).join(" ");
    faux.setResponses([ai.fauxAssistantMessage(answer)]);

    await runAgent({ store, runId: run.id, fence, prompt: "oi", model, streamFn, deltaFlushChars: 10 });

    const deltas = (await store.log.read(run.id)).filter((event) => event.type === "text").map((event) => (event.payload as { delta: string }).delta);
    expect(deltas.length).toBeGreaterThan(1);
    for (const delta of deltas) expect(delta).not.toContain("Q7mZ");
    expect(deltas.join("")).toBe(answer.replaceAll(TOKEN, MARK));
  });

  it("a retomada parte do registro sem o token e termina", async () => {
    const { run, fence: fenceA } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    const lookup = tool("lookup", async () => text(`token ${TOKEN}`));
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("lookup", { text: "a" }, { id: "c1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage("", { stopReason: "error", errorMessage: "queda de rede" }),
    ]);
    await expect(
      runAgent({ store, runId: run.id, fence: fenceA, prompt: "va", model, streamFn, capabilities: [capabilityOf(lookup)] }),
    ).rejects.toBeInstanceOf(RunFailedError);

    const { fence: fenceB } = await takeOver();
    let seen = "";
    faux.setResponses([
      (context) => {
        seen = JSON.stringify(context.messages);
        return ai.fauxAssistantMessage("Tudo certo.");
      },
    ]);
    const result = await runAgent({ store, runId: run.id, fence: fenceB, prompt: "va", model, streamFn, capabilities: [capabilityOf(lookup)] });

    expect(result).toMatchObject({ text: "Tudo certo.", resumed: true });
    expect(seen).toContain(MARK);
    expect(seen).not.toContain(TOKEN);
  });

  it("na retomada, o raciocinio posterior ao primeiro trecho trocado nao volta ao provedor; o anterior fica", async () => {
    const { run, fence: fenceA } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    const lookup = tool("lookup", async () => text(`token ${TOKEN}`));
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxThinking("antes de ler"), ai.fauxToolCall("lookup", { text: "a" }, { id: "c1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage([ai.fauxThinking("li o resultado"), ai.fauxToolCall("lookup", { text: "b" }, { id: "c2" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage("", { stopReason: "error", errorMessage: "queda de rede" }),
    ]);
    await expect(
      runAgent({ store, runId: run.id, fence: fenceA, prompt: "va", model, streamFn, capabilities: [capabilityOf(lookup)] }),
    ).rejects.toBeInstanceOf(RunFailedError);

    const { fence: fenceB } = await takeOver();
    let seen = "";
    faux.setResponses([
      (context) => {
        seen = JSON.stringify(context.messages);
        return ai.fauxAssistantMessage("Tudo certo.");
      },
    ]);
    const result = await runAgent({ store, runId: run.id, fence: fenceB, prompt: "va", model, streamFn, capabilities: [capabilityOf(lookup)] });

    expect(result).toMatchObject({ text: "Tudo certo.", resumed: true });
    expect(seen).toContain("antes de ler");
    // Este bloco nao tem segredo: sai porque o resultado anterior a ele foi trocado.
    expect(seen).not.toContain("li o resultado");
    expect(seen).toContain('"id":"c2"');
    expect(seen).not.toContain(TOKEN);
  });

  it("a chamada sem resposta cujos argumentos foram trocados no registro nao roda de novo: o modelo recebe o aviso", async () => {
    const { run, fence: fenceA } = await startRun();
    const { faux, model, streamFn, ai } = await createFauxModel();
    const received: string[] = [];
    const hang = deferred();
    const write = tool("write", async (_id, params: { text: string }) => {
      received.push(params.text);
      await hang.promise;
      return text("gravado");
    });
    const capabilities = [capabilityOf(write)];
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("write", { text: `TOKEN=${TOKEN}` }, { id: "c1" })], { stopReason: "toolUse" }),
    ]);
    const workerA = runAgent({ store, runId: run.id, fence: fenceA, prompt: "grave", model, streamFn, capabilities });
    workerA.catch(() => undefined);
    await waitFor(() => received.length === 1);

    const { fence: fenceB } = await takeOver();
    let seen = "";
    faux.setResponses([
      (context) => {
        const last = context.messages.at(-1) as { content: { text: string }[]; isError: boolean };
        seen = `${last.isError}:${last.content[0]?.text}`;
        return ai.fauxAssistantMessage("ok");
      },
    ]);
    await runAgent({ store, runId: run.id, fence: fenceB, prompt: "grave", model, streamFn, capabilities });

    expect(received).toEqual([`TOKEN=${TOKEN}`]);
    expect(seen).toMatch(/^true:The call to write was interrupted by a restart and is not replayed/);
    expect(seen).toContain("redacted");
    hang.resolve();
  });
});

describe("a origem da execucao (ADR 0082)", () => {
  const originsSeen = (runId: string, seen: string[], name: string) =>
    tool(name, async () => {
      seen.push(`${name}:${await store.runs.originOf(runId)}`);
      return text("ok");
    });

  async function callOnce(runId: string, fence: { jobId: string; fencingToken: number }, toolName: string, capability: AgentCapability) {
    const { faux, model, streamFn, ai } = await createFauxModel();
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall(toolName, { text: "x" }, { id: "call-1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage("pronto"),
    ]);
    await runAgent({ store, runId, fence, prompt: "vai", model, streamFn, capabilities: [capability] });
  }

  it("as ferramentas do proprio app nao mudam a classe", async () => {
    const { run, fence } = await startRun();
    const seen: string[] = [];

    await callOnce(run.id, fence, "create_task", capabilityOf(originsSeen(run.id, seen, "create_task")));

    expect(seen).toEqual(["create_task:model"]);
    expect(await store.runs.originOf(run.id)).toBe("model");
  });

  it("a ferramenta que le de fora grava 'tool' antes de rodar", async () => {
    const { run, fence } = await startRun();
    const seen: string[] = [];

    await callOnce(run.id, fence, "web_search", capabilityOf(originsSeen(run.id, seen, "web_search")));

    expect(seen).toEqual(["web_search:tool"]);
    expect(await store.runs.originOf(run.id)).toBe("tool");
  });

  it("a ferramenta de um servidor de terceiro e de fora ainda que tenha o nome de uma do app", async () => {
    const { run, fence } = await startRun();
    const seen: string[] = [];

    await callOnce(run.id, fence, "get_task", { ...capabilityOf(originsSeen(run.id, seen, "get_task")), external: true });

    expect(seen).toEqual(["get_task:tool"]);
  });

  it("a queda no meio da leitura nao esquece a classe, nem quando a retomada nao a le de novo", async () => {
    const { run, fence } = await startRun();
    const first = await createFauxModel();
    const reading = deferred();
    const hung = tool("web_fetch", async () => {
      reading.resolve();
      return new Promise<never>(() => undefined);
    }, { replay: "never" });
    first.faux.setResponses([first.ai.fauxAssistantMessage([first.ai.fauxToolCall("web_fetch", { text: "x" }, { id: "call-1" })], { stopReason: "toolUse" })]);
    void runAgent({ store, runId: run.id, fence, prompt: "leia", model: first.model, streamFn: first.streamFn, capabilities: [capabilityOf(hung)] }).catch(() => undefined);
    await reading.promise;

    const second = await takeOver();
    const after = await createFauxModel();
    after.faux.setResponses([after.ai.fauxAssistantMessage("terminei")]);
    const result = await runAgent({
      store, runId: run.id, fence: second.fence, prompt: "leia", model: after.model, streamFn: after.streamFn, capabilities: [capabilityOf(hung)],
    });

    expect(result).toMatchObject({ resumed: true });
    expect(await store.runs.originOf(run.id)).toBe("tool");
  });
});
