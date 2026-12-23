import { sanitizeEntries } from "@repo/sanitizer";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentsStore } from "./agents-store";
import { LeaseLostError, RunCancelledError } from "./errors";
import type { AgentSchedule } from "./records";
import { SCHEDULED_RUN_KIND } from "./schedules-repository";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing/temp-database";

/**
 * As tarefas agendadas como o S26 as usa (ADR 0036): criar com teto e idempotencia numa transacao so, o que conta como
 * ativa, editar, excluir e "Executar agora". O varredor e o `claimDue` tem os testes em `schedules.integration.test.ts`.
 */
let temp: TempAgentsDatabase;
let store: AgentsStore;
let clock: number;
const HOUR = 3_600_000;
const at = (offset: number) => new Date(clock + offset);

beforeEach(() => {
  clock = Date.UTC(2026, 11, 11, 12, 0, 0);
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { now: () => new Date(clock), leaseMs: 1000 });
});
afterEach(() => temp.cleanup());

const daily = { mode: "repeat", frequency: "daily", timeZone: "America/Sao_Paulo" };
const once = { mode: "once", timeZone: "America/Sao_Paulo" };
const hourly = (_schedule: AgentSchedule, now: Date) => new Date(now.getTime() + HOUR);

const input = (extra: Partial<Parameters<AgentsStore["schedules"]["createLimited"]>[0]> = {}) => ({
  userId: "u1",
  agent: { name: "resumo", config: { instruction: "resuma o dia" } },
  schedule: daily,
  nextRunAt: at(HOUR),
  maxActive: 20,
  ...extra,
});

describe("criar com teto e idempotencia", () => {
  it("cria o agente e o agendamento, e a mesma origem devolve o que ja criou", async () => {
    const first = await store.schedules.createLimited(input({ createdFrom: "run-1:call-1" }));
    const again = await store.schedules.createLimited(input({ createdFrom: "run-1:call-1", agent: { name: "outro nome" } }));

    expect(first.outcome).toBe("created");
    expect(again.outcome).toBe("existing");
    expect((again as { schedule: AgentSchedule }).schedule.agentId).toBe((first as { schedule: AgentSchedule }).schedule.agentId);
    expect(await store.schedules.list("u1")).toHaveLength(1);
    // A origem e do usuario: a mesma chave de outra pessoa nao e a mesma tarefa.
    expect((await store.schedules.createLimited(input({ userId: "u2", createdFrom: "run-1:call-1" }))).outcome).toBe("created");
  });

  it("recusa a vigesima primeira ativa; a que acabou, a de outra pessoa e a repetida nao contam", async () => {
    const created: AgentSchedule[] = [];
    for (let index = 0; index < 20; index += 1) {
      const result = await store.schedules.createLimited(input({ createdFrom: `run:${index}`, maxActive: 20 }));
      if (result.outcome !== "created") throw new Error("deveria criar");
      created.push(result.schedule);
    }

    expect((await store.schedules.createLimited(input({ createdFrom: "run:21" }))).outcome).toBe("limit");
    // A repetida (mesma origem) e devolvida mesmo com o teto cheio.
    expect((await store.schedules.createLimited(input({ createdFrom: "run:3" }))).outcome).toBe("existing");
    expect((await store.schedules.createLimited(input({ userId: "u2" }))).outcome).toBe("created");
    // A de uma vez que ja disparou e terminou bem sai da conta.
    const first = created[0] as AgentSchedule;
    await store.schedules.update(first.agentId, "u1", { schedule: once, nextRunAt: at(-1) });
    const [claimed] = await store.schedules.claimDue({ advance: () => null });
    const [job] = await store.jobs.claim([SCHEDULED_RUN_KIND], 1);
    await store.jobs.complete({ jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 }, { status: "succeeded" });
    expect(claimed?.schedule.agentId).toBe(first.agentId);
    expect(await store.schedules.activeCount("u1")).toBe(19);
    expect((await store.schedules.createLimited(input({ createdFrom: "run:22" }))).outcome).toBe("created");
  });

  it("nao grava nada quando o turno ja foi cancelado ou o worker perdeu o job", async () => {
    const { run, job } = await store.enqueueRun({ userId: "u1", kind: "chat-turn" });
    const [claimed] = await store.jobs.claim(["chat-turn"], 1);
    const fence = { jobId: job.id, fencingToken: claimed?.fencingToken ?? 0 };
    expect((await store.schedules.createLimited(input({ guard: { runId: run.id, fence } }))).outcome).toBe("created");

    await store.jobs.requestCancel(run.id, "u1");

    await expect(store.schedules.createLimited(input({ guard: { runId: run.id, fence } }))).rejects.toBeInstanceOf(RunCancelledError);
    clock += 10 * HOUR;
    await expect(store.schedules.createLimited(input({ guard: { runId: run.id, fence } }))).rejects.toBeInstanceOf(LeaseLostError);
    expect(await store.schedules.list("u1")).toHaveLength(1);
  });
});

describe("o que e ativa", () => {
  it("tem proximo horario, nova tentativa pendente ou execucao aberta; a de uma vez que acabou, nao", async () => {
    const created = await store.schedules.createLimited(input({ schedule: once, nextRunAt: at(-1) }));
    if (created.outcome !== "created") throw new Error("deveria criar");
    const id = created.schedule.agentId;
    expect(await store.schedules.activeCount("u1")).toBe(1);

    const [claimed] = await store.schedules.claimDue({ advance: () => null });
    expect(claimed?.schedule.nextRunAt).toBeNull();
    // Execucao aberta: ainda ativa.
    expect(await store.schedules.activeCount("u1")).toBe(1);

    const [job] = await store.jobs.claim([SCHEDULED_RUN_KIND], 1);
    await store.jobs.complete({ jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 }, { status: "failed", error: "x", retryable: false });
    // Falhou e o varredor ainda nao assentou: segue ativa (o status nao pisca de `failed` para `queued`).
    expect(await store.schedules.activeCount("u1")).toBe(1);

    await store.schedules.settle(id, claimed?.run.id ?? "", null);
    expect(await store.schedules.activeCount("u1")).toBe(0);
    // Com uma nova tentativa armada ela volta a contar.
    await store.schedules.update(id, "u1", { retryAt: at(HOUR), attempt: 2 });
    expect(await store.schedules.activeCount("u1")).toBe(1);
  });

  it("a execucao aberta de uma tarefa encerrada a mantem ativa enquanto roda", async () => {
    const created = await store.schedules.createLimited(input({ schedule: once, nextRunAt: null }));
    if (created.outcome !== "created") throw new Error("deveria criar");
    const state = async () => (await store.schedules.states("u1"))[0];
    // Uma de uma vez sem horario e sem execucao nenhuma ainda nao rodou: nao ha o que a encerrou.
    expect((await state())?.finished).toBe(false);

    await store.schedules.startExecution(created.schedule.agentId, "u1");

    expect(await state()).toMatchObject({ open: { kind: SCHEDULED_RUN_KIND, status: "queued" }, finished: false });
  });
});

describe("os estados das tarefas agendadas", () => {
  it("junta o agente, o agendamento, a execucao aberta e a ultima", async () => {
    const created = await store.schedules.createLimited(input({ nextRunAt: at(-1) }));
    if (created.outcome !== "created") throw new Error("deveria criar");
    expect(await store.schedules.states("u1")).toMatchObject([{ agent: { name: "resumo" }, open: null, last: null, finished: false }]);

    const [claimed] = await store.schedules.claimDue({ advance: hourly });

    const [state] = await store.schedules.states("u1");
    expect(state?.open?.id).toBe(claimed?.run.id);
    expect(state?.last?.id).toBe(claimed?.run.id);
    expect(await store.schedules.states("u2")).toEqual([]);
    expect((await store.schedules.states("u1", created.schedule.agentId)).length).toBe(1);
    expect(await store.schedules.states("u1", "nao-existe")).toEqual([]);
  });

  it("a de uma vez que terminou fica finished com a ultima execucao a mostra", async () => {
    const created = await store.schedules.createLimited(input({ schedule: once, nextRunAt: at(-1) }));
    if (created.outcome !== "created") throw new Error("deveria criar");
    const [claimed] = await store.schedules.claimDue({ advance: () => null });
    const [job] = await store.jobs.claim([SCHEDULED_RUN_KIND], 1);
    await store.jobs.complete({ jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 }, { status: "succeeded" });

    const [state] = await store.schedules.states("u1");

    expect(state).toMatchObject({ finished: true, open: null, last: { id: claimed?.run.id, status: "succeeded" } });
  });
});

describe("editar", () => {
  const createDaily = async () => {
    const created = await store.schedules.createLimited(input({ nextRunAt: at(HOUR) }));
    if (created.outcome !== "created") throw new Error("deveria criar");
    return created.schedule.agentId;
  };

  it("troca nome, instrucao e projeto sem mexer no agendamento", async () => {
    const id = await createDaily();

    const result = await store.schedules.edit(id, "u1", { name: "novo", instruction: "faca outra coisa", projectId: "p9" }, { maxActive: 20 });

    expect(result).toBe("updated");
    expect(await store.agents.get(id, "u1")).toMatchObject({ name: "novo", config: { instruction: "faca outra coisa" } });
    expect(await store.schedules.get(id, "u1")).toMatchObject({ projectId: "p9", nextRunAt: at(HOUR), schedule: daily });
    expect(await store.schedules.edit(id, "u2", { name: "x" }, { maxActive: 20 })).toBe("not_found");
    expect(await store.schedules.edit("nao-existe", "u1", { name: "x" }, { maxActive: 20 })).toBe("not_found");
  });

  it("um agendamento novo limpa a nova tentativa e tira o direito a ela da execucao aberta", async () => {
    const id = await createDaily();
    clock += 2 * HOUR;
    const [claimed] = await store.schedules.claimDue({ advance: hourly });
    await store.schedules.update(id, "u1", { retryAt: at(HOUR), attempt: 3 });

    const result = await store.schedules.edit(id, "u1", { reschedule: { schedule: { ...daily, time: "09:00" }, nextRunAt: at(5 * HOUR) } }, { maxActive: 20 });

    expect(result).toBe("updated");
    expect(await store.schedules.get(id, "u1")).toMatchObject({
      schedule: { time: "09:00" }, nextRunAt: at(5 * HOUR), retryAt: null, attempt: 0, meta: { noRetryRunId: claimed?.run.id },
    });
  });

  it("devolve a de uma vez que acabou a espera, e o teto vale", async () => {
    const id = (await store.schedules.createLimited(input({ schedule: once, nextRunAt: at(-1) }))) as { schedule: AgentSchedule };
    await store.schedules.claimDue({ advance: () => null });
    const [job] = await store.jobs.claim([SCHEDULED_RUN_KIND], 1);
    await store.jobs.complete({ jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 }, { status: "succeeded" });
    const agentId = id.schedule.agentId;
    expect((await store.schedules.states("u1"))[0]?.finished).toBe(true);
    // O teto de uma so: a outra tarefa ocupa a vaga.
    await store.schedules.createLimited(input({ nextRunAt: at(HOUR) }));

    expect(await store.schedules.edit(agentId, "u1", { reschedule: { schedule: once, nextRunAt: at(HOUR) } }, { maxActive: 1 })).toBe("limit");
    expect((await store.schedules.states("u1"))[0]?.finished).toBe(true);
    expect(await store.schedules.edit(agentId, "u1", { reschedule: { schedule: once, nextRunAt: at(HOUR) } }, { maxActive: 2 })).toBe("updated");
    expect((await store.schedules.states("u1")).find((state) => state.schedule.agentId === agentId)?.finished).toBe(false);
  });
});

describe("cancelar (excluir)", () => {
  it("cancela a execucao aberta e apaga o agente com o agendamento, mas guarda a thread e as execucoes", async () => {
    const created = await store.schedules.createLimited(input({ nextRunAt: at(-HOUR) }));
    if (created.outcome !== "created") throw new Error("deveria criar");
    const id = created.schedule.agentId;
    const [first] = await store.schedules.claimDue({ advance: hourly });
    const [firstJob] = await store.jobs.claim([SCHEDULED_RUN_KIND], 1);
    await store.jobs.complete({ jobId: firstJob?.id ?? "", fencingToken: firstJob?.fencingToken ?? 0 }, { status: "succeeded" });
    clock += 2 * HOUR;
    const [second] = await store.schedules.claimDue({ advance: hourly });

    expect(await store.schedules.remove(id, "u1")).toBe(true);

    expect(await store.agents.get(id, "u1")).toBeUndefined();
    expect(await store.schedules.get(id, "u1")).toBeUndefined();
    // As execucoes ficam na thread da rotina (que vai para Finalizadas), so sem o agente; a que estava na fila termina cancelada.
    expect(await store.runs.get(first?.run.id ?? "")).toMatchObject({ status: "succeeded", agentId: null, threadId: id });
    expect(await store.runs.get(second?.run.id ?? "")).toMatchObject({ status: "cancelled", agentId: null, threadId: id });
    expect(await store.threads.get(id, "u1")).toMatchObject({ kind: "routine", situation: "finished" });
    expect(await store.jobs.claim([SCHEDULED_RUN_KIND], 5)).toEqual([]);
    expect(await store.schedules.remove(id, "u1")).toBe(false);
  });

  it("a execucao que o worker ja roda recebe o pedido de cancelamento e perde a posse sem derrubar ninguem", async () => {
    const created = await store.schedules.createLimited(input({ nextRunAt: at(-HOUR) }));
    if (created.outcome !== "created") throw new Error("deveria criar");
    const [claimed] = await store.schedules.claimDue({ advance: hourly });
    const [job] = await store.jobs.claim([SCHEDULED_RUN_KIND], 1);
    const fence = { jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 };

    expect(await store.schedules.remove(created.schedule.agentId, "u1")).toBe(true);

    // Roda: fica de pe ate o worker ver o cancelamento; a execucao perde o agente (e o proprio vinculo com a tarefa).
    expect(await store.jobs.cancelRequested([fence])).toEqual([fence.jobId]);
    const run = await store.runs.get(claimed?.run.id ?? "");
    expect(run).toMatchObject({ agentId: null, status: "running" });
    await expect(store.log.append(run?.id ?? "", sanitizeEntries([{ type: "x" }]), { ...fence, fencingToken: fence.fencingToken + 1 })).rejects.toBeInstanceOf(LeaseLostError);
    await store.jobs.complete(fence, { status: "cancelled" });
    expect((await store.runs.get(run?.id ?? ""))?.status).toBe("cancelled");
  });
});

describe("Executar agora", () => {
  it("passado o teto, a execucao nao ganha nova tentativa; no limite dela, ganha", async () => {
    const finished = await store.schedules.createLimited(input({ schedule: once, nextRunAt: at(-1) }));
    if (finished.outcome !== "created") throw new Error("deveria criar");
    await store.schedules.claimDue({ advance: () => null });
    const [job] = await store.jobs.claim([SCHEDULED_RUN_KIND], 1);
    await store.jobs.complete({ jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 }, { status: "succeeded" });
    await store.schedules.createLimited(input());

    const full = await store.schedules.startExecution(finished.schedule.agentId, "u1", { maxActive: 1 });
    expect(full.outcome).toBe("started");
    expect((full as { run: { meta: Record<string, unknown> } }).run.meta).toMatchObject({ noRetry: true, overLimit: true });
    // Uma execucao aberta: a mesma volta.
    expect((await store.schedules.startExecution(finished.schedule.agentId, "u1", { maxActive: 1 })).outcome).toBe("open");
  });

  it("religar uma tarefa desligada tira a nova tentativa que ela esperava", async () => {
    const created = await store.schedules.createLimited(input());
    if (created.outcome !== "created") throw new Error("deveria criar");
    const id = created.schedule.agentId;
    await store.schedules.update(id, "u1", { retryAt: at(HOUR), attempt: 2, enabled: false });

    const back = await store.schedules.update(id, "u1", { enabled: true });

    expect(back).toMatchObject({ enabled: true, retryAt: null, attempt: 0 });
  });
});

describe("o agente", () => {
  it("muda nome e configuracao, e o agente de outra pessoa nao existe", async () => {
    const agent = await store.agents.create({ userId: "u1", name: "a", config: { instruction: "x", other: 1 } });

    expect(await store.agents.update(agent.id, "u2", { name: "b" })).toBeUndefined();
    const updated = await store.agents.update(agent.id, "u1", { name: "b", config: { instruction: "y" } });

    expect(updated).toMatchObject({ name: "b", config: { instruction: "y" } });
    expect((await store.agents.update(agent.id, "u1", { name: "c" }))?.config).toEqual({ instruction: "y" });
  });

  it("apagar cancela as execucoes abertas e deixa as outras sem agente", async () => {
    const agent = await store.agents.create({ userId: "u1", name: "a" });
    const { run } = await store.enqueueRun({ userId: "u1", kind: "general-agent", agentId: agent.id });

    expect(await store.agents.delete(agent.id, "u2")).toBe(false);
    expect(await store.agents.delete(agent.id, "u1")).toBe(true);

    expect(await store.runs.get(run.id)).toMatchObject({ agentId: null, status: "cancelled" });
    expect(await store.agents.get(agent.id, "u1")).toBeUndefined();
  });
});
