import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { continuationTurnId, type ExternalWriteRequestDto, type RequestDto, type RequestTurnDto } from "@repo/contracts";
import { externalWriteTraceEntry } from "@repo/contracts/agent-runs";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { AgentChatEntityRef, ChatOpenOptions } from "@/lib/agent-chat/use-agent-chat";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { EXTERNAL_WRITES, externalWriteFixture, externalWritesArea } from "@/test/fake-api/external-writes";
import { modelOptionsFixture, requestFixture, requestsArea } from "@/test/fake-api/requests";
import { AgentChatPanel, agentEntityHref, useAgendaChat } from "./agent-chat-panel";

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
    areas: [requestsArea(options), externalWritesArea()],
    seed: { requests: [requestFixture({ id: CHAT, kind: "chat", title: "Treinos da semana", status: last.status, text: last.text, turnId: last.id, ...overrides })] },
  });
  api.store.table<string>("requestOwners").set(CHAT, "user-1");
  net.authedFetch.mockReset();
  net.authedFetch.mockImplementation(api.authedFetch);
}

let open: (id: string, options?: ChatOpenOptions) => Promise<void> = async () => {};
const onClose = vi.fn();

// Aqui ninguem espera a releitura de um turno em andamento, e ela precisa ser mais lenta que um teste: o `await act`
// so volta com a fila do React vazia, e relendo a cada 5 ms uma renderizacao mais lenta que isso (maquina carregada)
// nunca a esvazia.
const POLL_MS = 60_000;
let pollMs = POLL_MS;

function Harness() {
  const agenda = useAgendaChat({ live: true, pollMs });
  open = agenda.chat.openConversation;
  const entityHref = (entity: AgentChatEntityRef) => agentEntityHref("user-1", entity);
  return <AgentChatPanel {...agenda} onClose={onClose} entityHref={entityHref} runsHref="/user-1/execucoes" />;
}

beforeEach(() => {
  session.user = { userId: "user-1" };
  onClose.mockReset();
  pollMs = POLL_MS;
});

const TURNS = [
  turn({ id: "t1", runId: "run-1", text: "Monte meus treinos da semana", message: "Criei os três treinos." }),
  turn({ id: "t2", runId: "run-2", text: "Passe o de quinta para sexta", createdAt: "2026-11-28T08:03:00-03:00", message: "Pronto: foi para sexta." }),
];

test("a conversa carregada mostra as mensagens, sem hora, e as respostas com quem respondeu, em ordem, e o Assistente no topo", async () => {
  seed({ turns: TURNS });
  render(<Harness />);

  await act(async () => { await open(CHAT); });

  const log = screen.getByRole("log");
  const items = within(log).getAllByRole("listitem").map((item) => item.textContent);
  // Sem agente gravado, quem respondeu aparece como a Conversa.
  expect(items).toEqual([
    "Monte meus treinos da semana", "ConversadiarioCriei os três treinos.",
    "Passe o de quinta para sexta", "ConversadiarioPronto: foi para sexta.",
  ]);
  expect(screen.getByRole("heading", { name: "Assistente" })).toBeInTheDocument();
});

// O pedido de aprovação (ADR 0095): o cartão fica no turno em que foi feito, e é ali que se decide.
test("cada pedido de aprovação aparece no turno dele, e a pessoa aprova ali", async () => {
  seed({ turns: [TURNS[0] as RequestTurnDto, turn({ id: "t2", runId: "run-2", status: "waiting", text: "Faça o merge", message: "Preciso do seu sim para continuar." })] });
  const writes = api.store.table(EXTERNAL_WRITES);
  writes.set("w2", externalWriteFixture({ id: "w2", runId: "run-2", threadId: CHAT, action: "Fazer o merge em ana/app" }));
  writes.set("w1", externalWriteFixture({ id: "w1", runId: "run-1", threadId: CHAT, action: "Criar uma issue em ana/app", status: "done" }));
  render(<Harness />);

  await act(async () => { await open(CHAT); });

  const log = screen.getByRole("log");
  await within(log).findByRole("article", { name: "Fazer o merge em ana/app" });
  // O `filter` tira o item das marcas de revisao, que so tem icones.
  const order = [...log.querySelectorAll("li")].map((item) => item.querySelector("article")?.getAttribute("aria-label") ?? item.textContent).filter(Boolean);
  expect(order).toEqual([
    "Monte meus treinos da semana", "ConversadiarioCriei os três treinos.", "Criar uma issue em ana/app",
    "Faça o merge", "ConversadiarioPreciso do seu sim para continuar.", "Fazer o merge em ana/app",
  ]);
  fireEvent.click(within(log).getByRole("button", { name: "Aprovar" }));
  expect(await within(log).findByText("Aprovado. Executando…")).toBeInTheDocument();
});

// Decididos os pedidos, o worker abre um turno que continua a conversa (#573): o texto dele é do produto, não da pessoa.
const ASKING = turn({ id: "t1", runId: "run-1", route: "model", text: "Faça o merge", message: "Preciso do seu sim para continuar." });
const CONTINUATION = turn({
  id: continuationTurnId("run-1"), runId: "run-2", route: "model", continuation: true,
  text: "Continuação automática depois da decisão nos pedidos de aprovação.", message: "Merge feito.",
});
const spoken = () => [...screen.getByRole("log").querySelectorAll<HTMLElement>("li[data-role]")].map((item) => item.textContent);

test("a conversa relida mostra a resposta do turno que continuou, sem o texto dele como fala da pessoa", async () => {
  seed({ turns: [ASKING, CONTINUATION] });
  render(<Harness />);

  await act(async () => { await open(CHAT); });

  expect(spoken()).toEqual(["Faça o merge", "Preciso do seu sim para continuar.", "Merge feito."]);
});

test("depois da decisão, a resposta que continua a conversa chega sem a pessoa escrever nada", async () => {
  pollMs = 20;
  seed({ turns: [ASKING] });
  const writes = api.store.table<ExternalWriteRequestDto>(EXTERNAL_WRITES);
  const pending = externalWriteFixture({ id: "w1", runId: "run-1", threadId: CHAT, action: "Fazer o merge em ana/app" });
  writes.set("w1", pending);
  render(<Harness />);
  await act(async () => { await open(CHAT); });

  fireEvent.click(await screen.findByRole("button", { name: "Recusar" }));
  await screen.findByText("Recusado. Nada foi enviado.");
  // O worker abre o turno um pouco depois da decisão.
  const requests = api.store.table<RequestDto>("requests");
  requests.set(CHAT, { ...(requests.get(CHAT) as RequestDto), turns: [ASKING, CONTINUATION], turnId: CONTINUATION.id, text: CONTINUATION.text, message: CONTINUATION.message });

  expect(await within(screen.getByRole("log")).findByText("Merge feito.")).toBeInTheDocument();
  expect(spoken()).toEqual(["Faça o merge", "Preciso do seu sim para continuar.", "Merge feito."]);
  expect(screen.queryByText(/Continuação automática/)).toBeNull();
});

// A escrita aprovada sai depois que o turno que a pediu já acabou: o rastro dele só muda no servidor.
test("aprovado o pedido, o Processo do turno que pediu mostra o desfecho sem reabrir a conversa", async () => {
  pollMs = 20;
  const merge = { toolCallId: "c1", service: "github", tool: "merge_pull_request", operation: "pull_request.merge", destination: { target: "ana/app", number: 7 } } as const;
  const traced = (write: Parameters<typeof externalWriteTraceEntry>[2]) => turn({
    ...ASKING,
    trace: { route: "model", status: "done", fields: [], entries: [externalWriteTraceEntry("c1", "2026-11-28T07:42:00-03:00", write)] },
  });
  const held = traced({ ...merge, outcome: "held" });
  seed({ turns: [held] });
  const writes = api.store.table<ExternalWriteRequestDto>(EXTERNAL_WRITES);
  const pending = externalWriteFixture({ id: "w1", runId: "run-1", threadId: CHAT, action: "Fazer o merge em ana/app" });
  writes.set("w1", pending);
  render(<Harness />);
  await act(async () => { await open(CHAT); });

  fireEvent.click(await screen.findByRole("button", { name: "Aprovar" }));
  await screen.findByText("Aprovado. Executando…");
  writes.set("w1", { ...pending, status: "done" });
  const requests = api.store.table<RequestDto>("requests");
  const done = traced({ ...merge, outcome: "done", authorizedBy: "approval" });
  requests.set(CHAT, { ...(requests.get(CHAT) as RequestDto), turns: [done, CONTINUATION], turnId: CONTINUATION.id, text: CONTINUATION.text, message: CONTINUATION.message });
  expect(await within(screen.getByRole("log")).findByText("Merge feito.", {}, { timeout: 4000 })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: /^Processo/ }));
  expect(await screen.findByText("Feita · Saiu com a sua aprovação")).toBeInTheDocument();
  expect(screen.queryByText("Retida, não foi enviada")).toBeNull();
});

test("na rota por passos, o turno que ainda está na fila é acompanhado até a resposta, que entra uma vez só", async () => {
  pollMs = 20;
  const asking = turn({ id: "t1", runId: "run-1", text: "Faça o merge", message: "Preciso do seu sim para continuar." });
  const queued = turn({ id: CONTINUATION.id, runId: "run-2", continuation: true, text: CONTINUATION.text, status: "queued", finishedAt: undefined });
  seed({ turns: [asking] });
  api.store.table<ExternalWriteRequestDto>(EXTERNAL_WRITES).set("w1", externalWriteFixture({ id: "w1", runId: "run-1", threadId: CHAT, action: "Fazer o merge em ana/app" }));
  render(<Harness />);
  await act(async () => { await open(CHAT); });
  const requests = api.store.table<RequestDto>("requests");
  const becomes = (next: RequestTurnDto) =>
    requests.set(CHAT, { ...(requests.get(CHAT) as RequestDto), turns: [asking, next], turnId: next.id, status: next.status, text: next.text, message: next.message });

  fireEvent.click(await screen.findByRole("button", { name: "Recusar" }));
  await screen.findByText("Recusado. Nada foi enviado.");
  becomes(queued);
  expect(await screen.findByRole("button", { name: /Cancelar|Parar/ })).toBeInTheDocument();
  becomes({ ...queued, status: "completed", message: "Merge feito." });

  const log = screen.getByRole("log");
  expect(await within(log).findByText("Merge feito.")).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole("button", { name: /Cancelar|Parar/ })).toBeNull());
  expect(within(log).getAllByText("Merge feito.")).toHaveLength(1);
  expect(log.querySelectorAll("li[data-role='user']")).toHaveLength(1);
  expect(screen.queryByText(/Continuação automática/)).toBeNull();
});

test("a continuação que entra na fila não toma o lugar da resposta do turno que a pessoa mandou antes", async () => {
  pollMs = 20;
  seed({ turns: [ASKING] }, { model: "on", modelOptions: modelOptionsFixture() });
  render(<Harness />);
  api.store.table<string>("conversationModes").set(CHAT, "model");
  await act(async () => { await open(CHAT); });
  const requests = api.store.table<RequestDto>("requests");

  const field = screen.getByRole("textbox", { name: "Mensagem para a IA" });
  fireEvent.change(field, { target: { value: "E os testes?" } });
  fireEvent.submit(field.closest("form") as HTMLFormElement);
  await waitFor(() => expect(requests.get(CHAT)?.text).toBe("E os testes?"));
  // O turno da pessoa termina com a continuação já na fila atrás dele: o topo da conversa descreve a continuação.
  const answered = turn({ id: requests.get(CHAT)?.turnId as string, runId: "run-9", route: "model", text: "E os testes?", message: "Os testes passaram." });
  const queued = { ...CONTINUATION, status: "queued" as const, message: undefined };
  requests.set(CHAT, { ...(requests.get(CHAT) as RequestDto), turns: [ASKING, answered, queued], turnId: queued.id, status: "queued", text: queued.text, message: undefined });

  expect(await within(screen.getByRole("log")).findByText("Os testes passaram.")).toBeInTheDocument();
});

// Aberta pela thread (spec 364, ticket 367): o chat rola ate o turno da execucao pedida, destaca-o uma vez e, com "Responder", foca o campo.
describe("a conversa aberta no turno de uma execucao", () => {
  // O jsdom nao rola: cada `scrollIntoView` registra o elemento que rolou (`this`) e o alinhamento pedido.
  const scrolled = vi.fn();
  const original = Element.prototype.scrollIntoView;
  beforeEach(() => {
    scrolled.mockReset();
    Element.prototype.scrollIntoView = function (this: Element, arg?: boolean | ScrollIntoViewOptions) { scrolled(this, arg); };
  });
  afterEach(() => {
    Element.prototype.scrollIntoView = original;
  });

  const bubble = (text: string) => within(screen.getByRole("log")).getByText(text).closest("li") as HTMLElement;
  const highlighted = () => within(screen.getByRole("log")).queryAllByText(/./).map((node) => node.closest("li")).filter((item) => item?.dataset.highlighted === "true");
  const rolledTo = () => scrolled.mock.calls.map(([element, arg]) => ({ element: element as HTMLElement, arg }));

  test("com a execucao pedida, rola ate o turno dela (o alinhamento no topo) e o destaca", async () => {
    seed({ turns: TURNS });
    render(<Harness />);

    await act(async () => { await open(CHAT, { runId: "run-1" }); });

    const first = bubble("Monte meus treinos da semana");
    expect(first).toHaveAttribute("data-highlighted", "true");
    expect(bubble("Passe o de quinta para sexta")).not.toHaveAttribute("data-highlighted");
    // A ultima rolagem e a do turno, no topo; a do fim da conversa veio antes e nao a desfez.
    expect(rolledTo().at(-1)).toEqual({ element: first, arg: { block: "start" } });
  });

  test("o destaque e o foco valem uma vez: uma mensagem nova depois nao volta ao turno", async () => {
    seed({ turns: TURNS });
    render(<Harness />);
    await act(async () => { await open(CHAT, { runId: "run-1" }); });
    const first = bubble("Monte meus treinos da semana");
    const before = rolledTo().filter((entry) => entry.element === first).length;

    const textbox = screen.getByRole("textbox", { name: "Mensagem para a IA" });
    fireEvent.change(textbox, { target: { value: "e a sexta?" } });
    fireEvent.submit(textbox.closest("form") as HTMLFormElement);
    await waitFor(() => expect(api.calls.some((call) => call.method === "POST" && call.pathname === "/api/requests")).toBe(true));

    expect(rolledTo().filter((entry) => entry.element === first)).toHaveLength(before);
  });

  test("sem execucao pedida, abre no fim: nada destacado e a rolagem e a do fim da conversa", async () => {
    seed({ turns: TURNS });
    render(<Harness />);

    await act(async () => { await open(CHAT); });

    expect(highlighted()).toEqual([]);
    expect(rolledTo().every((entry) => entry.arg !== undefined && (entry.arg as ScrollIntoViewOptions).block === "end")).toBe(true);
    expect(rolledTo().length).toBeGreaterThan(0);
  });

  test("execucao que nao esta entre os turnos carregados: abre no fim, sem destaque nem erro", async () => {
    seed({ turns: TURNS });
    render(<Harness />);

    await act(async () => { await open(CHAT, { runId: "run-que-nao-existe" }); });

    expect(highlighted()).toEqual([]);
    expect(rolledTo().every((entry) => (entry.arg as ScrollIntoViewOptions).block === "end")).toBe(true);
    expect(within(screen.getByRole("log")).queryByText(/Não foi possível/)).not.toBeInTheDocument();
    expect(screen.getByText("Criei os três treinos.")).toBeInTheDocument();
  });

  test("Responder (o foco pedido) poe o foco no campo de mensagem", async () => {
    seed({ turns: TURNS });
    render(<Harness />);

    await act(async () => { await open(CHAT, { runId: "run-2", focus: true }); });

    expect(screen.getByRole("textbox", { name: "Mensagem para a IA" })).toHaveFocus();
    expect(bubble("Passe o de quinta para sexta")).toHaveAttribute("data-highlighted", "true");
  });

  test("sem o foco pedido, o campo nao o recebe", async () => {
    seed({ turns: TURNS });
    render(<Harness />);

    await act(async () => { await open(CHAT, { runId: "run-2" }); });

    expect(screen.getByRole("textbox", { name: "Mensagem para a IA" })).not.toHaveFocus();
  });
});

test("o link Execucoes (no lugar do antigo check) leva a lista de threads e fecha o painel", async () => {
  seed({ turns: TURNS });
  render(<Harness />);
  await act(async () => { await open(CHAT); });

  const link = screen.getByRole("link", { name: "Execuções" });
  expect(link).toHaveAttribute("href", "/user-1/execucoes");
  // O check da tarefa saiu: o ícone é o do robô das Execuções, e "Ver conversa" não existe mais.
  expect(link.querySelector("svg")).not.toBeNull();
  expect(screen.queryByRole("link", { name: "Ver conversa" })).not.toBeInTheDocument();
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

test("o titulo e o nome de quem responde: o assistente, ou o modelo", async () => {
  seed({ turns: TURNS });
  const { unmount } = render(<Harness />);
  await act(async () => { await open(CHAT); });
  expect(screen.getByRole("heading", { name: "Assistente" })).toBeInTheDocument();
  unmount();

  const selection = { provider: "anthropic" as const, model: "claude-sonnet-5-5", effort: "medium" as const };
  const options = modelOptionsFixture();
  seed({ route: "model", model: selection, turns: TURNS.map((item) => ({ ...item, route: "model" as const })) }, { model: "on", modelOptions: options });
  render(<Harness />);
  await act(async () => { await open(CHAT); });
  await waitFor(() => expect(screen.getByRole("heading", { name: "Sonnet 5.5" })).toBeInTheDocument());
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

test("o + limpa a conversa e o link das Execucoes continua no topo", async () => {
  seed({ turns: TURNS });
  render(<Harness />);
  await act(async () => { await open(CHAT); });

  fireEvent.click(screen.getByRole("button", { name: "Nova conversa" }));

  expect(screen.getByRole("link", { name: "Execuções" })).toHaveAttribute("href", "/user-1/execucoes");
  expect(screen.getByRole("heading", { name: "Assistente" })).toBeInTheDocument();
});

test("o link das Execucoes esta la mesmo na conversa nova, antes de a primeira mensagem criar a conversa", async () => {
  seed({ turns: TURNS });
  render(<Harness />);

  expect(screen.getByRole("link", { name: "Execuções" })).toHaveAttribute("href", "/user-1/execucoes");
  const textbox = screen.getByRole("textbox", { name: "Mensagem para a IA" });
  await waitFor(() => expect(textbox).toBeEnabled());
  fireEvent.change(textbox, { target: { value: "criar um treino" } });
  fireEvent.submit(textbox.closest("form") as HTMLFormElement);

  await waitFor(() => expect([...api.store.table<RequestDto>("requests").keys()].some((id) => id !== CHAT)).toBe(true));
  expect(screen.getByRole("link", { name: "Execuções" })).toHaveAttribute("href", "/user-1/execucoes");
});

// O chat local (ADR 0032): a conversa com o Claude Code da maquina de origem, lida aqui e organizada, nunca continuada.
const LOCAL_TURNS = TURNS.map((item) => ({ ...item, route: "local" as const, answeredBy: { provider: "anthropic" as const, model: "claude-opus-5" } }));

async function openLocal(overrides: Partial<RequestDto> = {}) {
  seed({ route: "local", local: { program: "claude" }, skipReview: true, bookmarked: false, situation: "reviewed", turns: LOCAL_TURNS, ...overrides });
  render(<Harness />);
  await act(async () => { await open(CHAT); });
}

test("o chat local abre em leitura: as mensagens e respostas em ordem, a rota no topo e o campo desligado com a explicacao", async () => {
  await openLocal();

  const items = within(screen.getByRole("log")).getAllByRole("listitem").map((item) => item.textContent);
  expect(items).toEqual([
    "Monte meus treinos da semana", "ConversadiarioCriei os três treinos.claude-opus-5 · claude (local)",
    "Passe o de quinta para sexta", "ConversadiarioPronto: foi para sexta.claude-opus-5 · claude (local)",
  ]);
  expect(screen.getByRole("heading", { name: "Claude (local)" })).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Mensagem para a IA" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Enviar mensagem" })).toBeDisabled();
  expect(screen.getByText(/Só o computador de origem continua esta conversa/)).toBeInTheDocument();
  expect(api.calls.some((call) => call.method === "POST")).toBe(false);
});

test("o chat local de outro programa leva o nome dele no topo", async () => {
  await openLocal({ local: { program: "codex" } });

  expect(screen.getByRole("heading", { name: "Codex (local)" })).toBeInTheDocument();
});

// Quem respondeu o turno local, o projeto e o modelo aparecem aberto antes ou depois de o turno terminar.
test("o turno local que termina com o chat aberto diz quem respondeu, o projeto e o modelo, como quando a conversa e reaberta", async () => {
  pollMs = 200;
  const responder = { provider: "openai" as const, model: "gpt-x" };
  const [first, second] = LOCAL_TURNS as [RequestTurnDto, RequestTurnDto];
  await openLocal({
    local: { program: "codex" }, status: "running", situation: undefined,
    turns: [first, { ...second, status: "running", message: undefined, finishedAt: undefined }],
  });
  const requests = api.store.table<RequestDto>("requests");
  requests.set(CHAT, {
    ...(requests.get(CHAT) as RequestDto), status: "completed", message: "Pronto: foi para sexta.",
    turns: [first, { ...second, answeredBy: responder }],
  });

  await waitFor(() => expect(within(screen.getByRole("log")).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    "Monte meus treinos da semana", "ConversadiarioCriei os três treinos.claude-opus-5 · codex (local)",
    "Passe o de quinta para sexta", "ConversadiarioPronto: foi para sexta.gpt-x · codex (local)",
  ]));
});

test("a resposta do modelo do computador diz a Conversa, o projeto e o modelo", async () => {
  const [first] = LOCAL_TURNS as [RequestTurnDto];
  const model = "Bonsai 2 9B";
  await openLocal({ local: { program: "local-model", model }, turns: [{ ...first, answeredBy: { provider: "local-model", model } }] });

  const [, answer] = within(screen.getByRole("log")).getAllByRole("listitem");
  expect(answer).toHaveTextContent("Conversadiario");
  expect(answer).toHaveTextContent("bonsai 2 9b · no seu computador");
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

test("a conversa parada numa pergunta do agente mostra a pergunta, não fica rodando, e a mensagem seguinte responde nela", async () => {
  const question = "Qual dos seus repositórios você quer baixar?";
  seed({
    status: "waiting", message: question,
    turns: [turn({ id: "t1", runId: "run-1", status: "waiting", text: "baixe meu repositório", message: question, finishedAt: undefined })],
  });
  render(<Harness />);
  await act(async () => { await open(CHAT); });

  const log = screen.getByRole("log");
  expect(within(log).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["baixe meu repositório", `Conversadiario${question}`]);
  expect(screen.queryByRole("button", { name: "Cancelar pedido" })).not.toBeInTheDocument();

  const textbox = screen.getByRole("textbox", { name: "Mensagem para a IA" });
  fireEvent.change(textbox, { target: { value: "timeline_project" } });
  fireEvent.submit(textbox.closest("form") as HTMLFormElement);
  await waitFor(() => expect(api.calls.some((call) => call.method === "POST" && call.pathname === "/api/requests")).toBe(true));
  expect(api.calls.find((call) => call.method === "POST" && call.pathname === "/api/requests")?.body).toMatchObject({ text: "timeline_project", sessionId: CHAT });
});
