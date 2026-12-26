import { sanitizeEntries } from "@repo/sanitizer";
import { AgentsStore, SCHEDULED_RUN_KIND } from "@repo/agents/store";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "@repo/agents/testing";
import type { Schedule } from "@repo/contracts";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createAdvance } from "./advance";
import { SweepScheduledTasksUseCase } from "./sweep-scheduled-tasks";

/**
 * O varredor das tarefas agendadas sobre um `agents.db` de verdade e um relogio que o teste move: o que vence vira uma execucao
 * (`scheduled-run`, `agent_id` = a tarefa) e o proximo instante avanca na mesma transacao; a que falha ganha a nova tentativa
 * de que a ADR 0036 fala. Cobre o que os testes `scheduled-lifecycle`, `scheduled-dispatch` e `scheduled-retries` da API cobriam.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const SAO_PAULO = "America/Sao_Paulo";
const NEW_YORK = "America/New_York";

let temp: TempAgentsDatabase;
let store: AgentsStore;
let clock: number;
const warnings: string[] = [];
const logger = { warn: (message: string) => warnings.push(message), error: (message: string) => warnings.push(message) };
const now = () => new Date(clock);
const at = (iso: string) => {
  clock = new Date(iso).getTime();
};

beforeEach(() => {
  at("2026-12-11T12:00:00Z");
  warnings.length = 0;
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { now });
});
afterEach(() => temp.cleanup());

const sweeper = () => new SweepScheduledTasksUseCase({ store, logger, clock: now, advance: createAdvance(logger) });
const sweep = () => sweeper().execute();

const daily = (patch: Partial<Schedule> = {}): Schedule => ({
  mode: "repeat", date: "2026-01-01", time: "07:00", frequency: "daily", interval: 1, weekdays: 0b1111111, monthDay: 1,
  expression: "0 7 * * 1-5", timeZone: SAO_PAULO, ...patch,
});

async function task(options: { name?: string; userId?: string; nextRunAt?: string | null; schedule?: unknown; enabled?: boolean } = {}) {
  return store.schedules.create({
    userId: options.userId ?? "u1",
    agent: { name: options.name ?? "resumo", config: { instruction: "resuma o dia" } },
    projectId: "p1",
    schedule: options.schedule ?? daily(),
    nextRunAt: options.nextRunAt === undefined ? now() : options.nextRunAt === null ? null : new Date(options.nextRunAt),
    enabled: options.enabled,
  });
}

const runsOf = (agentId: string) => store.runs.list("u1", { agentId, kind: SCHEDULED_RUN_KIND, order: "asc" });

/** O worker pega o job da execucao e o fecha com o desfecho dado. */
async function finish(runId: string, outcome: { status: "succeeded" } | { status: "cancelled" } | { status: "failed"; error?: string }): Promise<void> {
  const jobs = await store.jobs.claim([SCHEDULED_RUN_KIND], 10);
  const job = jobs.find((candidate) => candidate.runId === runId);
  if (!job) throw new Error(`o job de ${runId} nao foi pego`);
  const fence = { jobId: job.id, fencingToken: job.fencingToken };
  if (outcome.status === "succeeded") await store.jobs.complete(fence, { status: "succeeded", result: {} });
  else if (outcome.status === "cancelled") await store.jobs.complete(fence, { status: "cancelled" });
  else await store.jobs.complete(fence, { status: "failed", error: outcome.error ?? "boom", retryable: false });
}

describe("no horario", () => {
  test("antes da hora nada roda; na hora nasce uma execucao da tarefa e o proximo horario avanca", async () => {
    // Todo dia as 07:00 de Sao Paulo (10:00Z); agora e 09:59Z.
    const created = await task({ nextRunAt: "2026-12-12T10:00:00Z" });
    at("2026-12-12T09:59:00Z");
    await sweep();
    expect(await runsOf(created.agentId)).toEqual([]);

    at("2026-12-12T10:00:30Z");
    await sweep();

    const [run] = await runsOf(created.agentId);
    expect(run).toMatchObject({
      kind: SCHEDULED_RUN_KIND,
      agentId: created.agentId,
      userId: "u1",
      projectId: "p1",
      status: "queued",
      payload: { trigger: "schedule", scheduledFor: "2026-12-12T10:00:00.000Z", attempt: 1 },
    });
    expect(await store.schedules.get(created.agentId, "u1")).toMatchObject({ nextRunAt: new Date("2026-12-13T10:00:00Z"), lastRunId: run?.id });
  });

  test("duas varreduras ao mesmo tempo nao geram duas execucoes do mesmo horario", async () => {
    const created = await task({ nextRunAt: "2026-12-11T10:00:00Z" });

    await Promise.all([sweep(), sweep()]);

    expect(await runsOf(created.agentId)).toHaveLength(1);
  });

  test("varios horarios perdidos viram uma execucao so, e o proximo e o primeiro daqui para a frente", async () => {
    // Devia ter rodado 8, 9, 10 e 11 as 07:00; o worker voltou no dia 11 as 12:00Z.
    const created = await task({ nextRunAt: "2026-12-08T10:00:00Z" });

    await sweep();
    await sweep();

    const runs = await runsOf(created.agentId);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.payload).toMatchObject({ scheduledFor: "2026-12-08T10:00:00.000Z" });
    expect(await store.schedules.get(created.agentId, "u1")).toMatchObject({ nextRunAt: new Date("2026-12-12T10:00:00Z") });
  });

  test("o que venceu com o worker desligado roda uma vez assim que ele sobe", async () => {
    const created = await task({ nextRunAt: "2026-12-11T03:00:00Z" });

    await sweep();

    expect(await runsOf(created.agentId)).toHaveLength(1);
  });

  test("com uma execucao aberta o horario vencido espera ela terminar e roda uma vez", async () => {
    const created = await task({ nextRunAt: "2026-12-11T10:00:00Z" });
    await sweep();
    const [first] = await runsOf(created.agentId);

    // O proximo horario chega com a primeira ainda `queued`: nao nasce outra.
    at("2026-12-12T11:00:00Z");
    await sweep();
    expect(await runsOf(created.agentId)).toHaveLength(1);

    await finish(first?.id ?? "", { status: "succeeded" });
    await sweep();
    await sweep();

    const runs = await runsOf(created.agentId);
    expect(runs).toHaveLength(2);
    expect(runs[1]?.payload).toMatchObject({ scheduledFor: "2026-12-12T10:00:00.000Z" });
  });

  test("a tarefa desligada nao roda, e a de outro usuario roda (nao ha dono de ferramenta a conferir)", async () => {
    const off = await task({ name: "desligada", enabled: false });
    const other = await task({ name: "de outra pessoa", userId: "u2" });

    await sweep();

    expect(await runsOf(off.agentId)).toEqual([]);
    expect(await store.runs.list("u2", { agentId: other.agentId })).toHaveLength(1);
  });
});

describe("o horario de verao", () => {
  test("a hora que o relogio pula roda uma vez depois do salto, e o proximo horario volta para a hora marcada", async () => {
    const created = await task({
      schedule: daily({ timeZone: NEW_YORK, time: "02:30", date: "2027-01-01" }),
      nextRunAt: "2027-03-14T07:30:00Z",
    });
    at("2027-03-14T07:30:10Z");

    await sweep();

    expect(await runsOf(created.agentId)).toHaveLength(1);
    expect(await store.schedules.get(created.agentId, "u1")).toMatchObject({ nextRunAt: new Date("2027-03-15T06:30:00Z") });
  });

  test("a hora que o relogio repete roda so na primeira passagem", async () => {
    const created = await task({
      schedule: daily({ timeZone: NEW_YORK, time: "01:30", date: "2027-01-01" }),
      nextRunAt: "2027-11-07T05:30:00Z",
    });
    at("2027-11-07T05:30:10Z");

    await sweep();
    // A segunda 01:30 (06:30Z) passa sem execucao.
    at("2027-11-07T06:30:10Z");
    await sweep();

    expect(await runsOf(created.agentId)).toHaveLength(1);
    expect(await store.schedules.get(created.agentId, "u1")).toMatchObject({ nextRunAt: new Date("2027-11-08T06:30:00Z") });
  });
});

describe("a de uma unica vez", () => {
  const once = (): Schedule => daily({ mode: "once", date: "2026-12-11", time: "09:00" });

  test("roda uma vez e nao volta a rodar", async () => {
    const created = await task({ schedule: once(), nextRunAt: "2026-12-11T12:00:00Z" });

    await sweep();
    const [run] = await runsOf(created.agentId);
    await finish(run?.id ?? "", { status: "succeeded" });
    at("2026-12-12T12:00:00Z");
    await sweep();

    expect(await runsOf(created.agentId)).toHaveLength(1);
    expect(await store.schedules.get(created.agentId, "u1")).toMatchObject({ nextRunAt: null, retryAt: null });
  });
});

describe("quando a execucao falha", () => {
  test("ha ate 3 novas tentativas, 5 minutos uma da outra, cada uma sendo uma execucao nova", async () => {
    const created = await task({ nextRunAt: "2026-12-11T12:00:00Z" });
    const attempts: unknown[] = [];

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await sweep();
      const runs = await runsOf(created.agentId);
      expect(runs).toHaveLength(attempt);
      const run = runs.at(-1);
      attempts.push(run?.payload);
      await finish(run?.id ?? "", { status: "failed" });
      await sweep();
      if (attempt < 4) {
        const armed = await store.schedules.get(created.agentId, "u1");
        // Cinco minutos depois do fim da anterior.
        expect(armed?.retryAt?.getTime()).toBe(clock + 5 * MINUTE);
        expect(armed?.attempt).toBe(attempt + 1);
        // Antes disso nada roda.
        at(new Date(clock + 5 * MINUTE - 1).toISOString());
        await sweep();
        expect(await runsOf(created.agentId)).toHaveLength(attempt);
        clock += 1;
      }
    }

    expect(attempts).toMatchObject([
      { trigger: "schedule", attempt: 1 },
      { trigger: "retry", attempt: 2 },
      { trigger: "retry", attempt: 3 },
      { trigger: "retry", attempt: 4 },
    ]);
    // A quarta e a ultima: nao ha quinta, e o proximo horario marcado continua o mesmo de antes das tentativas.
    clock += HOUR;
    await sweep();
    expect(await runsOf(created.agentId)).toHaveLength(4);
    expect(await store.schedules.get(created.agentId, "u1")).toMatchObject({ retryAt: null, nextRunAt: new Date("2026-12-12T10:00:00Z") });
  });

  test("a varredura que repete nao arma a nova tentativa duas vezes", async () => {
    const created = await task({ nextRunAt: "2026-12-11T12:00:00Z" });
    await sweep();
    await finish((await runsOf(created.agentId))[0]?.id ?? "", { status: "failed" });

    await sweep();
    const armed = await store.schedules.get(created.agentId, "u1");
    clock += MINUTE;
    await sweep();

    expect(await store.schedules.get(created.agentId, "u1")).toMatchObject({ retryAt: armed?.retryAt, attempt: 2 });
  });

  test("se o proximo horario vencer antes da nova tentativa, ela e abandonada e o horario roda como a primeira", async () => {
    const created = await task({ nextRunAt: "2026-12-11T12:00:00Z" });
    await sweep();
    await finish((await runsOf(created.agentId))[0]?.id ?? "", { status: "failed" });
    await sweep();
    expect(await store.schedules.get(created.agentId, "u1")).toMatchObject({ attempt: 2 });

    // O worker ficou parado: quando volta, o horario das 07:00 do dia seguinte tambem venceu.
    at("2026-12-12T10:30:00Z");
    await sweep();

    const runs = await runsOf(created.agentId);
    expect(runs).toHaveLength(2);
    expect(runs[1]?.payload).toMatchObject({ trigger: "schedule", attempt: 1, scheduledFor: "2026-12-12T10:00:00.000Z" });
    expect(await store.schedules.get(created.agentId, "u1")).toMatchObject({ retryAt: null, attempt: 0 });
  });
});

describe("nao ha nova tentativa", () => {
  async function failedRun(patch?: (agentId: string, runId: string) => Promise<void>) {
    const created = await task({ nextRunAt: "2026-12-11T12:00:00Z" });
    await sweep();
    const run = (await runsOf(created.agentId))[0];
    await patch?.(created.agentId, run?.id ?? "");
    return { created, run };
  }

  test("quando a pessoa cancelou a execucao", async () => {
    const { created, run } = await failedRun();
    await finish(run?.id ?? "", { status: "cancelled" });

    await sweep();

    expect(await store.schedules.get(created.agentId, "u1")).toMatchObject({ retryAt: null });
  });

  test.each([
    ["criou ou alterou algo (entity.touched)", async (_agentId: string, runId: string) => {
      await store.log.append(runId, sanitizeEntries([{ type: "entity.touched", payload: { kind: "task", id: "t1", operation: "create", linkedTo: [] } }]));
    }],
    ["foi marcada como sem volta pelo handler (configuracao que repetir nao muda)", async (_agentId: string, runId: string) => {
      await store.runs.setMeta(runId, { noRetry: true });
    }],
    ["comecou antes de o agendamento mudar (a edicao a marca)", async (agentId: string, runId: string) => {
      await store.schedules.update(agentId, "u1", { meta: { noRetryRunId: runId } });
    }],
    ["passar a aguardar ativacao (ADR 0081)", async (agentId: string) => {
      await store.schedules.update(agentId, "u1", { enabled: false });
    }],
  ])("quando a execucao falhou depois de %s", async (_name, patch) => {
    const { created, run } = await failedRun(patch);
    await finish(run?.id ?? "", { status: "failed" });

    await sweep();
    clock += HOUR;
    await sweep();

    expect(await runsOf(created.agentId)).toHaveLength(1);
    expect(await store.schedules.get(created.agentId, "u1")).toMatchObject({ retryAt: null, meta: { settledRunId: run?.id } });
  });

  test("a execucao que so leu (sem entity.touched) e tentada de novo", async () => {
    const { created, run } = await failedRun(async (_agentId, runId) => {
      await store.log.append(runId, sanitizeEntries([{ type: "tool.finished", payload: { toolCallId: "c1", name: "list_tasks", isError: false } }]));
    });
    await finish(run?.id ?? "", { status: "failed" });

    await sweep();

    expect(await store.schedules.get(created.agentId, "u1")).toMatchObject({ retryAt: new Date(clock + 5 * MINUTE), attempt: 2 });
  });
});

describe("a tarefa que falha nao segura as outras", () => {
  test("o agendamento ilegivel e avisado e as outras tarefas rodam", async () => {
    const broken = await task({ name: "quebrada", schedule: { mode: "diario" } });
    const good = await task({ name: "boa" });

    await sweep();

    expect(await runsOf(broken.agentId)).toHaveLength(1);
    expect(await runsOf(good.agentId)).toHaveLength(1);
    expect(await store.schedules.get(broken.agentId, "u1")).toMatchObject({ nextRunAt: null });
    expect(warnings.join("\n")).toMatch(new RegExp(broken.agentId));
  });

  test("a execucao cuja nova tentativa nao pode ser armada e avisada e nao impede o claim", async () => {
    const created = await task({ nextRunAt: "2026-12-11T12:00:00Z" });
    await sweep();
    await finish((await runsOf(created.agentId))[0]?.id ?? "", { status: "failed" });
    const fresh = await task({ name: "nova" });
    const original = store.schedules.settle.bind(store.schedules);
    store.schedules.settle = async () => {
      throw new Error("banco ocupado");
    };

    await sweep();

    store.schedules.settle = original;
    expect(await runsOf(fresh.agentId)).toHaveLength(1);
    expect(warnings.join("\n")).toMatch(/banco ocupado/);
  });
});

describe("o uso gratis (#491)", () => {
  const freeFor = (limit: number) => async () => ({ credential: "free" as const, provider: "openrouter", model: "modelo-gratis", limit });
  const freeSweeper = (limit: number) => new SweepScheduledTasksUseCase({ store, logger, clock: now, advance: createAdvance(logger), usageFor: freeFor(limit) });

  test("sem saldo, a execucao nasce falhada com o motivo, sem nova tentativa, e o proximo horario segue", async () => {
    await store.enqueueRun({ userId: "u1", kind: "chat-turn", usage: await freeFor(1)() });
    const created = await task({ nextRunAt: "2026-12-11T12:00:00Z" });

    await freeSweeper(1).execute();

    const [run] = await runsOf(created.agentId);
    expect(run).toMatchObject({ status: "failed", meta: { noRetry: true } });
    expect(run?.error).toMatch(/^free_limit_reached:/);
    expect(await store.usage.get(run?.id ?? "")).toBeUndefined();
    expect(await store.schedules.get(created.agentId, "u1")).toMatchObject({ retryAt: null, nextRunAt: new Date("2026-12-12T10:00:00Z") });

    // Mais um dia e a pessoa com saldo (limite maior): o proximo horario roda de verdade.
    at("2026-12-12T10:00:30Z");
    await freeSweeper(5).execute();
    expect((await runsOf(created.agentId)).map((item) => item.status)).toEqual(["failed", "queued"]);
  });

  test("o disparo conta um; falhar sem gastar a vaga a devolve e arma a nova tentativa", async () => {
    const created = await task({ nextRunAt: "2026-12-11T12:00:00Z" });
    await freeSweeper(1).execute();
    const [run] = await runsOf(created.agentId);
    expect(await store.usage.freeUsed("u1")).toBe(1);

    await finish(run?.id ?? "", { status: "failed" });
    expect(await store.usage.freeUsed("u1")).toBe(0);
    await freeSweeper(1).execute();

    expect(await store.schedules.get(created.agentId, "u1")).toMatchObject({ attempt: 2 });
  });

  test("a vaga gasta (passos dados) nao ganha nova tentativa: um disparo nunca custa dois", async () => {
    const created = await task({ nextRunAt: "2026-12-11T12:00:00Z" });
    await freeSweeper(2).execute();
    const [run] = await runsOf(created.agentId);
    await store.usage.takeStep(run?.id ?? "", 30);

    await finish(run?.id ?? "", { status: "failed", error: "free_step_limit: o pedido chegou ao teto de passos" });
    await freeSweeper(2).execute();

    expect(await store.usage.freeUsed("u1")).toBe(1);
    expect(await store.schedules.get(created.agentId, "u1")).toMatchObject({ retryAt: null });
  });
});
