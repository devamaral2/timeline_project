import { createHash } from "node:crypto";
import type { ProjectMarkCatalogDto } from "@repo/contracts";
import { projectMarkCatalogSchema } from "@repo/contracts/schemas";
import { loadMigrations } from "@repo/sqlite";
import { afterEach, describe, expect, test } from "vitest";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { API_MIGRATIONS_DIR, openApiDatabase } from "../../infrastructure/persistence/database/api-database";
import { SqliteProjectMarkCatalogQuery } from "../../infrastructure/persistence/projects/sqlite-project-mark-catalog.query";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import { getProjectMarkCatalogRoute } from "./get-project-mark-catalog.route";
import { GetProjectMarkCatalogUseCase } from "./get-project-mark-catalog.usecase";

const KEY = "gateway-key-with-at-least-32-characters";
const session = { "x-auth-gateway-key": KEY, "x-auth-user-id": "auth-user-1" };
const url = "/api/projects/mark-catalog";

const closers: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

/** A rota sobre um banco migrado; `until` para nas migrations ate aquela, para conferir a carga de uma delas. */
function setup(until?: string) {
  const migrations = loadMigrations(API_MIGRATIONS_DIR);
  const last = until ? migrations.findIndex((migration) => migration.name.startsWith(until)) : migrations.length - 1;
  expect(last).toBeGreaterThanOrEqual(0);
  const database = openApiDatabase(":memory:", { memory: true, migrations: migrations.slice(0, last + 1) });
  const app = createFastifyInstance();
  registerApiRoutes(app, [getProjectMarkCatalogRoute(new GetProjectMarkCatalogUseCase(new SqliteProjectMarkCatalogQuery(database)))], {
    authInternalServiceKey: KEY,
    idempotencyStore: new InMemoryIdempotencyStore(),
    logger: { warn() {}, error() {} },
  });
  closers.push(() => database.close(), () => app.close());
  return { app, database };
}

const read = async (app: ReturnType<typeof setup>["app"]): Promise<ProjectMarkCatalogDto> => {
  const response = await app.inject({ method: "GET", url, headers: session });
  expect(response.statusCode).toBe(200);
  return JSON.parse(response.body) as ProjectMarkCatalogDto;
};

describe("GET /api/projects/mark-catalog", () => {
  /**
   * A carga da migration `0015` e a definicao que o tema compartilhado tinha (`packages/theme/src/project-mark.ts`,
   * que o ticket #299 remove). Os valores esperados ficam fixos aqui, calculados daquela definicao: o teste para na
   * `0015`, entao glifos que entrem depois nao o mudam.
   */
  test("a carga inicial e o catalogo de hoje: 10 categorias, 174 glifos e 8 cores, na ordem", async () => {
    const catalog = await read(setup("0015_").app);

    expect(projectMarkCatalogSchema.parse(catalog)).toEqual(catalog);
    expect(catalog.grid).toBe(16);
    expect(catalog.strokeWidth).toBe(1.4);
    expect(catalog.categories).toEqual([
      { id: "shapes", label: "Formas" },
      { id: "people", label: "Rostos e pessoas" },
      { id: "nature", label: "Natureza e clima" },
      { id: "food", label: "Comida e bebida" },
      { id: "activity", label: "Atividades" },
      { id: "places", label: "Lugares e viagens" },
      { id: "objects", label: "Objetos" },
      { id: "tech", label: "Tecnologia" },
      { id: "platforms", label: "Plataformas" },
      { id: "interface", label: "Interface" },
    ]);
    expect(catalog.colors).toEqual([
      { id: "teal", label: "Verde-água", hue: 185 },
      { id: "blue", label: "Azul", hue: 245 },
      { id: "violet", label: "Violeta", hue: 288 },
      { id: "rose", label: "Rosa", hue: 345 },
      { id: "coral", label: "Coral", hue: 22 },
      { id: "amber", label: "Âmbar", hue: 77 },
      { id: "green", label: "Verde", hue: 140 },
      { id: "neutral", label: "Neutro", hue: null },
    ]);
    expect(catalog.glyphs).toHaveLength(174);
    expect(catalog.glyphs.at(-1)).toEqual({
      id: "check_circle",
      label: "Concluído",
      category: "interface",
      paths: ["M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z", "M5.5 8.1L7.2 9.8L10.6 6.4"],
    });
    // id, rotulo, categoria e tracos de cada glifo, na ordem.
    const glyphs = JSON.stringify(catalog.glyphs.map((glyph) => [glyph.id, glyph.label, glyph.category, glyph.paths]));
    expect(createHash("sha256").update(glyphs).digest("hex")).toBe("b42ec1a6ddacf992c6934b5b4e14bfa35ba47233373f5d3a75d4b256aa30ef6b");
  });

  const conditionalRead = (app: ReturnType<typeof setup>["app"], ifNoneMatch: string) =>
    app.inject({ method: "GET", url, headers: { ...session, "if-none-match": ifNoneMatch } });

  test("quem ja tem a versao atual recebe 304 sem corpo", async () => {
    const { app } = setup();
    const first = await app.inject({ method: "GET", url, headers: session });
    const etag = `"${(JSON.parse(first.body) as ProjectMarkCatalogDto).version}"`;
    expect(first.headers.etag).toBe(etag);
    // Sem revalidar, um app ficaria com o catalogo velho; sem isto o navegador pode nao revalidar.
    expect(first.headers["cache-control"]).toBe("private, no-cache");

    // `W/` e a lista separada por virgulas sao formas validas do mesmo header.
    for (const ifNoneMatch of [etag, `W/${etag}`, `"outra", ${etag}`]) {
      const again = await conditionalRead(app, ifNoneMatch);
      expect(again.statusCode, ifNoneMatch).toBe(304);
      expect(again.body, ifNoneMatch).toBe("");
      expect(again.headers.etag, ifNoneMatch).toBe(etag);
    }
    expect((await conditionalRead(app, `"versao-antiga"`)).statusCode).toBe(200);
  });

  test("o visitante do link da agenda tambem le (ADR 0027)", async () => {
    const { app } = setup();

    const response = await app.inject({ method: "GET", url, headers: { ...session, "x-auth-access": "shared" } });

    expect(response.statusCode).toBe(200);
    expect((JSON.parse(response.body) as ProjectMarkCatalogDto).glyphs.length).toBeGreaterThan(0);
  });

  test("a versao muda quando o catalogo muda, e quem tem a antiga recebe o novo", async () => {
    const { app, database } = setup();
    const before = await read(app);

    // Como uma migration que acrescenta um glifo.
    database.handle.exec(`INSERT INTO project_glyphs (id, category_id, label, paths, position)
      VALUES ('novo', 'shapes', 'Novo', '["M2 2h12"]', 999)`);

    const after = await conditionalRead(app, `"${before.version}"`);
    expect(after.statusCode).toBe(200);
    const catalog = JSON.parse(after.body) as ProjectMarkCatalogDto;
    expect(catalog.version).not.toBe(before.version);
    expect(catalog.glyphs.at(-1)?.id).toBe("novo");
  });
});
