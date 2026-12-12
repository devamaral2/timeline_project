import { type ChildProcess, fork } from "node:child_process";
import { once } from "node:events";
import { join, resolve } from "node:path";
import { sql } from "@repo/sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentsStore } from "./agents-store";
import type { AgentSchedule } from "./records";
import { SCHEDULED_RUN_KIND } from "./schedules-repository";
import type { ClaimCommand, ClaimReply } from "./testing/schedule-claimer";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing/temp-database";

async function nextReply(child: ChildProcess): Promise<ClaimReply> {
  const [message] = (await once(child, "message")) as [ClaimReply];
  return message;
}

async function spawnClaimer(): Promise<ChildProcess> {
  const child = fork(join(__dirname, "testing/schedule-claimer.ts"), [], {
    cwd: resolve(__dirname, "../../.."),
    execArgv: ["--import", "tsx"],
  });
  await nextReply(child);
  return child;
}

function claim(child: ChildProcess, command: ClaimCommand): Promise<ClaimReply> {
  const reply = nextReply(child);
  child.send(command);
  return reply;
}

let temp: TempAgentsDatabase;
let store: AgentsStore;
let clock: number;
const HOUR = 3600_000;
const at = (offset: number) => new Date(clock + offset);

beforeEach(() => {
  clock = Date.UTC(2026, 11, 11, 12, 0, 0);
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { now: () => new Date(clock), leaseMs: 1000 });
});
afterEach(() => temp.cleanup());

/** O proximo instante e do `@repo/timeline`: aqui, de hora em hora a partir de agora. */
const hourly = (_schedule: AgentSchedule, now: Date) => new Date(now.getTime() + HOUR);

const newSchedule = (extra: { name?: string; nextRunAt?: Date | null; enabled?: boolean; userId?: string } = {}) =>
  store.schedules.create({
    userId: extra.userId ?? "u1",
    agent: { name: extra.name ?? "resumo diario", config: { instruction: "resuma o dia" } },
    projectId: "p1",
    schedule: { mode: "repeat", every: 1, unit: "hour", timezone: "America/Sao_Paulo" },
    nextRunAt: extra.nextRunAt === undefined ? at(-HOUR) : extra.nextRunAt,
    enabled: extra.enabled,
  });

describe("a tarefa agendada: o agente e o agendamento", () => {
  it("cria o agente e o agendamento juntos, le, lista e muda", async () => {
    const created = await newSchedule({ nextRunAt: at(HOUR) });

    expect(created).toMatchObject({
      userId: "u1",
      projectId: "p1",
      schedule: { mode: "repeat", every: 1, unit: "hour", timezone: "America/Sao_Paulo" },
      nextRunAt: at(HOUR),
      enabled: true,
      retryAt: null,
      attempt: 0,
      lastRunId: null,
      meta: {},
    });
    expect(await store.agents.get(created.agentId, "u1")).toMatchObject({ name: "resumo diario", config: { instruction: "resuma o dia" } });
    expect(await store.schedules.get(created.agentId, "u1")).toEqual(created);
    expect(await store.schedules.get(created.agentId, "u2")).toBeUndefined();
    expect((await store.schedules.list("u1")).map((s) => s.agentId)).toEqual([created.agentId]);

    clock += 1000;
    const updated = await store.schedules.update(created.agentId, "u1", {
      schedule: { mode: "once" },
      nextRunAt: null,
      enabled: false,
      meta: { mayHaveActed: true },
    });

    expect(updated).toMatchObject({ schedule: { mode: "once" }, nextRunAt: null, enabled: false, meta: { mayHaveActed: true }, updatedAt: at(0) });
    expect(await store.schedules.update(created.agentId, "u2", { enabled: true })).toBeUndefined();
  });

  it("apagar o agente apaga o agendamento, e as execucoes ficam sem agente", async () => {
    const created = await newSchedule({ nextRunAt: at(-1) });
    const [claimed] = await store.schedules.claimDue({ advance: hourly });

    await store.database.execute(sql`DELETE FROM agents WHERE id = ${created.agentId}`);

    expect(await store.schedules.get(created.agentId, "u1")).toBeUndefined();
    expect((await store.runs.get(claimed?.run.id ?? ""))?.agentId).toBeNull();
  });
});

describe("claimDue: o horario vencido vira uma execucao, atomicamente", () => {
  it("cria a execucao e o job, liga o agendamento a ela e avanca o proximo instante na mesma transacao", async () => {
    const created = await newSchedule({ nextRunAt: at(-HOUR) });

    const claimed = await store.schedules.claimDue({ advance: hourly });

    expect(claimed).toHaveLength(1);
    const [only] = claimed;
    expect(only?.trigger).toBe("schedule");
    expect(only?.run).toMatchObject({
      kind: SCHEDULED_RUN_KIND,
      userId: "u1",
      agentId: created.agentId,
      projectId: "p1",
      status: "queued",
      payload: { trigger: "schedule", scheduledFor: at(-HOUR).toISOString(), attempt: 1 },
    });
    expect(only?.job).toMatchObject({ kind: SCHEDULED_RUN_KIND, runId: only?.run.id });
    expect(only?.schedule).toMatchObject({ nextRunAt: at(HOUR), lastRunId: only?.run.id, lastRunAt: at(0), retryAt: null });
    expect(await store.schedules.get(created.agentId, "u1")).toEqual(only?.schedule);
    expect(await store.jobs.claim([SCHEDULED_RUN_KIND], 5)).toHaveLength(1);
    // Ja avancou: nada mais vence agora.
    expect(await store.schedules.claimDue({ advance: hourly })).toEqual([]);
  });

  it("horarios perdidos viram uma execucao so: o proximo instante conta a partir de agora", async () => {
    await newSchedule({ nextRunAt: at(-30 * 24 * HOUR) });
    const calls: Date[] = [];

    const first = await store.schedules.claimDue({
      advance: (schedule, now) => {
        calls.push(now);
        return hourly(schedule, now);
      },
    });
    const [job] = await store.jobs.claim([SCHEDULED_RUN_KIND], 1);
    await store.jobs.complete({ jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 }, { status: "succeeded" });
    clock += 2 * HOUR;
    const second = await store.schedules.claimDue({ advance: hourly });

    expect(first).toHaveLength(1);
    expect(calls).toEqual([new Date(clock - 2 * HOUR)]);
    expect(second).toHaveLength(1);
  });

  it("nao pega o que ainda nao venceu, o desligado, nem o de outro tipo de instante nulo", async () => {
    await newSchedule({ nextRunAt: at(HOUR), name: "futuro" });
    await newSchedule({ nextRunAt: at(-HOUR), enabled: false, name: "desligado" });
    await newSchedule({ nextRunAt: null, name: "sem proximo" });

    expect(await store.schedules.claimDue({ advance: hourly })).toEqual([]);
  });

  it("a de uma unica vez termina: avancar para nulo nao a deixa vencida de novo", async () => {
    const created = await newSchedule({ nextRunAt: at(-1) });

    expect(await store.schedules.claimDue({ advance: () => null })).toHaveLength(1);
    clock += HOUR;

    expect((await store.schedules.get(created.agentId, "u1"))?.nextRunAt).toBeNull();
    expect(await store.schedules.claimDue({ advance: () => null })).toEqual([]);
  });

  it("no maximo uma execucao aberta por tarefa: com uma aberta o instante fica vencido, e roda uma vez ao fim dela", async () => {
    const created = await newSchedule({ nextRunAt: at(-HOUR) });
    const [first] = await store.schedules.claimDue({ advance: hourly });
    clock += 2 * HOUR; // outro horario venceu enquanto a execucao seguia aberta

    expect(await store.schedules.claimDue({ advance: hourly })).toEqual([]);
    expect((await store.schedules.get(created.agentId, "u1"))?.nextRunAt).toEqual(at(-HOUR));
    expect((await store.schedules.openExecution(created.agentId))?.id).toBe(first?.run.id);
    expect(await store.runs.list("u1", { agentId: created.agentId })).toHaveLength(1);

    const [job] = await store.jobs.claim([SCHEDULED_RUN_KIND], 1);
    await store.jobs.complete({ jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 }, { status: "succeeded" });
    const next = await store.schedules.claimDue({ advance: hourly });

    expect(next).toHaveLength(1);
    expect(await store.schedules.openExecution(created.agentId)).toMatchObject({ id: next[0]?.run.id });
    expect(await store.schedules.claimDue({ advance: hourly })).toEqual([]);
    expect(await store.runs.list("u1", { agentId: created.agentId })).toHaveLength(2);
  });

  it("claims ao mesmo tempo na mesma conexao nao duplicam a execucao", async () => {
    for (let index = 0; index < 5; index++) await newSchedule({ nextRunAt: at(-HOUR), name: `tarefa ${index}` });

    const results = await Promise.all([1, 2, 3, 4].map(() => store.schedules.claimDue({ advance: hourly, limit: 3 })));

    const agents = results.flat().map((claim) => claim.schedule.agentId);
    expect(agents).toHaveLength(5);
    expect(new Set(agents).size).toBe(5);
    expect(await store.runs.list("u1", { kind: SCHEDULED_RUN_KIND, limit: 50 })).toHaveLength(5);
  });

  it("dois processos pegando as mesmas tarefas vencidas nao duplicam nenhuma execucao", async () => {
    for (let index = 0; index < 12; index++) await newSchedule({ nextRunAt: at(-HOUR), name: `tarefa ${index}` });
    const children = await Promise.all([spawnClaimer(), spawnClaimer()]);
    try {
      const replies = await Promise.all(children.map((child) => claim(child, { path: temp.path, now: new Date(clock).toISOString() })));

      const agents = replies.flatMap((reply) => (reply.type === "claimed" ? reply.agents : []));
      expect(replies.map((reply) => reply.type)).toEqual(["claimed", "claimed"]);
      expect(agents).toHaveLength(12);
      expect(new Set(agents).size).toBe(12);
      expect(await store.runs.list("u1", { kind: SCHEDULED_RUN_KIND, limit: 50 })).toHaveLength(12);
    } finally {
      for (const child of children) child.kill();
    }
  });

  it("uma nova tentativa pendente vence no seu instante e nao mexe no proximo horario", async () => {
    const created = await newSchedule({ nextRunAt: at(HOUR) });
    await store.schedules.update(created.agentId, "u1", { retryAt: at(-1000), attempt: 2 });

    const [claimed] = await store.schedules.claimDue({ advance: hourly });

    expect(claimed?.trigger).toBe("retry");
    expect(claimed?.run.payload).toMatchObject({ trigger: "retry", attempt: 2, scheduledFor: at(-1000).toISOString() });
    expect(claimed?.schedule).toMatchObject({ retryAt: null, attempt: 0, nextRunAt: at(HOUR) });
  });

  it("o horario marcado que vence antes da nova tentativa toma o lugar dela e conta como primeira", async () => {
    const created = await newSchedule({ nextRunAt: at(-HOUR) });
    await store.schedules.update(created.agentId, "u1", { retryAt: at(-1000), attempt: 3 });

    const [claimed] = await store.schedules.claimDue({ advance: hourly });

    expect(claimed?.trigger).toBe("schedule");
    expect(claimed?.run.payload).toMatchObject({ attempt: 1 });
    expect(claimed?.schedule).toMatchObject({ retryAt: null, attempt: 0, nextRunAt: at(HOUR) });
  });
});

describe("startExecution: executar agora", () => {
  it("cria a execucao sem tocar no proximo horario, e recusa com uma aberta", async () => {
    const created = await newSchedule({ nextRunAt: at(HOUR) });

    const started = await store.schedules.startExecution(created.agentId, "u1");
    const again = await store.schedules.startExecution(created.agentId, "u1");

    expect(started).toMatchObject({ outcome: "started", run: { kind: SCHEDULED_RUN_KIND, agentId: created.agentId, payload: { trigger: "manual", attempt: 1 } } });
    expect(again).toMatchObject({ outcome: "open", run: { id: started.outcome === "started" ? started.run.id : "" } });
    expect(await store.schedules.get(created.agentId, "u1")).toMatchObject({ nextRunAt: at(HOUR), lastRunId: started.outcome === "started" ? started.run.id : "" });
    // E com uma aberta, o claim do horario vencido tambem espera.
    clock += 2 * HOUR;
    expect(await store.schedules.claimDue({ advance: hourly })).toEqual([]);
  });

  it("toma o lugar da nova tentativa pendente, e nao existe para o agendamento de outro usuario", async () => {
    const created = await newSchedule({ nextRunAt: at(HOUR) });
    await store.schedules.update(created.agentId, "u1", { retryAt: at(HOUR), attempt: 2 });

    expect(await store.schedules.startExecution(created.agentId, "u2")).toEqual({ outcome: "not_found" });
    await store.schedules.startExecution(created.agentId, "u1");

    expect(await store.schedules.get(created.agentId, "u1")).toMatchObject({ retryAt: null, attempt: 0 });
  });
});
