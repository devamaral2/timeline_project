import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentsStore } from "./agents-store";
import { LeaseLostError } from "./errors";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing/temp-database";

let temp: TempAgentsDatabase;
let store: AgentsStore;
let clock: number;
const advance = (ms: number) => {
  clock += ms;
};

const LEASE_MS = 1000;

beforeEach(() => {
  clock = Date.UTC(2026, 11, 11, 12, 0, 0);
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { now: () => new Date(clock), leaseMs: LEASE_MS, retryDelayMs: () => 500 });
});
afterEach(() => temp.cleanup());

const enqueue = (extra: Partial<Parameters<AgentsStore["enqueueRun"]>[0]> = {}) =>
  store.enqueueRun({ userId: "u1", kind: "agent", payload: {}, ...extra });

describe("claim com lease", () => {
  it("entrega o job uma vez, com lease e fencing token, e marca a execucao como rodando", async () => {
    const { run, job } = await enqueue();

    const [claimed, ...rest] = await store.jobs.claim(["agent"], 5);
    expect(rest).toEqual([]);
    expect(claimed).toMatchObject({ id: job.id, status: "running", attempts: 1, fencingToken: 1 });
    expect(claimed?.leaseUntil?.getTime()).toBe(clock + LEASE_MS);
    expect((await store.runs.get(run.id))?.status).toBe("running");
    expect(await store.jobs.claim(["agent"], 5)).toEqual([]);
  });

  it("so entrega os tipos que o worker sabe executar", async () => {
    await enqueue({ kind: "voice" });

    expect(await store.jobs.claim(["agent"], 5)).toEqual([]);
    expect(await store.jobs.claim(["voice"], 5)).toHaveLength(1);
  });

  it("o heartbeat renova o lease enquanto o worker e o dono", async () => {
    await enqueue();
    const [job] = await store.jobs.claim(["agent"], 1);
    const fence = { jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 };

    advance(800);
    expect(await store.jobs.heartbeat(fence)).toEqual({ held: true, cancelRequested: false });
    advance(800);
    // Sem o heartbeat, o lease original (1000 ms) ja teria vencido.
    expect(await store.jobs.recover()).toEqual([]);
    expect((await store.jobs.get(fence.jobId))?.status).toBe("running");
  });
});

describe("deduplicacao e concorrencia", () => {
  it("a mesma chave de deduplicacao devolve a execucao que ja existe, por usuario e tipo", async () => {
    const first = await enqueue({ dedupeKey: "pedido-1" });
    const again = await enqueue({ dedupeKey: "pedido-1" });
    const otherUser = await enqueue({ userId: "u2", dedupeKey: "pedido-1" });
    const otherKind = await enqueue({ kind: "voice", dedupeKey: "pedido-1" });

    expect(first.created).toBe(true);
    expect(again).toMatchObject({ created: false, run: { id: first.run.id }, job: { id: first.job.id } });
    expect(otherUser.run.id).not.toBe(first.run.id);
    expect(otherKind.run.id).not.toBe(first.run.id);
    expect(await store.runs.list("u1")).toHaveLength(2);
  });

  it("jobs com a mesma chave de concorrencia rodam um por vez, na ordem de criacao", async () => {
    const a = await enqueue({ concurrencyKey: "projeto-1" });
    const b = await enqueue({ concurrencyKey: "projeto-1" });
    const free = await enqueue({ concurrencyKey: "projeto-2" });

    const first = await store.jobs.claim(["agent"], 10);
    expect(first.map((job) => job.id).sort()).toEqual([a.job.id, free.job.id].sort());
    expect(await store.jobs.claim(["agent"], 10)).toEqual([]);

    const [running] = first.filter((job) => job.id === a.job.id);
    await store.jobs.complete({ jobId: a.job.id, fencingToken: running?.fencingToken ?? 0 }, { status: "succeeded" });

    expect((await store.jobs.claim(["agent"], 10)).map((job) => job.id)).toEqual([b.job.id]);
  });
});

describe("fencing e retomada", () => {
  it("um lease vencido volta para a fila, e o worker atrasado e recusado em toda escrita", async () => {
    const { run } = await enqueue();
    const [a] = await store.jobs.claim(["agent"], 1);
    const fenceA = { jobId: a?.id ?? "", fencingToken: a?.fencingToken ?? 0 };

    advance(LEASE_MS + 1);
    expect((await store.jobs.recover()).map((job) => job.status)).toEqual(["queued"]);
    const [b] = await store.jobs.claim(["agent"], 1);
    const fenceB = { jobId: b?.id ?? "", fencingToken: b?.fencingToken ?? 0 };
    expect(fenceB.fencingToken).toBe(fenceA.fencingToken + 1);
    expect(b?.attempts).toBe(2);

    // O worker A acorda depois de B ja ter o job.
    await expect(store.events.append(run.id, [{ type: "text", payload: { delta: "tarde" } }], fenceA)).rejects.toThrow(
      LeaseLostError,
    );
    expect(await store.jobs.heartbeat(fenceA)).toEqual({ held: false, cancelRequested: false });
    await expect(store.jobs.complete(fenceA, { status: "succeeded", result: "atrasado" })).rejects.toThrow(LeaseLostError);

    // O que B grava vale, e o que A tentou nao deixou rastro.
    await store.events.append(run.id, [{ type: "text", payload: { delta: "no prazo" } }], fenceB);
    await store.jobs.complete(fenceB, { status: "succeeded", result: "ok" });
    const types = (await store.events.read(run.id)).map((event) => [event.type, event.payload]);
    expect(types).toContainEqual(["text", { delta: "no prazo" }]);
    expect(types).not.toContainEqual(["text", { delta: "tarde" }]);
    expect(await store.runs.get(run.id)).toMatchObject({ status: "succeeded", result: "ok" });
  });

  it("o worker com o lease vencido, ainda sem substituto, tambem e recusado", async () => {
    const { run } = await enqueue();
    const [a] = await store.jobs.claim(["agent"], 1);
    const fence = { jobId: a?.id ?? "", fencingToken: a?.fencingToken ?? 0 };

    advance(LEASE_MS + 1);

    await expect(store.events.append(run.id, [{ type: "x" }], fence)).rejects.toThrow(LeaseLostError);
  });

  it("sem tentativa sobrando, o lease vencido termina a execucao como falha", async () => {
    const { run } = await enqueue({ maxAttempts: 1 });
    await store.jobs.claim(["agent"], 1);

    advance(LEASE_MS + 1);
    await store.jobs.recover();

    expect(await store.runs.get(run.id)).toMatchObject({ status: "failed", error: "Worker lease expired" });
  });

  it("uma falha que pode ser repetida volta para a fila com espera; a que nao pode termina falhando", async () => {
    const { run } = await enqueue();
    const [first] = await store.jobs.claim(["agent"], 1);
    await store.jobs.complete(
      { jobId: first?.id ?? "", fencingToken: first?.fencingToken ?? 0 },
      { status: "failed", error: "provedor fora", retryable: true },
    );
    expect(await store.jobs.claim(["agent"], 1)).toEqual([]);
    expect((await store.runs.get(run.id))?.status).toBe("queued");

    advance(500);
    const [second] = await store.jobs.claim(["agent"], 1);
    expect(second?.attempts).toBe(2);
    await store.jobs.complete(
      { jobId: second?.id ?? "", fencingToken: second?.fencingToken ?? 0 },
      { status: "failed", error: "pedido invalido", retryable: false },
    );
    expect(await store.runs.get(run.id)).toMatchObject({ status: "failed", error: "pedido invalido" });
  });
});

describe("cancelamento", () => {
  it("cancela na hora o job que ainda espera na fila", async () => {
    const { run } = await enqueue();

    expect(await store.jobs.requestCancel(run.id, "u1")).toBe("cancelled");

    expect(await store.jobs.claim(["agent"], 1)).toEqual([]);
    expect((await store.runs.get(run.id))?.status).toBe("cancelled");
  });

  it("o job que roda recebe o pedido no proximo heartbeat e fecha como cancelado", async () => {
    const { run } = await enqueue();
    const [job] = await store.jobs.claim(["agent"], 1);
    const fence = { jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 };

    expect(await store.jobs.requestCancel(run.id, "outro")).toBe("not_found");
    expect(await store.jobs.requestCancel(run.id, "u1")).toBe("requested");
    expect(await store.jobs.heartbeat(fence)).toEqual({ held: true, cancelRequested: true });

    await store.jobs.complete(fence, { status: "cancelled" });
    expect((await store.runs.get(run.id))?.status).toBe("cancelled");
    expect(await store.jobs.requestCancel(run.id, "u1")).toBe("finished");
  });

  it("uma falha com nova tentativa depois do pedido de cancelamento termina cancelada e nao trava a conversa", async () => {
    const first = await enqueue({ concurrencyKey: "conversa-1" });
    const next = await enqueue({ concurrencyKey: "conversa-1" });
    const [job] = await store.jobs.claim(["agent"], 1);
    const fence = { jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 };
    expect(await store.jobs.requestCancel(first.run.id, "u1")).toBe("requested");

    // O handler falha antes da proxima consulta do cancelamento ver o pedido.
    await store.jobs.complete(fence, { status: "failed", error: "boom", retryable: true });

    expect((await store.runs.get(first.run.id))?.status).toBe("cancelled");
    expect((await store.jobs.get(fence.jobId))?.status).toBe("cancelled");
    advance(10_000);
    const claimed = await store.jobs.claim(["agent"], 5);
    expect(claimed.map((claim) => claim.runId)).toEqual([next.run.id]);
  });

  it("um job cancelado cujo worker sumiu termina cancelado, sem voltar para a fila", async () => {
    const { run } = await enqueue();
    await store.jobs.claim(["agent"], 1);
    await store.jobs.requestCancel(run.id, "u1");

    advance(LEASE_MS + 1);
    await store.jobs.recover();

    expect((await store.runs.get(run.id))?.status).toBe("cancelled");
    expect(await store.jobs.claim(["agent"], 1)).toEqual([]);
  });
});
