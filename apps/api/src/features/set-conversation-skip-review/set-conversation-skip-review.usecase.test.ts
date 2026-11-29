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

    const result = await useCase.execute({ conversationId: "c1", choice: "to_review" }, actor);

    expect(result).toEqual({ skipReview: false, bookmarked: false, choice: "to_review", situation: "to_review", message: "A conversa está para revisão: Revisada e Guardada ficaram desligadas." });
    expect(store.require("c1")).toMatchObject({ skipReview: false, situation: "to_review" });
  });

  test("com um turno em andamento só a opção muda: o fim do turno grava a situação", async () => {
    const { store, useCase } = setup();

    const result = await useCase.execute({ conversationId: "c-running", choice: "to_review" }, actor);

    expect(result).toMatchObject({ skipReview: false });
    expect(result).not.toHaveProperty("situation");
    expect(store.require("c-running").situation).toBeUndefined();
  });

  test("ligar Revisada de novo, com o turno fechado, muda a situação na hora", async () => {
    const { store, useCase } = setup();
    await useCase.execute({ conversationId: "c1", choice: "to_review" }, actor);

    const result = await useCase.execute({ conversationId: "c1", choice: "reviewed" }, actor);

    expect(result).toMatchObject({ skipReview: true, bookmarked: false, choice: "reviewed", situation: "reviewed", message: "A conversa está revisada: cada turno concluído termina revisado." });
    expect(store.require("c1")).toMatchObject({ skipReview: true, bookmarked: false, situation: "reviewed" });
  });

  test("Guardada desliga Revisada, guarda a conversa e o próximo turno fecha guardado", async () => {
    const { store, useCase } = setup();

    const result = await useCase.execute({ conversationId: "c1", choice: "bookmarked" }, actor);

    expect(result).toMatchObject({ skipReview: false, bookmarked: true, choice: "bookmarked", situation: "bookmarked", message: "A conversa está guardada: cada turno termina guardado." });
    expect(store.require("c1")).toMatchObject({ skipReview: false, bookmarked: true, situation: "bookmarked" });
  });

  test("guardar com um turno em andamento só muda a escolha: o fim do turno, até o que falha, grava guardada", async () => {
    const { store, useCase } = setup();

    const result = await useCase.execute({ conversationId: "c-running", choice: "bookmarked" }, actor);

    expect(result).toMatchObject({ choice: "bookmarked" });
    expect(result).not.toHaveProperty("situation");
    await store.finish("c-running", "failed", { message: "caiu" });
    expect(store.require("c-running").situation).toBe("bookmarked");
  });

  test("desligar os dois deixa para revisar", async () => {
    const { store, useCase } = setup();
    await useCase.execute({ conversationId: "c1", choice: "bookmarked" }, actor);

    const result = await useCase.execute({ conversationId: "c1", choice: "to_review" }, actor);

    expect(result).toMatchObject({ skipReview: false, bookmarked: false, situation: "to_review" });
    expect(store.require("c1")).toMatchObject({ skipReview: false, bookmarked: false });
  });

  test("só uma conversa do usuário: pedido antigo, conversa de outro usuário e id inexistente dão 404", async () => {
    const { useCase } = setup();

    for (const conversationId of ["r1", "c2", "nao-existe"]) {
      await expect(useCase.execute({ conversationId, choice: "to_review" }, actor)).rejects.toBeInstanceOf(NotFoundError);
    }
  });
});
