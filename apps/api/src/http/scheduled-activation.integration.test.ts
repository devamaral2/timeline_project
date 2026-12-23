import { randomUUID } from "node:crypto";
import { MAX_ACTIVE_SCHEDULED_TASKS, MAX_PENDING_SCHEDULED_TASKS, SCHEDULED_LIMIT_CODE, SCHEDULED_PENDING_LIMIT_CODE } from "@repo/contracts";
import { scheduledTaskSchema, threadScheduleDetailSchema } from "@repo/contracts/schemas";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { UpdateScheduledTaskUseCase } from "../features/update-scheduled-task/update-scheduled-task.usecase";
import { AgentsStoreScheduledTasks } from "../infrastructure/agents/agents-store-scheduled-tasks";
import { as } from "../testing/auth-badges";
import { newUser, SCHEDULE, startScheduledApi, type ScheduledApi } from "../testing/scheduled-api-kit";

/**
 * A tarefa agendada que um agente cria espera a ativacao da pessoa (spec #534, ADR 0081). A credencial do cracha decide quem
 * criou: a chave de acesso e o token por execucao sao agente, a sessao e a pessoa.
 */

/** O `SCHEDULE` roda todo dia as 07:00 de Sao Paulo (10:00 UTC), a partir de 2099-03-02 (uma segunda). */
const CREATED_AT = new Date("2099-03-02T00:00:00.000Z");
const LATER = new Date("2099-03-04T12:00:00.000Z");

let api: ScheduledApi;
let now = CREATED_AT;

beforeAll(async () => {
  api = await startScheduledApi({ clock: () => now });
}, 180_000);

beforeEach(() => {
  now = CREATED_AT;
});

afterAll(async () => {
  await api?.close();
});

const input = (patch: Record<string, unknown> = {}) => ({ name: "Resumo da manhã", description: "Resuma o dia.", schedule: SCHEDULE, ...patch });

type AgentCredential = "access-key" | "run-token";
const AGENTS: readonly AgentCredential[] = ["access-key", "run-token"];

const agent = (userId: string, credential: AgentCredential = "access-key", runId = `run-${userId}`) =>
  as(userId, { credential, ...(credential === "run-token" ? { runId } : {}) });

async function createdByAgent(userId: string, credential: AgentCredential = "access-key", body: unknown = input()): Promise<string> {
  const response = await api.call("POST", "/api/requests/scheduled", userId, body, agent(userId, credential));
  expect(response.status, JSON.stringify(response.json)).toBe(201);
  return response.json.taskId as string;
}

const activate = (userId: string, taskId: string, extra: Record<string, string> = {}) =>
  api.call("POST", `/api/requests/scheduled/${taskId}/activation`, userId, undefined, extra);

const threadOf = async (userId: string, taskId: string) => (await api.call("GET", `/api/threads/${taskId}`, userId)).json;

describe("criada por agente", () => {
  test.each(AGENTS)("com %s nasce aguardando ativação: sem próximo horário, e o horário que vence não a roda", async (credential) => {
    const userId = newUser();

    const taskId = await createdByAgent(userId, credential);

    const task = await api.scheduled(userId, taskId);
    expect(task.status).toBe("awaiting_activation");
    expect(task.nextRunAt).toBeUndefined();
    expect((await api.listed(userId)).map((listed) => listed.status)).toEqual(["awaiting_activation"]);
    await api.fire("2099-03-10T12:00:00.000Z");
    expect((await api.scheduled(userId, taskId)).runs).toEqual([]);
    const thread = await threadOf(userId, taskId);
    expect(thread.schedule).toMatchObject({ awaitingActivation: true, nextRunAt: null });
    expect(threadScheduleDetailSchema.safeParse(thread.schedule).error).toBeUndefined();
  });

  test("com a sessão da pessoa nasce ativa", async () => {
    const userId = newUser();

    const taskId = await api.created(userId);

    expect(await api.scheduled(userId, taskId)).toMatchObject({ status: "preparing", nextRunAt: "2099-03-02T10:00:00.000Z" });
    expect((await threadOf(userId, taskId)).schedule).toMatchObject({ awaitingActivation: false });
  });

  test("o corpo não diz quem criou: um campo a mais é recusado", async () => {
    const userId = newUser();

    for (const patch of [{ enabled: true }, { author: "person" }]) {
      const response = await api.call("POST", "/api/requests/scheduled", userId, input(patch), agent(userId));
      expect(response.status).toBe(400);
    }
    expect(await api.listed(userId)).toEqual([]);
  });

  test("não conta no teto de ativas; o teto próprio das que esperam recusa o agente e não a pessoa", async () => {
    const userId = newUser();
    for (let index = 0; index < MAX_PENDING_SCHEDULED_TASKS; index += 1) await createdByAgent(userId);

    const refused = await api.call("POST", "/api/requests/scheduled", userId, input(), agent(userId));

    expect(refused.status).toBe(409);
    expect(refused.json).toMatchObject({ code: SCHEDULED_PENDING_LIMIT_CODE });
    await api.created(userId);
  });
});

describe("ativar", () => {
  test("só a sessão ativa: chave de acesso, token de execução e link da agenda recebem recusa", async () => {
    const userId = newUser();
    const taskId = await createdByAgent(userId);

    for (const headers of [agent(userId), agent(userId, "run-token"), as(userId, { credential: "share-link" })]) {
      expect((await activate(userId, taskId, headers)).status).toBe(403);
    }
    expect((await api.scheduled(userId, taskId)).status).toBe("awaiting_activation");
  });

  test("calcula o próximo horário a partir de agora, e repetir não muda nada", async () => {
    const userId = newUser();
    const taskId = await createdByAgent(userId);
    now = LATER;

    expect((await activate(userId, taskId)).status).toBe(204);

    const active = await api.scheduled(userId, taskId);
    expect(active).toMatchObject({ status: "preparing", nextRunAt: "2099-03-05T10:00:00.000Z" });
    expect(scheduledTaskSchema.safeParse(active).error).toBeUndefined();
    expect((await threadOf(userId, taskId)).schedule).toMatchObject({ awaitingActivation: false, nextRunAt: "2099-03-05T10:00:00.000Z" });
    now = new Date("2099-03-20T12:00:00.000Z");
    expect((await activate(userId, taskId)).status).toBe(204);
    expect((await api.scheduled(userId, taskId)).nextRunAt).toBe("2099-03-05T10:00:00.000Z");
  });

  test("confere o teto de ativas", async () => {
    const userId = newUser();
    const pending = await createdByAgent(userId);
    const actives: string[] = [];
    for (let index = 0; index < MAX_ACTIVE_SCHEDULED_TASKS; index += 1) actives.push(await api.created(userId));

    const refused = await activate(userId, pending);

    expect(refused.status).toBe(409);
    expect(refused.json).toMatchObject({ code: SCHEDULED_LIMIT_CODE });
    expect((await api.call("DELETE", `/api/requests/scheduled/${actives[0]}`, userId)).status).toBe(204);
    expect((await activate(userId, pending)).status).toBe(204);
  });

  test("a de uma vez cujo horário passou não ativa, com o motivo", async () => {
    const userId = newUser();
    const taskId = await createdByAgent(userId, "access-key", input({ schedule: { ...SCHEDULE, mode: "once", date: "2099-03-03" } }));
    now = LATER;

    const refused = await activate(userId, taskId);

    expect(refused.status).toBe(400);
    expect(refused.json.error).toBe("Esse horário já passou.");
    expect((await api.scheduled(userId, taskId)).status).toBe("awaiting_activation");
  });

  test("a de outra pessoa e a que não existe respondem não encontrada", async () => {
    const userId = newUser();
    const taskId = await createdByAgent(userId);

    expect((await activate(newUser(), taskId)).status).toBe(404);
    expect((await activate(userId, randomUUID())).status).toBe(404);
  });
});

describe("Executar agora numa que espera", () => {
  test("é só da pessoa, roda uma vez e não ativa", async () => {
    const userId = newUser();
    const taskId = await createdByAgent(userId);

    for (const credential of AGENTS) expect((await api.runNow(userId, taskId, agent(userId, credential))).status).toBe(403);
    await api.started(userId, taskId);
    await api.finish("succeeded");

    const task = await api.scheduled(userId, taskId);
    expect(task.status).toBe("awaiting_activation");
    expect(task.nextRunAt).toBeUndefined();
    expect(task.runs).toHaveLength(1);
  });
});

describe("editada por agente", () => {
  test("a rota de editar não abre para chave de acesso nem token de execução", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);

    for (const credential of AGENTS) {
      const response = await api.call("PUT", `/api/requests/scheduled/${taskId}`, userId, input({ description: "Outra coisa." }), agent(userId, credential));
      expect(response.status).toBe(403);
    }
  });

  test("a ativa volta a aguardar ativação quando a edição vem de um agente; a da pessoa a mantém ativa", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    const update = new UpdateScheduledTaskUseCase(
      new AgentsStoreScheduledTasks(api.store, async () => {
        throw new Error("editar não gasta uso");
      }),
      { list: async () => [] },
      () => now,
    );
    const body = { name: "Resumo da manhã", description: "Outra coisa.", schedule: SCHEDULE };

    await update.execute(taskId, body, { userId, credential: "session" });
    expect((await api.scheduled(userId, taskId)).status).toBe("preparing");

    await update.execute(taskId, body, { userId, credential: "access-key" });
    expect(await api.scheduled(userId, taskId)).toMatchObject({ status: "awaiting_activation", description: "Outra coisa." });
    expect((await api.scheduled(userId, taskId)).nextRunAt).toBeUndefined();
  });
});
