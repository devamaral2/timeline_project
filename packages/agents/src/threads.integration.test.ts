import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sql } from "@repo/sqlite";
import { AgentsStore } from "./agents-store";
import { ThreadNotFoundError } from "./errors";
import { SCHEDULED_RUN_KIND } from "./schedules-repository";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing/temp-database";

/**
 * A thread (ADR 0045): toda execucao pertence a uma. A conversa e a thread de mesmo id, a execucao avulsa abre a propria, a que
 * outra causou entra na dela e a tarefa agendada e uma rotina com uma execucao por disparo. A situacao e da thread; o status que
 * ela mostra e o da ultima execucao.
 */
let temp: TempAgentsDatabase;
let store: AgentsStore;
let clock: number;
const tick = (ms = 1000) => {
  clock += ms;
};

beforeEach(() => {
  clock = Date.UTC(2026, 11, 12, 12, 0, 0);
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { now: () => new Date(clock), leaseMs: 1000, retryDelayMs: () => 0 });
});
afterEach(() => temp.cleanup());

describe("a thread de cada execucao", () => {
  it("a execucao avulsa abre a propria thread, com o pedido de titulo e o projeto dela", async () => {
    const { run } = await store.enqueueRun({ userId: "u1", kind: "voice", projectId: "p1", payload: { transcript: "  criar   tarefa dentista " } });

    expect(run.threadId).toBe(run.id);
    expect(run.projectId).toBe("p1");
    expect(await store.threads.get(run.id, "u1")).toMatchObject({ id: run.id, kind: "run", title: "criar tarefa dentista", projectId: "p1", situation: "awaiting_review" });
  });

  it("enfileirar de novo a mesma execucao nao deixa uma segunda thread", async () => {
    const first = await store.enqueueRun({ userId: "u1", kind: "voice", payload: { transcript: "oi" }, dedupeKey: "msg-1" });
    const again = await store.enqueueRun({ userId: "u1", kind: "voice", payload: { transcript: "oi" }, dedupeKey: "msg-1" });
    const reported = await store.recordRun({ userId: "u1", kind: "deploy", externalKey: "d1" });
    await store.recordRun({ userId: "u1", kind: "deploy", externalKey: "d1" });

    expect(again.created).toBe(false);
    expect(again.run.threadId).toBe(first.run.threadId);
    expect(await temp.database.get(sql`SELECT count(*) AS n FROM agent_threads`)).toEqual({ n: 2 });
    expect(reported.run.threadId).toBe(reported.run.id);
  });

  it("a conversa e uma thread de mesmo id, e cada turno entra nela com o projeto dela", async () => {
    const { conversation } = await store.conversations.create({ userId: "u1", title: "Semana", projectId: "p1" });
    const turn1 = await store.enqueueTurn(conversation.id, { userId: "u1", turnId: "t1", payload: { text: "oi" } });
    tick();
    const turn2 = await store.enqueueTurn(conversation.id, { userId: "u1", turnId: "t2", payload: { text: "e agora" } });

    expect(await store.threads.get(conversation.id, "u1")).toMatchObject({ kind: "chat", title: "Semana", projectId: "p1" });
    expect([turn1.run.threadId, turn2.run.threadId]).toEqual([conversation.id, conversation.id]);
    expect(turn1.run.projectId).toBe("p1");
    // O titulo e o projeto da conversa sao os da thread, e o projeto vale para os turnos.
    await store.conversations.update(conversation.id, { title: "Semana 51", projectId: "p2" }, "u1");
    expect(await store.threads.get(conversation.id, "u1")).toMatchObject({ title: "Semana 51", projectId: "p2" });
    expect((await store.runs.get(turn1.run.id))?.projectId).toBe("p2");
  });

  it("a execucao causada por outra entra na thread dela, so se for da mesma pessoa", async () => {
    const { conversation } = await store.conversations.create({ userId: "u1", projectId: "p1" });
    const { run: turn } = await store.enqueueTurn(conversation.id, { userId: "u1", turnId: "t1", payload: { text: "crie um alimento" } });

    const derived = await store.enqueueRun({ userId: "u1", kind: "food-generation", originRunId: turn.id, payload: {}, dedupeKey: "food-1" });
    const stranger = await store.enqueueRun({ userId: "u2", kind: "food-generation", originRunId: turn.id, payload: {}, dedupeKey: "food-2" });

    expect(derived.run.threadId).toBe(conversation.id);
    expect(derived.run.projectId).toBe("p1");
    expect(stranger.run.threadId).toBe(stranger.run.id);
    expect(stranger.run.projectId).toBeNull();
    expect((await store.threads.summary(conversation.id, "u1"))?.runCount).toBe(2);
  });

  it("o proximo passo que o fim de um job abre entra na thread da execucao que acabou", async () => {
    const { run } = await store.enqueueRun({ userId: "u1", kind: "transcription", projectId: "p1", payload: { url: "https://x" } });
    const [job] = await store.jobs.claim(["transcription"], 1);
    await store.jobs.complete(
      { jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 },
      { status: "succeeded" },
      { followUp: { userId: "u1", kind: "transcription-format", externalKey: run.id, dedupeKey: run.id, payload: {} } },
    );

    const format = await store.runs.findByExternalKey("u1", "transcription-format", run.id);
    expect(format).toMatchObject({ threadId: run.threadId, projectId: "p1" });
  });

  it("uma thread dada vale, mas so a da mesma pessoa", async () => {
    const first = await store.enqueueRun({ userId: "u1", kind: "general-agent", projectId: "p1", payload: { prompt: "a" } });
    const second = await store.enqueueRun({ userId: "u1", kind: "general-agent", threadId: first.run.threadId, payload: { prompt: "b" } });

    expect(second.run.threadId).toBe(first.run.threadId);
    expect(second.run.projectId).toBe("p1");
    await expect(store.enqueueRun({ userId: "u2", kind: "general-agent", threadId: first.run.threadId, payload: { prompt: "c" } })).rejects.toBeInstanceOf(ThreadNotFoundError);
  });

  it("a tarefa agendada e uma rotina: uma thread, uma execucao por disparo, e excluir a tarefa leva a thread", async () => {
    const { schedule } = (await store.schedules.createLimited({
      userId: "u1", agent: { name: "Resumo da manha" }, schedule: { mode: "repeat" }, nextRunAt: new Date(clock - 1), projectId: "p1", maxActive: 5, maxPending: 5, author: "person", origin: "person",
    })) as { outcome: "created"; schedule: { agentId: string } };

    expect(await store.threads.get(schedule.agentId, "u1")).toMatchObject({ kind: "routine", title: "Resumo da manha", projectId: "p1", situation: "routines" });
    const [claimed] = await store.schedules.claimDue({ advance: () => new Date(clock - 1) });
    const [job] = await store.jobs.claim([SCHEDULED_RUN_KIND], 1);
    await store.jobs.complete({ jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 }, { status: "succeeded" });
    tick();
    await store.schedules.claimDue({ advance: () => null });

    expect(claimed?.run.threadId).toBe(schedule.agentId);
    const summary = await store.threads.summary(schedule.agentId, "u1");
    expect(summary).toMatchObject({ runCount: 2, thread: { situation: "routines" } });
    expect(await store.schedules.remove(schedule.agentId, "u1")).toBe(true);
  });

  it("a execucao sem thread nao existe: o banco a recusa", async () => {
    await expect(temp.database.execute(sql`INSERT INTO agent_runs (id, user_id, kind) VALUES ('x', 'u1', 'voice')`)).rejects.toThrow(/thread_id is required/);
  });
});

describe("a situacao e o status da thread", () => {
  it("toda thread nasce em Aguardando revisao: conversa, sessao local e execucao avulsa", async () => {
    const { conversation } = await store.conversations.create({ userId: "u1" });
    const { conversation: local } = await store.conversations.create({ userId: "u1", kind: "local", externalKey: "sessao-1" });
    const { run } = await store.enqueueRun({ userId: "u1", kind: "voice", payload: { transcript: "oi" } });

    expect((await store.threads.get(conversation.id, "u1"))?.situation).toBe("awaiting_review");
    expect((await store.threads.get(local.id, "u1"))?.situation).toBe("awaiting_review");
    expect((await store.threads.get(run.threadId, "u1"))?.situation).toBe("awaiting_review");
  });

  it("a linha antiga sem situacao (nulo) e lida como Aguardando revisao, na leitura e no filtro", async () => {
    const legacy = await store.enqueueRun({ userId: "u1", kind: "voice", payload: { transcript: "antiga" } });
    const finished = await store.enqueueRun({ userId: "u1", kind: "voice", payload: { transcript: "finalizada" } });
    await store.threads.setSituation(finished.run.threadId, "finished", "u1");
    await temp.database.execute(sql`UPDATE agent_threads SET situation = NULL WHERE id = ${legacy.run.threadId}`);

    expect((await store.threads.get(legacy.run.threadId, "u1"))?.situation).toBe("awaiting_review");
    expect((await store.threads.summary(legacy.run.threadId, "u1"))?.thread.situation).toBe("awaiting_review");
    const waiting = await store.threads.list("u1", { situation: "awaiting_review" });
    expect(waiting.items.map((item) => [item.thread.id, item.thread.situation])).toEqual([[legacy.run.threadId, "awaiting_review"]]);
    expect((await store.threads.list("u1", { situation: "finished" })).items.map((item) => item.thread.id)).toEqual([finished.run.threadId]);
  });

  it("a situacao e da thread, a de outro usuario nao existe e uma mensagem nova da conversa reservada ou finalizada a devolve a revisao", async () => {
    const { conversation } = await store.conversations.create({ userId: "u1" });
    await store.enqueueTurn(conversation.id, { userId: "u1", turnId: "t1", payload: { text: "oi" } });

    expect((await store.threads.setSituation(conversation.id, "finished", "u1"))?.situation).toBe("finished");
    expect(await store.threads.setSituation(conversation.id, "reserved", "u2")).toBeUndefined();
    expect((await store.threads.get(conversation.id, "u1"))?.situation).toBe("finished");

    tick();
    await store.enqueueTurn(conversation.id, { userId: "u1", turnId: "t2", payload: { text: "mais uma" } });
    expect((await store.threads.get(conversation.id, "u1"))?.situation).toBe("awaiting_review");

    await store.threads.setSituation(conversation.id, "reserved", "u1");
    tick();
    await store.enqueueTurn(conversation.id, { userId: "u1", turnId: "t3", payload: { text: "e outra" } });
    expect((await store.threads.get(conversation.id, "u1"))?.situation).toBe("awaiting_review");
  });

  it("a thread mostra o status e a fase da ultima execucao, e cada execucao guarda o seu", async () => {
    const first = await store.enqueueRun({ userId: "u1", kind: "voice", payload: { transcript: "um" } });
    tick();
    const second = await store.enqueueRun({ userId: "u1", kind: "food-generation", threadId: first.run.threadId, phase: "calculating", payload: {} });
    const [job] = await store.jobs.claim(["voice"], 1);
    await store.jobs.complete({ jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 }, { status: "succeeded" });

    const summary = await store.threads.summary(first.run.threadId, "u1");
    expect(summary?.lastRun).toMatchObject({ id: second.run.id, status: "queued", phase: "calculating" });
    expect((await store.runs.get(first.run.id))?.status).toBe("succeeded");
    expect(summary?.runCount).toBe(2);
  });

  it("lista da atividade mais recente para a mais antiga, por situacao e por pagina, e so as do usuario", async () => {
    const ids: string[] = [];
    for (const [index, kind] of ["voice", "entity-edit", "voice", "deploy"].entries()) {
      tick();
      const { run } = await store.enqueueRun({ userId: "u1", kind, payload: { text: `pedido ${index}` }, projectId: index % 2 === 0 ? "p1" : "p2" });
      ids.push(run.threadId);
    }
    await store.enqueueRun({ userId: "u2", kind: "voice", payload: {} });
    await store.threads.setSituation(ids[1] as string, "reserved", "u1");
    await store.threads.setSituation(ids[3] as string, "reserved", "u1");
    tick();
    // Atividade numa thread antiga a poe de volta no alto.
    await store.enqueueRun({ userId: "u1", kind: "food-generation", threadId: ids[0] as string, payload: {} });

    const all = await store.threads.list("u1");
    expect(all.items.map((item) => item.thread.id)).toEqual([ids[0], ids[3], ids[2], ids[1]]);
    expect((await store.threads.list("u1", { situation: "reserved" })).items.map((item) => item.thread.id)).toEqual([ids[3], ids[1]]);
    expect((await store.threads.list("u1", { situation: "awaiting_review" })).items.map((item) => item.thread.id)).toEqual([ids[0], ids[2]]);
    expect((await store.threads.list("u1", { projectId: "p2" })).items.map((item) => item.thread.id)).toEqual([ids[3], ids[1]]);

    const firstPage = await store.threads.list("u1", { limit: 3 });
    const secondPage = await store.threads.list("u1", { limit: 3, cursor: firstPage.nextCursor ?? "" });
    expect(firstPage.items).toHaveLength(3);
    expect(secondPage.items.map((item) => item.thread.id)).toEqual([ids[1]]);
    expect(secondPage.nextCursor).toBeNull();
  });

  it("a thread antiga sem projeto recebe um sem trocar o de quem ja tem", async () => {
    const legacy = await store.enqueueRun({ userId: "u1", kind: "voice", payload: {} });
    const placed = await store.enqueueRun({ userId: "u1", kind: "voice", payload: {}, projectId: "p1" });

    expect((await store.threads.assignProject(legacy.run.threadId, "geral", "u1"))?.projectId).toBe("geral");
    expect((await store.runs.get(legacy.run.id))?.projectId).toBe("geral");
    expect((await store.threads.assignProject(placed.run.threadId, "geral", "u1"))?.projectId).toBe("p1");
    expect(await store.threads.assignProject(legacy.run.threadId, "geral", "u2")).toBeUndefined();
  });
});

describe("a thread da tarefa agendada (ADR 0045)", () => {
  const create = async (schedule: Record<string, unknown>) => {
    const created = await store.schedules.createLimited({
      userId: "u1", agent: { name: "Resumo", config: { instruction: "resuma o dia" } }, schedule, nextRunAt: new Date(clock - 1), maxActive: 5, maxPending: 5, author: "person", origin: "person",
    });
    if (created.outcome !== "created") throw new Error("deveria criar");
    return created.schedule.agentId;
  };
  /** O disparo que vence: pega a execucao e a deixa como o worker a deixaria. */
  const fire = async (outcome: Parameters<AgentsStore["jobs"]["complete"]>[1], next: Date | null = null) => {
    await store.schedules.claimDue({ advance: () => next });
    const [job] = await store.jobs.claim([SCHEDULED_RUN_KIND], 1);
    await store.jobs.complete({ jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 }, outcome);
  };
  const situationOf = async (id: string) => (await store.threads.get(id, "u1"))?.situation;

  it("a recorrente nasce em Rotinas e a de uma vez em Reservadas, as duas com o agendamento", async () => {
    const routine = await create({ mode: "repeat", frequency: "daily" });
    const single = await create({ mode: "once" });

    expect(await situationOf(routine)).toBe("routines");
    expect(await situationOf(single)).toBe("reserved");
    expect((await store.threads.summary(routine, "u1"))?.schedule).toMatchObject({ agentName: "Resumo", instruction: "resuma o dia", schedule: { mode: "repeat" } });
    expect((await store.threads.summary(single, "u1"))?.schedule).toMatchObject({ schedule: { mode: "once" }, nextRunAt: new Date(clock - 1) });
    const { run } = await store.enqueueRun({ userId: "u1", kind: "voice", payload: {} });
    expect((await store.threads.summary(run.threadId, "u1"))?.schedule).toBeNull();
  });

  it("a de uma vez que disparou e acabou vira thread comum em Aguardando revisao, e a pessoa passa a poder decidi-la", async () => {
    const single = await create({ mode: "once" });
    await fire({ status: "succeeded" });

    expect(await situationOf(single)).toBe("awaiting_review");
    expect((await store.threads.summary(single, "u1"))?.schedule).toBeNull();
    // Decidida de novo, a leitura nao a devolve a Aguardando revisao.
    await store.threads.setSituation(single, "reserved", "u1");
    expect(await situationOf(single)).toBe("reserved");
    expect((await store.threads.summary(single, "u1"))?.runCount).toBe(1);
  });

  it("a de uma vez que falha so vira comum quando a falha e assentada sem nova tentativa", async () => {
    const single = await create({ mode: "once" });
    await fire({ status: "failed", error: "boom", retryable: false });

    // O varredor ainda nao viu a falha: ela pode ganhar nova tentativa, entao a tarefa segue em pe.
    expect(await situationOf(single)).toBe("reserved");
    expect((await store.threads.summary(single, "u1"))?.schedule).not.toBeNull();
    const [unsettled] = await store.schedules.unsettled();
    expect(await store.schedules.settle(single, unsettled?.run.id ?? "", null)).toBe(true);

    expect(await situationOf(single)).toBe("awaiting_review");
    expect((await store.threads.summary(single, "u1"))?.schedule).toBeNull();
  });

  it("a execucao de uma vez cancelada tambem acaba a tarefa; a recorrente nao muda com o disparo", async () => {
    const single = await create({ mode: "once" });
    const routine = await create({ mode: "repeat", frequency: "daily" });
    const [claimed] = (await store.schedules.claimDue({ advance: (schedule) => (schedule.agentId === routine ? new Date(clock + 3_600_000) : null) })).filter(
      (item) => item.schedule.agentId === single,
    );
    expect(await store.jobs.requestCancel(claimed?.run.id ?? "", "u1")).toBe("cancelled");

    expect(await situationOf(single)).toBe("awaiting_review");
    expect(await situationOf(routine)).toBe("routines");
  });

  it("cancelar a rotina a leva a Finalizadas, tira o agendamento e guarda as execucoes", async () => {
    const routine = await create({ mode: "repeat", frequency: "daily" });
    await fire({ status: "succeeded" }, new Date(clock + 3_600_000));
    tick(2 * 3_600_000);
    const [second] = await store.schedules.claimDue({ advance: () => new Date(clock + 3_600_000) });

    expect(await store.schedules.remove(routine, "u1")).toBe(true);

    expect(await situationOf(routine)).toBe("finished");
    const summary = await store.threads.summary(routine, "u1");
    expect(summary).toMatchObject({ runCount: 2, schedule: null, thread: { kind: "routine", title: "Resumo" } });
    expect(await store.schedules.get(routine, "u1")).toBeUndefined();
    expect(await store.agents.get(routine, "u1")).toBeUndefined();
    expect(await store.schedules.activeCount("u1")).toBe(0);
    // A que estava na fila termina cancelada, continua na thread e nada mais dispara.
    expect(await store.runs.get(second?.run.id ?? "")).toMatchObject({ status: "cancelled", threadId: routine });
    expect(await store.schedules.claimDue({ advance: () => null })).toEqual([]);
    // Cancelada, e thread comum: a pessoa a devolve a Aguardando revisao.
    expect((await store.threads.setSituation(routine, "awaiting_review", "u1"))?.situation).toBe("awaiting_review");
  });

  it("cancelar a de uma vez que ja acabou nao mexe na decisao da pessoa sobre a thread", async () => {
    const single = await create({ mode: "once" });
    await fire({ status: "succeeded" });
    await store.threads.setSituation(single, "reserved", "u1");

    expect(await store.schedules.remove(single, "u1")).toBe(true);

    expect(await situationOf(single)).toBe("reserved");
    expect((await store.threads.summary(single, "u1"))?.runCount).toBe(1);
  });

  it("editar o agendamento poe a thread na situacao do modo novo, tambem a de uma vez que voltou a esperar", async () => {
    const routine = await create({ mode: "repeat", frequency: "daily" });
    expect(await store.schedules.edit(routine, "u1", { reschedule: { schedule: { mode: "once" }, nextRunAt: new Date(clock + 3_600_000) } }, { maxActive: 5, author: "person", origin: "person" })).toBe("updated");
    expect(await situationOf(routine)).toBe("reserved");

    const single = await create({ mode: "once" });
    await fire({ status: "succeeded" });
    expect(await situationOf(single)).toBe("awaiting_review");
    expect(await store.schedules.edit(single, "u1", { reschedule: { schedule: { mode: "once" }, nextRunAt: new Date(clock + 3_600_000) } }, { maxActive: 5, author: "person", origin: "person" })).toBe("updated");
    expect(await situationOf(single)).toBe("reserved");
    expect((await store.threads.summary(single, "u1"))?.schedule).not.toBeNull();
  });

  it("a promocao acontece uma vez so: a thread que a pessoa reservou depois fica reservada quando um Executar agora fecha", async () => {
    const single = await create({ mode: "once" });
    await fire({ status: "succeeded" });
    expect(await situationOf(single)).toBe("awaiting_review");
    await store.threads.setSituation(single, "reserved", "u1");

    const started = await store.schedules.startExecution(single, "u1");
    expect(started.outcome).toBe("started");
    const [job] = await store.jobs.claim([SCHEDULED_RUN_KIND], 1);
    await store.jobs.complete({ jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 }, { status: "succeeded" });

    expect(await situationOf(single)).toBe("reserved");
    expect((await store.threads.summary(single, "u1"))?.schedule).toBeNull();
    // Cancelar a execucao do Executar agora tambem nao a devolve.
    await store.schedules.startExecution(single, "u1");
    const [open] = await store.runs.list("u1", { threadId: single, order: "desc", limit: 1 });
    expect(await store.jobs.requestCancel(open?.id ?? "", "u1")).toBe("cancelled");
    expect(await situationOf(single)).toBe("reserved");
  });

  it("editar o agendamento rearma a promocao: ao acabar de novo a thread volta a Aguardando revisao", async () => {
    const single = await create({ mode: "once" });
    await fire({ status: "succeeded" });
    expect(await store.schedules.edit(single, "u1", { reschedule: { schedule: { mode: "once" }, nextRunAt: new Date(clock - 1) } }, { maxActive: 5, author: "person", origin: "person" })).toBe("updated");
    expect(await situationOf(single)).toBe("reserved");

    await fire({ status: "succeeded" });

    expect(await situationOf(single)).toBe("awaiting_review");
  });

  it("cancelar uma de uma vez com a execucao aberta (na fila ou rodando) sempre a deixa em Finalizadas", async () => {
    const queued = await create({ mode: "once" });
    await store.schedules.claimDue({ advance: () => null });
    expect(await store.schedules.remove(queued, "u1")).toBe(true);
    expect(await situationOf(queued)).toBe("finished");

    const running = await create({ mode: "once" });
    await store.schedules.claimDue({ advance: () => null });
    const [job] = await store.jobs.claim([SCHEDULED_RUN_KIND], 1);
    expect(await store.schedules.remove(running, "u1")).toBe(true);
    expect(await situationOf(running)).toBe("finished");
    // O worker ve o cancelamento depois e fecha a execucao: nada a devolve a Aguardando revisao.
    await store.jobs.complete({ jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 }, { status: "cancelled" });
    expect(await situationOf(running)).toBe("finished");
  });

  it("a troca da pessoa leva a guarda na propria escrita: a agendada em pe devolve scheduled sem mudar, a comum muda", async () => {
    const single = await create({ mode: "once" });
    const routine = await create({ mode: "repeat", frequency: "daily" });
    const { run } = await store.enqueueRun({ userId: "u1", kind: "voice", payload: {} });

    expect(await store.threads.setSituationUnlessScheduled(single, "finished", "u1")).toBe("scheduled");
    expect(await store.threads.setSituationUnlessScheduled(routine, "reserved", "u1")).toBe("scheduled");
    expect(await situationOf(single)).toBe("reserved");
    expect(await situationOf(routine)).toBe("routines");
    expect(await store.threads.setSituationUnlessScheduled(run.threadId, "finished", "u1")).toMatchObject({ situation: "finished" });
    expect(await store.threads.setSituationUnlessScheduled(run.threadId, "finished", "u2")).toBeUndefined();
    expect(await store.threads.setSituationUnlessScheduled("nada", "finished", "u1")).toBeUndefined();

    // A de uma vez que acabou e a rotina cancelada sao threads comuns.
    await fire({ status: "succeeded" });
    expect(await store.threads.setSituationUnlessScheduled(single, "reserved", "u1")).toMatchObject({ situation: "reserved" });
    expect(await store.schedules.remove(routine, "u1")).toBe(true);
    expect(await store.threads.setSituationUnlessScheduled(routine, "awaiting_review", "u1")).toMatchObject({ situation: "awaiting_review" });
  });
});

describe("o projeto padrao", () => {
  beforeEach(() => {
    store = new AgentsStore(temp.database, { now: () => new Date(clock), defaultProject: async (userId) => `geral-${userId}` });
  });

  it("toda thread nova sem projeto recebe o padrao da pessoa, na thread e na execucao", async () => {
    const queued = await store.enqueueRun({ userId: "u1", kind: "voice", payload: { transcript: "oi" } });
    const reported = await store.recordRun({ userId: "u2", kind: "deploy", externalKey: "d1" });
    const { conversation } = await store.conversations.create({ userId: "u1" });
    const scheduled = await store.schedules.createLimited({ userId: "u1", agent: { name: "rotina" }, schedule: {}, maxActive: 5, maxPending: 5, author: "person", origin: "person" });

    expect(await store.threads.get(queued.run.threadId, "u1")).toMatchObject({ projectId: "geral-u1" });
    expect(queued.run.projectId).toBe("geral-u1");
    expect(reported.run.projectId).toBe("geral-u2");
    expect(conversation.projectId).toBe("geral-u1");
    expect(await store.threads.get(conversation.id, "u1")).toMatchObject({ projectId: "geral-u1" });
    const agentId = (scheduled as { schedule: { agentId: string; projectId: string | null } }).schedule;
    expect(agentId.projectId).toBe("geral-u1");
    expect(await store.threads.get(agentId.agentId, "u1")).toMatchObject({ projectId: "geral-u1" });
  });

  it("o projeto dado vale, e a execucao que entra numa thread fica no projeto dela", async () => {
    const first = await store.enqueueRun({ userId: "u1", kind: "voice", projectId: "p1", payload: {} });
    const second = await store.enqueueRun({ userId: "u1", kind: "food-generation", originRunId: first.run.id, payload: {} });

    expect(first.run.projectId).toBe("p1");
    expect(second.run.projectId).toBe("p1");
  });
});
