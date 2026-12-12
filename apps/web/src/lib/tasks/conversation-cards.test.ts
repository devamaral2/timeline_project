import { expect, test } from "vitest";
import type { RequestDto, TaskCardDto } from "@repo/contracts";
import { requestFixture } from "@/test/fake-api/requests";
import { taskFixture } from "@/test/fake-api/tasks";
import { CONVERSATION_REQUEST_LIMIT, conversationCardOf, withConversations } from "./conversation-cards";
import { drawerOf } from "./task-drawers";

const conversation = (overrides: Partial<RequestDto> & { id: string }) => requestFixture({ kind: "chat", status: "completed", title: "Conversa", ...overrides });
const legacyChat = (overrides: Partial<TaskCardDto> & { id: string }) => taskFixture({ actor: "agent", kind: "chat", status: "completed", situation: "reviewed", ...overrides }) as TaskCardDto;

test("a conversa vira a linha de agente `chat`, com o id, o título, a situação e o projeto do pedido", () => {
  const card = conversationCardOf(conversation({ id: "c1", title: "Plano da semana", situation: "to_review", createdAt: "2026-09-14T09:00:00-03:00" }));
  expect(card).toMatchObject({ id: "c1", actor: "agent", kind: "chat", status: "completed", name: "Plano da semana", situation: "to_review", tags: [], startedAt: "2026-09-14T09:00:00-03:00" });
  expect(card.local).toBeUndefined();
  expect(card.hermes).toBeUndefined();
});

test("a conversa local leva a marca `local` e a do Hermes, a marca `hermes`", () => {
  expect(conversationCardOf(conversation({ id: "l", route: "local" })).local).toBe(true);
  expect(conversationCardOf(conversation({ id: "h", route: "hermes" })).hermes).toBe(true);
});

test("a gaveta da conversa vem da situação: Para revisar, Guardada e Revisada", () => {
  const drawers = (situation: RequestDto["situation"]) => drawerOf(conversationCardOf(conversation({ id: "c", situation })));
  expect(drawers("to_review")).toBe("now");
  expect(drawers("bookmarked")).toBe("later");
  expect(drawers("reviewed")).toBe("ended");
});

test("a conversa só do `agents.db` entra na lista, e o pedido avulso fica de fora", () => {
  const { cards, conversationIds } = withConversations(
    [legacyChat({ id: "velha" })],
    [conversation({ id: "nova" }), requestFixture({ id: "edicao", kind: "request" })],
    "",
  );
  expect(cards.map((card) => card.id)).toEqual(["nova", "velha"]);
  expect([...conversationIds]).toEqual(["nova"]);
});

test("o mesmo id nas duas fontes vira uma linha só, e é a do pedido", () => {
  const { cards } = withConversations([legacyChat({ id: "mesma", name: "Nome do cartão", situation: "reviewed" })], [conversation({ id: "mesma", title: "Título do pedido", situation: "bookmarked" })], "");
  expect(cards).toHaveLength(1);
  expect(cards[0]).toMatchObject({ id: "mesma", name: "Título do pedido", situation: "bookmarked" });
});

test("o cartão `chat` que a janela de pedidos não confirma segue na lista, sem virar conversa", () => {
  const { cards, conversationIds } = withConversations([legacyChat({ id: "fora-da-janela" })], [conversation({ id: "outra" })], "");
  expect(cards.map((card) => card.id)).toEqual(["outra", "fora-da-janela"]);
  expect(conversationIds.has("fora-da-janela")).toBe(false);
});

test("a tarefa que não é conversa passa intacta", () => {
  const luz = taskFixture({ id: "luz", name: "Pagar conta de luz", status: "todo" }) as TaskCardDto;
  expect(withConversations([luz], [conversation({ id: "c" })], "").cards.map((card) => card.id)).toEqual(["c", "luz"]);
});

test("a busca filtra as conversas pelo nome no aparelho, sem acento nem caixa; o cartão de tarefa vem como a API o filtrou", () => {
  const { cards } = withConversations(
    [legacyChat({ id: "velha", name: "Outra coisa" })],
    [conversation({ id: "a", title: "Café da manhã" }), conversation({ id: "b", title: "Treino" })],
    "CAFE",
  );
  expect(cards.map((card) => card.id)).toEqual(["a", "velha"]);
});

test("a janela de pedidos é a mesma da gaveta de execução: 50", () => {
  expect(CONVERSATION_REQUEST_LIMIT).toBe(50);
});
