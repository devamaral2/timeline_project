import { PROJECT_GLYPH_IDS } from "@repo/contracts/schemas";
import { expect, test } from "vitest";
import { InMemoryProjectRepository } from "../../api-core/projects/testing/in-memory-project.repository";
import { PROJECT_GLYPHS } from "../../domain/sets";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import { updateProjectRoute } from "./update-project.route";
import { UpdateProjectUseCase } from "./update-project.usecase";

const KEY = "gateway-key-with-at-least-32-characters";
const session = { "x-auth-gateway-key": KEY, "x-auth-user-id": "auth-user-1" };

function setup() {
  const repository = new InMemoryProjectRepository();
  const app = createFastifyInstance();
  registerApiRoutes(app, [updateProjectRoute(new UpdateProjectUseCase(repository))], {
    authInternalServiceKey: KEY,
    idempotencyStore: new InMemoryIdempotencyStore(),
  });
  return { app, repository };
}

async function patch(app: Awaited<ReturnType<typeof setup>>["app"], projectId: string, body: unknown) {
  const response = await app.inject({
    method: "PATCH",
    url: `/api/projects/${projectId}`,
    headers: session,
    payload: body as string,
  });
  return { status: response.statusCode, body: response.body ? JSON.parse(response.body) : undefined };
}

test("PATCH /api/projects/:projectId atualiza descricao, glifo e cor em conjunto ou em separado e aceita limpar", async () => {
  const { app, repository } = setup();
  const created = await repository.create("auth-user-1", "Braid");

  const withDesc = await patch(app, created.id, { description: "  Nucleo  " });
  expect(withDesc.status).toBe(200);
  expect(withDesc.body).toMatchObject({ id: created.id, description: "Nucleo" });

  const withAppearance = await patch(app, created.id, { glyph: "knot", color: "teal" });
  expect(withAppearance.status).toBe(200);
  expect(withAppearance.body).toMatchObject({
    id: created.id,
    description: "Nucleo",
    glyph: "knot",
    color: "teal",
  });

  const reset = await patch(app, created.id, { glyph: null, color: null });
  expect(reset.status).toBe(200);
  expect(reset.body).toMatchObject({ id: created.id, description: "Nucleo" });
  expect(reset.body).not.toHaveProperty("glyph");
  expect(reset.body).not.toHaveProperty("color");

  await app.close();
});

test("PATCH /api/projects/:projectId recusa corpo vazio, valores fora da lista, campo desconhecido e projeto alheio", async () => {
  const { app, repository } = setup();
  const created = await repository.create("auth-user-1", "Braid");

  expect((await patch(app, created.id, {})).status).toBe(400);
  expect((await patch(app, created.id, { glyph: "inexistente" })).status).toBe(400);
  expect((await patch(app, created.id, { color: "red" })).status).toBe(400);
  expect((await patch(app, created.id, { name: "Outro" })).status).toBe(400);
  expect((await patch(app, "nao-existe", { glyph: "knot" })).status).toBe(404);

  await app.close();
});

test("lista de glifos da API coincide com os contratos e aceita novos glifos", async () => {
  expect(PROJECT_GLYPHS).toEqual(PROJECT_GLYPH_IDS);
  const { app, repository } = setup();
  const created = await repository.create("auth-user-1", "Braid");

  for (const glyph of ["rocket", "terminal", "coffee", "triangle", "layers", "hexagon"]) {
    const res = await patch(app, created.id, { glyph });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: created.id, glyph });
  }

  await app.close();
});
