import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { HERMES_OTHER_OWNER_MESSAGE } from "../api-core/requests/hermes-turn-worker";
import { newUser, SCHEDULE, startScheduledApi, type ScheduledApi } from "../testing/scheduled-api-kit";

/**
 * A execucao agendada com o `MCP_OWNER_USER_ID` definido (ADR 0019 e 0036) pela API em HTTP: o que o Hermes faz pelas
 * ferramentas sai na conta do dono, entao a execucao de outra pessoa nao e entregue a ele.
 */

const OWNER = "dono-do-mcp";

let api: ScheduledApi;

beforeAll(async () => {
  api = await startScheduledApi({ hermes: true, mcpOwner: OWNER });
}, 180_000);

afterAll(async () => {
  await api?.close();
});

/** Uma execucao que o roteador manda ao Hermes, ja encerrada. */
async function ranOnHermes(userId: string) {
  api.ai.route = "none";
  const taskId = await api.created(userId);
  const runId = await api.started(userId, taskId);
  await api.drain();
  return { taskId, run: await api.request(userId, runId) };
}

describe("o dono das ferramentas", () => {
  const routine = { name: "Resumo", description: "Resuma meus e-mails.", schedule: SCHEDULE };

  /** Um pedido comum ao Hermes, ainda na fila dele. */
  async function askHermes(userId: string): Promise<string> {
    const response = await api.call("POST", "/api/requests/hermes", userId, {
      userId, text: "Leia meus e-mails.", clientMessageId: randomUUID(),
    });
    expect(response.status, JSON.stringify(response.json)).toBe(202);
    return response.json.id as string;
  }

  const createViaMcp = async () =>
    (await api.call("POST", "/api/requests/scheduled", OWNER, routine, { "x-braid-via": "mcp" })).status;

  test("com o pedido de outra pessoa no Hermes, o MCP não cria tarefa agendada", async () => {
    await askHermes(OWNER);
    expect(await createViaMcp()).toBe(201);

    const other = newUser();
    const requestId = await askHermes(other);
    expect(await createViaMcp()).toBe(409);

    expect((await api.call("POST", `/api/requests/${requestId}/cancel`, other)).status).toBe(200);
    expect(await createViaMcp()).toBe(201);

    // Terminado pelo proprio Hermes (e nao cancelado), o pedido tambem deixa de segurar.
    await askHermes(other);
    expect(await createViaMcp()).toBe(409);
    await api.drain();
    expect(await createViaMcp()).toBe(201);
  });

  test("a execução de outra pessoa falha com o aviso, sem nova tentativa", async () => {
    const { taskId, run } = await ranOnHermes(newUser());

    expect(run).toMatchObject({ status: "failed", errorCode: "forbidden", message: HERMES_OTHER_OWNER_MESSAGE });
    expect(await api.retryOf(taskId)).toBeNull();
  });

  test("a do dono é entregue ao Hermes", async () => {
    // O Hermes simulado recebe o turno e o devolve como falho.
    const { run } = await ranOnHermes(OWNER);

    expect(run).toMatchObject({ status: "failed", errorCode: "unavailable" });
  });
});
