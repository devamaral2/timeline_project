import { describe, expect, test, vi } from "vitest";
import { ConversationActionsFromUseCases, projectSpokenIn } from "./conversation-actions";

const NAMES = ["Diário", "Casa", "Trabalho da casa", "Estudos"];

describe("o projeto que a pessoa disse", () => {
  test("acha o projeto do catalogo depois da palavra projeto, sem caixa, acento nem pontuacao final", () => {
    expect(projectSpokenIn("Põe esta conversa no projeto Casa.", NAMES)).toBe("Casa");
    expect(projectSpokenIn("coloque esta conversa no PROJETO estudos, por favor!", NAMES)).toBe("Estudos");
    expect(projectSpokenIn("move esta conversa para o projeto diario", NAMES)).toBe("Diário");
  });

  test("com dois nomes que se contem, vale o mais longo", () => {
    expect(projectSpokenIn("põe esta conversa no projeto Trabalho da casa", NAMES)).toBe("Trabalho da casa");
  });

  test("sem a palavra projeto, acha o nome do catalogo no texto, so como palavra inteira", () => {
    expect(projectSpokenIn("manda esta conversa para Estudos", NAMES)).toBe("Estudos");
    expect(projectSpokenIn("manda esta conversa para os casamentos", NAMES)).toBe("manda esta conversa para os casamentos");
  });

  test("nome que nao existe: devolve o que ela disse depois de projeto, para a resposta citar", () => {
    expect(projectSpokenIn("põe esta conversa no projeto Marte.", NAMES)).toBe("Marte");
    expect(projectSpokenIn("põe esta conversa no projeto Marte vermelho por favor", NAMES)).toBe("Marte vermelho");
  });

  test("sem a palavra projeto nem nome do catalogo, devolve o texto inteiro", () => {
    expect(projectSpokenIn("  põe esta conversa lá  ", NAMES)).toBe("põe esta conversa lá");
  });
});

describe("os dois pedidos sobre a propria conversa, pelos casos de uso", () => {
  const user = "user-1";

  test("projeto: manda ao caso de uso o nome achado e devolve a frase dele", async () => {
    const project = { execute: vi.fn(async () => ({ moved: true as const, project: { id: "p1", name: "Casa", personal: false }, message: "A conversa está no projeto Casa." })) };
    const actions = new ConversationActionsFromUseCases(project, { execute: vi.fn() }, { list: async () => [{ id: "p1", name: "Casa", personal: false }] });
    await expect(actions.setProject("c1", user, "põe esta conversa no projeto casa")).resolves.toBe("A conversa está no projeto Casa.");
    expect(project.execute).toHaveBeenCalledWith({ conversationId: "c1", project: "Casa" }, { userId: user });
  });

  test("projeto que nao existe: a frase do caso de uso lista os que existem", async () => {
    const message = 'Não encontrei o projeto "Marte". Os projetos que existem: Casa.';
    const project = { execute: vi.fn(async () => ({ moved: false as const, projects: [], message })) };
    const actions = new ConversationActionsFromUseCases(project, { execute: vi.fn() }, { list: async () => [{ id: "p1", name: "Casa", personal: false }] });
    await expect(actions.setProject("c1", user, "põe esta conversa no projeto Marte")).resolves.toBe(message);
    expect(project.execute).toHaveBeenCalledWith({ conversationId: "c1", project: "Marte" }, { userId: user });
  });

  test("revisao: desliga Pular revisao e devolve a frase do caso de uso", async () => {
    const review = { execute: vi.fn(async () => ({ skipReview: false, message: "A conversa está para revisão: a opção Pular revisão ficou desligada." })) };
    const actions = new ConversationActionsFromUseCases({ execute: vi.fn() }, review, { list: async () => [] });
    await expect(actions.sendToReview("c1", user)).resolves.toBe("A conversa está para revisão: a opção Pular revisão ficou desligada.");
    expect(review.execute).toHaveBeenCalledWith({ conversationId: "c1", skipReview: false }, { userId: user });
  });
});
