import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { RequestDto, RequestTurnDto } from "@repo/contracts";
import { beforeEach, expect, test, vi } from "vitest";
import type { AgentChatEntityRef } from "@/lib/agent-chat/use-agent-chat";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { modelOptionsFixture, requestFixture, requestsArea } from "@/test/fake-api/requests";
import { AgentChatPanel, agentEntityHref, useAgendaChat } from "./agent-chat-panel";

// O chat com uma conversa carregada pelo detalhe da tarefa: mensagens em ordem, "Ver tarefa" no topo, o nome de quem responde.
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
  return <AgentChatPanel {...agenda} onClose={onClose} entityHref={entityHref} />;
}

beforeEach(() => {
  session.user = { userId: "user-1" };
  onClose.mockReset();
});

const TURNS = [
  turn({ id: "t1", text: "Monte meus treinos da semana", message: "Criei os três treinos." }),
  turn({ id: "t2", text: "Passe o de quinta para sexta", createdAt: "2026-11-28T08:03:00-03:00", message: "Pronto: foi para sexta." }),
];

test("a conversa carregada mostra as mensagens com a hora e as respostas, em ordem, e o Assistente no topo", async () => {
  seed({ turns: TURNS });
  render(<Harness />);

  await act(async () => { await open(CHAT); });

  const log = screen.getByRole("log");
  const items = within(log).getAllByRole("listitem").map((item) => item.textContent);
  expect(items).toEqual([
    "07:42 · vocêMonte meus treinos da semana", "Criei os três treinos.",
    "08:03 · vocêPasse o de quinta para sexta", "Pronto: foi para sexta.",
  ]);
  expect(screen.getByRole("heading", { name: "Assistente" })).toBeInTheDocument();
});

test("a hora só aparece na primeira fala e depois de 10 minutos; noutro dia leva a data", async () => {
  seed({
    turns: [
      turn({ id: "t1", text: "Primeira", message: "Ok 1" }),
      turn({ id: "t2", text: "Logo depois", createdAt: "2026-11-28T07:47:00-03:00", message: "Ok 2" }),
      turn({ id: "t3", text: "Mais tarde", createdAt: "2026-11-28T09:00:00-03:00", message: "Ok 3" }),
      turn({ id: "t4", text: "No outro dia", createdAt: "2026-11-29T09:05:00-03:00", message: "Ok 4" }),
    ],
  });
  render(<Harness />);

  await act(async () => { await open(CHAT); });

  const items = within(screen.getByRole("log")).getAllByRole("listitem").map((item) => item.textContent);
  expect(items).toEqual([
    "07:42 · vocêPrimeira", "Ok 1",
    "Logo depois", "Ok 2",
    "09:00 · vocêMais tarde", "Ok 3",
    "29 nov, 09:05 · vocêNo outro dia", "Ok 4",
  ]);
});

test("Ver tarefa leva ao detalhe da mesma tarefa e fecha o painel", async () => {
  seed({ turns: TURNS });
  render(<Harness />);
  await act(async () => { await open(CHAT); });

  const link = screen.getByRole("link", { name: "Ver a tarefa “Treinos da semana”" });
  expect(link).toHaveAttribute("href", `/user-1/tarefas/${CHAT}`);
  expect(within(link).getByText("Ver tarefa")).toBeInTheDocument();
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

test("o + limpa a conversa e tira o link da tarefa", async () => {
  seed({ turns: TURNS });
  render(<Harness />);
  await act(async () => { await open(CHAT); });

  fireEvent.click(screen.getByRole("button", { name: "Nova conversa" }));

  expect(screen.queryByRole("link", { name: /Ver a tarefa/ })).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Assistente" })).toBeInTheDocument();
});
