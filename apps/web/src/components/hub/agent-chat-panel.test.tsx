import { sensitiveDataText, promptInjectionText } from "@repo/contracts";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { RequestDto } from "@repo/contracts";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { AgentChatEntityRef } from "@/lib/agent-chat/use-agent-chat";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { CLAUDE_CODE_PROVIDER, advanceRequest, chatCommandsFixture, modelOptionsFixture, requestFixture, requestsArea, PROVIDERS_FIXTURE } from "@/test/fake-api/requests";
import { projectsArea } from "@/test/fake-api/projects";
import { transcriptionArea } from "@/test/fake-api/transcription";
import { resetPersonCommandsForTests } from "@/lib/agent-chat/person-commands";
import { AgentChatPanel, agentEntityHref, messageWithWindow, requestWithWindow, useAgendaChat } from "./agent-chat-panel";
import { type FreeWindow, hubOpenEvent } from "./hub-open";

const { session, requestAgendaRefresh, net } = vi.hoisted(() => ({
  session: { user: { userId: "user-1", name: "Ana", email: null } as { userId: string } | null, ready: true },
  requestAgendaRefresh: vi.fn(),
  net: { authedFetch: vi.fn() },
}));
vi.mock("@/lib/session/use-session", () => ({ useSessionState: () => session }));
vi.mock("@/components/agenda/agenda-refresh", () => ({ requestAgendaRefresh }));
// A conversa fala com a API falsa de pedidos: é ela que aceita, avança e cancela.
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

let api: FakeApi;

const requests = () => api.store.table<RequestDto>("requests");
const requestPosts = () => api.calls.filter((call) => call.method === "POST" && call.pathname === "/api/requests");

/** Espera a API aceitar o pedido número `count` e o avança para `change` (o que o agente faria). */
async function answer(count: number, change: Partial<RequestDto>) {
  await waitFor(() => expect(requestPosts()).toHaveLength(count));
  const id = [...requests().keys()][count - 1];
  if (!id) throw new Error(`Pedido ${count} não existe na API falsa.`);
  advanceRequest(api, id, change);
}

const finished = { status: "completed" as const, message: "Você tem um treino às 7h." };

function Harness({
  live = true,
  onCommand,
  onClose,
  entityHref,
  freeWindow,
  onClearFreeWindow,
  todayKey,
  listenOnOpen,
}: {
  listenOnOpen?: boolean;
  freeWindow?: FreeWindow;
  onClearFreeWindow?: () => void;
  todayKey?: string;
  live?: boolean;
  onCommand?: (command: string, argument: string) => void;
  onClose?: () => void;
  entityHref?: (entity: AgentChatEntityRef) => string | undefined;
}) {
  const agenda = useAgendaChat({ live, pollMs: 5 });
  return <AgentChatPanel {...agenda} onCommand={onCommand} onClose={onClose} entityHref={entityHref} freeWindow={freeWindow} onClearFreeWindow={onClearFreeWindow} todayKey={todayKey} listenOnOpen={listenOnOpen} />;
}

function ask(text: string) {
  const textbox = screen.getByRole("textbox", { name: "Mensagem para a IA" });
  const form = textbox.closest("form");
  if (!form) throw new Error("O campo de mensagem precisa estar dentro de um formulário.");
  fireEvent.change(textbox, { target: { value: text } });
  fireEvent.submit(form);
}

beforeEach(() => {
  api = createFakeApi({ areas: [requestsArea(), transcriptionArea] });
  net.authedFetch.mockReset();
  net.authedFetch.mockImplementation(api.authedFetch);
  session.user = { userId: "user-1" };
  session.ready = true;
  requestAgendaRefresh.mockReset();
  resetPersonCommandsForTests();
});

test("sends the message as a request for the session user, from the agenda", async () => {
  render(<Harness />);
  ask("o que tenho hoje?");

  await waitFor(() => expect(requestPosts()).toHaveLength(1));
  expect(requestPosts()[0]?.body).toEqual({
    userId: "user-1",
    text: "o que tenho hoje?",
    context: { screen: "agenda" },
    clientMessageId: expect.any(String),
  });
  const log = screen.getByRole("log");
  expect(within(log).getByText("o que tenho hoje?")).toBeInTheDocument();
  await answer(1, finished);
  await waitFor(() => expect(within(log).getByText("Você tem um treino às 7h.")).toBeInTheDocument());
  expect(requestAgendaRefresh).not.toHaveBeenCalled();
});

test("in the conversation the status line sits right below the last message, not above the field", async () => {
  render(<Harness />);
  // No início não há mensagem: a linha fica em cima do campo.
  expect(screen.getByRole("status")).toHaveTextContent("Esperando o seu pedido");
  ask("o que tenho hoje?");
  await answer(1, finished);

  const log = screen.getByRole("log");
  // Depois da resposta a linha fica vazia: nem a frase do início, nem o robô.
  await waitFor(() => expect(screen.getByRole("status")).toBeEmptyDOMElement());
  const status = screen.getByRole("status");
  expect(log.nextElementSibling).toBe(status);
  expect(status.parentElement).toBe(log.parentElement);
});

test("the header has the new conversation button and the name of who answers, centered; the close button closes the chat", async () => {
  const onClose = vi.fn();
  render(<Harness onClose={onClose} />);
  expect(screen.getByRole("heading", { level: 2, name: "Assistente" })).toBeInTheDocument();
  // Sem conversa, não há o que recomeçar.
  expect(screen.getByRole("button", { name: "Nova conversa" })).toBeDisabled();
  ask("o que tenho hoje?");
  await answer(1, finished);

  // Nem "Conversa" nem "Nova conversa" escritos: o topo é o "+" e o título.
  expect(screen.queryByText("Conversa", { selector: "h2" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Fechar o chat" }));
  expect(onClose).toHaveBeenCalledTimes(1);

  await waitFor(() => expect(screen.getByRole("button", { name: "Nova conversa" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Nova conversa" }));
  expect(screen.getByRole("heading", { name: "O que vamos fazer?" })).toBeInTheDocument();
});

test("the process view sits beside the conversation: it lists what the AI did for each request", async () => {
  render(<Harness onCommand={vi.fn()} />);
  expect(screen.queryByRole("group", { name: "Vista do chat" })).not.toBeInTheDocument();

  ask("o que tenho hoje?");
  await answer(1, {
    ...finished,
    trace: {
      route: "steps", status: "done", startedAt: "2026-11-11T12:00:00.000Z", durationMs: 1500, fields: [],
      entries: [
        { id: "p1-request", kind: "request", label: "Pedido", summary: "o que tenho hoje?", status: "done" },
        { id: "s1", kind: "agent", label: "Consultando a agenda", source: "query", status: "done", durationMs: 900 },
      ],
    },
  });
  await screen.findByText("Você tem um treino às 7h.");

  const views = within(screen.getByRole("group", { name: "Vista do chat" }));
  expect(views.getByRole("button", { name: "Conversa" })).toHaveAttribute("aria-pressed", "true");
  const process = views.getByRole("button", { name: /Processo/ });
  expect(process).toHaveTextContent("2");
  expect(process).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByRole("log").closest("[data-pane]")).toHaveAttribute("data-pane", "chat");

  fireEvent.click(process);

  expect(process).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("log").closest("[data-pane]")).toHaveAttribute("data-pane", "process");
  const trace = within(screen.getByRole("region", { name: "Processo da IA" }));
  expect(trace.getByRole("article", { name: "Pedido: o que tenho hoje?" })).toBeInTheDocument();
  expect(trace.getByRole("button", { name: /Consultando a agenda/ })).toHaveTextContent("900 ms");

  // Os comandos da barra "/" moram na conversa: ao digitar um, e ela que aparece.
  fireEvent.change(screen.getByRole("textbox", { name: "Mensagem para a IA" }), { target: { value: "/" } });
  expect(screen.getByRole("list", { name: "Comandos" }).closest("[data-pane]")).toHaveAttribute("data-pane", "chat");
  expect(screen.queryByRole("region", { name: "Processo da IA" })).not.toBeInTheDocument();
});

test("the home offers notifications and settings next to create and search", () => {
  const onCommand = vi.fn();
  render(<Harness onCommand={onCommand} />);

  const actions = screen.getByRole("group", { name: "Criar, pesquisar e ajustar" });
  fireEvent.click(within(actions).getByRole("button", { name: "Notificações" }));
  fireEvent.click(within(actions).getByRole("button", { name: "Configurações" }));

  expect(onCommand).toHaveBeenNthCalledWith(1, "notifications", "");
  expect(onCommand).toHaveBeenNthCalledWith(2, "settings", "");
});

test("the conversation offers no command shortcuts: the field is the only way in", () => {
  render(<Harness onCommand={vi.fn()} />);
  ask("oi");

  expect(screen.queryByRole("group", { name: "Comandos rápidos" })).not.toBeInTheDocument();
  expect(screen.getByRole("form", { name: "Pedido ao agente" })).toBeInTheDocument();
  // Enquanto a IA responde, o enviar fica desligado e diz por quê.
  expect(screen.getByRole("button", { name: "Aguardando a resposta" })).toBeDisabled();
});

test("a free window from the agenda is attached to the field and travels with the request", () => {
  const onClearFreeWindow = vi.fn();
  const freeWindow = { dayKey: "2026-09-14", startMs: Date.parse("2026-09-14T10:30:00-03:00"), endMs: Date.parse("2026-09-14T12:30:00-03:00"), minutes: 120, endsAtMidnight: false };
  expect(requestWithWindow(freeWindow, " caminhar ")).toBe("Sobre a janela livre de seg, 14 de set, das 10:30 às 12:30 (2 h): caminhar");
  // Um comando continua abrindo a mensagem: é no começo dela que o servidor o procura.
  expect(messageWithWindow(freeWindow, "/tdd escreva um teste")).toBe("/tdd Sobre a janela livre de seg, 14 de set, das 10:30 às 12:30 (2 h): escreva um teste");
  expect(messageWithWindow(freeWindow, "/compact")).toBe("/compact");
  // Também o que a lista não mostra (a skill desligada em todos): o servidor é que diz por quê. Um caminho é só texto.
  expect(messageWithWindow(freeWindow, "/desligada oi")).toBe("/desligada Sobre a janela livre de seg, 14 de set, das 10:30 às 12:30 (2 h): oi");
  expect(messageWithWindow(freeWindow, "/etc/hosts está errado")).toBe("Sobre a janela livre de seg, 14 de set, das 10:30 às 12:30 (2 h): /etc/hosts está errado");

  render(<Harness onCommand={vi.fn()} freeWindow={freeWindow} onClearFreeWindow={onClearFreeWindow} todayKey="2026-09-14" />);
  expect(screen.getByRole("heading", { name: "O que vamos fazer das 10:30 às 12:30?" })).toBeInTheDocument();
  expect(screen.getByText("Janela livre · hoje")).toBeInTheDocument();
  // Com a janela, os atalhos de criar saem: a pergunta já é o convite.
  expect(screen.queryByRole("group", { name: "Criar, pesquisar e ajustar" })).not.toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Mensagem para a IA" })).toHaveAttribute("placeholder", "Diga o que quer fazer nesse tempo");

  fireEvent.click(screen.getByRole("button", { name: "Tirar a janela livre do pedido" }));
  expect(onClearFreeWindow).toHaveBeenCalled();
});

test("a record's page lives under the user; a deleted record has none", () => {
  expect(agentEntityHref("u1", { kind: "task", id: "01T", change: "created" })).toBe("/u1/tarefas/01T");
  expect(agentEntityHref("u1", { kind: "note", id: "01N", change: "updated" })).toBe("/u1/notas/01N");
  expect(agentEntityHref("u1", { kind: "task", id: "01E", change: "deleted" })).toBeUndefined();
});

test("a message that could not reach the API can be retried, with the same id: no second request", async () => {
  api.failNext("POST", "/api/requests", 500);
  render(<Harness />);
  ask("crie a tarefa");

  await waitFor(() => expect(screen.getByText(/Não consegui conectar ao assistente/)).toBeInTheDocument());
  fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));

  await waitFor(() => expect(requestPosts()).toHaveLength(2));
  const firstClientId = (requestPosts()[0]?.body as { clientMessageId: string } | undefined)?.clientMessageId;
  expect(requestPosts()[1]?.body).toMatchObject({ text: "crie a tarefa", clientMessageId: firstClientId });
  expect(screen.queryByText(/Não consegui conectar ao assistente/)).not.toBeInTheDocument();
  expect(within(screen.getByRole("log")).getAllByText("crie a tarefa")).toHaveLength(1);
});

test("without a session the chat asks to sign in and sends nothing", () => {
  session.user = null;
  render(<Harness />);

  expect(screen.getByText("Entre na sua conta para conversar com a IA.")).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Mensagem para a IA" })).toBeDisabled();
  expect(requestPosts()).toHaveLength(0);
});

test("the mockup never connects", () => {
  render(<Harness live={false} />);

  expect(screen.getByRole("textbox", { name: "Mensagem para a IA" })).toBeDisabled();
  expect(requestPosts()).toHaveLength(0);
});

test("the start is only the question and the field, with no suggestions or conversation list", () => {
  render(<Harness />);

  expect(screen.getByRole("heading", { name: "O que vamos fazer?" })).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Mensagem para a IA" })).toHaveAttribute(
    "placeholder",
    "Diga ou escreva o que precisa",
  );
  expect(screen.queryByRole("button", { name: "O que tenho na agenda hoje?" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Todas as conversas" })).not.toBeInTheDocument();
});

test("typing a slash lists the commands and Enter runs the highlighted one, nothing goes to the AI", () => {
  const onCommand = vi.fn();
  render(<Harness onCommand={onCommand} />);
  const textbox = screen.getByRole("textbox", { name: "Mensagem para a IA" });

  fireEvent.change(textbox, { target: { value: "/" } });
  const commands = screen.getByRole("list", { name: "Comandos" });
  expect(within(commands).getAllByRole("button").slice(0, 5).map((button) => button.textContent)).toEqual([
    "Criar tarefaTipo, status, início e término/tarefa",
    "Criar notaA primeira linha vira o título/nota",
    "PesquisarTarefas e artefatos/buscar",
    "NotificaçõesAvisos recentes e próximos/notificacoes",
    "ConfiguraçõesTema e conta/configuracoes",
  ]);

  fireEvent.keyDown(textbox, { key: "ArrowDown" });
  expect(within(commands).getByRole("button", { name: /Criar nota/ })).toHaveAttribute("aria-current", "true");

  fireEvent.change(textbox, { target: { value: "/tarefa comprar pão" } });
  fireEvent.submit(textbox.closest("form") as HTMLFormElement);

  expect(onCommand).toHaveBeenCalledWith("task", "comprar pão");
  expect(requestPosts()).toHaveLength(0);
  expect(textbox).toHaveValue("");
});

/** O painel com projetos na conta e o campo já à mão. */
function renderWithCommands(onCommand = vi.fn()) {
  api = createFakeApi({ areas: [requestsArea(), projectsArea, transcriptionArea] });
  net.authedFetch.mockImplementation(api.authedFetch);
  render(<Harness onCommand={onCommand} />);
  const textbox = screen.getByRole("textbox", { name: "Mensagem para a IA" });
  const type = (value: string) => fireEvent.change(textbox, { target: { value } });
  const rows = () => within(screen.getByRole("list", { name: "Comandos" })).getAllByRole("button").map((button) => button.textContent);
  return { textbox, type, rows, onCommand, press: (key: string) => fireEvent.keyDown(textbox, { key }) };
}

test("the skills and MCP servers of the person's agents are listed with who has them, and the owner stays by the field while the request is written", async () => {
  const { textbox, type, press } = renderWithCommands();

  type("/");
  const skill = await screen.findByRole("button", { name: /\/tdd/ });
  expect(within(skill).getByRole("img", { name: "Vai para Programador" })).toBeInTheDocument();
  expect(within(screen.getByRole("button", { name: /\/research/ })).getByRole("img", { name: "Vai para um destes: Programador ou Pesquisador" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /\/context7/ })).toHaveTextContent("Context7 · Documentação de bibliotecas.");
  for (const group of ["App", "Conversa", "Skills", "MCPs"]) expect(within(screen.getByRole("list", { name: "Comandos" })).getByText(group)).toBeInTheDocument();

  type("/td");
  press("Enter");
  expect(textbox).toHaveValue("/tdd ");
  expect(screen.queryByRole("list", { name: "Comandos" })).not.toBeInTheDocument();
  type("/tdd escreva um teste");
  expect(screen.getByText("Vai para Programador")).toBeInTheDocument();

  press("Enter");
  await waitFor(() => expect(requestPosts()[0]?.body).toMatchObject({ text: "/tdd escreva um teste" }));
  expect(screen.queryByText("Vai para Programador")).not.toBeInTheDocument();
});

test("Tab completes a command of the app too", () => {
  const { textbox, type, press, onCommand } = renderWithCommands();
  type("/prov");
  press("Tab");
  expect(textbox).toHaveValue("/providers");
  expect(onCommand).not.toHaveBeenCalled();
  press("Enter");
  expect(onCommand).toHaveBeenCalledWith("providers", "");
});

test("/app_theme lists the themes and Enter applies the marked one", () => {
  const { textbox, type, press, rows, onCommand } = renderWithCommands();
  type("/app_theme");
  press("Enter");
  expect(textbox).toHaveValue("/app_theme ");
  expect(rows()).toEqual(["Claro", "Escuro", "Preto"]);
  press("ArrowDown");
  press("Enter");
  expect(onCommand).toHaveBeenCalledWith("theme", "dark");
  expect(textbox).toHaveValue("");
  expect(requestPosts()).toHaveLength(0);
});

test("/projects lists the person's projects; a name that does not exist never becomes a message", async () => {
  const { type, press, rows, onCommand } = renderWithCommands();
  type("/projects ");
  expect(screen.getByText("Carregando os projetos…")).toBeInTheDocument();
  await waitFor(() => expect(rows()).toEqual(["diario"]));

  type("/projects nenhum");
  expect(screen.getByText("Nenhum projeto com esse nome.")).toBeInTheDocument();
  press("Enter");
  expect(requestPosts()).toHaveLength(0);

  type("/projects dia");
  press("Enter");
  expect(onCommand).toHaveBeenCalledWith("projects", "project-personal");
});

test("/new starts another conversation with the text already in the field", async () => {
  const { textbox, type, press } = renderWithCommands();
  ask("o que tenho hoje?");
  await answer(1, finished);
  await waitFor(() => expect(screen.getByText("Você tem um treino às 7h.")).toBeInTheDocument());

  type("/new plano da semana");
  press("Enter");
  expect(screen.getByRole("heading", { name: "O que vamos fazer?" })).toBeInTheDocument();
  expect(textbox).toHaveValue("plano da semana");
});

test("an unknown slash command is just a message", async () => {
  const onCommand = vi.fn();
  render(<Harness onCommand={onCommand} />);

  ask("/xyz o que é isso?");

  expect(screen.queryByRole("list", { name: "Comandos" })).not.toBeInTheDocument();
  expect(onCommand).not.toHaveBeenCalled();
  await waitFor(() => expect(requestPosts()[0]?.body).toMatchObject({ text: "/xyz o que é isso?" }));
});

test("with the Claude subscription chosen the slash list adds Claude Code commands: Enter or Tab completes, the whole name sends", async () => {
  const modelOptions = modelOptionsFixture({
    providers: [...PROVIDERS_FIXTURE, CLAUDE_CODE_PROVIDER],
    default: { provider: "claude_code", model: "default", effort: "medium" },
  });
  api = createFakeApi({ areas: [requestsArea({ model: "on", modelOptions }), transcriptionArea] });
  net.authedFetch.mockImplementation(api.authedFetch);
  render(<Harness onCommand={vi.fn()} />);
  const textbox = screen.getByRole("textbox", { name: "Mensagem para a IA" });

  fireEvent.change(textbox, { target: { value: "/" } });
  const commands = screen.getByRole("list", { name: "Comandos" });
  // Os do app primeiro, depois os do Claude Code (quando a lista chega da API).
  await waitFor(() => expect(within(commands).getByRole("button", { name: /\/context/ })).toHaveTextContent("/contextVisualize current context usage"));
  // As skills são dos agentes: com o Claude Code quem responde é ele, com os comandos dele.
  expect(within(commands).queryByRole("button", { name: /\/tdd/ })).not.toBeInTheDocument();

  fireEvent.change(textbox, { target: { value: "/compa" } });
  fireEvent.keyDown(textbox, { key: "Tab" });
  expect(textbox).toHaveValue("/compact ");

  fireEvent.change(textbox, { target: { value: "/cont" } });
  fireEvent.keyDown(textbox, { key: "Enter" });
  expect(textbox).toHaveValue("/context ");
  expect(screen.queryByRole("list", { name: "Comandos" })).not.toBeInTheDocument();

  fireEvent.keyDown(textbox, { key: "Enter" });
  const modelPosts = () => api.calls.filter((call) => call.method === "POST" && call.pathname === "/api/requests/model");
  await waitFor(() => expect(modelPosts()[0]?.body).toMatchObject({ text: "/context", model: { provider: "claude_code", model: "default" } }));
  expect(requestPosts()).toHaveLength(0);
});

test("while a request runs the send button becomes the one that cancels it in the API", async () => {
  render(<Harness />);
  ask("crie uma nota");
  await waitFor(() => expect(requestPosts()).toHaveLength(1));

  fireEvent.click(await screen.findByRole("button", { name: "Cancelar pedido" }));
  // A conversa não mostra a caixa de processo: o andamento vai na linha de status do campo.
  expect(screen.queryByText("Realizando processos:")).not.toBeInTheDocument();

  await waitFor(() => expect(screen.getByText("Pedido cancelado.")).toBeInTheDocument());
  expect([...requests().values()][0]).toMatchObject({ status: "cancelled" });
  expect(screen.queryByRole("button", { name: "Cancelar pedido" })).not.toBeInTheDocument();
});

/** A API falsa com o modo modelo ligado ou desligado (nenhum provedor com chave). */
function serveModel(model: "on" | "off") {
  api = createFakeApi({ areas: [requestsArea({ model })] });
  net.authedFetch.mockImplementation(api.authedFetch);
}
const modelPosts = () => api.calls.filter((call) => call.method === "POST" && call.pathname === "/api/requests/model");

test("no modo modelo, /modelo manda a mensagem a ele: a linha de status diz o passo, a conversa só mostra a resposta e os passos vão para Processo", async () => {
  serveModel("on");
  render(<Harness />);
  ask("/modelo que horas são?");

  await waitFor(() => expect(modelPosts()).toHaveLength(1));
  expect(modelPosts()[0]?.body).toMatchObject({ userId: "user-1", text: "que horas são?", clientMessageId: expect.any(String), model: { provider: "anthropic" } });
  const id = [...requests().keys()][0] as string;
  advanceRequest(api, id, {
    status: "running",
    trace: {
      route: "model", status: "running", fields: [],
      entries: [{ id: "c1", kind: "tool", label: "Executou um comando", summary: "date", status: "running" }],
    },
  });
  // Os passos não entram na conversa: enquanto o modelo trabalha, o passo atual vai na linha de status do campo.
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Executou um comando…"));
  const log = screen.getByRole("log");
  expect(within(log).queryByText("Executou um comando")).not.toBeInTheDocument();
  expect(within(log).getAllByRole("listitem")).toHaveLength(1);

  advanceRequest(api, id, { status: "completed", message: "São 18h." });
  await waitFor(() => expect(within(log).getByText("São 18h.")).toBeInTheDocument());
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
  // O topo diz quem responde: o agente do modo.
  expect(screen.getByText("Modelo", { selector: "h2" })).toBeInTheDocument();
  // A fala é só o texto: sem o robô e o nome sobre ela, sem copiar e sem o atalho dos passos.
  expect(within(log).queryByText("Modelo")).not.toBeInTheDocument();
  // Os únicos botões da conversa são os ícones de situação embaixo da resposta.
  expect(within(log).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(["Revisada", "Guardar"]);

  fireEvent.click(screen.getByRole("button", { name: /Processo/ }));
  const trace = within(screen.getByRole("region", { name: "Processo da IA" }));
  expect(trace.getByRole("button", { name: /Executou um comando/ })).toBeInTheDocument();
});

test("com o modo modelo desligado, /modelo avisa e o chat segue no assistente da agenda", async () => {
  serveModel("off");
  render(<Harness />);
  ask("/modelo oi");

  await waitFor(() => expect(screen.getByText(/Nenhum provedor de modelos está ligado/)).toBeInTheDocument());
  expect(modelPosts()).toHaveLength(0);
  expect(requestPosts()).toHaveLength(0);
  // O topo do chat volta a dizer "Assistente".
  expect(screen.getByText("Assistente", { selector: "h2" })).toBeInTheDocument();
});

test.each([
  ["model_key_missing", "Falta a chave do provedor OpenRouter. Salve a chave em Configurações → Provedores."],
  ["model_key_refused", "O provedor OpenRouter recusou a sua chave. Salve outra em Configurações → Provedores."],
  ["model_no_credit", "A sua chave do provedor OpenRouter está sem crédito ou chegou ao limite de gasto. Aumente o limite no site do provedor ou escolha outro modelo."],
  ["model_no_room", "O pedido ocupou 33.131 dos 32.768 tokens de contexto do modelo Muse, e não sobrou espaço para a resposta."],
  ["model_retired", "O modelo antigo (OpenRouter) não está mais disponível. Escolha outro em Configurações → Agentes."],
] as const)("o erro %s do modelo tem texto proprio e o atalho para Configuracoes", async (code, message) => {
  render(<Harness />);
  ask("oi");
  await answer(1, { status: "failed", errorCode: code, message });

  const log = screen.getByRole("log");
  await waitFor(() => expect(within(log).getByText(message)).toBeInTheDocument());
  expect(within(log).getByRole("link", { name: "Abrir Configurações" })).toHaveAttribute("href", code === "model_retired" ? "/user-1/agentes" : "/user-1/provedores");
  expect(within(log).queryByText(new RegExp(code))).toBeNull();
});

/** O microfone do navegador, de mentira: guarda as sessões abertas e deixa o teste dizer o que foi ouvido. */
class FakeSpeechRecognition {
  static instances: FakeSpeechRecognition[] = [];
  aborted = false;
  onresult: ((event: SpeechRecognitionEvent) => void) | null = null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null = null;
  onend: (() => void) | null = null;
  constructor() { FakeSpeechRecognition.instances.push(this); }
  start(): void {}
  // Como o Chrome: ao parar, fecha a frase que estava saindo e so depois avisa o fim.
  stop(): void {
    if (this.lastHeard) this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: this.lastHeard }], { isFinal: true })] } as unknown as SpeechRecognitionEvent);
    this.onend?.();
  }
  abort(): void { this.aborted = true; }
  lastHeard = "";
  hear(transcript: string): void {
    this.lastHeard = transcript;
    this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript }], { isFinal: false })] } as unknown as SpeechRecognitionEvent);
  }
}

function withMicrophone() {
  FakeSpeechRecognition.instances = [];
  vi.stubGlobal("SpeechRecognition", FakeSpeechRecognition);
}

afterEach(() => vi.unstubAllGlobals());

test("opened by the person, the chat is already listening", () => {
  withMicrophone();
  render(<Harness listenOnOpen />);

  expect(FakeSpeechRecognition.instances).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Parar de transcrever" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("status")).toHaveTextContent("Ouvindo…");
});

test("otherwise the microphone waits for the wave button", () => {
  withMicrophone();
  render(<Harness />);

  expect(FakeSpeechRecognition.instances).toHaveLength(0);
  expect(screen.getByRole("button", { name: "Transcrever o que eu disser" })).toHaveAttribute("aria-pressed", "false");
});

test("the first typed letter turns the microphone off and keeps what was on the field", () => {
  withMicrophone();
  render(<Harness listenOnOpen />);
  const textbox = screen.getByRole("textbox", { name: "Mensagem para a IA" });
  act(() => FakeSpeechRecognition.instances[0].hear("comprar pão"));
  expect(textbox).toHaveValue("comprar pão");

  fireEvent.change(textbox, { target: { value: "comprar pão e" } });

  expect(FakeSpeechRecognition.instances[0].aborted).toBe(true);
  expect(screen.getByRole("button", { name: "Transcrever o que eu disser" })).toHaveAttribute("aria-pressed", "false");
  expect(textbox).toHaveValue("comprar pão e");
});

test("what was said can be sent as it is, and sending closes the microphone", async () => {
  withMicrophone();
  render(<Harness listenOnOpen />);
  const textbox = screen.getByRole("textbox", { name: "Mensagem para a IA" });
  act(() => FakeSpeechRecognition.instances[0].hear("o que tenho hoje?"));

  fireEvent.submit(textbox.closest("form") as HTMLFormElement);

  expect(FakeSpeechRecognition.instances[0].aborted).toBe(true);
  expect(textbox).toHaveValue("");
  await waitFor(() => expect(requestPosts()[0]?.body).toMatchObject({ userId: "user-1", text: "o que tenho hoje?", context: { screen: "agenda" } }));
});

test("a microphone that opened by itself does not complain about silence", () => {
  withMicrophone();
  render(<Harness listenOnOpen />);

  act(() => FakeSpeechRecognition.instances[0].onerror?.({ error: "no-speech" } as SpeechRecognitionErrorEvent));

  expect(screen.queryByText("Não ouvi nada. Tente de novo.")).not.toBeInTheDocument();
});

test("when the voice stops, what was said goes to the AI by itself", async () => {
  vi.useFakeTimers();
  try {
    withMicrophone();
    render(<Harness listenOnOpen />);
    act(() => FakeSpeechRecognition.instances[0].hear("o que tenho hoje?"));
    expect(requestPosts()).toHaveLength(0);

    act(() => { vi.advanceTimersByTime(2000); });
  } finally {
    vi.useRealTimers();
  }

  await waitFor(() => expect(requestPosts()[0]?.body).toMatchObject({ userId: "user-1", text: "o que tenho hoje?", context: { screen: "agenda" } }));
  expect(screen.getByRole("textbox", { name: "Mensagem para a IA" })).toHaveValue("");
});

test("typing before the voice stops cancels the automatic send", () => {
  vi.useFakeTimers();
  try {
    withMicrophone();
    render(<Harness listenOnOpen />);
    const textbox = screen.getByRole("textbox", { name: "Mensagem para a IA" });
    act(() => FakeSpeechRecognition.instances[0].hear("comprar pão"));

    fireEvent.change(textbox, { target: { value: "comprar pão e leite" } });
    act(() => { vi.advanceTimersByTime(5000); });

    expect(requestPosts()).toHaveLength(0);
    expect(textbox).toHaveValue("comprar pão e leite");
  } finally {
    vi.useRealTimers();
  }
});

/** Fala e espera a API receber o pedido número `count` e a resposta dele aparecer (o campo volta a aguardar). */
async function speakAndWaitForReply(text: string, count: number) {
  vi.useFakeTimers();
  try {
    act(() => FakeSpeechRecognition.instances.at(-1)?.hear(text));
    act(() => { vi.advanceTimersByTime(2000); });
  } finally {
    vi.useRealTimers();
  }
  await answer(count, finished);
  await waitFor(() => expect(screen.getByRole("status")).not.toHaveTextContent("…"));
}

test("after the answer to a spoken request, the microphone stays off until the person taps the wave", async () => {
  withMicrophone();
  render(<Harness listenOnOpen />);

  await speakAndWaitForReply("o que tenho hoje?", 1);
  await new Promise((resolve) => setTimeout(resolve, 50));

  expect(FakeSpeechRecognition.instances).toHaveLength(1);
  expect(screen.getByRole("status")).not.toHaveTextContent("Ouvindo…");
  expect(screen.getByRole("button", { name: "Transcrever o que eu disser" })).toHaveAttribute("aria-pressed", "false");

  fireEvent.click(screen.getByRole("button", { name: "Transcrever o que eu disser" }));

  await waitFor(() => expect(FakeSpeechRecognition.instances).toHaveLength(2));
  expect(screen.getByRole("status")).toHaveTextContent("Ouvindo…");
});

test("saying stop sends nothing and the microphone stays off", async () => {
  withMicrophone();
  render(<Harness listenOnOpen />);

  vi.useFakeTimers();
  try {
    act(() => FakeSpeechRecognition.instances[0].hear("Pode parar."));
    act(() => { vi.advanceTimersByTime(2000); });
  } finally {
    vi.useRealTimers();
  }

  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(requestPosts()).toHaveLength(0);
  expect(screen.getByRole("button", { name: "Transcrever o que eu disser" })).toHaveAttribute("aria-pressed", "false");
  expect(FakeSpeechRecognition.instances).toHaveLength(1);
});

/** Um id de pedido no formato da API (ULID de 26 caracteres de Crockford). */
const requestIdOf = (n: number) => `01HZ${String(n).padStart(22, "0")}`;

/** O chat como o `MobileNavigation` o monta: o hook fica no pai e o painel abre e fecha por cima dele. */
function ToggledChat({ open }: { open: boolean }) {
  const agenda = useAgendaChat({ live: true, pollMs: 5 });
  return open ? <AgentChatPanel {...agenda} /> : null;
}

/** Os pedidos que o chat pediu à lista ao abrir (`GET /api/requests`, sem id no caminho). */
const listCalls = () => api.calls.filter((call) => call.method === "GET" && call.pathname === "/api/requests");

/** Deixa a leitura da lista terminar e o chat aplicar o que ela trouxe (a API falsa responde no mesmo tick). */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));

const STRIP = { name: "Outras conversas em andamento" };

test("reopening the chat puts a conversation still running on the server in the strip, not in the log, and the strip clears when it ends", async () => {
  const id = requestIdOf(1);
  api = createFakeApi({
    areas: [requestsArea()],
    seed: {
      requests: [requestFixture({ id, kind: "chat", text: "comi arroz no almoço", title: "comi arroz no almoço", status: "running" })],
    },
  });
  net.authedFetch.mockImplementation(api.authedFetch);

  render(<Harness />);

  const strip = await screen.findByRole("region", STRIP);
  expect(within(strip).getByText("comi arroz no almoço")).toBeInTheDocument();
  expect(screen.queryByRole("log")).not.toBeInTheDocument();
  expect(requestPosts()).toHaveLength(0);

  advanceRequest(api, id, { status: "completed", message: "Anotei o almoço." });
  await waitFor(() => expect(screen.queryByRole("region", STRIP)).not.toBeInTheDocument());
  expect(screen.queryByText("Anotei o almoço.")).not.toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Mensagem para a IA" })).toBeEnabled();
});

test("reopening the chat does the same for a model conversation still running", async () => {
  const id = requestIdOf(4);
  api = createFakeApi({
    areas: [requestsArea({ model: "on" })],
    seed: {
      requests: [requestFixture({ id, kind: "chat", route: "model", text: "resume o meu dia", title: "resume o meu dia", status: "running" })],
    },
  });
  net.authedFetch.mockImplementation(api.authedFetch);

  render(<Harness />);

  const strip = await screen.findByRole("region", STRIP);
  expect(within(strip).getByText("resume o meu dia")).toBeInTheDocument();
  advanceRequest(api, id, { status: "completed", message: "Seu dia está livre à tarde." });
  await waitFor(() => expect(screen.queryByRole("region", STRIP)).not.toBeInTheDocument());
  expect(screen.queryByText("Seu dia está livre à tarde.")).not.toBeInTheDocument();
  expect(requestPosts()).toHaveLength(0);
});

test("a request that already finished is not reopened when the chat opens", async () => {
  api = createFakeApi({
    areas: [requestsArea()],
    seed: {
      requests: [requestFixture({ id: requestIdOf(2), text: "comi arroz", title: "comi arroz", status: "completed", message: "Anotado." })],
    },
  });
  net.authedFetch.mockImplementation(api.authedFetch);

  render(<Harness />);

  await waitFor(() => expect(listCalls()).toHaveLength(1));
  await settle();
  expect(screen.queryByText("comi arroz")).not.toBeInTheDocument();
  expect(api.calls.filter((call) => call.pathname === `/api/requests/${requestIdOf(2)}`)).toHaveLength(0);
});

test("closing and reopening the chat keeps the conversation on screen out of the strip and does not repeat it", async () => {
  api = createFakeApi({
    areas: [requestsArea()],
    seed: {
      requests: [requestFixture({ id: requestIdOf(3), kind: "chat", text: "comi arroz", title: "comi arroz", status: "running" })],
    },
  });
  net.authedFetch.mockImplementation(api.authedFetch);

  const { rerender } = render(<ToggledChat open />);
  await waitFor(() => expect(within(screen.getByRole("region", STRIP)).getByText("comi arroz")).toBeInTheDocument());

  // Fechar e abrir de novo: a conversa de fora segue na faixa, uma linha só.
  rerender(<ToggledChat open={false} />);
  rerender(<ToggledChat open />);
  await waitFor(() => expect(listCalls()).toHaveLength(2));
  await settle();
  expect(within(screen.getByRole("region", STRIP)).getAllByText("comi arroz")).toHaveLength(1);
  advanceRequest(api, requestIdOf(3), { status: "completed", message: "Anotado." });
  await waitFor(() => expect(screen.queryByRole("region", STRIP)).not.toBeInTheDocument());

  // A conversa que a própria tela enviou: depois de fechar e reabrir, a lista também a devolve, e ela não vai para a faixa nem se repete.
  ask("o que tenho hoje?");
  await waitFor(() => expect(requestPosts()).toHaveLength(1));
  rerender(<ToggledChat open={false} />);
  rerender(<ToggledChat open />);
  await waitFor(() => expect(listCalls()).toHaveLength(3));
  await settle();
  expect(within(screen.getByRole("log")).getAllByText("o que tenho hoje?")).toHaveLength(1);
  expect(screen.queryByRole("region", STRIP)).not.toBeInTheDocument();
});

test("a mensagem que é só um link de vídeo do YouTube pede a transcrição e a resposta leva à Leitura diária", async () => {
  render(<Harness entityHref={(entity) => `/user-1/tarefas/${entity.id}`} />);
  ask("https://youtu.be/dQw4w9WgXcQ");

  const log = screen.getByRole("log");
  await waitFor(() => expect(within(log).getByText(/entrou na fila de transcrição/)).toBeInTheDocument());
  expect(api.calls.filter((call) => call.pathname === "/api/tasks/transcription-requests").map((call) => call.body)).toEqual([
    { url: "https://youtu.be/dQw4w9WgXcQ" },
  ]);
  expect(requestPosts()).toHaveLength(0);
  expect(within(log).getByRole("link", { name: /Leitura diária/ })).toHaveAttribute("href", "/user-1/tarefas/leitura-diaria");
  expect(requestAgendaRefresh).toHaveBeenCalledTimes(1);
});

test("o link de canal do YouTube não é pedido de transcrição: vai ao agente como qualquer mensagem", async () => {
  render(<Harness />);
  ask("https://www.youtube.com/@canal");

  await waitFor(() => expect(requestPosts()).toHaveLength(1));
  expect(api.calls.filter((call) => call.pathname === "/api/tasks/transcription-requests")).toHaveLength(0);
});

test("a API recusar o link de vídeo mostra o aviso e a ação de tentar de novo", async () => {
  render(<Harness />);
  api.failNext("POST", "/api/tasks/transcription-requests", 400);
  ask("https://youtu.be/dQw4w9WgXcQ");

  const log = screen.getByRole("log");
  await waitFor(() => expect(within(log).getByText("Esse link não é de um vídeo do YouTube.")).toBeInTheDocument());
  expect(within(log).getByRole("button", { name: "Tentar de novo" })).toBeInTheDocument();
});

test("o + fica ativo com um turno rodando e abre uma conversa vazia em que se envia na hora", async () => {
  render(<Harness />);
  ask("marque um treino");
  await waitFor(() => expect(requestPosts()).toHaveLength(1));

  const plus = screen.getByRole("button", { name: "Nova conversa" });
  expect(plus).toBeEnabled();
  fireEvent.click(plus);

  expect(screen.getByRole("heading", { name: "O que vamos fazer?" })).toBeInTheDocument();
  expect(screen.queryByText("marque um treino", { selector: "p" })).not.toBeInTheDocument();
  ask("compras do mês");
  await waitFor(() => expect(requestPosts()).toHaveLength(2));
  expect(requestPosts()[1]?.body).not.toHaveProperty("sessionId");
});

test("a faixa Em andamento lista as outras conversas com turno rodando, com titulo e status, e some sem nenhuma", async () => {
  render(<Harness entityHref={(entity) => `/user-1/tarefas/${entity.id}`} />);
  expect(screen.queryByRole("region", { name: "Outras conversas em andamento" })).not.toBeInTheDocument();

  ask("voos para março");
  await waitFor(() => expect(requestPosts()).toHaveLength(1));
  fireEvent.click(screen.getByRole("button", { name: "Nova conversa" }));
  ask("compras do mês");
  await waitFor(() => expect(requestPosts()).toHaveLength(2));
  fireEvent.click(screen.getByRole("button", { name: "Nova conversa" }));
  const [first] = [...requests().keys()];
  advanceRequest(api, first as string, { status: "running" });

  const strip = await screen.findByRole("region", { name: "Outras conversas em andamento" });
  await waitFor(() => expect(within(strip).getAllByRole("button")).toHaveLength(2));
  const [voos, compras] = within(strip).getAllByRole("button");
  expect(voos).toHaveTextContent("voos para março");
  expect(voos).toHaveTextContent("Trabalhando");
  expect(compras).toHaveTextContent("compras do mês");
  expect(compras).toHaveTextContent("Na fila");

  advanceRequest(api, first as string, { status: "completed" });
  advanceRequest(api, [...requests().keys()][1] as string, { status: "completed" });
  await waitFor(() => expect(screen.queryByRole("region", { name: "Outras conversas em andamento" })).not.toBeInTheDocument());
});

test("tocar numa linha da faixa abre a conversa no chat, como o Continuar de onde parou do detalhe, e nao o detalhe da tarefa", async () => {
  const opened: Array<{ conversation?: { id: string } }> = [];
  const listen = (event: Event) => opened.push((event as CustomEvent).detail);
  window.addEventListener(hubOpenEvent, listen);
  try {
    render(<Harness entityHref={(entity) => `/user-1/tarefas/${entity.id}`} />);
    ask("voos para março");
    await waitFor(() => expect(requestPosts()).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Nova conversa" }));
    const [first] = [...requests().keys()];
    advanceRequest(api, first as string, { status: "running" });
    const strip = await screen.findByRole("region", { name: "Outras conversas em andamento" });
    expect(within(strip).queryByRole("link")).not.toBeInTheDocument();

    fireEvent.click(within(strip).getByRole("button", { name: /voos para março/ }));

    await waitFor(() => expect(opened).toHaveLength(1));
    expect(opened[0]?.conversation).toMatchObject({ id: first });
  } finally {
    window.removeEventListener(hubOpenEvent, listen);
  }
});

test("a faixa tambem aparece na conversa nova depois da primeira mensagem, e a resposta da anterior nao entra nela", async () => {
  render(<Harness />);
  ask("voos para março");
  await waitFor(() => expect(requestPosts()).toHaveLength(1));
  fireEvent.click(screen.getByRole("button", { name: "Nova conversa" }));
  ask("compras do mês");
  await answer(2, { status: "running" });

  const strip = await screen.findByRole("region", { name: "Outras conversas em andamento" });
  expect(within(strip).getByText("voos para março")).toBeInTheDocument();
  advanceRequest(api, [...requests().keys()][0] as string, { status: "completed", message: "Voos achados." });
  await waitFor(() => expect(screen.queryByRole("region", { name: "Outras conversas em andamento" })).not.toBeInTheDocument());
  expect(within(screen.getByRole("log")).queryByText("Voos achados.")).not.toBeInTheDocument();
});

test("o agente que para numa pergunta (`waiting` com a mensagem) mostra a pergunta e libera o campo, sem dar a conexão como caída", async () => {
  render(<Harness />);
  ask("baixe meu repositório");
  await answer(1, { status: "waiting", message: "Qual repositório você quer baixar?" });

  await waitFor(() => expect(screen.getByText("Qual repositório você quer baixar?")).toBeInTheDocument());
  expect(screen.queryByRole("button", { name: "Cancelar pedido" })).not.toBeInTheDocument();
  expect(screen.queryByText(/A conexão caiu/)).not.toBeInTheDocument();

  ask("timeline_project");
  await waitFor(() => expect(requestPosts()).toHaveLength(2));
  expect(requestPosts()[1]?.body).toMatchObject({ text: "timeline_project", sessionId: [...requests().keys()][0] });
});

const passwordRefusal = sensitiveDataText("password");

test("um pedido recusado por dado sensível deixa o texto no campo e diz o tipo do dado", async () => {
  api.failNext("POST", "/api/requests", 400, "sensitive_data", passwordRefusal);
  render(<Harness />);
  ask("minha senha é abacaxi123");

  const log = screen.getByRole("log");
  expect(await within(log).findByText(passwordRefusal)).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Mensagem para a IA" })).toHaveValue("minha senha é abacaxi123"));
  expect(within(log).queryByRole("button", { name: "Tentar de novo" })).not.toBeInTheDocument();
  expect(requestPosts()[0]?.body).not.toHaveProperty("allowSensitive");
});

test("avisada do dado sensível, a pessoa envia mesmo assim: vai o mesmo texto com o aceite, e o campo fica vazio", async () => {
  api.failNext("POST", "/api/requests", 400, "sensitive_data", passwordRefusal);
  render(<Harness />);
  ask("minha senha é abacaxi123");
  const log = screen.getByRole("log");
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Mensagem para a IA" })).toHaveValue("minha senha é abacaxi123"));

  fireEvent.click(await within(log).findByRole("button", { name: "Enviar mesmo assim" }));

  await waitFor(() => expect(requestPosts()).toHaveLength(2));
  expect(requestPosts()[1]?.body).toMatchObject({ text: "minha senha é abacaxi123", allowSensitive: true });
  expect(screen.getByRole("textbox", { name: "Mensagem para a IA" })).toHaveValue("");
  expect(within(log).queryByText(passwordRefusal)).not.toBeInTheDocument();
});

test("o aceite vale só para aquela mensagem, e o que a pessoa já mudou no campo fica nele", async () => {
  api.failNext("POST", "/api/requests", 400, "sensitive_data", passwordRefusal);
  render(<Harness />);
  ask("minha senha é abacaxi123");
  const log = screen.getByRole("log");
  const input = screen.getByRole("textbox", { name: "Mensagem para a IA" });
  await waitFor(() => expect(input).toHaveValue("minha senha é abacaxi123"));
  fireEvent.change(input, { target: { value: "outra pergunta" } });

  fireEvent.click(await within(log).findByRole("button", { name: "Enviar mesmo assim" }));
  await answer(1, { status: "completed", message: "Feito." });
  await within(log).findByText("Feito.");
  expect(input).toHaveValue("outra pergunta");

  ask("outra pergunta");
  await waitFor(() => expect(requestPosts()).toHaveLength(3));
  expect(requestPosts()[2]?.body).not.toHaveProperty("allowSensitive");
});

test("o pedido barrado por prompt injection diz de onde o conteudo veio, sem virar link", async () => {
  const reason = promptInjectionText({ source: "web", tool: "web_fetch", address: "https://exemplo.test/pagina" });
  render(<Harness />);
  ask("resuma a página");
  await answer(1, { status: "failed", errorCode: "prompt_injection", message: reason });

  const log = screen.getByRole("log");
  expect(await within(log).findByText(reason)).toBeInTheDocument();
  expect(within(log).queryByRole("link")).not.toBeInTheDocument();
});

test("a recusa do worker chega com o mesmo texto e devolve o que foi escrito ao campo", async () => {
  render(<Harness />);
  ask("o cartão é este");
  await answer(1, { status: "failed", errorCode: "sensitive_data", message: sensitiveDataText("card") });

  const log = screen.getByRole("log");
  expect(await within(log).findByText(sensitiveDataText("card"))).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Mensagem para a IA" })).toHaveValue("o cartão é este"));
  expect(within(log).queryByRole("button", { name: "Tentar de novo" })).not.toBeInTheDocument();
});

// Os numeros escritos aqui sao os do ticket (#556): o limite e 12.000, e o aviso o diz.
const CUT = "O texto foi cortado: o limite é de 12.000 caracteres.";
const field = () => screen.getByRole("textbox", { name: "Mensagem para a IA" });
/** O que o campo passa a ter quando a pessoa cola ou edita. O jsdom nao corta por `maxLength`: por isso o teste exige que nao haja. */
const write = (value: string) => fireEvent.change(field(), { target: { value } });

test("colar um texto maior que o limite avisa do corte e guarda no campo o que coube", () => {
  render(<Harness />);
  // Com `maxLength` o navegador corta a colagem antes do codigo da tela, sem como avisar.
  expect(field()).not.toHaveAttribute("maxlength");

  write(`${"a".repeat(12_000)}fim da tabela`);

  expect(field()).toHaveValue("a".repeat(12_000));
  expect(screen.getByRole("alert")).toHaveTextContent(CUT);
});

test("o aviso do corte some quando o texto volta a caber", () => {
  render(<Harness />);
  write("a".repeat(12_001));
  expect(screen.getByRole("alert")).toHaveTextContent(CUT);

  write("a".repeat(11_999));

  expect(field()).toHaveValue("a".repeat(11_999));
  expect(screen.queryByText(CUT)).not.toBeInTheDocument();
});

test("enviar manda o que coube, inteiro, e o aviso do corte some", async () => {
  render(<Harness />);
  write("a".repeat(12_001));

  fireEvent.keyDown(field(), { key: "Enter" });

  await waitFor(() => expect(requestPosts()).toHaveLength(1));
  expect(requestPosts()[0]?.body).toMatchObject({ text: "a".repeat(12_000) });
  expect(screen.queryByText(CUT)).not.toBeInTheDocument();
});

test("uma tabela que cabe no limite entra inteira, sem aviso", () => {
  const table = Array.from({ length: 200 }, (_, index) => `linha ${index + 1};luz de maio;casa;R$ 87,40;paga`).join("\n");
  render(<Harness />);

  write(table);

  expect(field()).toHaveValue(table);
  expect(screen.queryByText(CUT)).not.toBeInTheDocument();
});
