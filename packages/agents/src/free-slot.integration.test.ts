import { sql } from "@repo/sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentsStore } from "./agents-store";
import { LeaseLostError } from "./errors";
import type { EnqueueRunInput } from "./enqueue";
import type { AgentRun, JobFence } from "./records";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing/temp-database";

/**
 * A vaga gratis no fim da execucao (spec #436, ADR 0068): por todos os caminhos que encerram uma execucao, na transacao
 * que a encerra, e uma vez so. As mensagens de erro de verdade do worker sao conferidas nos testes dele.
 */
let temp: TempAgentsDatabase;
let store: AgentsStore;
let warnings: string[];
let at: number;

beforeEach(() => {
  temp = openTempAgentsDatabase();
  warnings = [];
  at = Date.parse("2026-12-21T10:00:00Z");
  store = new AgentsStore(temp.database, { now: () => new Date(at), leaseMs: 1000, retryDelayMs: () => 0, warn: (message) => warnings.push(message) });
});
afterEach(() => temp.cleanup());

const free = { credential: "free", provider: "openrouter", model: "modelo-gratis", limit: 1 } as const;

async function freeRun(input: Partial<EnqueueRunInput> = {}): Promise<AgentRun> {
  return (await store.enqueueRun({ userId: "ana", kind: "chat-turn", usage: free, ...input })).run;
}

async function claim(run: AgentRun): Promise<JobFence> {
  const [job] = await store.jobs.claim([run.kind], 1);
  if (!job || job.runId !== run.id) throw new Error("o job da execucao nao saiu da fila");
  return { jobId: job.id, fencingToken: job.fencingToken };
}

/** O agente chamou o modelo tantas vezes. */
async function steps(run: AgentRun, count = 1) {
  for (let step = 0; step < count; step += 1) await store.usage.takeStep(run.id, 30);
}

const statusOf = async (run: AgentRun) => (await store.runs.get(run.id))?.status;
/** `devolvida`: o registro continua la, marcado, e a pessoa pode pedir de novo. */
async function slotOf(run: AgentRun): Promise<"devolvida" | "gasta"> {
  const record = await store.usage.get(run.id);
  expect(record).toMatchObject({ runId: run.id, userId: "ana", credential: "free" });
  expect(await store.usage.freeUsed("ana")).toBe(record?.refundedAt ? 0 : 1);
  return record?.refundedAt ? "devolvida" : "gasta";
}

async function failWith(error: string, { retryable = false, maxAttempts = 1, modelCalls = 1 } = {}) {
  const run = await freeRun({ maxAttempts });
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const fence = await claim(run);
    await steps(run, modelCalls);
    await store.jobs.complete(fence, { status: "failed", error, retryable });
  }
  expect(await statusOf(run)).toBe("failed");
  return run;
}

describe("devolve a vaga", () => {
  it("chave ou modelo do app ausente no worker", async () => {
    const run = await failWith("free_unavailable: O uso grátis está indisponível agora.", { modelCalls: 0 });

    expect(await slotOf(run)).toBe("devolvida");
    expect(warnings).toEqual([]);
  });

  it.each([
    ["erro", "502 upstream provider error"],
    ["limite", "429 Rate limit exceeded: free-models-per-min"],
    ["prazo", "The model call was aborted"],
  ])("provedor do app com %s, so depois das novas tentativas", async (_name, error) => {
    const run = await freeRun({ maxAttempts: 3 });
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const fence = await claim(run);
      await steps(run);
      expect(await slotOf(run)).toBe("gasta");
      await store.jobs.complete(fence, { status: "failed", error, retryable: true });
    }

    expect(await statusOf(run)).toBe("failed");
    expect(await slotOf(run)).toBe("devolvida");
    expect(warnings).toEqual([]);
  });

  it.each([["a escrita que nao gravou nada", "empty: the model saved nothing"], ["a consulta que nao rodou", "query_rejected: no query ran successfully"], ["o conteudo que ficou sem conferencia", "content_unverified: A conferência não respondeu."]])("erro interno do app: %s", async (_name, error) => {
    expect(await slotOf(await failWith(error))).toBe("devolvida");
    expect(warnings).toEqual([]);
  });

  it("interrupcoes que esgotam as tentativas, por lease vencido e por desligamento", async () => {
    const run = await freeRun({ maxInterruptions: 1 });
    await claim(run);
    await steps(run);
    at += 5_000;
    await store.jobs.recover();
    expect(await slotOf(run)).toBe("gasta");

    await store.jobs.release(await claim(run), "shutdown");

    expect(await statusOf(run)).toBe("failed");
    expect(await slotOf(run)).toBe("devolvida");
    expect(warnings).toEqual([]);
  });

  it("cancelamento antes da primeira chamada ao modelo: na fila, rodando e adiada", async () => {
    const queued = await freeRun();
    await store.jobs.requestCancel(queued.id, "ana");
    expect(await statusOf(queued)).toBe("cancelled");
    expect(await slotOf(queued)).toBe("devolvida");

    const running = await freeRun();
    const fence = await claim(running);
    await store.jobs.requestCancel(running.id, "ana");
    expect(await slotOf(running)).toBe("gasta");
    await store.jobs.complete(fence, { status: "cancelled" });
    expect(await slotOf(running)).toBe("devolvida");

    const deferred = await freeRun();
    const held = await claim(deferred);
    await store.jobs.requestCancel(deferred.id, "ana");
    await store.jobs.defer(held, 1000);
    expect(await statusOf(deferred)).toBe("cancelled");
    expect(await slotOf(deferred)).toBe("devolvida");
    expect(warnings).toEqual([]);
  });

  it("uma execucao varrida como sem sinal", async () => {
    const run = await freeRun();
    // Sem job: quem a mantem e um relato de fora, e e o varredor que a fecha.
    await temp.database.execute(sql`DELETE FROM agent_jobs WHERE run_id = ${run.id}`);
    await steps(run);
    at += 60_000;

    await store.settleRun(run.id, { status: "failed", error: "sem sinal ha um minuto", ifIdleSince: new Date(at - 30_000) });

    expect(await statusOf(run)).toBe("failed");
    expect(await slotOf(run)).toBe("devolvida");
    expect(warnings).toEqual([]);
  });

  it("a conversa apagada com o turno ainda na fila", async () => {
    const { conversation } = await store.conversations.create({ userId: "ana", kind: "chat" });
    const { run } = await store.enqueueTurn(conversation.id, { userId: "ana", turnId: "t1", payload: { text: "oi" }, usage: free });

    await store.conversations.delete(conversation.id, "ana");

    expect(await slotOf(run)).toBe("devolvida");
  });

  it.each([
    ["com codigo", "quota_exceeded: algo novo", "quota_exceeded"],
    ["sem codigo", "algo novo com o pedido da pessoa", "sem codigo"],
  ])("um motivo de falha novo, sem classificacao (%s), e aparece no log sem o texto do erro", async (_name, error, reason) => {
    const run = await failWith(error);

    expect(await slotOf(run)).toBe("devolvida");
    expect(warnings).toEqual([expect.stringContaining(`execucao=${run.id} tipo=chat-turn motivo=${reason}`)]);
    expect(warnings[0]).not.toContain("algo novo");
  });
});

describe("nao devolve a vaga", () => {
  it("execucao concluida, tambem a que parou numa pergunta e a resposta fecha", async () => {
    const done = await freeRun();
    await store.jobs.complete(await claim(done), { status: "succeeded", result: { text: "ok" } });
    expect(await slotOf(done)).toBe("gasta");

    const asked = await freeRun({ userId: "ana", usage: { ...free, limit: 2 } });
    await store.jobs.complete(await claim(asked), { status: "succeeded", awaitingUser: true });
    expect((await store.usage.get(asked.id))?.refundedAt).toBeNull();
    expect(await store.usage.freeUsed("ana")).toBe(2);
  });

  it.each([
    ["recusa por dado sensivel", "sensitive_data: the request carries a sensitive value (other)"],
    ["parada pela conferencia de conteudo", "prompt_injection: Parei a execução: um conteúdo externo tentava dar ordens ao agente."],
    ["teto de passos", "free_step_limit: O pedido grátis chegou ao limite de 30 passos do agente."],
    ["teto de turnos do agente", "The run reached the limit of 8 turns"],
  ])("%s", async (_name, error) => {
    expect(await slotOf(await failWith(error))).toBe("gasta");
    expect(warnings).toEqual([]);
  });

  it("cancelamento depois de chamar o modelo: rodando, na fila de uma nova tentativa, adiada e interrompida", async () => {
    const running = await freeRun({ usage: { ...free, limit: 10 } });
    let fence = await claim(running);
    await steps(running);
    await store.jobs.requestCancel(running.id, "ana");
    await store.jobs.complete(fence, { status: "cancelled" });

    const retrying = await freeRun({ maxAttempts: 2, usage: { ...free, limit: 10 } });
    fence = await claim(retrying);
    await steps(retrying);
    await store.jobs.complete(fence, { status: "failed", error: "502", retryable: true });
    await store.jobs.requestCancel(retrying.id, "ana");

    const deferred = await freeRun({ usage: { ...free, limit: 10 } });
    fence = await claim(deferred);
    await steps(deferred);
    await store.jobs.requestCancel(deferred.id, "ana");
    await store.jobs.defer(fence, 1000);

    const interrupted = await freeRun({ usage: { ...free, limit: 10 } });
    await claim(interrupted);
    await steps(interrupted);
    await store.jobs.requestCancel(interrupted.id, "ana");
    at += 5_000;
    await store.jobs.recover();

    for (const run of [running, retrying, deferred, interrupted]) {
      expect(await statusOf(run)).toBe("cancelled");
      expect((await store.usage.get(run.id))?.refundedAt).toBeNull();
    }
    expect(await store.usage.freeUsed("ana")).toBe(4);
  });

  it("a conversa apagada depois de o turno chamar o modelo", async () => {
    const { conversation } = await store.conversations.create({ userId: "ana", kind: "chat" });
    const { run } = await store.enqueueTurn(conversation.id, { userId: "ana", turnId: "t1", payload: { text: "oi" }, usage: free });
    await claim(run);
    await steps(run);

    await store.conversations.delete(conversation.id, "ana");

    expect(await slotOf(run)).toBe("gasta");
  });
});

describe("o registro que nao e gratis", () => {
  it("nao e marcado", async () => {
    const run = await freeRun({ usage: { credential: "own" } });
    await store.jobs.requestCancel(run.id, "ana");

    expect((await store.usage.get(run.id))?.refundedAt).toBeNull();
  });
});

describe("devolvida uma vez so, mesmo com o worker caindo no meio do encerramento", () => {
  /** Cada caminho que encerra: o que prepara a execucao e o que a fecha. */
  const paths: [string, () => Promise<{ run: AgentRun; end: () => Promise<unknown> }>][] = [
    [
      "o worker que fecha o job",
      async () => {
        const run = await freeRun();
        const fence = await claim(run);
        return { run, end: () => store.jobs.complete(fence, { status: "failed", error: "502", retryable: false }) };
      },
    ],
    [
      "o cancelamento",
      async () => {
        const run = await freeRun();
        return { run, end: () => store.jobs.requestCancel(run.id, "ana") };
      },
    ],
    [
      "a adiada cancelada",
      async () => {
        const run = await freeRun();
        const fence = await claim(run);
        await store.jobs.requestCancel(run.id, "ana");
        return { run, end: () => store.jobs.defer(fence, 1000) };
      },
    ],
    [
      "as interrupcoes esgotadas",
      async () => {
        const run = await freeRun({ maxInterruptions: 0 });
        await claim(run);
        at += 5_000;
        return { run, end: () => store.jobs.recover() };
      },
    ],
    [
      "o varredor",
      async () => {
        const run = await freeRun();
        await temp.database.execute(sql`DELETE FROM agent_jobs WHERE run_id = ${run.id}`);
        return { run, end: () => store.settleRun(run.id, { status: "failed", error: "sem sinal" }) };
      },
    ],
    [
      "a conversa apagada",
      async () => {
        const { conversation } = await store.conversations.create({ userId: "ana", kind: "chat" });
        const { run } = await store.enqueueTurn(conversation.id, { userId: "ana", turnId: "t1", payload: { text: "oi" }, usage: free });
        return { run, end: () => store.conversations.delete(conversation.id, "ana") };
      },
    ],
  ];

  it.each(paths)("%s: o fim e a devolucao gravam juntos ou nenhum dos dois", async (_name, prepare) => {
    const { run, end } = await prepare();
    const before = await statusOf(run);
    // A queda na hora de devolver: a transacao inteira volta.
    await temp.database.execute(sql`CREATE TRIGGER queda AFTER UPDATE OF refunded_at ON agent_usage BEGIN SELECT RAISE(ABORT, 'queda'); END`);

    await expect(end()).rejects.toThrow();

    expect(await statusOf(run)).toBe(before);
    expect(await slotOf(run)).toBe("gasta");
    await temp.database.execute(sql`DROP TRIGGER queda`);
    await end();
    expect(await slotOf(run)).toBe("devolvida");
  });

  it("o worker que sumiu nao fecha nem devolve depois do sucessor, e repetir o fim nao muda o registro", async () => {
    const run = await freeRun();
    const lost = await claim(run);
    at += 5_000;
    await store.jobs.recover();
    const fence = await claim(run);
    await store.jobs.complete(fence, { status: "failed", error: "502", retryable: false });
    const refundedAt = (await store.usage.get(run.id))?.refundedAt;

    at += 5_000;
    await expect(store.jobs.complete(lost, { status: "failed", error: "502", retryable: false })).rejects.toBeInstanceOf(LeaseLostError);
    await expect(store.jobs.complete(fence, { status: "cancelled" })).rejects.toBeInstanceOf(LeaseLostError);
    await store.jobs.requestCancel(run.id, "ana");
    await store.jobs.recover();
    await store.settleRun(run.id, { status: "failed", error: "502" });

    expect((await store.usage.get(run.id))?.refundedAt).toEqual(refundedAt);
    expect(await slotOf(run)).toBe("devolvida");
  });

  it("a vaga devolvida nao paga mais nenhuma chamada ao modelo, e volta a servir outro pedido", async () => {
    const run = await freeRun();
    await store.jobs.requestCancel(run.id, "ana");

    expect(await store.usage.takeStep(run.id, 30)).toBe(false);
    await expect(freeRun()).resolves.toMatchObject({ kind: "chat-turn" });
  });
});
