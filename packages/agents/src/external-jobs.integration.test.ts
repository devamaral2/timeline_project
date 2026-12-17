import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentsStore } from "./agents-store";
import { LeaseLostError } from "./errors";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing/temp-database";

/**
 * Os jobs que quem esta fora do worker conduz (a transcricao: a API reserva para o servico local, por HTTP, e o lease dura
 * mais que o do worker). O worker so pega os tipos que tem handler; estes ficam para quem os reserva por tipo e usuario,
 * com o lease e as tentativas do proprio fluxo.
 */

let temp: TempAgentsDatabase;
let store: AgentsStore;
let clock: number;
const advance = (ms: number) => {
  clock += ms;
};

const WORKER_LEASE_MS = 1000;
const OWN_LEASE_MS = 60_000;

beforeEach(() => {
  clock = Date.UTC(2026, 11, 11, 12, 0, 0);
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { now: () => new Date(clock), leaseMs: WORKER_LEASE_MS, retryDelayMs: () => 0 });
});
afterEach(() => temp.cleanup());

const enqueue = (extra: Partial<Parameters<AgentsStore["enqueueRun"]>[0]> = {}) =>
  store.enqueueRun({ userId: "u1", kind: "external", payload: {}, ...extra });
const fenceOf = (job: { id: string; fencingToken: number }) => ({ jobId: job.id, fencingToken: job.fencingToken });

describe("reservar por usuario, fase e lease proprio", () => {
  it("so reserva o job do usuario e da fase pedidos, com o lease dado, e o mais antigo primeiro", async () => {
    const other = await enqueue({ userId: "u2", phase: "ready" });
    const placing = await enqueue({ phase: "placing" });
    const first = await enqueue({ phase: "ready" });
    const second = await enqueue({ phase: "ready" });

    const [claimed, ...rest] = await store.jobs.claim(["external"], 1, { userId: "u1", phase: "ready", leaseMs: OWN_LEASE_MS });

    expect(rest).toEqual([]);
    expect(claimed).toMatchObject({ id: first.job.id, status: "running", attempts: 1, fencingToken: 1 });
    expect(claimed?.leaseUntil?.getTime()).toBe(clock + OWN_LEASE_MS);
    expect((await store.runs.get(first.run.id))?.status).toBe("running");
    expect((await store.jobs.get(second.job.id))?.status).toBe("queued");
    expect((await store.jobs.get(placing.job.id))?.status).toBe("queued");
    expect((await store.jobs.get(other.job.id))?.status).toBe("queued");
  });

  it("o heartbeat com o lease dado renova por esse tempo, e o do worker nao o encurta", async () => {
    await enqueue();
    const [job] = await store.jobs.claim(["external"], 1, { leaseMs: OWN_LEASE_MS });
    const fence = fenceOf(job as { id: string; fencingToken: number });

    advance(30_000);
    expect(await store.jobs.heartbeat(fence, { leaseMs: OWN_LEASE_MS })).toEqual({ held: true, cancelRequested: false });

    expect((await store.jobs.get(fence.jobId))?.leaseUntil?.getTime()).toBe(clock + OWN_LEASE_MS);
  });
});

describe("recuperar so os tipos pedidos", () => {
  it("o worker nao mexe no job vencido de outro tipo, e quem o reserva o recupera com as tentativas do job", async () => {
    const mine = await enqueue({ maxAttempts: 2, maxInterruptions: 1 });
    const handled = await enqueue({ kind: "agent" });
    await store.jobs.claim(["external"], 1, { leaseMs: OWN_LEASE_MS });
    await store.jobs.claim(["agent"], 1);
    advance(OWN_LEASE_MS + 1);

    // O worker so olha os tipos que tem handler: o job vencido do outro tipo fica como esta.
    const byWorker = await store.jobs.recover({ kinds: ["agent"] });
    expect(byWorker.map((job) => job.id)).toEqual([handled.job.id]);
    expect((await store.jobs.get(mine.job.id))?.status).toBe("running");

    const byOwner = await store.jobs.recover({ kinds: ["external"] });
    expect(byOwner.map((job) => job.id)).toEqual([mine.job.id]);
    // O lease vencido e interrupcao de infraestrutura: a tentativa volta e soma uma interrupcao.
    expect(await store.jobs.get(mine.job.id)).toMatchObject({ status: "queued", attempts: 0, interruptions: 1 });
    expect((await store.runs.get(mine.run.id))?.status).toBe("queued");

    // Segunda reserva vencida: passou do teto de interrupcoes (1), o job e a execucao falham.
    await store.jobs.claim(["external"], 1, { leaseMs: OWN_LEASE_MS });
    advance(OWN_LEASE_MS + 1);
    await store.jobs.recover({ kinds: ["external"] });
    expect(await store.jobs.get(mine.job.id)).toMatchObject({ status: "failed", error: "Too many interruptions (limit 1)" });
    expect(await store.runs.get(mine.run.id)).toMatchObject({ status: "failed" });
  });
});

describe("recuperar so os jobs de uma pessoa", () => {
  it("o lease vencido de outra pessoa fica como esta", async () => {
    const mine = await enqueue();
    const theirs = await enqueue({ userId: "u2" });
    await store.jobs.claim(["external"], 2, { leaseMs: OWN_LEASE_MS });
    advance(OWN_LEASE_MS + 1);

    const touched = await store.jobs.recover({ kinds: ["external"], userId: "u1" });

    expect(touched.map((job) => job.id)).toEqual([mine.job.id]);
    expect((await store.jobs.get(theirs.job.id))?.status).toBe("running");
  });
});

describe("fechar o job do lease com o fencing token", () => {
  it("fecha o job e a execucao com o resultado, a fase e os metadados, e enfileira o proximo passo na mesma transacao", async () => {
    const { run } = await enqueue({ phase: "ready" });
    const [job] = await store.jobs.claim(["external"], 1, { leaseMs: OWN_LEASE_MS });
    const fence = fenceOf(job as { id: string; fencingToken: number });

    await store.jobs.complete(
      fence,
      { status: "succeeded", result: { texto: "cru" } },
      { phase: "delivered", meta: { entregue: true }, followUp: { userId: "u1", kind: "next", externalKey: `next:${run.id}`, payload: { de: run.id } } },
    );

    expect(await store.runs.get(run.id)).toMatchObject({ status: "succeeded", phase: "delivered", result: { texto: "cru" }, meta: { entregue: true } });
    const next = await store.runs.findByExternalKey("u1", "next", `next:${run.id}`);
    expect(next).toMatchObject({ status: "queued", payload: { de: run.id } });
  });

  it("o fencing token de outra reserva nao fecha nada e o proximo passo nao nasce", async () => {
    const { run } = await enqueue();
    const [job] = await store.jobs.claim(["external"], 1, { leaseMs: OWN_LEASE_MS });
    const fence = fenceOf(job as { id: string; fencingToken: number });

    await expect(
      store.jobs.complete({ ...fence, fencingToken: fence.fencingToken + 1 }, { status: "succeeded" }, { lenient: true, followUp: { userId: "u1", kind: "next", externalKey: "x" } }),
    ).rejects.toBeInstanceOf(LeaseLostError);

    expect((await store.runs.get(run.id))?.status).toBe("running");
    expect(await store.runs.findByExternalKey("u1", "next", "x")).toBeUndefined();
  });

  it("com lenient, o lease vencido ainda vale se ninguem reservou de novo: a entrega nao se perde", async () => {
    const running = await enqueue();
    const [job] = await store.jobs.claim(["external"], 1, { leaseMs: OWN_LEASE_MS });
    const fence = fenceOf(job as { id: string; fencingToken: number });
    advance(OWN_LEASE_MS + 1);

    await expect(store.jobs.complete(fence, { status: "succeeded" })).rejects.toBeInstanceOf(LeaseLostError);
    // Vencido e ainda `running`.
    await store.jobs.complete(fence, { status: "succeeded" }, { lenient: true });
    expect((await store.runs.get(running.run.id))?.status).toBe("succeeded");

    // Vencido e recuperado para a fila (mesmo token): tambem vale.
    const queued = await enqueue();
    const [again] = await store.jobs.claim(["external"], 1, { leaseMs: OWN_LEASE_MS });
    const queuedFence = fenceOf(again as { id: string; fencingToken: number });
    advance(OWN_LEASE_MS + 1);
    await store.jobs.recover({ kinds: ["external"] });
    expect((await store.jobs.get(queuedFence.jobId))?.status).toBe("queued");
    await store.jobs.complete(queuedFence, { status: "succeeded" }, { lenient: true });
    expect((await store.runs.get(queued.run.id))?.status).toBe("succeeded");

    // Reservado de novo por outro: o token antigo ja nao fecha.
    const third = await enqueue();
    const [first] = await store.jobs.claim(["external"], 1, { leaseMs: OWN_LEASE_MS });
    advance(OWN_LEASE_MS + 1);
    await store.jobs.recover({ kinds: ["external"] });
    await store.jobs.claim(["external"], 1, { leaseMs: OWN_LEASE_MS });
    await expect(store.jobs.complete(fenceOf(first as { id: string; fencingToken: number }), { status: "succeeded" }, { lenient: true })).rejects.toBeInstanceOf(LeaseLostError);
    expect((await store.runs.get(third.run.id))?.status).toBe("running");
  });
});

describe("cancelar na hora o job reservado por quem esta fora do worker", () => {
  it("com immediate, o job que roda e a execucao terminam cancelados, e o heartbeat dele ve o lease perdido", async () => {
    const { run } = await enqueue();
    const [job] = await store.jobs.claim(["external"], 1, { leaseMs: OWN_LEASE_MS });
    const fence = fenceOf(job as { id: string; fencingToken: number });

    expect(await store.jobs.requestCancel(run.id, "u1")).toBe("requested");
    await store.jobs.recover({ kinds: ["external"] });
    expect(await store.jobs.requestCancel(run.id, "u1", { immediate: true })).toBe("cancelled");

    expect(await store.runs.get(run.id)).toMatchObject({ status: "cancelled" });
    expect(await store.jobs.heartbeat(fence, { leaseMs: OWN_LEASE_MS })).toEqual({ held: false, cancelRequested: false });
  });
});
