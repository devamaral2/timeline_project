import { Artifact } from "@repo/domain";
import { expect, test } from "vitest";
import { createTasksKit } from "../../api-core/tasks/testing/in-memory-tasks-kit";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import { setArtifactBookmarkRoute } from "./set-artifact-bookmark.route";
import { SetArtifactBookmarkUseCase } from "./set-artifact-bookmark.usecase";

const KEY = "gateway-key-with-at-least-32-characters";
const session = { "x-auth-gateway-key": KEY, "x-auth-user-id": "auth-user-1" };

function note(id = "note-1", userId: string | undefined = "auth-user-1"): Artifact {
  return Artifact.create({ id, userId, name: "Pauta", data: { body: "itens" } });
}

function setup(artifacts: Artifact[]) {
  const kit = createTasksKit({ artifacts });
  const app = createFastifyInstance();
  registerApiRoutes(app, [setArtifactBookmarkRoute(new SetArtifactBookmarkUseCase(kit.artifactRepository))], {
    authInternalServiceKey: KEY,
    idempotencyStore: new InMemoryIdempotencyStore(),
  });
  return { app, kit };
}

const put = (app: ReturnType<typeof setup>["app"], id: string, body: unknown) =>
  app.inject({ method: "PUT", url: `/api/artifacts/${id}/bookmark`, headers: session, payload: body as object });

test("PUT /api/artifacts/:artifactId/bookmark salva o artefato do dono e o tira, sem mexer na revisao nem em updatedAt", async () => {
  const original = note();
  const { app, kit } = setup([original]);

  const saved = await put(app, "note-1", { bookmarked: true });
  expect(saved.statusCode).toBe(204);
  expect(saved.body).toBe("");
  const afterSave = await kit.artifactRepository.findById("note-1");
  expect(afterSave?.bookmarkedAt).toBeInstanceOf(Date);
  expect(afterSave?.revision).toBe(original.revision);
  expect(afterSave?.updatedAt).toEqual(original.updatedAt);

  const removed = await put(app, "note-1", { bookmarked: false });
  expect(removed.statusCode).toBe(204);
  expect((await kit.artifactRepository.findById("note-1"))?.bookmarkedAt).toBeUndefined();
  await app.close();
});

test("salvar de novo o que ja esta salvo mantem o instante", async () => {
  const { app, kit } = setup([note()]);

  await put(app, "note-1", { bookmarked: true });
  const first = (await kit.artifactRepository.findById("note-1"))?.bookmarkedAt;
  await new Promise((resolve) => setTimeout(resolve, 5));
  await put(app, "note-1", { bookmarked: true });

  expect((await kit.artifactRepository.findById("note-1"))?.bookmarkedAt).toEqual(first);
  await app.close();
});

test("PUT /api/artifacts/:artifactId/bookmark responde 404 quando nao existe, 403 quando e de outro usuario e 400 no corpo errado", async () => {
  const { app } = setup([note("theirs", "someone-else")]);

  expect((await put(app, "missing", { bookmarked: true })).statusCode).toBe(404);
  expect((await put(app, "theirs", { bookmarked: true })).statusCode).toBe(403);
  expect((await put(app, "theirs", {})).statusCode).toBe(400);
  expect((await put(app, "theirs", { bookmarked: "sim" })).statusCode).toBe(400);
  await app.close();
});
