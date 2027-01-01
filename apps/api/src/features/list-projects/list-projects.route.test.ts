import { expect, test } from "vitest";
import type { ProjectQuery } from "@repo/domain";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { InMemoryProjectQuery } from "../../api-core/projects/testing/in-memory-project.query";
import { createFastifyInstance } from "../../server/route-registrar";
import { listProjectsRoute } from "./list-projects.route";
import { ListProjectsUseCase } from "./list-projects.usecase";
import { as, registerApiRoutes } from "../../testing/auth-badges";

const session = as("auth-user-1");

function setup(projects: Pick<ProjectQuery, "summaries"> = new InMemoryProjectQuery()) {
  const app = createFastifyInstance();
  registerApiRoutes(app, [listProjectsRoute(new ListProjectsUseCase(projects))], {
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

test("os computadores do projeto so saem para a sessao; a chave de acesso e o agente veem a descricao e o repositorio", async () => {
  const [project] = await new InMemoryProjectQuery().summaries("auth-user-1");
  if (!project) throw new Error("sem o projeto pessoal");
  const linked = { ...project, description: "O app.", repository: "ana/braid", computers: [{ id: "00000000-0000-4000-8000-000000000001", name: "mesa-linux" }] };
  const app = setup({ summaries: async () => [linked] });
  const read = async (credential: "session" | "access-key" | "run-token") => {
    const response = await app.inject({ method: "GET", url: "/api/projects", headers: as("auth-user-1", { credential }) });
    expect(response.statusCode).toBe(200);
    return JSON.parse(response.body)[0];
  };

  expect((await read("session")).computers).toEqual(linked.computers);
  for (const credential of ["access-key", "run-token"] as const) {
    expect(await read(credential)).toMatchObject({ description: "O app.", repository: "ana/braid", computers: [] });
  }
  await app.close();
});
