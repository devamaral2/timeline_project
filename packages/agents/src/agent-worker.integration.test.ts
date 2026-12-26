import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAgentRunHandler } from "./agent-run-handler";
import { AgentWorker, awaitingUser, type JobHandler, type StoppedRun } from "./agent-worker";
import { AgentsStore } from "./agents-store";
import type { AgentCapability } from "./capability";
import { RunDeferredError, RunFailedError } from "./errors";
import { createFauxModel } from "./testing/faux";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing/temp-database";

let temp: TempAgentsDatabase;
let clock: { now: number } | undefined;

beforeEach(() => {
  temp = openTempAgentsDatabase();
  clock = undefined;
});
afterEach(() => temp.cleanup());

/** Um store sobre o mesmo banco; `fake` o poe num relogio que o teste move. */
function openStore(options: { leaseMs: number; fake?: boolean }) {
  if (options.fake && !clock) clock = { now: Date.UTC(2026, 11, 11, 12, 0, 0) };
  const fake = options.fake ? clock : undefined;
  return new AgentsStore(temp.database, {
    leaseMs: options.leaseMs,
    retryDelayMs: () => 0,
    ...(fake ? { now: () => new Date(fake.now) } : {}),
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(condition: () => boolean | Promise<boolean>, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error("waitFor: timed out");
    await sleep(5);
  }
}

describe("worker de agentes", () => {
  it("roda o job e fecha a execucao com o resultado do handler", async () => {
    const store = openStore({ leaseMs: 5000 });
    const { run } = await store.enqueueRun({ userId: "u1", kind: "echo", payload: { value: 21 } });
    const worker = new AgentWorker({
      store,
      handlers: { echo: async ({ run: current }) => ({ doubled: (current.payload as { value: number }).value * 2 }) },
    });

    expect(await worker.tick()).toBe(1);
    await worker.idle();

    expect(await store.runs.get(run.id)).toMatchObject({ status: "succeeded", result: { doubled: 42 } });
  });

  it("o job de um tipo sem handler (reservado por quem esta fora do worker) nao e pego nem recuperado pelo tick", async () => {
    const store = openStore({ leaseMs: 1000, fake: true });
    const waiting = await store.enqueueRun({ userId: "u1", kind: "externo" });
    const reserved = await store.enqueueRun({ userId: "u1", kind: "externo" });
    // Quem o reserva por HTTP: o lease dele e maior que o do worker.
    const [claimed] = await store.jobs.claim(["externo"], 1, { leaseMs: 300_000 });
    expect(claimed?.runId).toBe(waiting.run.id);
    const worker = new AgentWorker({ store, handlers: { echo: async () => ({}) }, externalKinds: ["externo"] });

    // O worker passa por aqui antes e depois de o lease do worker (1 s) e o do dono (5 min) vencerem.
    expect(await worker.tick()).toBe(0);
    if (clock) clock.now += 301_000;
    expect(await worker.tick()).toBe(0);

    // O lease vencido do job reservado nao foi recuperado pelo worker, nem a fila do outro foi tocada.
    expect((await store.jobs.get(claimed?.id ?? ""))).toMatchObject({ status: "running", attempts: 1 });
    expect((await store.runs.get(reserved.run.id))?.status).toBe("queued");
  });

  it("respeita a concorrencia do worker e so pega os tipos que tem handler", async () => {
    const store = openStore({ leaseMs: 5000 });
    await store.enqueueRun({ userId: "u1", kind: "echo" });
    await store.enqueueRun({ userId: "u1", kind: "echo" });
    await store.enqueueRun({ userId: "u1", kind: "outro" });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const worker = new AgentWorker({ store, concurrency: 1, handlers: { echo: async () => gate } });

    expect(await worker.tick()).toBe(1);
    expect(await worker.tick()).toBe(0);
    release();
    await worker.idle();
    expect(await worker.tick()).toBe(1);
    await worker.idle();
    expect(await store.jobs.claim(["outro"], 5)).toHaveLength(1);
  });

  it("o heartbeat mantem o lease de um job mais longo que ele", async () => {
    const store = openStore({ leaseMs: 300 });
    const { run, job } = await store.enqueueRun({ userId: "u1", kind: "slow" });
    const worker = new AgentWorker({ store, heartbeatMs: 50, handlers: { slow: () => sleep(800).then(() => "ok") } });

    await worker.tick();
    await sleep(600);
    // O lease original (300 ms) ja vencou duas vezes: so o heartbeat o manteve.
    expect(await store.jobs.recover()).toEqual([]);
    await worker.idle();

    expect(await store.runs.get(run.id)).toMatchObject({ status: "succeeded" });
    expect((await store.jobs.get(job.id))?.attempts).toBe(1);
  });

  it("sem heartbeatMs, renova o lease no ritmo do lease do store", async () => {
    const store = openStore({ leaseMs: 300 });
    const { run, job } = await store.enqueueRun({ userId: "u1", kind: "slow" });
    const worker = new AgentWorker({ store, handlers: { slow: () => sleep(800).then(() => "ok") } });

    await worker.tick();
    await sleep(600);
    expect(await store.jobs.recover()).toEqual([]);
    await worker.idle();

    expect(await store.runs.get(run.id)).toMatchObject({ status: "succeeded" });
    expect((await store.jobs.get(job.id))?.attempts).toBe(1);
  });

  it("uma falha que pode ser repetida roda de novo; a que nao pode termina falhando", async () => {
    const store = openStore({ leaseMs: 5000 });
    const flaky = await store.enqueueRun({ userId: "u1", kind: "flaky" });
    const fatal = await store.enqueueRun({ userId: "u1", kind: "fatal" });
    let attempts = 0;
    const worker = new AgentWorker({
      store,
      handlers: {
        flaky: async () => {
          attempts += 1;
          if (attempts === 1) throw new Error("rede caiu");
          return "agora foi";
        },
        fatal: async () => {
          throw new RunFailedError("configuracao invalida", false);
        },
      },
    });

    await worker.tick();
    await worker.idle();
    expect((await store.runs.get(flaky.run.id))?.status).toBe("queued");
    expect(await store.runs.get(fatal.run.id)).toMatchObject({ status: "failed", error: "configuracao invalida" });

    await worker.tick();
    await worker.idle();
    expect(await store.runs.get(flaky.run.id)).toMatchObject({ status: "succeeded", result: "agora foi" });
  });
});

describe("falhas do proprio banco", () => {
  it("se nem fechar o job funciona, o worker registra o erro e segue de pe", async () => {
    const store = openStore({ leaseMs: 5000 });
    await store.enqueueRun({ userId: "u1", kind: "echo" });
    const logged: string[] = [];
    // O banco ficou ocupado alem do busy_timeout: nem o fechamento, nem o registro da falha entram.
    store.jobs.complete = async () => {
      throw new Error("database is locked");
    };
    const worker = new AgentWorker({
      store,
      handlers: { echo: async () => "ok" },
      log: (message) => logged.push(message),
    });

    await worker.tick();
    await expect(worker.idle()).resolves.toBeUndefined();

    expect(logged.join("\n")).toContain("could not be closed");
  });
});

describe("cancelamento", () => {
  /** Um handler que so termina quando o signal aborta. */
  const untilAborted: JobHandler = ({ signal }) =>
    new Promise((_resolve, reject) => {
      if (signal.aborted) return reject(signal.reason);
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });

  it("cancelar no processo que roda o job aborta o signal na hora", async () => {
    const store = openStore({ leaseMs: 5000 });
    const { run } = await store.enqueueRun({ userId: "u1", kind: "wait" });
    const worker = new AgentWorker({ store, heartbeatMs: 0, handlers: { wait: untilAborted } });
    await worker.tick();

    expect(await worker.cancel(run.id, "u1")).toBe("requested");
    await worker.idle();

    expect((await store.runs.get(run.id))?.status).toBe("cancelled");
  });

  it("cancelar a partir de outro processo chega pelo heartbeat", async () => {
    const store = openStore({ leaseMs: 5000 });
    const { run } = await store.enqueueRun({ userId: "u1", kind: "wait" });
    const worker = new AgentWorker({ store, heartbeatMs: 20, handlers: { wait: untilAborted } });
    await worker.tick();

    // A API, em outro processo, so grava o pedido: nao tem o worker na mao.
    const api = openStore({ leaseMs: 5000 });
    expect(await api.jobs.requestCancel(run.id, "u1")).toBe("requested");
    await waitFor(async () => (await store.runs.get(run.id))?.status === "cancelled");

    await worker.idle();
  });

  it("com o lease de 60 s e o batimento padrao (20 s), o cancelamento de outro processo chega em ate 3 s", async () => {
    // Os padroes de verdade: lease de 60 s e consulta do cancelamento a cada 2 s, independente do lease.
    const store = new AgentsStore(temp.database, { leaseMs: 60_000 });
    expect(store.cancelPollMs).toBe(2000);
    const { run } = await store.enqueueRun({ userId: "u1", kind: "wait" });
    const worker = new AgentWorker({ store, handlers: { wait: untilAborted } });
    await worker.tick();
    // A API, em outro processo, so grava o pedido.
    const api = new AgentsStore(temp.database, { leaseMs: 60_000 });

    const requestedAt = Date.now();
    expect(await api.jobs.requestCancel(run.id, "u1")).toBe("requested");
    await waitFor(async () => (await store.runs.get(run.id))?.status === "cancelled", 4000);
    const latency = Date.now() - requestedAt;
    await worker.idle();

    expect(latency).toBeLessThanOrEqual(3000);
    expect(await store.jobs.forRun(run.id)).toMatchObject({ status: "cancelled" });
  });

  it("a consulta do cancelamento nao depende do lease: com 100 ms ela chega em centenas de ms", async () => {
    const store = new AgentsStore(temp.database, { leaseMs: 60_000, cancelPollMs: 100 });
    const { run } = await store.enqueueRun({ userId: "u1", kind: "wait" });
    const worker = new AgentWorker({ store, handlers: { wait: untilAborted } });
    await worker.tick();

    const requestedAt = Date.now();
    await store.jobs.requestCancel(run.id, "u1");
    await waitFor(async () => (await store.runs.get(run.id))?.status === "cancelled", 2000);

    expect(Date.now() - requestedAt).toBeLessThan(1000);
    await worker.idle();
  });

  it("a consulta para quando nao ha job rodando, e 0 a desliga", async () => {
    const store = new AgentsStore(temp.database, { leaseMs: 60_000, cancelPollMs: 20 });
    const { run } = await store.enqueueRun({ userId: "u1", kind: "wait" });
    const worker = new AgentWorker({ store, cancelPollMs: 0, heartbeatMs: 0, handlers: { wait: untilAborted } });
    await worker.tick();

    await store.jobs.requestCancel(run.id, "u1");
    await sleep(200);

    expect((await store.runs.get(run.id))?.status).toBe("running");
    await worker.shutdown();
  });

});

describe("desligamento do worker (SIGTERM)", () => {
  const untilAborted: JobHandler = ({ signal }) =>
    new Promise((_resolve, reject) => {
      if (signal.aborted) return reject(signal.reason);
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });

  it("devolve o job a fila na hora, sem gastar tentativa, e outro worker o pega sem esperar o lease", async () => {
    const store = openStore({ leaseMs: 5000 });
    const { run, job } = await store.enqueueRun({ userId: "u1", kind: "wait" });
    const worker = new AgentWorker({ store, heartbeatMs: 0, handlers: { wait: untilAborted } });
    await worker.tick();
    expect((await store.jobs.get(job.id))?.attempts).toBe(1);

    await worker.shutdown();

    expect(await store.jobs.get(job.id)).toMatchObject({ status: "queued", attempts: 0, interruptions: 1 });
    expect(await store.runs.get(run.id)).toMatchObject({ status: "queued" });
    expect((await store.log.read(run.id)).map((event) => event.type)).toContain("job.released");

    // O lease de 5 s nao venceu: o outro worker pega agora.
    const next = new AgentWorker({ store, heartbeatMs: 0, handlers: { wait: async () => "retomado" } });
    expect(await next.tick()).toBe(1);
    await next.idle();
    expect(await store.runs.get(run.id)).toMatchObject({ status: "succeeded", result: "retomado" });
    expect((await store.jobs.get(job.id))?.attempts).toBe(1);
  });

  it("tres desligamentos seguidos no meio da execucao, com maxAttempts 3, nao a fazem falhar", async () => {
    const store = openStore({ leaseMs: 5000 });
    const { run, job } = await store.enqueueRun({ userId: "u1", kind: "wait", maxAttempts: 3 });
    for (let deploy = 0; deploy < 3; deploy += 1) {
      const worker = new AgentWorker({ store, heartbeatMs: 0, handlers: { wait: untilAborted } });
      expect(await worker.tick()).toBe(1);
      await worker.shutdown();
    }
    expect(await store.runs.get(run.id)).toMatchObject({ status: "queued" });

    const last = new AgentWorker({ store, heartbeatMs: 0, handlers: { wait: async () => "terminou" } });
    await last.tick();
    await last.idle();

    expect(await store.runs.get(run.id)).toMatchObject({ status: "succeeded", result: "terminou" });
    expect(await store.jobs.get(job.id)).toMatchObject({ attempts: 1, interruptions: 3 });
  });

  it("um job que falha de verdade tres vezes continua falhando na terceira", async () => {
    const store = openStore({ leaseMs: 5000 });
    const { run } = await store.enqueueRun({ userId: "u1", kind: "broken", maxAttempts: 3 });
    const worker = new AgentWorker({
      store,
      heartbeatMs: 0,
      handlers: {
        broken: async () => {
          throw new Error("o modelo falhou");
        },
      },
    });

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      expect(await worker.tick()).toBe(1);
      await worker.idle();
    }

    expect(await store.runs.get(run.id)).toMatchObject({ status: "failed", error: "o modelo falhou" });
    expect(await store.jobs.forRun(run.id)).toMatchObject({ attempts: 3, interruptions: 0 });
  });

  it("o pedido de cancelamento vence o desligamento", async () => {
    const store = openStore({ leaseMs: 5000 });
    const { run } = await store.enqueueRun({ userId: "u1", kind: "wait" });
    const worker = new AgentWorker({ store, heartbeatMs: 0, cancelPollMs: 0, handlers: { wait: untilAborted } });
    await worker.tick();
    // A API, em outro processo, so grava o pedido; o worker ainda nao o viu quando e desligado.
    await openStore({ leaseMs: 5000 }).jobs.requestCancel(run.id, "u1");

    await worker.shutdown();

    expect((await store.runs.get(run.id))?.status).toBe("cancelled");
  });
});

describe("worker atrasado", () => {
  it("o job que outro worker retomou nao e fechado pelo atrasado", async () => {
    const storeA = openStore({ leaseMs: 1000, fake: true });
    const storeB = openStore({ leaseMs: 1000, fake: true });
    const { run } = await storeA.enqueueRun({ userId: "u1", kind: "work" });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const workerA = new AgentWorker({ store: storeA, heartbeatMs: 0, handlers: { work: async () => gate.then(() => "do A") } });
    const workerB = new AgentWorker({ store: storeB, heartbeatMs: 0, handlers: { work: async () => "do B" } });
    await workerA.tick();

    // O A trava (processo suspenso): o lease vence e o B recupera e termina o job.
    if (clock) clock.now += 1001;
    expect(await workerB.tick()).toBe(1);
    await workerB.idle();
    release();
    await workerA.idle();

    expect(await storeA.runs.get(run.id)).toMatchObject({ status: "succeeded", result: "do B" });
    const finished = (await storeA.log.read(run.id)).filter((event) => event.type === "run.finished");
    expect(finished).toHaveLength(1);
  });
});

describe("ciclo completo pelo worker", () => {
  it("o job de agente roda o modelo roteirizado e deixa o log, a transcricao e o resultado", async () => {
    const store = openStore({ leaseMs: 5000 });
    const { faux, model, streamFn, ai } = await createFauxModel();
    const notes: AgentCapability = {
      name: "notes",
      instruction: "Use note para anotar.",
      tools: [
        {
          name: "note",
          label: "note",
          description: "anota",
          parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
          execute: async (_id, params: { text: string }) => ({ content: [{ type: "text", text: `anotado: ${params.text}` }], details: null }),
        },
      ],
    };
    faux.setResponses([
      ai.fauxAssistantMessage([ai.fauxToolCall("note", { text: "comprar leite" }, { id: "call-1" })], { stopReason: "toolUse" }),
      ai.fauxAssistantMessage("Anotei: comprar leite."),
    ]);
    const { run } = await store.enqueueRun({ userId: "u1", kind: "agent", payload: { prompt: "anote: comprar leite" } });
    const worker = new AgentWorker({
      store,
      heartbeatMs: 0,
      handlers: {
        agent: createAgentRunHandler(({ run: current }) => ({
          model,
          streamFn,
          prompt: (current.payload as { prompt: string }).prompt,
          capabilities: [notes],
        })),
      },
    });

    await worker.tick();
    await worker.idle();

    expect(await store.runs.get(run.id)).toMatchObject({
      status: "succeeded",
      result: { text: "Anotei: comprar leite.", turns: 2, resumed: false },
    });
    const types = (await store.log.read(run.id)).map((event) => event.type);
    expect(types[0]).toBe("run.queued");
    expect(types.at(-1)).toBe("run.finished");
    expect(types).toContain("tool.finished");
  });
});

describe("execucao adiada (esperando algo fora do worker)", () => {
  /** Espera `rounds` vezes e depois termina. */
  const waitsFor = (rounds: number, delayMs = 1000): JobHandler => {
    let left = rounds;
    return async () => {
      if (left-- > 0) throw new RunDeferredError(delayMs);
      return "seguiu";
    };
  };

  it("volta a fila sem ocupar lugar no worker e sem gastar tentativa, e segue quando chega a hora", async () => {
    const store = openStore({ leaseMs: 5000, fake: true });
    const { run, job } = await store.enqueueRun({ userId: "u1", kind: "coder", maxAttempts: 3 });
    const worker = new AgentWorker({ store, concurrency: 1, heartbeatMs: 0, handlers: { coder: waitsFor(10), outro: async () => "ok" } });

    for (let round = 0; round < 10; round += 1) {
      expect(await worker.tick()).toBe(1);
      await worker.idle();
      expect(await store.jobs.get(job.id)).toMatchObject({ status: "queued", attempts: 0, interruptions: 0 });
      expect((await store.runs.get(run.id))?.status).toBe("queued");
      // Antes da hora ninguem a pega, e o lugar dela serve a outro job.
      const other = await store.enqueueRun({ userId: "u1", kind: "outro" });
      expect(await worker.tick()).toBe(1);
      await worker.idle();
      expect((await store.runs.get(other.run.id))?.status).toBe("succeeded");
      expect((await store.runs.get(run.id))?.status).toBe("queued");
      clock!.now += 1000;
    }

    await worker.tick();
    await worker.idle();
    expect(await store.runs.get(run.id)).toMatchObject({ status: "succeeded", result: "seguiu" });
    expect(await store.jobs.get(job.id)).toMatchObject({ attempts: 1 });
  });

  it("adiada, a execucao e cancelada na hora", async () => {
    const store = openStore({ leaseMs: 5000, fake: true });
    const { run, job } = await store.enqueueRun({ userId: "u1", kind: "coder" });
    const worker = new AgentWorker({ store, heartbeatMs: 0, handlers: { coder: waitsFor(5) } });
    await worker.tick();
    await worker.idle();

    expect(await store.jobs.requestCancel(run.id, "u1")).toBe("cancelled");

    clock!.now += 1000;
    expect(await worker.tick()).toBe(0);
    expect((await store.runs.get(run.id))?.status).toBe("cancelled");
    expect((await store.jobs.get(job.id))?.status).toBe("cancelled");
  });

  it("o cancelamento pedido enquanto o handler decide adiar vence", async () => {
    const store = openStore({ leaseMs: 5000 });
    const { run } = await store.enqueueRun({ userId: "u1", kind: "coder" });
    const worker = new AgentWorker({
      store,
      heartbeatMs: 0,
      cancelPollMs: 0,
      handlers: {
        coder: async () => {
          await openStore({ leaseMs: 5000 }).jobs.requestCancel(run.id, "u1");
          throw new RunDeferredError(1000);
        },
      },
    });

    await worker.tick();
    await worker.idle();

    expect((await store.runs.get(run.id))?.status).toBe("cancelled");
  });
});

/** O worker conta a quem pediu cada parada de execucao: e o que faz o auth deixar de aceitar o token dela (ADR 0087). */
describe("aviso de execucao parada", () => {
  const untilAborted: JobHandler = ({ signal }) =>
    new Promise((_resolve, reject) => {
      if (signal.aborted) return reject(signal.reason);
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });

  function watch(store: AgentsStore, handlers: Record<string, JobHandler>, options: { log?: (message: string) => void; fail?: boolean } = {}) {
    const stopped: (StoppedRun & { status: string | undefined })[] = [];
    const worker = new AgentWorker({
      store,
      handlers,
      heartbeatMs: 0,
      ...(options.log ? { log: options.log } : {}),
      async onRunStopped(run) {
        // O aviso sai depois de o estado estar gravado.
        stopped.push({ ...run, status: (await store.runs.get(run.runId))?.status });
        if (options.fail) throw new Error("auth fora do ar");
      },
    });
    const run = async () => {
      await worker.tick();
      await worker.idle();
    };
    return { worker, stopped, run };
  }

  async function single(handler: JobHandler) {
    const store = openStore({ leaseMs: 5000 });
    const { run: queued } = await store.enqueueRun({ userId: "u1", kind: "work" });
    return { store, runId: queued.id, ...watch(store, { work: handler }) };
  }

  it("a que acaba bem, a que falha de vez e a que para numa pergunta nao voltam", async () => {
    for (const [handler, status] of [
      [async () => "ok", "succeeded"],
      [async () => awaitingUser("qual?"), "awaiting_user"],
      [
        async () => {
          throw new RunFailedError("nao", false);
        },
        "failed",
      ],
    ] as const) {
      const { runId, stopped, run } = await single(handler);

      await run();

      expect(stopped).toEqual([{ userId: "u1", runId, resumable: false, status }]);
    }
  });

  it("a falha que ainda tenta de novo so devolve a vez", async () => {
    let attempts = 0;
    const { runId, stopped, run } = await single(async () => {
      if (++attempts === 1) throw new RunFailedError("passageira", true);
      return "ok";
    });

    await run();
    await run();

    expect(stopped).toEqual([
      { userId: "u1", runId, resumable: true, status: "queued" },
      { userId: "u1", runId, resumable: false, status: "succeeded" },
    ]);
  });

  it("a adiada so devolve a vez; a cancelada enquanto decidia adiar acabou", async () => {
    const deferred = await single(async () => {
      throw new RunDeferredError(60_000);
    });
    await deferred.run();
    expect(deferred.stopped).toEqual([{ userId: "u1", runId: deferred.runId, resumable: true, status: "queued" }]);

    const store = openStore({ leaseMs: 5000 });
    const { run } = await store.enqueueRun({ userId: "u2", kind: "giveUp" });
    const cancelled = watch(store, {
      giveUp: async () => {
        await store.jobs.requestCancel(run.id, "u2");
        throw new RunDeferredError(60_000);
      },
    });
    await cancelled.run();
    expect(cancelled.stopped).toEqual([{ userId: "u2", runId: run.id, resumable: false, status: "cancelled" }]);
  });

  it("a cancelada e a interrompida pelo desligamento", async () => {
    const cancelled = await single(untilAborted);
    await cancelled.worker.tick();
    await cancelled.worker.cancel(cancelled.runId, "u1");
    await cancelled.worker.idle();
    expect(cancelled.stopped).toEqual([{ userId: "u1", runId: cancelled.runId, resumable: false, status: "cancelled" }]);

    const released = await single(untilAborted);
    await released.worker.tick();
    await released.worker.shutdown();
    expect(released.stopped).toEqual([{ userId: "u1", runId: released.runId, resumable: true, status: "queued" }]);
  });

  it("a que o worker caido deixou e avisada quando outro a recupera; o atrasado nao avisa nada", async () => {
    const storeA = openStore({ leaseMs: 1000, fake: true });
    const storeB = openStore({ leaseMs: 1000, fake: true });
    const { run } = await storeA.enqueueRun({ userId: "u1", kind: "work" });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const late = watch(storeA, { work: async () => gate });
    const next = watch(storeB, { work: async () => "do B" });
    await late.worker.tick();

    if (clock) clock.now += 1001;
    await next.run();
    release();
    await late.worker.idle();

    expect(next.stopped.map(({ runId, resumable }) => ({ runId, resumable }))).toEqual([
      { runId: run.id, resumable: true },
      { runId: run.id, resumable: false },
    ]);
    expect(late.stopped).toEqual([]);
  });

  it("o aviso que falha nao muda a execucao nem derruba o worker", async () => {
    const store = openStore({ leaseMs: 5000 });
    const { run } = await store.enqueueRun({ userId: "u1", kind: "work" });
    const logged: string[] = [];
    const failing = watch(store, { work: async () => "ok" }, { fail: true, log: (message) => logged.push(message) });

    await failing.run();

    expect((await store.runs.get(run.id))?.status).toBe("succeeded");
    expect(logged.join("\n")).toContain("stop notice");
  });
});
