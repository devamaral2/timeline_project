import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { type HubOpenDetail, hubOpenEvent } from "@/components/hub/hub-open";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { agentRunFixture, agentRunsArea } from "@/test/fake-api/agent-runs";
import { projectsArea } from "@/test/fake-api/projects";
import { threadFixture } from "@/test/fake-api/threads";
import { threadsArea } from "@/test/fake-api/threads";
import { projectFixture } from "@/test/project-fixture";

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { ThreadDetailScreen } = await import("./ThreadDetailScreen");

let api: FakeApi;

function install(seed: Record<string, unknown[]> = {}) {
  api = createFakeApi({
    areas: [agentRunsArea, threadsArea, projectsArea],
    seed: {
      projects: [projectFixture("p-casa", "Casa")],
      "agent-runs": [
        agentRunFixture({
          id: "r1", threadId: "t1", conversationId: "t1", kind: "chat-turn", prompt: "organize a semana", status: "succeeded", projectId: "p-casa",
          result: { text: "Planejei três blocos.\nSegue o detalhe." }, createdAt: "2026-12-11T09:00:00.000Z", startedAt: "2026-12-11T09:00:05.000Z", finishedAt: "2026-12-11T09:00:47.000Z",
        }),
        agentRunFixture({ id: "r2", threadId: "t1", conversationId: "t1", kind: "chat-turn", prompt: "agora a de sexta", status: "failed", error: "boom", projectId: "p-casa",
          createdAt: "2026-12-11T09:30:00.000Z", startedAt: "2026-12-11T09:30:02.000Z", finishedAt: "2026-12-11T09:30:12.000Z" }),
      ],
      "agent-threads": [
        threadFixture({ id: "t1", kind: "chat" }),
        threadFixture({ id: "routine-1", kind: "routine", title: "Backup semanal", projectId: "p-casa" }),
        threadFixture({ id: "loose-1", kind: "run", title: "Pesquisa solta", projectId: "p-casa" }),
      ],
      ...seed,
    },
  });
  net.authedFetch.mockImplementation(api.authedFetch);
}
const putCalls = () => api.calls.filter((call) => call.method === "PUT");

const AWAITING = {
  "agent-runs": [
    agentRunFixture({ id: "r1", threadId: "t1", conversationId: "t1", kind: "chat-turn", prompt: "organize a semana", status: "succeeded", projectId: "p-casa", createdAt: "2026-12-11T09:00:00.000Z" }),
    agentRunFixture({
      id: "r2", threadId: "t1", conversationId: "t1", kind: "chat-turn", prompt: "e o projeto?", status: "awaiting_user", projectId: "p-casa",
      meta: { askUser: { question: "Em qual projeto: Casa ou Trabalho?" } }, createdAt: "2026-12-11T09:30:00.000Z",
    }),
  ],
  "agent-threads": [threadFixture({ id: "t1", kind: "chat", situation: "awaiting_review" })],
};

/** Os pedidos de abrir o chat que a tela fez enquanto `act` rodava. */
function hubOpens(act: () => void): HubOpenDetail[] {
  const opened: HubOpenDetail[] = [];
  const onOpen = (event: Event) => opened.push((event as CustomEvent<HubOpenDetail>).detail);
  window.addEventListener(hubOpenEvent, onOpen);
  act();
  window.removeEventListener(hubOpenEvent, onOpen);
  return opened;
}

const openSituation = (name: string) => fireEvent.click(screen.getByRole("button", { name: new RegExp(`^Situação: ${name}\\.`) }));
const pick = (name: string) => fireEvent.click(within(screen.getByRole("listbox", { name: "Situação da thread" })).getByRole("option", { name }));

beforeEach(() => {
  net.authedFetch.mockReset();
  install();
});

test("a thread nao tem a linha acima do titulo nem os botoes de decisao: a situacao e um seletor sob o titulo", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  expect(screen.queryByText(/Falhou · 2 execuções/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Limpar" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Reservar" })).toBeNull();
  expect(screen.getByRole("button", { name: /^Situação: Sem marcação\./ })).toHaveAttribute("aria-haspopup", "listbox");
});

test("a situacao se troca pelo seletor (PUT na thread), e escolher a que ja esta nao grava nada", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  openSituation("Sem marcação");
  expect(within(screen.getByRole("listbox", { name: "Situação da thread" })).getAllByRole("option").map((option) => option.textContent)).toEqual([
    "Aguardar revisão", "Reservar", "Finalizar", "Sem marcação",
  ]);
  pick("Sem marcação");
  expect(putCalls()).toEqual([]);

  openSituation("Sem marcação");
  pick("Reservar");
  await waitFor(() => expect(screen.getByRole("button", { name: /^Situação: Reservada\./ })).toBeInTheDocument());
  openSituation("Reservada");
  pick("Reservar");
  openSituation("Reservada");
  pick("Sem marcação");
  await waitFor(() => expect(screen.getByRole("button", { name: /^Situação: Sem marcação\./ })).toBeInTheDocument());

  expect(putCalls().map((call) => [call.pathname, call.body])).toEqual([
    ["/api/threads/t1/situation", { situation: "reserved" }],
    ["/api/threads/t1/situation", { situation: null }],
  ]);
});

test("a decisao que o servidor recusa volta ao que era e avisa", async () => {
  install({ "agent-threads": [threadFixture({ id: "t1", kind: "chat", situation: "reserved" })] });
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  net.authedFetch.mockImplementationOnce(async () => { throw new Error("offline"); });
  openSituation("Reservada");
  pick("Finalizar");

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível guardar a situação. Tente de novo.");
  expect(screen.getByRole("button", { name: /^Situação: Reservada\./ })).toBeInTheDocument();
});

test("na rotina a escolha que limpa se chama Padrao (Rotinas), e a rotina em Rotinas ja esta nela", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="routine-1" />);
  await screen.findByRole("heading", { name: "Backup semanal" });

  openSituation("Padrão \\(Rotinas\\)");
  const options = within(screen.getByRole("listbox", { name: "Situação da thread" })).getAllByRole("option");
  expect(options.at(-1)).toHaveTextContent("Padrão (Rotinas)");
  expect(options.at(-1)).toHaveAttribute("aria-selected", "true");
  pick("Padrão (Rotinas)");
  expect(putCalls()).toEqual([]);
});

test("Responder na conversa abre o chat com a conversa da thread de chat, com o foco no campo", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  expect(screen.queryByRole("link", { name: "Abrir conversa" })).toBeNull();
  const opened = hubOpens(() => fireEvent.click(screen.getByRole("link", { name: "Responder na conversa" })));

  expect(opened).toEqual([{ conversation: { id: "t1", runId: "r2", focus: true } }]);
});

test("nas outras threads o atalho e Abrir conversa e leva a conversa de leitura", async () => {
  install({ "agent-runs": [agentRunFixture({ id: "x1", threadId: "loose-1", prompt: "Pesquisa solta", status: "succeeded" })] });
  render(<ThreadDetailScreen userId="user-1" threadId="loose-1" />);
  await screen.findByRole("heading", { name: "Pesquisa solta" });

  expect(screen.queryByRole("link", { name: "Responder na conversa" })).toBeNull();
  expect(screen.getByRole("link", { name: "Abrir conversa" })).toHaveAttribute("href", "/user-1/execucoes/threads/loose-1/conversa");
});

test("o aviso ambar com a pergunta e o botao Responder so aparecem com a thread aguardando resposta", async () => {
  install(AWAITING);
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  const notice = screen.getByRole("region", { name: "Aguardando resposta do usuário" });
  expect(notice).toHaveTextContent("Em qual projeto: Casa ou Trabalho?");
  const opened = hubOpens(() => fireEvent.click(within(notice).getByRole("link", { name: "Responder" })));
  expect(opened).toEqual([{ conversation: { id: "t1", runId: "r2", focus: true } }]);
});

test("sem aguardar resposta nao ha aviso", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  expect(screen.queryByRole("region", { name: "Aguardando resposta do usuário" })).toBeNull();
});

test("Informacoes tem Status, Tipo, Projeto, Conversa e Atividade, e a situacao nao e uma delas", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  const facts = screen.getByLabelText("Informações da thread");
  expect(within(facts).getAllByRole("term").map((term) => term.textContent)).toEqual(["Status", "Tipo", "Projeto", "Conversa", "Atividade"]);
  expect(within(facts).getByText("Falhou")).toBeInTheDocument();
  expect(within(facts).getByText("Chat")).toBeInTheDocument();
  expect(await within(facts).findByText("Casa")).toBeInTheDocument();
  expect(within(facts).getByRole("link", { name: "Abrir conversa completa (2 execuções)" })).toHaveAttribute("href", "/user-1/execucoes/threads/t1/conversa");
  await waitFor(() => expect(within(facts).getByText(/ · 10 s/)).toBeInTheDocument());
});

test("a rotina tem a tarefa agendada nas Informacoes, e a linha Conversa abre a leitura", async () => {
  install({ "agent-runs": [agentRunFixture({ id: "s1", threadId: "routine-1", kind: "scheduled-run", prompt: "Backup semanal", status: "succeeded" })] });
  render(<ThreadDetailScreen userId="user-1" threadId="routine-1" />);
  await screen.findByRole("heading", { name: "Backup semanal" });

  const facts = screen.getByLabelText("Informações da thread");
  expect(within(facts).getAllByRole("term").map((term) => term.textContent)).toEqual(["Status", "Tipo", "Projeto", "Conversa", "Atividade", "Tarefa agendada"]);
  expect(within(facts).getByText("Rotina")).toBeInTheDocument();
  expect(within(facts).getByRole("link", { name: "Abrir a tarefa agendada" })).toHaveAttribute("href", "/user-1/execucoes/agendadas/routine-1");
  expect(within(facts).getByRole("link", { name: "Abrir conversa completa (1 execução)" })).toHaveAttribute("href", "/user-1/execucoes/threads/routine-1/conversa");
});

test("a rotina que ainda nao disparou diz isso e nao tem conversa a abrir", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="routine-1" />);
  await screen.findByRole("heading", { name: "Backup semanal" });

  expect(screen.getByText("Esta rotina ainda não disparou.")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Abrir conversa" })).toBeNull();
  expect(within(screen.getByLabelText("Informações da thread")).getAllByRole("term").map((term) => term.textContent)).toEqual(["Tipo", "Projeto", "Atividade", "Tarefa agendada"]);
});

test("as execucoes vem da mais nova para a mais antiga, em linhas enxutas com o #n, o trecho e a hora", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  const rows = within(screen.getByRole("list", { name: "Execuções da thread" })).getAllByRole("listitem");
  expect(rows.map((row) => within(row).getByRole("link", { name: /agora a de sexta|organize a semana/ }).getAttribute("href"))).toEqual([
    "/user-1/execucoes/r2",
    "/user-1/execucoes/r1",
  ]);
  expect(rows[0]).toHaveTextContent("#2");
  expect(within(rows[0]).getByRole("img", { name: "Falhou" })).toBeInTheDocument();
  expect(within(rows[0]).getByText("boom")).toBeInTheDocument();
  expect(rows[1]).toHaveTextContent("#1");
  expect(within(rows[1]).getByRole("img", { name: "Concluída" })).toBeInTheDocument();
  expect(within(rows[1]).getByText("Planejei três blocos.")).toBeInTheDocument();
  await waitFor(() => expect(within(rows[1]).getByText(/ · 42 s/)).toBeInTheDocument());
});

test("Na conversa leva ao turno daquela execucao: o chat abre nele (e o endereco e o da conversa na ancora)", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  const rows = within(screen.getByRole("list", { name: "Execuções da thread" })).getAllByRole("listitem");
  const first = within(rows[1]).getByRole("link", { name: /Na conversa/ });
  expect(first).toHaveAttribute("href", "/user-1/execucoes/threads/t1/conversa#exec-r1");
  const opened = hubOpens(() => fireEvent.click(first));
  expect(opened).toEqual([{ conversation: { id: "t1", runId: "r1" } }]);
});

test("nas threads que nao sao chat, Na conversa leva a conversa de leitura no bloco da execucao", async () => {
  install({
    "agent-runs": [
      agentRunFixture({ id: "s1", threadId: "routine-1", kind: "scheduled-run", prompt: "Backup semanal", status: "succeeded", createdAt: "2026-12-11T09:00:00.000Z" }),
      agentRunFixture({ id: "s2", threadId: "routine-1", kind: "scheduled-run", prompt: "Backup semanal", status: "succeeded", createdAt: "2026-12-12T09:00:00.000Z" }),
    ],
  });
  render(<ThreadDetailScreen userId="user-1" threadId="routine-1" />);
  await screen.findByRole("heading", { name: "Backup semanal" });

  const rows = within(screen.getByRole("list", { name: "Execuções da thread" })).getAllByRole("listitem");
  expect(rows.map((row) => within(row).getByRole("link", { name: /Na conversa/ }).getAttribute("href"))).toEqual([
    "/user-1/execucoes/threads/routine-1/conversa#exec-s2",
    "/user-1/execucoes/threads/routine-1/conversa#exec-s1",
  ]);
  expect(screen.getByRole("link", { name: "Abrir conversa" })).toHaveAttribute("href", "/user-1/execucoes/threads/routine-1/conversa");
});

test("a execucao que aguarda resposta tem Responder no lugar de Na conversa, e a thread nao relê sozinha", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    install(AWAITING);
    render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
    await screen.findByRole("heading", { name: "organize a semana" });

    const rows = within(screen.getByRole("list", { name: "Execuções da thread" })).getAllByRole("listitem");
    const reply = within(rows[0]).getByRole("link", { name: /Responder/ });
    expect(reply).toHaveAttribute("href", "/user-1/execucoes/threads/t1/conversa?responder=1#exec-r2");
    expect(within(rows[0]).getByText("Em qual projeto: Casa ou Trabalho?")).toBeInTheDocument();
    expect(within(rows[1]).getByRole("link", { name: /Na conversa/ })).toBeInTheDocument();
    const opened = hubOpens(() => fireEvent.click(reply));
    expect(opened).toEqual([{ conversation: { id: "t1", runId: "r2", focus: true } }]);

    // Aguardando resposta mostra o nome curto e o longo, sem trocar a situacao.
    const facts = screen.getByLabelText("Informações da thread");
    expect(within(facts).getByText("Aguardando resposta do usuário")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Situação: Aguardando revisão\./ })).toBeInTheDocument();
    const reads = () => api.calls.filter((call) => call.method === "GET" && call.pathname === "/api/threads/t1").length;
    const before = reads();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reads()).toBe(before);
  } finally {
    vi.useRealTimers();
  }
});

test("Copiar ID da thread, no menu da barra, copia o id e avisa", async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  fireEvent.click(screen.getByRole("button", { name: "Mais ações" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Copiar ID da thread" }));

  await waitFor(() => expect(writeText).toHaveBeenCalledWith("t1"));
  expect(await screen.findByText("ID copiado: t1")).toBeInTheDocument();
});

test("a thread que nao existe mostra o aviso", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="nao-existe" />);

  expect(await screen.findByText("Thread não encontrada.")).toBeInTheDocument();
});
