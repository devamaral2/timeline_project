import { ulid } from "ulid";
import { sql } from "@repo/sqlite";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { REQUEST_JOBS } from "../../api-core/requests/request-steps";
import { SqliteTaskRepository } from "../../infrastructure/persistence/tasks/repositories/sqlite-task.repository";
import { SqliteRequestStore } from "../../infrastructure/persistence/requests/sqlite-request.store";
import { OTHER_USER, USER } from "../../infrastructure/persistence/testing/fixtures";
import { createSqliteTestContext, type SqliteTestContext } from "../../infrastructure/persistence/testing/sqlite-test-context";
import { SetConversationSkipReviewUseCase } from "./set-conversation-skip-review.usecase";

/** "Pular revisao" no SQLite de verdade: o fechamento do turno e a gravacao ao desligar passam pelo check do banco. */
let ctx: SqliteTestContext;
let store: SqliteRequestStore;
let useCase: SetConversationSkipReviewUseCase;
const actor = { userId: USER };
const run = (text: string, params: unknown[] = []) => ctx.db.execute(sql.unsafe(text, params));

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  store = new SqliteRequestStore(ctx.database);
  useCase = new SetConversationSkipReviewUseCase(store);
}, 60000);
beforeEach(() => ctx.reset());
afterAll(() => ctx?.stop());

async function conversation(userId = USER): Promise<string> {
  const { requestId } = await store.start({
    userId, kind: "chat", route: "hermes", text: "oi", clientMessageId: ulid(), job: REQUEST_JOBS.hermes,
  });
  return requestId;
}

const rowOf = async (id: string) => (await run("SELECT status, situation, data FROM tasks WHERE id = $1", [id])).rows[0] as
  { status: string; situation: string | null; data: string | Record<string, unknown> };

/** Leva o turno ate o fim, como o worker do Hermes faz. */
async function finishTurn(id: string): Promise<void> {
  await run("UPDATE tasks SET status = 'running' WHERE id = $1", [id]);
  await store.finish(id, "completed", { message: "ok" });
}

test("uma conversa nova esta com a revisao pulada e o turno que termina deixa reviewed", async () => {
  const id = await conversation();
  expect((await store.find(id))?.skipReview).toBe(true);

  await finishTurn(id);

  expect(await rowOf(id)).toMatchObject({ status: "completed", situation: "reviewed" });
});

test("desligada, o turno que termina deixa to_review; ligada de novo, o seguinte volta a reviewed", async () => {
  const id = await conversation();
  await finishTurn(id);

  expect(await useCase.execute({ conversationId: id, choice: "to_review" }, actor)).toMatchObject({ skipReview: false, bookmarked: false, situation: "to_review" });
  expect(await rowOf(id)).toMatchObject({ situation: "to_review" });
  expect((await store.find(id))?.skipReview).toBe(false);

  await store.start({ userId: USER, kind: "chat", route: "hermes", text: "e agora?", clientMessageId: ulid(), sessionId: id, job: REQUEST_JOBS.hermes });
  expect(await rowOf(id)).toMatchObject({ situation: null });
  await finishTurn(id);
  expect(await rowOf(id)).toMatchObject({ situation: "to_review" });

  await useCase.execute({ conversationId: id, choice: "reviewed" }, actor);
  await store.start({ userId: USER, kind: "chat", route: "hermes", text: "outra", clientMessageId: ulid(), sessionId: id, job: REQUEST_JOBS.hermes });
  await finishTurn(id);
  expect(await rowOf(id)).toMatchObject({ situation: "reviewed" });
});

test("desligar com o turno em andamento só muda a opção (situação é nula em status aberto) e o fim grava to_review", async () => {
  const id = await conversation();
  await run("UPDATE tasks SET status = 'running' WHERE id = $1", [id]);

  const result = await useCase.execute({ conversationId: id, choice: "to_review" }, actor);

  expect(result).toMatchObject({ skipReview: false });
  expect(result.situation).toBeUndefined();
  expect(await rowOf(id)).toMatchObject({ status: "running", situation: null });
  await store.finish(id, "completed", { message: "ok" });
  expect(await rowOf(id)).toMatchObject({ situation: "to_review" });
});

test("cancelar ou falhar o turno fecha para revisar, com a opção ligada ou não: só o turno concluído pula a revisão", async () => {
  const id = await conversation();
  await store.cancel(id);
  expect(await rowOf(id)).toMatchObject({ situation: "to_review" });

  const failed = await conversation();
  await store.finish(failed, "failed", { message: "caiu" });
  expect(await rowOf(failed)).toMatchObject({ situation: "to_review" });

  const other = await conversation();
  await useCase.execute({ conversationId: other, choice: "to_review" }, actor);
  await store.cancel(other);
  expect(await rowOf(other)).toMatchObject({ situation: "to_review" });
});

test("uma conversa sem a opção gravada (anterior a esta mudança) vale ligada", async () => {
  const id = await conversation();
  await run("UPDATE tasks SET data = json_remove(data, '$.skipReview') WHERE id = $1", [id]);

  await finishTurn(id);

  expect(await rowOf(id)).toMatchObject({ situation: "reviewed" });
});

test("só a conversa do usuário: a de outro usuário e o pedido antigo dão 404", async () => {
  const id = await conversation();
  const { requestId: old } = await store.start({ userId: USER, route: "hermes", text: "antigo", clientMessageId: ulid(), job: REQUEST_JOBS.hermes });

  await expect(useCase.execute({ conversationId: id, choice: "to_review" }, { userId: OTHER_USER })).rejects.toThrow(/not found/i);
  await expect(useCase.execute({ conversationId: old, choice: "to_review" }, actor)).rejects.toThrow(/not found/i);
  expect((await store.find(id))?.skipReview).toBe(true);
});

async function nextTurn(id: string, text = "mais uma"): Promise<void> {
  await store.start({ userId: USER, kind: "chat", route: "hermes", text, clientMessageId: ulid(), sessionId: id, job: REQUEST_JOBS.hermes });
}

test("Guardada com o turno fechado guarda na hora, e todo turno novo fecha guardado, até o que falha", async () => {
  const id = await conversation();
  await finishTurn(id);

  expect(await useCase.execute({ conversationId: id, choice: "bookmarked" }, actor)).toMatchObject({ skipReview: false, bookmarked: true, choice: "bookmarked", situation: "bookmarked" });
  expect(await rowOf(id)).toMatchObject({ situation: "bookmarked" });
  expect(await store.find(id)).toMatchObject({ skipReview: false, bookmarked: true, situation: "bookmarked" });

  await nextTurn(id);
  expect(await rowOf(id)).toMatchObject({ situation: null });
  await finishTurn(id);
  expect(await rowOf(id)).toMatchObject({ situation: "bookmarked" });

  await nextTurn(id, "e agora");
  await store.finish(id, "failed", { message: "caiu" });
  expect(await rowOf(id)).toMatchObject({ situation: "bookmarked" });

  await nextTurn(id, "cancela");
  await store.cancel(id);
  expect(await rowOf(id)).toMatchObject({ situation: "bookmarked" });
});

test("ligar Revisada volta a reviewed e desligar os dois dá to_review, no turno fechado e nos seguintes", async () => {
  const id = await conversation();
  await finishTurn(id);
  await useCase.execute({ conversationId: id, choice: "bookmarked" }, actor);

  await useCase.execute({ conversationId: id, choice: "reviewed" }, actor);
  expect(await rowOf(id)).toMatchObject({ situation: "reviewed" });
  expect(await store.find(id)).toMatchObject({ skipReview: true, bookmarked: false });
  await nextTurn(id);
  await finishTurn(id);
  expect(await rowOf(id)).toMatchObject({ situation: "reviewed" });

  await useCase.execute({ conversationId: id, choice: "to_review" }, actor);
  expect(await rowOf(id)).toMatchObject({ situation: "to_review" });
  expect(await store.find(id)).toMatchObject({ skipReview: false, bookmarked: false });
  await nextTurn(id, "outra");
  await finishTurn(id);
  expect(await rowOf(id)).toMatchObject({ situation: "to_review" });
});

test("guardar com o turno em andamento só muda a escolha, e o fim do turno grava guardada", async () => {
  const id = await conversation();
  await run("UPDATE tasks SET status = 'running' WHERE id = $1", [id]);

  const result = await useCase.execute({ conversationId: id, choice: "bookmarked" }, actor);

  expect(result).toMatchObject({ bookmarked: true });
  expect(result.situation).toBeUndefined();
  await store.finish(id, "completed", { message: "ok" });
  expect(await rowOf(id)).toMatchObject({ situation: "bookmarked" });
});

test("o controle do topo do detalhe (a situação da tarefa) muda a escolha da conversa do mesmo jeito", async () => {
  const tasks = new SqliteTaskRepository(ctx.db);
  const id = await conversation();
  await finishTurn(id);

  expect(await tasks.setSituation(id, USER, "bookmarked")).toBe(true);
  expect(await store.find(id)).toMatchObject({ skipReview: false, bookmarked: true, situation: "bookmarked" });
  await nextTurn(id);
  await finishTurn(id);
  expect(await rowOf(id)).toMatchObject({ situation: "bookmarked" });

  expect(await tasks.setSituation(id, USER, "to_review")).toBe(true);
  expect(await store.find(id)).toMatchObject({ skipReview: false, bookmarked: false });

  expect(await tasks.setSituation(id, USER, "reviewed")).toBe(true);
  expect(await store.find(id)).toMatchObject({ skipReview: true, bookmarked: false });
});
