import { projectSchema } from "@repo/contracts/schemas";
import { afterEach, expect, test } from "vitest";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { openApiDatabase } from "../../infrastructure/persistence/database/api-database";
import { SqliteProjectQuery } from "@repo/domain/persistence";
import { SqliteProjectRepository } from "@repo/domain/persistence";
import { createFastifyInstance } from "../../server/route-registrar";
import { createProjectRoute } from "./create-project.route";
import { CreateProjectUseCase } from "./create-project.usecase";
import { as, registerApiRoutes } from "../../testing/auth-badges";

const session = as("auth-user-1");

const closers: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

function setup() {
  const database = openApiDatabase(":memory:", { memory: true });
  const app = createFastifyInstance();
  registerApiRoutes(app, [createProjectRoute(new CreateProjectUseCase(new SqliteProjectRepository(database)))], {
    idempotencyStore: new InMemoryIdempotencyStore(),
    logger: { warn() {}, error() {} },
  });
  closers.push(() => database.close(), () => app.close());

  async function post(body: unknown) {
    const response = await app.inject({ method: "POST", url: "/api/projects", headers: session, payload: body as string });
    return { status: response.statusCode, body: response.body ? JSON.parse(response.body) : undefined };
  }
  return { query: new SqliteProjectQuery(database), post };
}

test("POST /api/projects cria o projeto, que ja nasce com a marca automatica, e responde 201 com ele", async () => {
  const { query, post } = setup();

  const created = await post({ name: "  timeline_project " });

  expect(created.status).toBe(201);
  expect(projectSchema.parse(created.body)).toEqual(created.body);
  expect(created.body).toEqual({ id: expect.any(String), name: "timeline_project", personal: false, glyph: "sun", glyphChosen: false, hue: 227 });
  // O `diario` que nasceu junto tambem tem a dele.
  expect(await query.list("auth-user-1")).toEqual([
    { id: expect.any(String), name: "diario", personal: true, glyph: "wave", glyphChosen: false, hue: null },
    created.body,
  ]);
});

test("nome repetido, inclusive o pessoal, e 409; nome invalido e campo desconhecido sao 400", async () => {
  const { post } = setup();
  await post({ name: "Braid" });

  expect((await post({ name: " braid " })).status).toBe(409);
  expect((await post({ name: "Diario" })).status).toBe(409);
  expect((await post({ name: "" })).status).toBe(400);
  expect((await post({ name: "braid", personal: true })).status).toBe(400);
});

test("a descricao e o repositorio entram na criacao: o endereco do GitHub vira dono/nome, e o que nao e do GitHub e 400 sem criar nada", async () => {
  const { query, post } = setup();

  const created = await post({ name: "braid", description: "  O app de tarefas. ", repository: "https://github.com/Ana/Braid.git" });
  expect(created.status).toBe(201);
  expect(await query.find("auth-user-1", created.body.id)).toMatchObject({ description: "O app de tarefas.", repository: "ana/braid" });

  for (const repository of ["braid", "https://gitlab.com/ana/braid", "", "ana/braid/extra"]) {
    expect((await post({ name: "outro", repository })).status, repository).toBe(400);
  }
  expect((await post({ name: "outro", description: "x".repeat(2001) })).status).toBe(400);
  expect((await query.list("auth-user-1")).map(({ name }) => name)).toEqual(["diario", "braid"]);
});
