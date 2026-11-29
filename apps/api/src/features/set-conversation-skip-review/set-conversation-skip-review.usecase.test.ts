import { describe, expect, test } from "vitest";
import { NotFoundError } from "../../common/http-errors";
import { InMemoryRequestStore } from "../../api-core/requests/testing/in-memory-request-store";
import { SetConversationSkipReviewUseCase } from "./set-conversation-skip-review.usecase";

const actor = { userId: "user-1" };

function setup() {
  const store = new InMemoryRequestStore();
  store.seed({ id: "c1", prompt: "oi", kind: "chat", route: "hermes", status: "completed", situation: "reviewed" });
  store.seed({ id: "c-running", prompt: "oi", kind: "chat", route: "hermes", status: "running" });
  store.seed({ id: "r1", prompt: "pedido antigo", kind: "request", status: "completed" });
  store.seed({ id: "c2", prompt: "de outro", kind: "chat", userId: "user-2" });
  return { store, useCase: new SetConversationSkipReviewUseCase(store) };
}

describe("pular a revisão da conversa", () => {
  test("pedir revisão desliga a opção, põe a situação em para revisar e a resposta diz o que ficou", async () => {
    const { store, useCase } = setup();

    const result = await useCase.execute({ conversationId: "c1", skipReview: false }, actor);

    expect(result).toEqual({ skipReview: false, situation: "to_review", message: "A conversa está para revisão: a opção Pular revisão ficou desligada." });
    expect(store.require("c1")).toMatchObject({ skipReview: false, situation: "to_review" });
  });

  test("com um turno em andamento só a opção muda: o fim do turno grava a situação", async () => {
    const { store, useCase } = setup();

    const result = await useCase.execute({ conversationId: "c-running", skipReview: false }, actor);

    expect(result).toMatchObject({ skipReview: false });
    expect(result).not.toHaveProperty("situation");
    expect(store.require("c-running").situation).toBeUndefined();
  });

  test("ligar de novo só liga a opção, sem mexer na situação", async () => {
    const { store, useCase } = setup();
    await useCase.execute({ conversationId: "c1", skipReview: false }, actor);

    const result = await useCase.execute({ conversationId: "c1", skipReview: true }, actor);

    expect(result).toMatchObject({ skipReview: true, situation: "to_review", message: "A revisão desta conversa passa a ser pulada: cada turno concluído termina revisado." });
    expect(store.require("c1")).toMatchObject({ skipReview: true, situation: "to_review" });
  });

  test("só uma conversa do usuário: pedido antigo, conversa de outro usuário e id inexistente dão 404", async () => {
    const { useCase } = setup();

    for (const conversationId of ["r1", "c2", "nao-existe"]) {
      await expect(useCase.execute({ conversationId, skipReview: false }, actor)).rejects.toBeInstanceOf(NotFoundError);
    }
  });
});
