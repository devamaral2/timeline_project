import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { sql } from "@repo/sqlite";
import { SqliteProjectQuery } from "@repo/domain/persistence";
import { SqliteRequestStore } from "../../infrastructure/persistence/requests/sqlite-request.store";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase } from "@repo/agents/store";
import { isOpenAgentStatus } from "@repo/domain";
import { AgentsStoreScheduledTasks } from "../../infrastructure/agents/agents-store-scheduled-tasks";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { AgentRunCancelledError } from "../agent/errors/agent.errors";
import type { RequestAgentRunner } from "../requests/request-agent-runner";
import { RequestDispatcher } from "../requests/request-dispatcher";
import { dispatchAnswers, scriptedJev } from "../requests/testing/request-test-kit";
import { CreateScheduledTaskUseCase } from "./create-scheduled-task.usecase";
import { ScheduleFromChat, scheduleOutput } from "./schedule-from-chat";

/**
 * O pedido de tarefa agendada pelo chat quando o processo cai no meio (spec #305): o job do despacho e tentado de novo,
 * sobre o SQLite de verdade. A queda e um erro do banco na gravacao da resposta, a ultima coisa que o turno faz.
 */

const USER = "user-queda";
const CREATED = "Criei a tarefa agendada “Resumo dos e-mails”.\n\nRegra: Todo dia · 07:00\nPróxima execução: segunda-feira, 2 de março de 2099 às 07:00";

let ctx: SqliteTestContext;
let store: SqliteRequestStore;
let agents: AgentsStore;
let dir: string;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  dir = mkdtempSync(join(tmpdir(), "schedule-from-chat-"));
  agents = new AgentsStore(openAgentsDatabase(join(dir, "agents.sqlite")));
}, 60_000);

beforeEach(async () => {
  await ctx.reset();
  await agents.database.execute(sql`DELETE FROM agents`);
  store = new SqliteRequestStore(ctx.db);
});

afterAll(async () => {
  agents?.database.close();
  await ctx?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

/** O despacho com o agendamento ligado; `route` e o que o JEV responde, `meanwhile` roda enquanto o agente "pensa". */
function dispatcher(route: "schedule" | "write" = "schedule", meanwhile: () => Promise<unknown> = async () => {}) {
  const scheduled = new AgentsStoreScheduledTasks(agents);
  const runner = {
    run: async () => {
      await meanwhile();
      return {
        value: scheduleOutput.parse({
          name: "Resumo dos e-mails", instruction: "Resuma meus e-mails.", mode: "repeat", date: "2099-03-02",
          time: "07:00", frequency: "daily",
        }),
        modelName: "simulado",
      };
    },
  } as unknown as RequestAgentRunner;
  const clock = () => new Date("2099-03-01T12:00:00.000Z");
  const schedule = new ScheduleFromChat({
    runner, store, scheduled, clock,
    projects: new SqliteProjectQuery(ctx.db),
    create: new CreateScheduledTaskUseCase(scheduled, new SqliteProjectQuery(ctx.db), clock, {
      assertOpen: async (turn) => {
        const record = await store.find(turn.id);
        if (!record || !isOpenAgentStatus(record.status) || (turn.turnId !== undefined && record.turnId !== turn.turnId)) throw new AgentRunCancelledError();
      },
    }),
  });
  return new RequestDispatcher(store, scriptedJev(() => dispatchAnswers(route)).client, { schedule });
}

async function conversation(): Promise<string> {
  const { requestId } = await store.start({
    kind: "chat", userId: USER, route: "steps", text: "todo dia às 7h, resuma meus e-mails", job: "request-dispatch",
    clientMessageId: randomUUID(),
  });
  return requestId;
}

const scheduledTasks = () => agents.schedules.list(USER);

/** A resposta do assistente nao entra no banco ate `recover()`. */
async function failTheAnswer(): Promise<() => Promise<unknown>> {
  await ctx.query("CREATE TRIGGER queda BEFORE INSERT ON task_entries WHEN NEW.role = 'agent' BEGIN SELECT RAISE(ABORT, 'queda'); END");
  return () => ctx.query("DROP TRIGGER queda");
}

describe("a queda entre criar a tarefa agendada e responder", () => {
  test.each([
    ["o roteador repete o destino", "schedule"],
    ["o roteador agora escolhe outro destino", "write"],
  ] as const)("a nova tentativa fecha a conversa sem criar em dobro, mesmo quando %s", async (_what, route) => {
    const requestId = await conversation();
    const recover = await failTheAnswer();
    await expect(dispatcher().run(requestId)).rejects.toThrow("queda");
    await recover();

    await dispatcher(route).run(requestId);

    expect(await scheduledTasks()).toHaveLength(1);
    expect(await store.find(requestId)).toMatchObject({ status: "completed", answer: CREATED });
  });

  test("a resposta e o fim do turno sao uma gravacao so: a queda nao deixa a conversa em running", async () => {
    const requestId = await conversation();
    const recover = await failTheAnswer();

    await expect(dispatcher().run(requestId)).rejects.toThrow("queda");
    await recover();

    expect(await store.find(requestId)).toMatchObject({ status: "preparing" });
  });
});

describe("a pergunta que espera resposta", () => {
  test("e lida so do turno anterior ao da mensagem", async () => {
    const requestId = await conversation();
    const say = () => store.start({
      kind: "chat", userId: USER, route: "steps", text: "e então?", job: "request-dispatch", sessionId: requestId,
      clientMessageId: randomUUID(),
    });
    const dispatch = { answers: {}, uncertain: [], route: "schedule" as const };
    const turn = async () => {
      const record = await store.find(requestId);
      if (!record) throw new Error("conversa sumiu");
      return record;
    };

    expect(await store.previousTurnAwaitsReply(await turn())).toBe(false);
    await store.answer(await turn(), { ...dispatch, awaitsReply: true }, "A que horas?");
    await say();
    expect(await store.previousTurnAwaitsReply(await turn())).toBe(true);
    await store.answer(await turn(), dispatch, "Criei.");
    await say();
    expect(await store.previousTurnAwaitsReply(await turn())).toBe(false);
  });
});

describe("o turno cancelado", () => {
  test("não cria a tarefa agendada, mesmo que o cancelamento chegue antes do sinal ao worker", async () => {
    const requestId = await conversation();

    await expect(dispatcher("schedule", () => store.cancel(requestId)).run(requestId))
      .rejects.toBeInstanceOf(AgentRunCancelledError);

    expect(await scheduledTasks()).toEqual([]);
  });
});
