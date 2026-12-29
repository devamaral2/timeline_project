import { expect, test } from "vitest";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { InMemoryProjectQuery } from "../../api-core/projects/testing/in-memory-project.query";
import { createFastifyInstance } from "../../server/route-registrar";
import { listProjectsRoute } from "./list-projects.route";
import { ListProjectsUseCase } from "./list-projects.usecase";
import { as, registerApiRoutes } from "../../testing/auth-badges";

const session = as("auth-user-1");

function setup() {
  const app = createFastifyInstance();
  registerApiRoutes(app, [listProjectsRoute(new ListProjectsUseCase(new InMemoryProjectQuery()))], {
    idempotencyStore: new InMemoryIdempotencyStore(),
  });
  return app;
}

test("GET /api/projects devolve o projeto pessoal do usuario autenticado", async () => {
  const app = setup();

  const response = await app.inject({ method: "GET", url: "/api/projects", headers: session });

  expect(response.statusCode).toBe(200);
  expect(JSON.parse(response.body)).toEqual([
    { id: "personal-auth-user-1", name: "diario", personal: true, glyph: "wave", glyphChosen: false, hue: null, description: "", repository: null, computers: [] },
  ]);
  await app.close();
});
