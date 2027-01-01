import { projectInfoSchema } from "@repo/contracts/schemas";
import { afterEach, expect, test } from "vitest";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { openApiDatabase } from "../../infrastructure/persistence/database/api-database";
import { SqliteProjectQuery } from "@repo/domain/persistence";
import { SqliteProjectRepository } from "@repo/domain/persistence";
import { SqliteWritePermissionStore } from "@repo/domain/persistence";
import { createFastifyInstance } from "../../server/route-registrar";
import { updateProjectRoute } from "./update-project.route";
import { UpdateProjectUseCase } from "./update-project.usecase";
import { as, registerApiRoutes } from "../../testing/auth-badges";

const USER = "auth-user-1";
const session = as(USER);

const closers: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

/** A rota sobre um banco migrado, com o catalogo da marca que as migrations semeiam. */
function setup() {
  const database = openApiDatabase(":memory:", { memory: true });
  const repository = new SqliteProjectRepository(database);
  const query = new SqliteProjectQuery(database);
  const app = createFastifyInstance();
  registerApiRoutes(app, [updateProjectRoute(new UpdateProjectUseCase(repository))], {
    idempotencyStore: new InMemoryIdempotencyStore(),
    logger: { warn() {}, error() {} },
  });
  closers.push(() => database.close(), () => app.close());

  async function patch(projectId: string, body: unknown) {
    const response = await app.inject({ method: "PATCH", url: `/api/projects/${projectId}`, headers: session, payload: body as string });
    return { status: response.statusCode, body: response.body ? JSON.parse(response.body) : undefined };
  }
  return { database, repository, query, patch };
}

test("PATCH /api/projects/:projectId grava a marca escolhida e volta cada lado ao automatico", async () => {
  const { repository, patch } = setup();
  const { id } = await repository.create(USER, "timeline_project");
  const automatic = { glyph: "sun", hue: 227 };

  const described = await patch(id, { description: "  Nucleo  " });
  expect(described.status).toBe(200);
  expect(projectInfoSchema.parse(described.body)).toEqual(described.body);
  expect(described.body).toMatchObject({ id, description: "Nucleo", glyph: "sun", glyphChosen: false, hue: 227, automatic });
  expect(described.body).not.toHaveProperty("color");

  const chosen = await patch(id, { glyph: "knot", color: "teal" });
  expect(chosen.body).toMatchObject({ description: "Nucleo", glyph: "knot", glyphChosen: true, hue: 185, color: "teal", automatic });

  const neutral = await patch(id, { color: "neutral" });
  expect(neutral.body).toMatchObject({ glyph: "knot", glyphChosen: true, hue: null, color: "neutral" });

  const automaticColor = await patch(id, { color: null });
  expect(automaticColor.body).toMatchObject({ glyph: "knot", glyphChosen: true, hue: 227 });
  expect(automaticColor.body).not.toHaveProperty("color");

  const rose = await patch(id, { color: "rose" });
  const automaticGlyph = await patch(id, { glyph: null });
  expect(rose.body).toMatchObject({ hue: 345 });
  expect(automaticGlyph.body).toMatchObject({ glyph: "sun", glyphChosen: false, hue: 345, color: "rose", automatic });
});

test("o diario volta a onda neutra", async () => {
  const { query, patch } = setup();
  const [personal] = await query.list(USER);
  const id = personal?.id as string;

  const chosen = await patch(id, { glyph: "sun", color: "amber" });
  expect(chosen.body).toMatchObject({ glyph: "sun", glyphChosen: true, hue: 77, color: "amber", automatic: { glyph: "wave", hue: null } });

  const reset = await patch(id, { glyph: null, color: null });
  expect(reset.body).toMatchObject({ glyph: "wave", glyphChosen: false, hue: null });
  expect(reset.body).not.toHaveProperty("color");
});

test("o que vale e o catalogo: o glifo que entra nele passa a ser aceito, e o que esta fora e recusado", async () => {
  const { database, repository, patch } = setup();
  const { id } = await repository.create(USER, "Braid");

  expect((await patch(id, { glyph: "inexistente" })).status).toBe(400);
  expect((await patch(id, { color: "red" })).status).toBe(400);
  expect((await patch(id, { glyph: 7 })).status).toBe(400);
  // Um valor recusado nao deixa o outro gravado.
  expect((await patch(id, { glyph: "knot", color: "red" })).status).toBe(400);
  expect((await patch(id, { description: "x" })).body).toMatchObject({ glyph: "power", glyphChosen: false, hue: 92 });

  // Como uma migration que acrescenta um glifo.
  database.handle.exec(`INSERT INTO project_glyphs (id, category_id, label, paths, position)
    VALUES ('novo', 'shapes', 'Novo', '["M2 2h12"]', 999)`);
  const added = await patch(id, { glyph: "novo" });
  expect(added.status).toBe(200);
  expect(added.body).toMatchObject({ glyph: "novo", glyphChosen: true });
});

test("PATCH /api/projects/:projectId recusa corpo vazio, campo desconhecido e projeto alheio", async () => {
  const { repository, patch } = setup();
  const { id } = await repository.create(USER, "Braid");
  const foreign = await repository.create("auth-user-2", "Dele");

  expect((await patch(id, {})).status).toBe(400);
  expect((await patch(id, { name: "Outro" })).status).toBe(400);
  expect((await patch("nao-existe", { glyph: "knot" })).status).toBe(404);
  expect((await patch(foreign.id, { glyph: "knot" })).status).toBe(404);
});

test("o repositorio se liga pelo endereco, se troca e se tira, sem mexer no resto e sem liberar nada ao agente", async () => {
  const { database, repository, patch } = setup();
  const { id } = await repository.create(USER, "braid", undefined, { description: "O app" });

  expect((await patch(id, { repository: "git@github.com:Ana/Braid.git" })).body).toMatchObject({ description: "O app", repository: "ana/braid" });
  expect(await new SqliteWritePermissionStore(database).list(USER)).toEqual([]);
  expect((await patch(id, { repository: "https://example.com/ana/braid" })).status).toBe(400);
  expect((await patch(id, { description: "Outra" })).body).toMatchObject({ description: "Outra", repository: "ana/braid" });
  expect((await patch(id, { repository: null })).body).toMatchObject({ description: "Outra", repository: null });
});
