import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { RequestDto, RequestTurnDto } from "@repo/contracts";
import { beforeEach, expect, test, vi } from "vitest";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { advanceRequest, requestFixture, requestsArea } from "@/test/fake-api/requests";
import { AgentChatPanel, useAgendaChat } from "./agent-chat-panel";

// Revisada e Guardada, os dois icones embaixo da ultima resposta do chat (ADR 0026): uma conversa tem uma situacao so.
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
const stored = () => api.store.table<RequestDto>("requests").get(CHAT) as RequestDto;
const puts = () => api.calls.filter((call) => call.method === "PUT" && call.pathname === `/api/requests/${CHAT}/skip-review`);

function turn(overrides: Partial<RequestTurnDto> & { id: string }): RequestTurnDto {
  return {
    route: "steps", status: "completed", text: "mensagem", createdAt: "2026-11-28T07:42:00-03:00", finishedAt: "2026-11-28T07:43:00-03:00",
    steps: [], entities: [], message: "Pronto.", ...overrides,
  };
}

function seed(overrides: Partial<RequestDto> = {}, last: Partial<RequestTurnDto> = {}) {
  const current = turn({ id: "t1", ...last });
  api = createFakeApi({
    areas: [requestsArea()],
    seed: {
      requests: [requestFixture({
        id: CHAT, kind: "chat", title: "Treinos da semana", status: current.status, text: current.text, turnId: current.id, turns: [current],
        skipReview: true, bookmarked: false, situation: "reviewed", ...overrides,
      })],
    },
  });
  api.store.table<string>("requestOwners").set(CHAT, "user-1");
  net.authedFetch.mockReset();
  net.authedFetch.mockImplementation(api.authedFetch);
}

let open: (id: string) => Promise<void> = async () => {};
function Harness() {
  const agenda = useAgendaChat({ live: true, pollMs: 5 });
  open = agenda.chat.openConversation;
  return <AgentChatPanel {...agenda} />;
}

beforeEach(() => {
  session.user = { userId: "user-1" };
});

const revisada = () => screen.getByRole("button", { name: "Revisada" });
const guardar = () => screen.getByRole("button", { name: "Guardar" });

async function opened() {
  render(<Harness />);
  await act(async () => { await open(CHAT); });
}

test("embaixo da última resposta ficam os dois ícones, Revisada ligada por padrão e Guardada desligada", async () => {
  seed();
  await opened();

  const group = screen.getByRole("group", { name: "Situação da conversa" });
  expect(within(group).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(["Revisada", "Guardar"]);
  expect(revisada()).toHaveAttribute("aria-pressed", "true");
  expect(guardar()).toHaveAttribute("aria-pressed", "false");
  expect(within(screen.getByRole("log")).getByText("Pronto.").compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("Guardar desliga Revisada, guarda a conversa na API e muda a situação na hora", async () => {
  seed();
  await opened();

  fireEvent.click(guardar());

  expect(guardar()).toHaveAttribute("aria-pressed", "true");
  expect(revisada()).toHaveAttribute("aria-pressed", "false");
  await waitFor(() => expect(stored()).toMatchObject({ skipReview: false, bookmarked: true, situation: "bookmarked" }));
  expect(puts().at(-1)?.body).toEqual({ choice: "bookmarked" });
});

test("tocar no ícone ligado desliga os dois e a conversa fica para revisar; Revisada volta a ligar", async () => {
  seed();
  await opened();

  fireEvent.click(revisada());
  expect(revisada()).toHaveAttribute("aria-pressed", "false");
  expect(guardar()).toHaveAttribute("aria-pressed", "false");
  await waitFor(() => expect(stored()).toMatchObject({ skipReview: false, bookmarked: false, situation: "to_review" }));

  fireEvent.click(guardar());
  await waitFor(() => expect(stored()).toMatchObject({ bookmarked: true }));
  fireEvent.click(revisada());
  expect(revisada()).toHaveAttribute("aria-pressed", "true");
  expect(guardar()).toHaveAttribute("aria-pressed", "false");
  await waitFor(() => expect(stored()).toMatchObject({ skipReview: true, bookmarked: false, situation: "reviewed" }));
});

test("uma conversa já guardada abre com Guardar ligado", async () => {
  seed({ skipReview: false, bookmarked: true, situation: "bookmarked" });
  await opened();

  expect(guardar()).toHaveAttribute("aria-pressed", "true");
  expect(revisada()).toHaveAttribute("aria-pressed", "false");
});

test("a gravação que falha devolve os ícones ao que estavam", async () => {
  seed();
  await opened();
  api.failNext("PUT", `/api/requests/${CHAT}/skip-review`, 500);

  fireEvent.click(guardar());

  await waitFor(() => expect(puts()).toHaveLength(1));
  await waitFor(() => expect(revisada()).toHaveAttribute("aria-pressed", "true"));
  expect(guardar()).toHaveAttribute("aria-pressed", "false");
});

test("com o turno rodando os ícones não aparecem; quando o turno termina, voltam com a escolha da conversa", async () => {
  seed({ status: "running", situation: undefined }, { status: "running", finishedAt: undefined, message: undefined });
  await opened();

  expect(screen.queryByRole("group", { name: "Situação da conversa" })).not.toBeInTheDocument();

  act(() => { advanceRequest(api, CHAT, { status: "completed", message: "Feito.", situation: "reviewed" }); });

  expect(await screen.findByRole("button", { name: "Guardar" })).toBeInTheDocument();
  expect(revisada()).toHaveAttribute("aria-pressed", "true");
});

test("na tela inicial, sem conversa, não há ícones", () => {
  seed();
  render(<Harness />);

  expect(screen.queryByRole("button", { name: "Revisada" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Guardar" })).not.toBeInTheDocument();
});

test("na conversa que nasceu no chat, os ícones aparecem depois da primeira resposta", async () => {
  seed();
  render(<Harness />);
  const textbox = screen.getByRole("textbox", { name: "Mensagem para a IA" });
  fireEvent.change(textbox, { target: { value: "o que tenho hoje?" } });
  fireEvent.submit(textbox.closest("form") as HTMLFormElement);
  await waitFor(() => expect(api.calls.some((call) => call.method === "POST" && call.pathname === "/api/requests")).toBe(true));
  const id = [...api.store.table<RequestDto>("requests").keys()].at(-1) as string;
  expect(screen.queryByRole("button", { name: "Guardar" })).not.toBeInTheDocument();

  act(() => { advanceRequest(api, id, { status: "completed", message: "Nada hoje.", situation: "reviewed" }); });

  fireEvent.click(await screen.findByRole("button", { name: "Guardar" }));
  await waitFor(() => expect(api.store.table<RequestDto>("requests").get(id)).toMatchObject({ bookmarked: true, situation: "bookmarked" }));
});
