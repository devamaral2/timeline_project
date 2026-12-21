import { RunCancelledError, RunDeferredError, WorkerShutdownError } from "@repo/agents";
import { afterEach, describe, expect, it, vi } from "vitest";
import { acquireComputer, type ComputerUpdate } from "./acquire-computer";
import type { ComputerAnswer, ComputerClient } from "./computer-client";

const ADDRESS = "http://box-de-a.braid-boxes.svc.cluster.local:3800";

/** Um auth de mentira que responde o roteiro, repetindo a ultima resposta. */
function fakeComputers(...script: (ComputerAnswer | Error)[]) {
  const uses: { useId: string; retry?: boolean }[] = [];
  const released: string[] = [];
  const client: ComputerClient = {
    async use(_userId, useId, options) {
      uses.push({ useId, ...(options?.retry ? { retry: true } : {}) });
      const answer = script.length > 1 ? script.shift() : script[0];
      if (answer instanceof Error) throw answer;
      return answer as ComputerAnswer;
    },
    async release(_userId, useId) {
      released.push(useId);
    },
  };
  return { client, uses, released };
}

function acquire(client: ComputerClient, extra: { signal?: AbortSignal; previous?: ComputerUpdate; startTimeoutMs?: number; renewMs?: number } = {}) {
  const updates: ComputerUpdate[] = [];
  const promise = acquireComputer({
    client,
    userId: "user-a",
    runId: "run-1",
    signal: extra.signal ?? new AbortController().signal,
    record: async (update) => {
      updates.push(update);
    },
    ...(extra.previous ? { previous: extra.previous } : {}),
    timing: { pollMs: 1, deferMs: 250, startTimeoutMs: extra.startTimeoutMs ?? 2_000, ...(extra.renewMs ? { renewMs: extra.renewMs } : {}) },
  });
  return { promise, updates };
}

afterEach(() => vi.useRealTimers());

describe("o computador da execucao (ADR 0064)", () => {
  it("ligado: usa o endereco que o auth respondeu, sem aviso nenhum", async () => {
    const auth = fakeComputers({ state: "running", address: ADDRESS });
    const { promise, updates } = acquire(auth.client);
    const computer = await promise;

    expect(computer).toMatchObject({ url: ADDRESS });
    expect(updates).toEqual([]);
    expect(auth.uses).toEqual([{ useId: "run-1", retry: true }]);
    await (computer as { release(): Promise<void> }).release();
    await (computer as { release(): Promise<void> }).release();
    expect(auth.released).toEqual(["run-1"]);
  });

  it("ligando: espera aqui, diz ligando uma vez e pronto quando liga; so o primeiro pedido tenta na hora", async () => {
    const auth = fakeComputers({ state: "waking" }, new Error("auth reiniciando"), { state: "waking" }, { state: "running", address: ADDRESS });
    const { promise, updates } = acquire(auth.client);

    expect(await promise).toMatchObject({ url: ADDRESS });
    expect(updates).toEqual([{ state: "waking" }, { state: "ready" }]);
    expect(auth.uses.map((use) => use.retry ?? false)).toEqual([true, false, false, false]);
    expect(auth.released).toEqual([]);
  });

  it("sem vaga: adia a execucao com o numero de ligados e o maximo, e guarda o uso (o lugar na fila)", async () => {
    const auth = fakeComputers({ state: "waiting", awake: 3, max: 3 });
    const { promise, updates } = acquire(auth.client);

    const error = await promise.catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(RunDeferredError);
    expect((error as RunDeferredError).delayMs).toBe(250);
    expect(updates).toEqual([{ state: "waiting", awake: 3, max: 3 }]);
    expect(auth.released).toEqual([]);
  });

  it("de volta da fila: nao repete o aviso de espera e diz pronto quando a vaga abre", async () => {
    const previous: ComputerUpdate = { state: "waiting", awake: 3, max: 3 };
    const still = acquire(fakeComputers({ state: "waiting", awake: 3, max: 3 }).client, { previous });
    await expect(still.promise).rejects.toBeInstanceOf(RunDeferredError);
    expect(still.updates).toEqual([]);

    const free = acquire(fakeComputers({ state: "running", address: ADDRESS }).client, { previous });
    await free.promise;
    expect(free.updates).toEqual([{ state: "ready" }]);
  });

  it("nao ligou: avisa, encerra o uso e segue sem computador", async () => {
    const auth = fakeComputers({ state: "waking" }, { state: "start_failed" });
    const { promise, updates } = acquire(auth.client);

    expect(await promise).toBeUndefined();
    expect(updates).toEqual([{ state: "waking" }, { state: "start_failed" }]);
    expect(auth.released).toEqual(["run-1"]);
  });

  it("passou do prazo ligando, ou o auth nao respondeu ate la: o mesmo que nao ligou", async () => {
    for (const answer of [{ state: "waking" } as const, new Error("fora do ar")]) {
      const auth = fakeComputers(answer);
      const { promise, updates } = acquire(auth.client, { startTimeoutMs: 20 });

      expect(await promise).toBeUndefined();
      expect(updates.at(-1)).toEqual({ state: "start_failed" });
      expect(auth.released).toEqual(["run-1"]);
    }
  });

  it("cancelada no meio da espera: encerra o uso; desligamento do worker: deixa o uso para a retomada", async () => {
    for (const [reason, released] of [
      [new RunCancelledError(), ["run-1"]],
      [new WorkerShutdownError(), []],
    ] as const) {
      const auth = fakeComputers({ state: "waking" });
      const controller = new AbortController();
      const { promise } = acquire(auth.client, { signal: controller.signal });
      setTimeout(() => controller.abort(reason), 10);

      await expect(promise).rejects.toBe(reason);
      expect(auth.released).toEqual(released);
    }
  });

  it("instalacao sem computadores: diz que nao ha, sem aviso", async () => {
    const { promise, updates } = acquire(fakeComputers({ state: "unmanaged" }).client);

    expect(await promise).toBe("unmanaged");
    expect(updates).toEqual([]);
  });

  it("enquanto a execucao roda o uso e renovado; `stop` so para de renovar e `release` encerra", async () => {
    vi.useFakeTimers();
    const auth = fakeComputers({ state: "running", address: ADDRESS });
    const { promise } = acquire(auth.client, { renewMs: 30_000 });
    const computer = (await promise) as { stop(): void };

    await vi.advanceTimersByTimeAsync(90_000);
    expect(auth.uses).toHaveLength(4);
    computer.stop();
    await vi.advanceTimersByTimeAsync(90_000);
    expect(auth.uses).toHaveLength(4);
    expect(auth.released).toEqual([]);
  });
});
