import { sql } from "@repo/sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentsStore } from "./agents-store";
import { FreeLimitReachedError } from "./errors";
import type { AgentSchedule, JobFence } from "./records";
import type { UsageReservation } from "./usage-repository";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "./testing/temp-database";

/**
 * O disparo de tarefa agendada e a transcricao no uso gratis (spec #436, ADR 0068): a vaga e tomada na transacao que cria a
 * execucao, tambem quando quem dispara e o worker.
 */
let temp: TempAgentsDatabase;
let store: AgentsStore;
let clock: number;
const HOUR = 3600_000;
const at = (offset: number) => new Date(clock + offset);

beforeEach(() => {
  clock = Date.UTC(2026, 11, 21, 12, 0, 0);
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { now: () => new Date(clock), leaseMs: 1000, retryDelayMs: () => 0 });
});
afterEach(() => temp.cleanup());

const free = (limit: number): UsageReservation => ({ credential: "free", provider: "openrouter", model: "modelo-gratis", limit });
const hourly = (_schedule: AgentSchedule, now: Date) => new Date(now.getTime() + HOUR);

const newSchedule = (userId: string, name = "resumo") =>
  store.schedules.create({
    userId,
    agent: { name, config: { instruction: "resuma o dia" } },
    projectId: "p1",
    schedule: { mode: "repeat", every: 1, unit: "hour", timezone: "America/Sao_Paulo" },
    nextRunAt: at(-HOUR),
  });

async function claim(kind: string, runId: string): Promise<JobFence> {
  const jobs = await store.jobs.claim([kind], 10);
  const job = jobs.find((item) => item.runId === runId);
  if (!job) throw new Error("o job da execucao nao saiu da fila");
  return { jobId: job.id, fencingToken: job.fencingToken };
}

describe("o disparo agendado pelo worker", () => {
  it("conta um, e a falha do provedor depois das novas tentativas devolve a vaga", async () => {
    await newSchedule("ana");

    const [execution] = await store.schedules.claimDue({ advance: hourly, usageFor: async () => free(2), maxAttempts: 1 });

    const runId = execution?.run.id ?? "";
    expect(await store.usage.get(runId)).toMatchObject({ userId: "ana", kind: "scheduled-run", credential: "free", refundedAt: null });
    expect(await store.usage.freeUsed("ana")).toBe(1);

    await store.jobs.complete(await claim("scheduled-run", runId), { status: "failed", error: "502 upstream", retryable: true });

    expect(await store.usage.freeUsed("ana")).toBe(0);
  });

  it("sem saldo, a execucao nasce falhada com o motivo, sem nova tentativa; o proximo horario segue e os outros rodam", async () => {
    const primeira = await newSchedule("ana", "primeira");
    const segunda = await newSchedule("ana", "segunda");
    const outra = await newSchedule("bia");

    const claimed = await store.schedules.claimDue({ advance: hourly, usageFor: async () => free(1) });

    expect(claimed).toHaveLength(3);
    const runOf = (agentId: string) => claimed.find((item) => item.schedule.agentId === agentId)?.run;
    const [rodou, recusada] = [runOf(primeira.agentId), runOf(segunda.agentId)].sort((a, b) => Number(a?.status === "failed") - Number(b?.status === "failed"));
    expect(rodou).toMatchObject({ status: "queued" });
    expect(recusada).toMatchObject({ status: "failed", meta: { noRetry: true, scheduledTaskId: expect.any(String) } });
    expect(recusada?.error).toMatch(/^free_limit_reached: Você já usou os seus 1 pedidos grátis/);
    expect(recusada?.finishedAt).toEqual(at(0));
    expect(runOf(outra.agentId)).toMatchObject({ status: "queued" });
    expect(await store.usage.get(recusada?.id ?? "")).toBeUndefined();
    expect(await store.usage.freeUsed("ana")).toBe(1);
    // A recusada nao sai da fila.
    expect((await store.jobs.claim(["scheduled-run"], 10)).map((job) => job.runId).sort()).toEqual([rodou?.id, runOf(outra.agentId)?.id].sort());
    for (const agentId of [primeira.agentId, segunda.agentId]) {
      expect((await store.schedules.get(agentId, "ana"))?.nextRunAt).toEqual(at(HOUR));
    }
    expect((await store.log.read(recusada?.id ?? "", { afterSeq: 0, limit: 10 })).map((entry) => entry.type)).toEqual(["run.queued", "run.finished"]);
  });
});

describe("o \"Executar agora\"", () => {
  it("conta um, e o cancelamento antes do modelo devolve", async () => {
    const schedule = await newSchedule("ana");

    const result = await store.schedules.startExecution(schedule.agentId, "ana", { usage: free(1) });

    const runId = result.outcome === "started" ? result.run.id : "";
    expect(await store.usage.freeUsed("ana")).toBe(1);
    await store.jobs.requestCancel(runId, "ana");
    expect(await store.usage.freeUsed("ana")).toBe(0);
  });

  it("sem saldo, o pedido e recusado e nada e criado", async () => {
    await store.enqueueRun({ userId: "ana", kind: "chat-turn", usage: free(1) });
    const schedule = await newSchedule("ana");

    await expect(store.schedules.startExecution(schedule.agentId, "ana", { usage: free(1) })).rejects.toBeInstanceOf(FreeLimitReachedError);

    expect((await temp.database.get<{ n: number }>(sql`SELECT count(*) AS n FROM agent_runs WHERE kind = 'scheduled-run'`))?.n).toBe(0);
    expect((await store.schedules.get(schedule.agentId, "ana"))?.lastRunId).toBeNull();
  });
});
