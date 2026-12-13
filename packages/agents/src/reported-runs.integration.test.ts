import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentsStore } from "./agents-store";
import { RunDrivenByJobError } from "./errors";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing/temp-database";

let temp: TempAgentsDatabase;
let store: AgentsStore;
let clock: number;

beforeEach(() => {
  clock = Date.UTC(2026, 11, 11, 12, 0, 0);
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { now: () => new Date(clock) });
});
afterEach(() => temp.cleanup());

const types = async (runId: string) => (await store.log.read(runId)).map((entry) => entry.type);

describe("recordRun: execucao relatada de fora, sem job", () => {
  it("grava a execucao e o log, e repetir a mesma identidade devolve a que ja existe sem muda-la", async () => {
    const first = await store.recordRun({
      userId: "u1",
      kind: "deploy",
      externalKey: "deploy-1",
      phase: "running",
      payload: { steps: 3 },
      meta: { title: "Deploy 1" },
      projectId: "p1",
    });
    const again = await store.recordRun({ userId: "u1", kind: "deploy", externalKey: "deploy-1", payload: { steps: 99 } });

    expect(first.created).toBe(true);
    expect(first.run).toMatchObject({
      userId: "u1",
      kind: "deploy",
      externalKey: "deploy-1",
      status: "running",
      phase: "running",
      payload: { steps: 3 },
      meta: { title: "Deploy 1" },
      projectId: "p1",
      finishedAt: null,
    });
    expect(first.run.startedAt).toEqual(new Date(clock));
    expect(again.created).toBe(false);
    expect(again.run).toEqual(first.run);
    expect(await types(first.run.id)).toEqual(["run.queued"]);
    expect(await store.jobs.forRun(first.run.id)).toBeUndefined();
  });

  it("a mesma chave vale por usuario e por tipo", async () => {
    const a = await store.recordRun({ userId: "u1", kind: "deploy", externalKey: "k" });
    const otherUser = await store.recordRun({ userId: "u2", kind: "deploy", externalKey: "k" });
    const otherKind = await store.recordRun({ userId: "u1", kind: "save-content", externalKey: "k" });

    expect(new Set([a.run.id, otherUser.run.id, otherKind.run.id]).size).toBe(3);
    expect((await store.runs.findByExternalKey("u1", "deploy", "k"))?.id).toBe(a.run.id);
    expect(await store.runs.findByExternalKey("u1", "deploy", "nao-existe")).toBeUndefined();
    expect(await store.runs.findByExternalKey("u3", "deploy", "k")).toBeUndefined();
  });

  it("sem chave, cada chamada e uma execucao nova", async () => {
    const a = await store.recordRun({ userId: "u1", kind: "save-content" });
    const b = await store.recordRun({ userId: "u1", kind: "save-content" });

    expect(a.run.id).not.toBe(b.run.id);
  });

  it("nasce ja encerrada quando o fluxo so registra (conteudo guardado) e fecha o log", async () => {
    const { run } = await store.recordRun({
      userId: "u1",
      kind: "save-content",
      externalKey: "page-1",
      status: "succeeded",
      result: { artifactId: "a1" },
    });

    expect(run).toMatchObject({ status: "succeeded", result: { artifactId: "a1" }, finishedAt: new Date(clock) });
    expect(await types(run.id)).toEqual(["run.queued", "run.finished"]);
  });
});

describe("settleRun: fecha a execucao fora de um job", () => {
  it("fecha uma vez, grava o resultado, a fase e o ultimo instantaneo, e acrescenta o fim ao log", async () => {
    const { run } = await store.recordRun({ userId: "u1", kind: "deploy", externalKey: "d1", meta: { title: "Deploy" } });
    clock += 5000;

    const settled = await store.settleRun(run.id, {
      status: "failed",
      error: "etapa 2 falhou",
      phase: "interrupted",
      payload: { final: true },
      meta: { warning: true },
    });

    expect(settled?.settled).toBe(true);
    expect(settled?.run).toMatchObject({
      status: "failed",
      error: "etapa 2 falhou",
      phase: "interrupted",
      payload: { final: true },
      meta: { title: "Deploy", warning: true },
      finishedAt: new Date(clock),
    });
    const log = await store.log.read(run.id);
    expect(log.at(-1)).toMatchObject({ type: "run.finished", payload: { status: "failed", error: "etapa 2 falhou" } });
  });

  it("e idempotente: a execucao ja encerrada nao muda, nem revive por um relato atrasado", async () => {
    const { run } = await store.recordRun({ userId: "u1", kind: "deploy", externalKey: "d1" });
    await store.settleRun(run.id, { status: "succeeded", result: { ok: 1 } });
    clock += 1000;

    const second = await store.settleRun(run.id, { status: "failed", error: "tarde", result: { ok: 2 }, phase: "x" });
    const lateSnapshot = await store.runs.setPayload(run.id, { stale: true });
    const lateState = await store.runs.update(run.id, { status: "running", phase: "running" });

    expect(second?.settled).toBe(false);
    expect(second?.run).toMatchObject({ status: "succeeded", result: { ok: 1 }, error: null, phase: null });
    expect(lateSnapshot).toMatchObject({ applied: false, run: { payload: {} } });
    expect(lateState).toMatchObject({ applied: false, run: { status: "succeeded" } });
    expect(await types(run.id)).toEqual(["run.queued", "run.finished"]);
  });

  it("devolve undefined para a execucao que nao existe ou e de outro usuario", async () => {
    const { run } = await store.recordRun({ userId: "u1", kind: "deploy" });

    expect(await store.settleRun("nao-existe", { status: "failed" })).toBeUndefined();
    expect(await store.settleRun(run.id, { status: "failed" }, { userId: "u2" })).toBeUndefined();
    expect((await store.runs.get(run.id))?.status).toBe("running");
  });

  it("recusa fechar a execucao que um job conduz: quem a fecha e o worker, com o fencing", async () => {
    const { run } = await store.enqueueRun({ userId: "u1", kind: "agent" });

    await expect(store.settleRun(run.id, { status: "failed" })).rejects.toBeInstanceOf(RunDrivenByJobError);
    await expect(store.runs.update(run.id, { status: "running" })).rejects.toBeInstanceOf(RunDrivenByJobError);
    expect((await store.runs.get(run.id))?.status).toBe("queued");
  });
});

describe("o estado de uma execucao aberta", () => {
  it("setPayload troca a entrada, setMeta mescla, setPhase troca a fase, e tudo conta como sinal de vida", async () => {
    const { run } = await store.recordRun({ userId: "u1", kind: "deploy", meta: { a: 1, b: 2 } });
    clock += 2000;

    await store.runs.setPayload(run.id, { snapshot: 1 });
    await store.runs.setMeta(run.id, { b: 3, c: { d: 4 } });
    const last = await store.runs.setPhase(run.id, "waiting");

    expect(last).toMatchObject({ applied: true, run: { phase: "waiting", payload: { snapshot: 1 }, meta: { a: 1, b: 3, c: { d: 4 } } } });
    expect(last?.run.updatedAt).toEqual(new Date(clock));
  });

  it("sai de queued para running (com started_at) sem passar pelo fim", async () => {
    const { run } = await store.recordRun({ userId: "u1", kind: "local-chat-turn", status: "queued", phase: "preparing" });
    expect(run.startedAt).toBeNull();
    clock += 1000;

    const updated = await store.runs.update(run.id, { status: "running", phase: "running" });

    expect(updated?.run).toMatchObject({ status: "running", phase: "running", startedAt: new Date(clock) });
  });

  it("recusa mudar de dono e devolve undefined para quem nao e o dono", async () => {
    const { run } = await store.recordRun({ userId: "u1", kind: "deploy" });

    expect(await store.runs.setPayload(run.id, { x: 1 }, { userId: "u2" })).toBeUndefined();
    expect((await store.runs.get(run.id))?.payload).toEqual({});
  });

  it("allowFinished deixa corrigir os metadados de uma execucao encerrada (nunca o status)", async () => {
    const { run } = await store.recordRun({ userId: "u1", kind: "deploy" });
    await store.settleRun(run.id, { status: "succeeded" });

    const edited = await store.runs.setMeta(run.id, { title: "novo" }, { allowFinished: true });

    expect(edited).toMatchObject({ applied: true, run: { status: "succeeded", meta: { title: "novo" } } });
  });
});

describe("a varredura das execucoes relatadas que pararam de falar", () => {
  const HOUR = 3600_000;

  it("listIdle lista, de qualquer usuario, as abertas do tipo sem sinal desde o corte, e so elas", async () => {
    const stale = await store.recordRun({ userId: "u1", kind: "deploy", externalKey: "a" });
    const staleOther = await store.recordRun({ userId: "u2", kind: "deploy", externalKey: "a" });
    const otherKind = await store.recordRun({ userId: "u1", kind: "save-content", externalKey: "a" });
    const finished = await store.recordRun({ userId: "u1", kind: "deploy", externalKey: "done" });
    await store.settleRun(finished.run.id, { status: "succeeded" });
    const alive = await store.recordRun({ userId: "u1", kind: "deploy", externalKey: "alive" });
    const cutoff = new Date(clock + HOUR / 2);
    clock += HOUR;
    await store.runs.setPayload(alive.run.id, { beat: 1 });
    const fresh = await store.recordRun({ userId: "u1", kind: "deploy", externalKey: "fresh" });

    const idle = await store.runs.listIdle({ kind: "deploy", idleSince: cutoff });

    expect(idle.map((run) => run.id).sort()).toEqual([stale.run.id, staleOther.run.id].sort());
    expect(idle.map((run) => run.id)).not.toContain(alive.run.id);
    expect(idle.map((run) => run.id)).not.toContain(otherKind.run.id);
    expect(idle.map((run) => run.id)).not.toContain(fresh.run.id);
  });

  it("settle com ifIdleSince so fecha a que continua parada: o sinal que chegou depois da lista a salva", async () => {
    const { run } = await store.recordRun({ userId: "u1", kind: "deploy", externalKey: "d1" });
    const cutoff = new Date(clock + 1000);
    clock += 2000;
    await store.runs.setPayload(run.id, { beat: 1 });

    const saved = await store.settleRun(run.id, { status: "failed", phase: "interrupted", ifIdleSince: cutoff });

    expect(saved).toMatchObject({ settled: false, run: { status: "running", phase: null } });
    clock += 5000;
    const closed = await store.settleRun(run.id, { status: "failed", phase: "interrupted", ifIdleSince: new Date(clock - 1000) });
    expect(closed).toMatchObject({ settled: true, run: { status: "failed", phase: "interrupted" } });
  });
});

describe("enqueueRun com a identidade externa", () => {
  it("a mesma chave externa devolve a execucao e o job que ja existem", async () => {
    const first = await store.enqueueRun({ userId: "u1", kind: "transcription", externalKey: "yt:abc", phase: "awaiting_transcription" });
    const again = await store.enqueueRun({ userId: "u1", kind: "transcription", externalKey: "yt:abc" });

    expect(first.created).toBe(true);
    expect(first.run).toMatchObject({ externalKey: "yt:abc", phase: "awaiting_transcription", status: "queued" });
    expect(again.created).toBe(false);
    expect(again.run.id).toBe(first.run.id);
    expect(again.job.id).toBe(first.job.id);
  });
});
