import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { HERMES_OTHER_OWNER_MESSAGE } from "../api-core/requests/hermes-turn-worker";
import { newUser, startScheduledApi, type ScheduledApi } from "../testing/scheduled-api-kit";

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
