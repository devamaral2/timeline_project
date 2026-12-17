import { Task } from "@repo/domain";
import { expect, test } from "vitest";
import { createTasksKit } from "../../api-core/tasks/testing/in-memory-tasks-kit";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import { updateTaskRoute } from "./update-task.route";
import { UpdateTaskUseCase } from "./update-task.usecase";

const KEY = "gateway-key-with-at-least-32-characters";
const session = { "x-auth-gateway-key": KEY, "x-auth-user-id": "auth-user-1" };

function setup() {
  const kit = createTasksKit({ tasks: [Task.create({ id: "t1", userId: "auth-user-1", name: "Pintar", startedAt: new Date("2026-12-17T12:00:00Z") })] });
  const app = createFastifyInstance();
  registerApiRoutes(app, [updateTaskRoute(new UpdateTaskUseCase(kit.taskRepository, kit.artifactRepository, kit.artifactBuilder, kit.batchWriter))], {
    authInternalServiceKey: KEY,
    idempotencyStore: new InMemoryIdempotencyStore(),
  });
  return { app, kit };
}

test("PATCH /api/tasks/:taskId aceita a chave: repetir a chamada que ja deu certo responde 204 sem editar de novo", async () => {
  const { app, kit } = setup();
  const edit = (headers: Record<string, string>, expectedRevision = 1) =>
    app.inject({ method: "PATCH", url: "/api/tasks/t1", headers: { ...session, ...headers }, payload: { expectedRevision, name: "Pintar a sala" } });

  const first = await edit({ "idempotency-key": "run-1:call-1" });
  // O worker caiu antes de gravar o resultado: a retomada manda a mesma chamada, com a revisao que o modelo leu (1).
  const replay = await edit({ "idempotency-key": "run-1:call-1" });

  expect([first.statusCode, replay.statusCode]).toEqual([204, 204]);
  expect(replay.headers["idempotent-replayed"]).toBe("true");
  expect(await kit.taskRepository.findById("t1")).toMatchObject({ name: "Pintar a sala", revision: 2 });
  // Sem a chave (ou com outra), a revisao velha segue sendo recusada.
  expect((await edit({}, 1)).statusCode).toBe(409);
  expect((await edit({ "idempotency-key": "run-1:call-2" }, 1)).statusCode).toBe(409);
  await app.close();
});
