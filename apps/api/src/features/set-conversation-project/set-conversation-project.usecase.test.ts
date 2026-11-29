import { describe, expect, test } from "vitest";
import { NotFoundError } from "../../common/http-errors";
import type { ProjectRef } from "../../domain";
import type { ProjectQuery } from "../../domain/ports";
import { InMemoryRequestStore } from "../../api-core/requests/testing/in-memory-request-store";
import { SetConversationProjectUseCase } from "./set-conversation-project.usecase";

const actor = { userId: "user-1" };
const PROJECTS: ProjectRef[] = [
  { id: "p-diario", name: "diario", personal: true },
  { id: "p-casa", name: "Casa", personal: false },
  { id: "p-saude", name: "Saúde", personal: false },
];
const projects: ProjectQuery = {
  find: async () => undefined,
  byIds: async () => new Map(),
  list: async () => PROJECTS,
  ofTasks: async () => new Map(),
};

function setup() {
  const store = new InMemoryRequestStore();
  store.seed({ id: "c1", prompt: "oi", kind: "chat", route: "hermes", status: "completed", project: PROJECTS[0] as ProjectRef });
  store.seed({ id: "r1", prompt: "pedido antigo", kind: "request", status: "completed" });
  store.seed({ id: "c2", prompt: "de outro", kind: "chat", userId: "user-2" });
  return { store, useCase: new SetConversationProjectUseCase(store, projects) };
}

describe("pôr a conversa num projeto", () => {
  test("um projeto que existe: grava na tarefa e a resposta diz qual ficou", async () => {
    const { store, useCase } = setup();

    const result = await useCase.execute({ conversationId: "c1", project: "Casa" }, actor);

    expect(result).toEqual({ moved: true, project: { id: "p-casa", name: "Casa", personal: false }, message: "A conversa está no projeto Casa." });
    expect(store.require("c1").project).toEqual({ id: "p-casa", name: "Casa", personal: false });
  });

  test("acha o projeto sem ligar para caixa, acento, espaço sobrando e o prefixo \"projeto\"", async () => {
    const { store, useCase } = setup();

    await useCase.execute({ conversationId: "c1", project: "  projeto SAUDE " }, actor);
    expect(store.require("c1").project.id).toBe("p-saude");

    await useCase.execute({ conversationId: "c1", project: "p-casa" }, actor);
    expect(store.require("c1").project.id).toBe("p-casa");
  });

  test("voltar para o diário também vale", async () => {
    const { store, useCase } = setup();
    await useCase.execute({ conversationId: "c1", project: "Casa" }, actor);

    const result = await useCase.execute({ conversationId: "c1", project: "diario" }, actor);

    expect(result.moved).toBe(true);
    expect(store.require("c1").project.personal).toBe(true);
  });

  test("um projeto que não existe não muda nada e a resposta lista os que existem", async () => {
    const { store, useCase } = setup();

    const result = await useCase.execute({ conversationId: "c1", project: "Trabalho" }, actor);

    expect(result).toEqual({
      moved: false,
      projects: PROJECTS,
      message: "Não encontrei o projeto \"Trabalho\". Os projetos que existem: diario, Casa, Saúde.",
    });
    expect(store.require("c1").project.id).toBe("p-diario");
  });

  test("só uma conversa do usuário: pedido antigo, conversa de outro usuário e id inexistente dão 404", async () => {
    const { useCase } = setup();

    for (const conversationId of ["r1", "c2", "nao-existe"]) {
      await expect(useCase.execute({ conversationId, project: "Casa" }, actor)).rejects.toBeInstanceOf(NotFoundError);
    }
  });
});
