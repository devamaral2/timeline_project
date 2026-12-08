import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { newUser, NOTHING, SCHEDULE, startScheduledApi, type ScheduledApi } from "../testing/scheduled-api-kit";

/** A tarefa agendada criada pelo chat (spec #305, #313) pela API em HTTP, com a IA simulada. */

let api: ScheduledApi;

beforeAll(async () => {
  api = await startScheduledApi();
}, 180_000);

afterAll(async () => {
  await api?.close();
});

beforeEach(async () => {
  await api.drain();
  await api.reset();
  api.ai.route = "schedule";
  api.ai.entity = EVERY_WORKDAY;
});

/** O que o agente de agendamento devolve; os testes trocam so o que muda. */
const EXTRACTED = {
  isSchedule: true, name: "Resumo dos e-mails", instruction: "Resuma meus e-mails.", project: null,
  mode: "repeat", date: "2099-03-02", time: "07:00", frequency: "weekly", interval: null,
  weekdays: ["mon", "tue", "wed", "thu", "fri"], monthDay: null, expression: null,
};
const EVERY_WORKDAY: Record<string, unknown> = EXTRACTED;

/** Uma mensagem no chat; devolve a conversa depois de a fila andar. */
async function say(userId: string, text: string, sessionId?: string) {
  const response = await api.call("POST", "/api/requests", userId, {
    userId, text, clientMessageId: randomUUID(), ...(sessionId ? { sessionId } : {}),
  });
  expect(response.status, JSON.stringify(response.json)).toBe(202);
  await api.drain();
  return api.request(userId, response.json.requestId as string);
}

async function scheduledOf(userId: string) {
  return Promise.all((await api.tracked(userId))
    .filter((task) => (task as { kind?: string }).kind === "cron")
    .map((task) => api.scheduled(userId, task.id)));
}

describe("criar pelo chat", () => {
  test("o assistente cria a tarefa agendada no fuso do app e responde com a regra e a próxima execução", async () => {
    const userId = newUser();

    const conversation = await say(userId, "todo dia útil às 7h, resuma meus e-mails");

    expect(conversation).toMatchObject({
      status: "completed",
      message: "Criei a tarefa agendada “Resumo dos e-mails”.\n\nRegra: Dias úteis · 07:00\nPróxima execução: segunda-feira, 2 de março de 2099 às 07:00",
    });
    expect(await scheduledOf(userId)).toMatchObject([{
      name: "Resumo dos e-mails",
      description: "Resuma meus e-mails.",
      status: "preparing",
      schedule: { ...SCHEDULE, frequency: "weekly", monthDay: expect.any(Number), timeZone: "America/Sao_Paulo" },
      nextRunAt: "2099-03-02T10:00:00.000Z",
    }]);
  });

  test("sem horário, o assistente pergunta e não cria; a resposta completa o pedido na mesma conversa", async () => {
    const userId = newUser();
    api.ai.entity = { ...EXTRACTED, time: null };

    const asked = await say(userId, "todo dia útil, resuma meus e-mails");

    expect(asked).toMatchObject({ status: "completed", message: "A que horas devo fazer isso?" });
    expect(await scheduledOf(userId)).toEqual([]);

    // A resposta é só o horário: o roteador não a reconheceria, e ela vai direto ao agendamento.
    api.ai.route = "none";
    api.ai.entity = EVERY_WORKDAY;
    const answered = await say(userId, "às 7h", asked.id);

    expect(answered.message).toContain("Dias úteis · 07:00");
    expect(await scheduledOf(userId)).toHaveLength(1);
  });

  test("depois de uma pergunta, a mensagem que muda de assunto segue o caminho de sempre", async () => {
    const userId = newUser();
    api.ai.entity = { ...EXTRACTED, time: null };
    const asked = await say(userId, "todo dia útil, resuma meus e-mails");

    api.ai.route = "write";
    api.ai.entity = { ...NOTHING, isSchedule: false, tasks: [{
      name: "Pagar o aluguel", kind: "common", status: "todo", priority: null, longRunning: null, startedAt: null,
      estimatedFinishAt: null, description: null,
    }] };
    const other = await say(userId, "deixa, anota que preciso pagar o aluguel", asked.id);

    expect(other.entities).toEqual([expect.objectContaining({ name: "Pagar o aluguel", operation: "create" })]);
    expect(await scheduledOf(userId)).toEqual([]);
  });

  test("o que o formulário recusa o chat também recusa, com a mesma frase", async () => {
    const userId = newUser();
    api.ai.entity = { ...EXTRACTED, mode: "cron", expression: "*/5 * * * *", time: null };

    const refused = await say(userId, "a cada 5 minutos, veja meus e-mails");

    expect(refused.message).toBe(
      "Não criei a tarefa agendada: Deixe pelo menos 15 minutos entre uma execução e outra. Como devo agendar, então?",
    );
    expect(await scheduledOf(userId)).toEqual([]);
  });

  test("a 21ª tarefa agendada ativa não é criada, e o chat diz o motivo", async () => {
    const userId = newUser();
    for (let index = 0; index < 20; index += 1) await api.created(userId);

    const refused = await say(userId, "todo dia útil às 7h, resuma meus e-mails");

    expect(refused.message).toBe("Você já tem 20 tarefas agendadas ativas, o máximo permitido.");
    expect(await scheduledOf(userId)).toHaveLength(20);
  });

  test("ao atender uma execução agendada, o assistente não oferece o agendamento", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    const runId = await api.started(userId, taskId);
    api.ai.route = "write";
    api.ai.entity = { ...NOTHING, artifacts: [{ name: "Resumo", content: "Nada novo." }] };

    await api.drain();

    const run = await api.request(userId, runId);
    const routing = run.trace?.entries.find((entry) => entry.kind === "routing");
    const asked = (routing?.raw ?? { answers: {} }) as { answers: object };
    expect(Object.keys(asked.answers)).toEqual(["query", "write", "config"]);
    expect(await scheduledOf(userId)).toHaveLength(1);
  });
});

describe("criar pelo MCP", () => {
  const body = { name: "Resumo", description: "Resuma meus e-mails.", schedule: SCHEDULE };
  const viaMcp = { "x-braid-via": "mcp" };

  test("a ferramenta cria como o formulário", async () => {
    const userId = newUser();
    const response = await api.call("POST", "/api/requests/scheduled", userId, body, viaMcp);
    expect(response.status, JSON.stringify(response.json)).toBe(201);
  });

  /** Uma execução despachada para o Hermes e ainda na fila dele: só uma passada, a do despacho. */
  async function queuedForHermes(userId: string): Promise<string> {
    api.ai.route = "none";
    const taskId = await api.created(userId);
    const runId = await api.started(userId, taskId);
    await api.pass();
    return runId;
  }

  test("a execução que só espera o Hermes na fila não impede o MCP de criar", async () => {
    await queuedForHermes(newUser());

    const response = await api.call("POST", "/api/requests/scheduled", newUser(), body, viaMcp);

    expect(response.status, JSON.stringify(response.json)).toBe(201);
  });

  test("com o turno de uma execução no Hermes, nada que venha pelo MCP cria tarefa agendada", async () => {
    const userId = newUser();
    const runId = await queuedForHermes(userId);
    // O que o worker grava antes de o turno sair (o Hermes desligado deste arquivo não chega a recebê-lo).
    await api.query("UPDATE tasks SET status = 'running', data = json_set(data, '$.mayHaveActed', json('true')) WHERE id = $1", [runId]);

    const refused = await api.call("POST", "/api/requests/scheduled", newUser(), body, viaMcp);

    expect(refused.status).toBe(409);
    // Pelo formulário continua valendo.
    expect((await api.call("POST", "/api/requests/scheduled", userId, body)).status).toBe(201);

    // Encerrada, o MCP volta a criar.
    expect((await api.call("POST", `/api/requests/${runId}/cancel`, userId)).status).toBe(200);
    expect((await api.call("POST", "/api/requests/scheduled", userId, body, viaMcp)).status).toBe(201);
  });
});
