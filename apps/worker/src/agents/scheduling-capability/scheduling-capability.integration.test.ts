import { LeaseLostError, RunCancelledError } from "@repo/agents/store";
import { AgentsStore } from "@repo/agents/store";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "@repo/agents/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CREATE_SCHEDULED_TASK_TOOL, createSchedulingCapability } from "./scheduling-capability";

/**
 * A ferramenta `create_scheduled_task` do chat sobre o `agents.db` de verdade (S26): cria o agente com o agendamento, e e
 * idempotente por execucao e chamada; a tarefa que ela cria espera a ativacao da pessoa (ADR 0081), com o teto de 20 nesse
 * estado; respeita o intervalo de 15 minutos, devolve o que falta como
 * texto para o modelo perguntar, e nao grava depois do cancelamento nem sem a posse do job.
 */
let temp: TempAgentsDatabase;
let store: AgentsStore;
let clock: number;
const HOUR = 3_600_000;
// 2099-03-01T12:00Z: o "agora" do teste, longe o bastante para o horario escolhido nunca ter passado.
const NOW = Date.UTC(2099, 2, 1, 12, 0, 0);

beforeEach(() => {
  clock = NOW;
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { now: () => new Date(clock), leaseMs: 1000 });
});
afterEach(() => temp.cleanup());

async function turn(userId = "u1") {
  const { run, job } = await store.enqueueRun({ userId, kind: "chat-turn" });
  const [claimed] = await store.jobs.claim(["chat-turn"], 1);
  return { run, fence: { jobId: job.id, fencingToken: claimed?.fencingToken ?? 0 } };
}

async function capabilityOf(userId = "u1", projectExists = async () => true) {
  const { run, fence } = await turn(userId);
  const capability = createSchedulingCapability({
    store, userId, runId: run.id, fence, projectId: "diario", projectExists, clock: () => new Date(clock),
  });
  const tool = capability.tools?.find((candidate) => candidate.name === CREATE_SCHEDULED_TASK_TOOL);
  if (!tool) throw new Error("a ferramenta nao esta na capability");
  const call = async (toolCallId: string, params: Record<string, unknown>) => {
    const result = await tool.execute(toolCallId, params as never, new AbortController().signal);
    return (result.content[0] as { text: string }).text;
  };
  return { capability, call, run, fence };
}

const everyMorning = { name: "Resumo dos e-mails", instruction: "Resuma meus e-mails.", mode: "repeat", frequency: "daily", time: "07:00" };

describe("create_scheduled_task", () => {
  it("cria o agente com o agendamento no fuso do app, na instrucao e no projeto do turno, aguardando a ativacao, e nao promete proxima execucao", async () => {
    const { call, run } = await capabilityOf();

    const answer = await call("c1", everyMorning);

    const [schedule] = await store.schedules.list("u1");
    expect(schedule).toMatchObject({ enabled: false, projectId: "diario", schedule: { mode: "repeat", frequency: "daily", time: "07:00", timeZone: "America/Sao_Paulo" } });
    expect(schedule?.nextRunAt).toBeNull();
    // O cartao do chat acha a tarefa pelo turno que a criou.
    expect(schedule?.meta).toMatchObject({ createdByRunId: run.id });
    expect(answer).toContain("Rule:");
    expect(await store.agents.get(schedule?.agentId ?? "", "u1")).toMatchObject({ name: "Resumo dos e-mails", config: { instruction: "Resuma meus e-mails." } });
    expect(answer).toContain('Scheduled task "Resumo dos e-mails" created.');
    expect(answer).toContain("waiting for the user to activate it");
    expect(answer).not.toContain("Next run");
  });

  it("recusa a tarefa cujo nome ou instrucao leva um dado sensivel, sem gravar e sem repetir o valor", async () => {
    const { call } = await capabilityOf();
    const password = ["Tigre", "#2024"].join("");

    for (const params of [
      { ...everyMorning, instruction: `Confira o extrato com a senha ${password}.` },
      { ...everyMorning, name: `Extrato, a senha é ${password}` },
    ]) {
      const answer = await call("c1", params);
      expect(answer).toContain("Nothing was created");
      expect(answer).toContain("password");
      expect(answer).not.toContain(password);
    }
    expect(await store.schedules.list("u1")).toHaveLength(0);
  });

  it("a mesma chamada repetida devolve a tarefa que ja criou, mesmo com o teto cheio; outra chamada cria outra", async () => {
    const { call } = await capabilityOf();
    await call("c1", everyMorning);
    for (let index = 0; index < 19; index += 1) await call(`fill-${index}`, { ...everyMorning, name: `T${index}` });
    expect(await store.schedules.activeCount("u1")).toBe(0);

    const again = await call("c1", everyMorning);

    expect(again).toContain("created");
    expect(await store.schedules.list("u1")).toHaveLength(20);
    expect(await call("c2", everyMorning)).toContain("waiting for activation, the maximum");
  });

  it("a 21a a aguardar ativacao e recusada com o motivo, e as de outra pessoa nao entram na conta", async () => {
    const { call } = await capabilityOf();
    for (let index = 0; index < 20; index += 1) await call(`a${index}`, { ...everyMorning, name: `T${index}` });

    expect(await call("extra", everyMorning)).toBe(
      "Nothing was created: the user already has 20 scheduled tasks waiting for activation, the maximum. Tell them to activate or delete one first.",
    );
    expect(await store.schedules.list("u1")).toHaveLength(20);
    const other = await capabilityOf("u2");
    expect(await other.call("o1", everyMorning)).toContain("created");
  });

  it("recusa o intervalo menor que 15 minutos e o agendamento invalido, sem criar nada", async () => {
    const { call } = await capabilityOf();

    expect(await call("c1", { ...everyMorning, mode: "cron", expression: "*/5 * * * *", frequency: undefined, time: undefined })).toContain("15");
    expect(await call("c2", { ...everyMorning, mode: "once", date: "2020-01-01", time: "07:00" })).toMatch(/passou/);
    expect(await store.schedules.list("u1")).toEqual([]);
  });

  it("sem o horario, o dia ou a repeticao, devolve o que falta para o modelo perguntar, sem preencher nada", async () => {
    const { call } = await capabilityOf();

    expect(await call("c1", { name: "x", instruction: "y", mode: "once" })).toContain("date and time are missing");
    expect(await call("c2", { name: "x", instruction: "y", mode: "repeat", frequency: "daily" })).toContain("time is missing");
    expect(await call("c3", { name: "x", instruction: "y", mode: "repeat", frequency: "weekly", time: "07:00" })).toContain("weekdays are missing");
    expect(await call("c4", { name: "x", instruction: "y", mode: "cron" })).toContain("expression is missing");
    expect(await call("c5", { name: "x", instruction: "y" })).toContain("mode is missing");
    expect(await call("c6", { instruction: "y", mode: "once" })).toContain("name is missing");
    expect(await store.schedules.list("u1")).toEqual([]);
  });

  it("projeto que nao e do usuario nao cria", async () => {
    const { call } = await capabilityOf("u1", async () => false);

    expect(await call("c1", { ...everyMorning, projectId: "de-outro" })).toBe("Nothing was created: that project was not found.");
    expect(await store.schedules.list("u1")).toEqual([]);
  });

  it("o turno cancelado nao cria, e o worker sem o job tambem nao", async () => {
    const { call, run } = await capabilityOf();
    await store.jobs.requestCancel(run.id, "u1");
    await expect(call("c1", everyMorning)).rejects.toBeInstanceOf(RunCancelledError);

    const lost = await capabilityOf("u3");
    clock += 10 * HOUR;
    await expect(lost.call("c1", everyMorning)).rejects.toBeInstanceOf(LeaseLostError);
    expect(await store.schedules.list("u1")).toEqual([]);
    expect(await store.schedules.list("u3")).toEqual([]);
  });

  it("a instrucao da capability diz ao modelo quando usar a ferramenta e que nunca escolha o horario", async () => {
    const { capability } = await capabilityOf();

    expect(capability.instruction).toContain("create_scheduled_task");
    expect(capability.instruction).toMatch(/Never choose the time/);
  });
});
