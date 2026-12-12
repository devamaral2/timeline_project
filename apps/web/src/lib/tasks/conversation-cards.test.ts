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
});

test("a conversa local leva a marca `local`; a rota antiga `hermes` não leva marca nenhuma", () => {
  expect(conversationCardOf(conversation({ id: "l", route: "local" })).local).toBe(true);
  const legacy = conversationCardOf(conversation({ id: "h", route: "hermes" }));
  expect(legacy.local).toBeUndefined();
  expect(legacy).not.toHaveProperty("hermes");
});

test("a gaveta da conversa vem da situação: Para revisar, Guardada e Revisada", () => {
  const drawers = (situation: RequestDto["situation"]) => drawerOf(conversationCardOf(conversation({ id: "c", situation })));
  expect(drawers("to_review")).toBe("now");
  expect(drawers("bookmarked")).toBe("later");
  expect(drawers("reviewed")).toBe("ended");
});

test("a conversa só do `agents.db` entra na lista, e o pedido avulso fica de fora", () => {
  const { cards, conversationIds } = withConversations([], [conversation({ id: "nova" }), requestFixture({ id: "edicao", kind: "request" })], "");
  expect(cards.map((card) => card.id)).toEqual(["nova"]);
  expect([...conversationIds]).toEqual(["nova"]);
});

test("a tarefa de agente do app.db não entra, nem o cartão `chat` com o mesmo id de uma conversa: vale a do pedido", () => {
  const { cards, conversationIds } = withConversations(
    [legacyChat({ id: "mesma", name: "Nome do cartão" }), legacyChat({ id: "fora-da-janela" }), taskFixture({ id: "pedido", actor: "agent", kind: "request", status: "completed" }) as TaskCardDto],
    [conversation({ id: "mesma", title: "Título do pedido", situation: "bookmarked" })],
    "",
  );
  expect(cards).toHaveLength(1);
  expect(cards[0]).toMatchObject({ id: "mesma", name: "Título do pedido", situation: "bookmarked" });
  expect([...conversationIds]).toEqual(["mesma"]);
});

test("a tarefa que não é conversa passa intacta", () => {
  const luz = taskFixture({ id: "luz", name: "Pagar conta de luz", status: "todo" }) as TaskCardDto;
  expect(withConversations([luz], [conversation({ id: "c" })], "").cards.map((card) => card.id)).toEqual(["c", "luz"]);
});

test("a busca filtra as conversas pelo nome no aparelho, sem acento nem caixa; o cartão de tarefa vem como a API o filtrou", () => {
  const luz = taskFixture({ id: "luz", name: "Outra coisa", status: "todo" }) as TaskCardDto;
  const { cards } = withConversations([luz], [conversation({ id: "a", title: "Café da manhã" }), conversation({ id: "b", title: "Treino" })], "CAFE");
  expect(cards.map((card) => card.id)).toEqual(["a", "luz"]);
});

test("a janela de pedidos é a mesma da gaveta de execução: 50", () => {
  expect(CONVERSATION_REQUEST_LIMIT).toBe(50);
});
