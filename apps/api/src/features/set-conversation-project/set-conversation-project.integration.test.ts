import { ulid } from "ulid";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { projectFixture } from "../../api-core/projects/testing/project-fixture";
import { REQUEST_JOBS } from "../../api-core/requests/request-steps";
import { insertProject } from "../../infrastructure/persistence/projects/project-mark-rows";
import { SqliteProjectQuery } from "../../infrastructure/persistence/projects/sqlite-project.query";
import { SqliteRequestStore } from "../../infrastructure/persistence/requests/sqlite-request.store";
import { OTHER_USER, USER } from "../../infrastructure/persistence/testing/fixtures";
import { createSqliteTestContext, type SqliteTestContext } from "../../infrastructure/persistence/testing/sqlite-test-context";
import { SetConversationProjectUseCase } from "./set-conversation-project.usecase";

/** A conversa no SQLite de verdade: nasce no `diario` e so muda quando a pessoa pede um projeto que e dela. */
let ctx: SqliteTestContext;
let store: SqliteRequestStore;
let useCase: SetConversationProjectUseCase;
const actor = { userId: USER };

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  store = new SqliteRequestStore(ctx.database);
  useCase = new SetConversationProjectUseCase(store, new SqliteProjectQuery(ctx.db));
}, 60000);
beforeEach(() => ctx.reset());
afterAll(() => ctx?.stop());

async function project(name: string, userId = USER): Promise<string> {
  const id = ulid();
  await ctx.db.transaction((tx) => insertProject(tx, { id, userId, name, personal: false }));
  return id;
}

async function conversation(userId = USER): Promise<string> {
  const { requestId } = await store.start({
    userId, kind: "chat", route: "hermes", text: "oi", clientMessageId: ulid(), job: REQUEST_JOBS.hermes,
  });
  return requestId;
}

const projectNameOf = async (id: string) => (await store.find(id))?.project.name;

test("uma conversa nova esta no diario", async () => {
  expect(await projectNameOf(await conversation())).toBe("diario");
});

test("pedir um projeto que existe grava na tarefa; a resposta diz qual ficou e a leitura traz o projeto", async () => {
  const id = await conversation();
  const casa = await project("Casa");

  const result = await useCase.execute({ conversationId: id, project: "casa" }, actor);

  expect(result).toMatchObject({ moved: true, project: { id: casa, name: "Casa" }, message: "A conversa está no projeto Casa." });
  expect((await store.find(id))?.project).toEqual({ id: casa, name: "Casa", personal: false, glyph: "sun", glyphChosen: false, hue: 196 });
});

test("um projeto que nao existe nao muda nada e a resposta lista os que existem", async () => {
  const id = await conversation();
  await project("Casa");

  const result = await useCase.execute({ conversationId: id, project: "Trabalho" }, actor);

  expect(result).toMatchObject({ moved: false, message: "Não encontrei o projeto \"Trabalho\". Os projetos que existem: diario, Casa." });
  expect(await projectNameOf(id)).toBe("diario");
});

test("o projeto de outro usuario nao existe para quem pede, e a conversa de outro usuario e 404", async () => {
  const id = await conversation();
  await project("Segredo", OTHER_USER);

  expect((await useCase.execute({ conversationId: id, project: "Segredo" }, actor)).moved).toBe(false);
  expect(await projectNameOf(id)).toBe("diario");
  await expect(useCase.execute({ conversationId: id, project: "diario" }, { userId: OTHER_USER })).rejects.toThrow(/not found/i);
});

test("a gravacao confere o dono do projeto mesmo se o catalogo errar", async () => {
  const id = await conversation();
  const foreign = await project("Segredo", OTHER_USER);

  expect(await store.setProject(id, USER, projectFixture(foreign, "Segredo"))).toBe(false);
  expect(await projectNameOf(id)).toBe("diario");
});
