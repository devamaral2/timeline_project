import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { RequestDto, RequestTurnDto } from "@repo/contracts";
import { beforeEach, expect, test, vi } from "vitest";
import type { AgentChatEntityRef } from "@/lib/agent-chat/use-agent-chat";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { modelOptionsFixture, requestFixture, requestsArea } from "@/test/fake-api/requests";
import { AgentChatPanel, agentConversationHref, agentEntityHref, useAgendaChat } from "./agent-chat-panel";

// O chat com uma conversa carregada pelo detalhe da tarefa: mensagens em ordem, o botão da tarefa no topo, o nome de quem responde.
const { session, net } = vi.hoisted(() => ({
  session: { user: { userId: "user-1", name: "Ana", email: null } as { userId: string } | null, ready: true },
  net: { authedFetch: vi.fn() },
}));
vi.mock("@/lib/session/use-session", () => ({ useSessionState: () => session }));
vi.mock("@/components/agenda/agenda-refresh", () => ({ requestAgendaRefresh: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode } & Record<string, unknown>) => <a href={href} {...rest}>{children}</a>,
}));

const CHAT = "01JCHAT0000000000000000001";
let api: FakeApi;

function turn(overrides: Partial<RequestTurnDto> & { id: string }): RequestTurnDto {
  return {
    route: "steps", status: "completed", text: "mensagem", createdAt: "2026-11-28T07:42:00-03:00", finishedAt: "2026-11-28T07:43:00-03:00",
    steps: [], entities: [], ...overrides,
  };
}

function seed(overrides: Partial<RequestDto> & { turns: RequestTurnDto[] }, options: Parameters<typeof requestsArea>[0] = {}) {
  const last = overrides.turns[overrides.turns.length - 1] as RequestTurnDto;
  api = createFakeApi({
    areas: [requestsArea(options)],
    seed: { requests: [requestFixture({ id: CHAT, kind: "chat", title: "Treinos da semana", status: last.status, text: last.text, turnId: last.id, ...overrides })] },
  });
  api.store.table<string>("requestOwners").set(CHAT, "user-1");
  net.authedFetch.mockReset();
  net.authedFetch.mockImplementation(api.authedFetch);
}

let open: (id: string, hint?: { hermes?: boolean }) => Promise<void> = async () => {};
const onClose = vi.fn();

function Harness() {
  const agenda = useAgendaChat({ live: true, pollMs: 5 });
  open = agenda.chat.openConversation;
  const entityHref = (entity: AgentChatEntityRef) => agentEntityHref("user-1", entity);
  return <AgentChatPanel {...agenda} onClose={onClose} entityHref={entityHref} conversationHref={(id) => agentConversationHref("user-1", id)} />;
}

beforeEach(() => {
  session.user = { userId: "user-1" };
  onClose.mockReset();
});

const TURNS = [
  turn({ id: "t1", text: "Monte meus treinos da semana", message: "Criei os três treinos." }),
  turn({ id: "t2", text: "Passe o de quinta para sexta", createdAt: "2026-11-28T08:03:00-03:00", message: "Pronto: foi para sexta." }),
];

test("a conversa carregada mostra as mensagens, sem hora nem autor, e as respostas, em ordem, e o Assistente no topo", async () => {
  seed({ turns: TURNS });
  render(<Harness />);

  await act(async () => { await open(CHAT); });

  const log = screen.getByRole("log");
  const items = within(log).getAllByRole("listitem").map((item) => item.textContent);
  expect(items).toEqual([
    "Monte meus treinos da semana", "Criei os três treinos.",
    "Passe o de quinta para sexta", "Pronto: foi para sexta.",
  ]);
  expect(screen.getByRole("heading", { name: "Assistente" })).toBeInTheDocument();
});

test("Ver conversa leva ao detalhe da mesma conversa (a rota de conversa, nao a de tarefa) e fecha o painel", async () => {
  seed({ turns: TURNS });
  render(<Harness />);
  await act(async () => { await open(CHAT); });

  const link = screen.getByRole("link", { name: "Ver conversa" });
  expect(link).toHaveAttribute("href", `/user-1/conversas/${CHAT}`);
  // Só o ícone: a barra com o título da conversa saiu.
  expect(link).toHaveTextContent("");
  expect(screen.queryByText("Treinos da semana")).not.toBeInTheDocument();
  // Na ponta esquerda do topo, antes do nome; o "+" fica na direita.
  const plus = screen.getByRole("button", { name: "Nova conversa" });
  expect(link.parentElement?.firstElementChild).toBe(link);
  expect(link.parentElement).not.toBe(plus.parentElement);
  expect(link.compareDocumentPosition(plus) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(link);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("o titulo e o nome de quem responde: o Hermes, ou o modelo", async () => {
  seed({ route: "hermes", turns: TURNS.map((item) => ({ ...item, route: "hermes" as const })) }, { hermes: "on" });
  const { unmount } = render(<Harness />);
  await act(async () => { await open(CHAT, { hermes: true }); });
  expect(screen.getByRole("heading", { name: "Hermes" })).toBeInTheDocument();
  unmount();

  const selection = { provider: "anthropic" as const, model: "claude-sonnet-5-5", effort: "medium" as const };
  const options = modelOptionsFixture();
  seed({ route: "model", model: selection, turns: TURNS.map((item) => ({ ...item, route: "model" as const })) }, { model: "on", modelOptions: options });
  render(<Harness />);
  await act(async () => { await open(CHAT); });
  const name = options.providers.find((provider) => provider.id === "anthropic")?.models.find((model) => model.id === selection.model)?.name;
  await waitFor(() => expect(screen.getByRole("heading", { name: name ?? selection.model })).toBeInTheDocument());
});

test("o campo continua a conversa: a mensagem vira um turno da mesma tarefa", async () => {
  seed({ turns: TURNS });
  render(<Harness />);
  await act(async () => { await open(CHAT); });

  const textbox = screen.getByRole("textbox", { name: "Mensagem para a IA" });
  fireEvent.change(textbox, { target: { value: "e a segunda?" } });
  fireEvent.submit(textbox.closest("form") as HTMLFormElement);

  await waitFor(() => expect(api.calls.some((call) => call.method === "POST" && call.pathname === "/api/requests")).toBe(true));
  const post = api.calls.find((call) => call.method === "POST" && call.pathname === "/api/requests");
  expect(post?.body).toMatchObject({ text: "e a segunda?", sessionId: CHAT });
  expect(api.store.table<RequestDto>("requests").size).toBe(1);
});

test("com um turno em andamento o passo vai na linha de status; o + continua ativo", async () => {
  // O topo da conversa espelha o ultimo turno, como na API.
  const steps = [{ id: "s1", agent: "write", label: "Editando a tarefa de quinta", status: "running" as const }];
  seed({
    status: "running", progress: "Editando a tarefa de quinta", steps,
    turns: [TURNS[0] as RequestTurnDto, turn({ id: "t2", text: "Passe o de quinta", status: "running", finishedAt: undefined, progress: "Editando a tarefa de quinta", steps })],
  });
  render(<Harness />);
  await act(async () => { await open(CHAT); });

  expect(screen.getByRole("status")).toHaveTextContent("Editando a tarefa de quinta…");
  expect(screen.getByRole("button", { name: "Nova conversa" })).toBeEnabled();
});

test("o + limpa a conversa e desabilita o botao da conversa", async () => {
  seed({ turns: TURNS });
  render(<Harness />);
  await act(async () => { await open(CHAT); });

  fireEvent.click(screen.getByRole("button", { name: "Nova conversa" }));

  expect(screen.queryByRole("link", { name: "Ver conversa" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Ver conversa" })).toBeDisabled();
  expect(screen.getByRole("heading", { name: "Assistente" })).toBeInTheDocument();
});

test("na conversa nova o botao da conversa fica desabilitado e habilita quando a primeira mensagem cria a conversa", async () => {
  seed({ turns: TURNS });
  render(<Harness />);
  expect(screen.getByRole("button", { name: "Ver conversa" })).toBeDisabled();

  const textbox = screen.getByRole("textbox", { name: "Mensagem para a IA" });
  await waitFor(() => expect(textbox).toBeEnabled());
  // O comando de modo nao vai ao servidor: nao ha tarefa, o botao segue desabilitado.
  fireEvent.change(textbox, { target: { value: "/hermes" } });
  fireEvent.submit(textbox.closest("form") as HTMLFormElement);
  expect(screen.getByRole("button", { name: "Ver conversa" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Nova conversa" }));

  fireEvent.change(textbox, { target: { value: "criar um treino" } });
  fireEvent.submit(textbox.closest("form") as HTMLFormElement);

  const link = await screen.findByRole("link", { name: "Ver conversa" });
  const created = [...api.store.table<RequestDto>("requests").keys()].find((id) => id !== CHAT);
  expect(link).toHaveAttribute("href", `/user-1/conversas/${created}`);
  expect(screen.queryByRole("button", { name: "Ver conversa" })).not.toBeInTheDocument();
});

// O chat local (ADR 0032): a conversa com o Claude Code da maquina de origem, lida aqui e organizada, nunca continuada.
const LOCAL_TURNS = TURNS.map((item) => ({ ...item, route: "local" as const, answeredBy: { provider: "anthropic" as const, model: "claude-opus-5" } }));

async function openLocal(overrides: Partial<RequestDto> = {}) {
  seed({ route: "local", skipReview: true, bookmarked: false, situation: "reviewed", turns: LOCAL_TURNS, ...overrides });
  render(<Harness />);
  await act(async () => { await open(CHAT); });
}

test("o chat local abre em leitura: as mensagens e respostas em ordem, a rota no topo e o campo desligado com a explicacao", async () => {
  await openLocal();

  const items = within(screen.getByRole("log")).getAllByRole("listitem").map((item) => item.textContent);
  expect(items).toEqual([
    "Monte meus treinos da semana", "Criei os três treinos.",
    "Passe o de quinta para sexta", "Pronto: foi para sexta.",
  ]);
  expect(screen.getByRole("heading", { name: "Claude (local)" })).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Mensagem para a IA" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Enviar mensagem" })).toBeDisabled();
  expect(screen.getByText(/Só o computador de origem continua esta conversa/)).toBeInTheDocument();
  expect(api.calls.some((call) => call.method === "POST")).toBe(false);
});

// So o computador de origem cancela (Esc): a API responde 409, entao aqui nao ha o que oferecer.
test("um chat local rodando nao oferece Cancelar pedido", async () => {
  await openLocal({
    status: "running", situation: undefined,
    turns: [LOCAL_TURNS[0] as RequestTurnDto, { ...(LOCAL_TURNS[1] as RequestTurnDto), status: "running", message: undefined, finishedAt: undefined }],
  });

  await waitFor(() => expect(screen.getByRole("button", { name: "Aguardando a resposta" })).toBeDisabled());
  expect(screen.queryByRole("button", { name: "Cancelar pedido" })).not.toBeInTheDocument();
});

test("no chat local a situacao continua mudando: Guardar grava na API", async () => {
  await openLocal();

  fireEvent.click(screen.getByRole("button", { name: "Guardar" }));

  await waitFor(() => expect(api.calls.some((call) => call.method === "PUT" && call.pathname === `/api/requests/${CHAT}/skip-review`)).toBe(true));
  expect(screen.getByRole("button", { name: "Guardar" })).toHaveAttribute("aria-pressed", "true");
});

test("o + sai do chat local: o campo volta a funcionar na conversa nova e a explicacao some", async () => {
  await openLocal();

  fireEvent.click(screen.getByRole("button", { name: "Nova conversa" }));

  expect(screen.getByRole("heading", { name: "Assistente" })).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Mensagem para a IA" })).toBeEnabled();
  expect(screen.queryByText(/Só o computador de origem continua esta conversa/)).not.toBeInTheDocument();
});

test("uma conversa que nao e local segue com o campo ligado", async () => {
  seed({ turns: TURNS });
  render(<Harness />);
  await act(async () => { await open(CHAT); });

  expect(screen.getByRole("textbox", { name: "Mensagem para a IA" })).toBeEnabled();
  expect(screen.queryByText(/Só o computador de origem continua esta conversa/)).not.toBeInTheDocument();
});
