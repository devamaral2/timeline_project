import { scheduleLabel } from "@repo/timeline";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { currentPullRefresh } from "@/lib/navigation/pull-refresh";
import { type HubOpenDetail, hubOpenEvent } from "@/components/hub/hub-open";
import { momentLabel } from "@/lib/tasks/task-read-model";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { EXTERNAL_WRITES, externalWriteFixture, externalWritesArea } from "@/test/fake-api/external-writes";
import { agentRunFixture, agentRunsArea, FAKE_ROUTINE_RULE } from "@/test/fake-api/agent-runs";
import { projectsArea } from "@/test/fake-api/projects";
import { scheduledFixture, scheduledTasksArea } from "@/test/fake-api/scheduled-tasks";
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
const NEXT_RUN = "2026-12-14T12:00:00.000Z";

function install(seed: Record<string, unknown[]> = {}) {
  api = createFakeApi({
    areas: [agentRunsArea, threadsArea, projectsArea, scheduledTasksArea, externalWritesArea()],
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
        threadFixture({
          id: "once-1", kind: "routine", title: "Voos de março", projectId: "p-casa",
          schedule: { mode: "once", nextRunAt: NEXT_RUN, awaitingActivation: false, rule: { ...FAKE_ROUTINE_RULE, mode: "once" }, description: "Pesquise voos", agentName: "Viagens" },
        }),
      ],
      scheduled: [scheduledFixture({ id: "routine-1", name: "Backup semanal", schedule: FAKE_ROUTINE_RULE })],
      ...seed,
    },
  });
  net.authedFetch.mockImplementation(api.authedFetch);
}
const putCalls = () => api.calls.filter((call) => call.method === "PUT");
const deleteCalls = () => api.calls.filter((call) => call.method === "DELETE");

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
const termsOf = () => within(screen.getByLabelText("Informações da thread")).getAllByRole("term").map((term) => term.textContent);

beforeEach(() => {
  net.authedFetch.mockReset();
  install();
});

test("a situacao e um seletor sem borda sob o titulo (icone, nome e chevron), com o menu das tres situacoes", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  const trigger = screen.getByRole("button", { name: /^Situação: Aguardando revisão\./ });
  expect(trigger).toHaveAttribute("aria-haspopup", "listbox");
  expect(trigger).toHaveTextContent("Aguardando revisão");
  expect(screen.queryByRole("button", { name: /Sem marcação/ })).toBeNull();
  expect(screen.queryByText("Tipo")).toBeNull();

  fireEvent.click(trigger);
  const options = within(screen.getByRole("listbox", { name: "Situação da thread" })).getAllByRole("option");
  expect(options.map((option) => option.textContent)).toEqual(["Aguardando revisão", "Reservadas", "Finalizadas"]);
  expect(options[0]).toHaveAttribute("aria-selected", "true");
});

test("a situacao se troca pelo seletor (PUT na thread), e escolher a que ja esta nao grava nada", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  openSituation("Aguardando revisão");
  pick("Aguardando revisão");
  expect(putCalls()).toEqual([]);

  // O nome do seletor muda na hora, mas ele fica desabilitado ate o servidor responder: so entao se escolhe de novo. A gravacao
  // demora um pouco aqui para a ordem nao depender da carga da maquina.
  const answer = api.authedFetch;
  net.authedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    if (init?.method === "PUT") await new Promise((resolve) => setTimeout(resolve, 150));
    return answer(path, init);
  });
  const settled = (name: string) => waitFor(() => expect(screen.getByRole("button", { name: new RegExp(`^Situação: ${name}\\.`) })).toBeEnabled());
  openSituation("Aguardando revisão");
  pick("Reservadas");
  await settled("Reservadas");
  openSituation("Reservadas");
  pick("Finalizadas");
  await settled("Finalizadas");

  expect(putCalls().map((call) => [call.pathname, call.body])).toEqual([
    ["/api/threads/t1/situation", { situation: "reserved" }],
    ["/api/threads/t1/situation", { situation: "finished" }],
  ]);
});

test("a decisao que o servidor recusa volta ao que era e avisa", async () => {
  install({ "agent-threads": [threadFixture({ id: "t1", kind: "chat", situation: "reserved" })] });
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  // A recusa e so da gravacao: um `mockImplementationOnce` ficaria com a primeira chamada da tela, e a releitura dos projetos
  // (que parte depois de a thread chegar) pode ser ela.
  api.failNext("PUT", "/api/threads/t1/situation", 500);
  openSituation("Reservadas");
  pick("Finalizadas");

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível guardar a situação. Tente de novo.");
  expect(screen.getByRole("button", { name: /^Situação: Reservadas\./ })).toBeInTheDocument();
});

test("a seta ao lado do seletor abre a conversa: o chat no turno da ultima execucao, e a leitura nas outras threads", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  const arrow = screen.getByRole("link", { name: "Abrir a conversa" });
  expect(arrow.textContent).toBe("");
  expect(screen.queryByRole("link", { name: "Responder na conversa" })).toBeNull();
  expect(screen.queryByRole("link", { name: /Abrir conversa completa/ })).toBeNull();
  expect(hubOpens(() => fireEvent.click(arrow))).toEqual([{ conversation: { id: "t1", runId: "r2" } }]);
});

test("nas outras threads a seta leva a conversa de leitura", async () => {
  install({ "agent-runs": [agentRunFixture({ id: "x1", threadId: "loose-1", prompt: "Pesquisa solta", status: "succeeded" })] });
  render(<ThreadDetailScreen userId="user-1" threadId="loose-1" />);
  await screen.findByRole("heading", { name: "Pesquisa solta" });

  expect(screen.getByRole("link", { name: "Abrir a conversa" })).toHaveAttribute("href", "/user-1/execucoes/threads/loose-1/conversa");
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

// Sem pergunta, a thread espera a aprovacao de um pedido (ADR 0095): o aviso leva ao cartao, e nao ao campo de texto.
test("a thread que espera uma aprovacao diz isso e leva ao pedido, sem por o foco no campo", async () => {
  install({ ...AWAITING, "agent-runs": AWAITING["agent-runs"].map((run) => ({ ...run, meta: {} })) });
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  const notice = screen.getByRole("region", { name: "Aguardando sua aprovação" });
  const opened = hubOpens(() => fireEvent.click(within(notice).getByRole("link", { name: "Ver o pedido de aprovação" })));
  expect(opened).toEqual([{ conversation: { id: "t1", runId: "r2" } }]);
});

test("sem aguardar resposta nao ha aviso", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  expect(screen.queryByRole("region", { name: "Aguardando resposta do usuário" })).toBeNull();
});

test("Informacoes tem so Status, Projeto e Atividade (sem Tipo, Conversa nem Tarefa agendada)", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  expect(termsOf()).toEqual(["Status", "Projeto", "Atividade"]);
  const facts = screen.getByLabelText("Informações da thread");
  expect(within(facts).getByText("Falhou")).toBeInTheDocument();
  expect(await within(facts).findByText("Casa")).toBeInTheDocument();
  await waitFor(() => expect(within(facts).getByText(/ · 10 s/)).toBeInTheDocument());
});

test("as execucoes vem da mais nova para a mais antiga em duas linhas: status, #n e pedido; hora, duracao e o tipo com icone e nome", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  const rows = within(screen.getByRole("list", { name: "Execuções da thread" })).getAllByRole("listitem");
  expect(rows.map((row) => within(row).getByRole("link", { name: /agora a de sexta|organize a semana/ }).getAttribute("href"))).toEqual([
    "/user-1/execucoes/r2",
    "/user-1/execucoes/r1",
  ]);
  expect(rows[0]).toHaveTextContent("#2");
  expect(within(rows[0]).getByRole("img", { name: "Falhou" })).toBeInTheDocument();
  expect(rows[1]).toHaveTextContent("#1");
  expect(within(rows[1]).getByRole("img", { name: "Concluída" })).toBeInTheDocument();
  await waitFor(() => expect(within(rows[1]).getByText(/ · 42 s/)).toBeInTheDocument());
  // O tipo da execucao, com o nome (o icone e decorativo), e sem o trecho nem os links em texto.
  expect(within(rows[1]).getByText("Conversa")).toBeInTheDocument();
  expect(within(rows[1]).queryByText("Planejei três blocos.")).toBeNull();
  expect(within(rows[0]).queryByText("boom")).toBeNull();
  expect(screen.queryByText(/Na conversa ↗|Responder ↗/)).toBeNull();
});

test("o tipo da execucao muda com ela: a agendada diz Agendada", async () => {
  install({
    "agent-runs": [
      agentRunFixture({ id: "s1", threadId: "routine-1", kind: "scheduled-run", prompt: "Backup semanal", status: "succeeded", createdAt: "2026-12-11T09:00:00.000Z" }),
      agentRunFixture({ id: "s2", threadId: "routine-1", kind: "scheduled-run", prompt: "Backup semanal", status: "succeeded", createdAt: "2026-12-12T09:00:00.000Z" }),
    ],
  });
  render(<ThreadDetailScreen userId="user-1" threadId="routine-1" />);
  await screen.findByRole("heading", { name: "Backup semanal" });

  const rows = within(screen.getByRole("list", { name: "Execuções da thread" })).getAllByRole("listitem");
  expect(rows.map((row) => within(row).getByText("Agendada").textContent)).toEqual(["Agendada", "Agendada"]);
  expect(rows.map((row) => within(row).getByRole("link", { name: "Abrir na conversa" }).getAttribute("href"))).toEqual([
    "/user-1/execucoes/threads/routine-1/conversa#exec-s2",
    "/user-1/execucoes/threads/routine-1/conversa#exec-s1",
  ]);
});

test("a seta de cada execucao abre o turno dela no chat; na que aguarda resposta e Responder na conversa, em ambar, com o foco no campo", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    install(AWAITING);
    render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
    await screen.findByRole("heading", { name: "organize a semana" });

    const rows = within(screen.getByRole("list", { name: "Execuções da thread" })).getAllByRole("listitem");
    const reply = within(rows[0]).getByRole("link", { name: "Responder na conversa" });
    expect(reply).toHaveAttribute("href", "/user-1/execucoes/threads/t1/conversa?responder=1#exec-r2");
    expect(reply).toHaveAttribute("data-reply", "true");
    expect(hubOpens(() => fireEvent.click(reply))).toEqual([{ conversation: { id: "t1", runId: "r2", focus: true } }]);

    const open = within(rows[1]).getByRole("link", { name: "Abrir na conversa" });
    expect(open).toHaveAttribute("href", "/user-1/execucoes/threads/t1/conversa#exec-r1");
    expect(open).toHaveAttribute("data-reply", "false");
    expect(hubOpens(() => fireEvent.click(open))).toEqual([{ conversation: { id: "t1", runId: "r1" } }]);

    // Aguardando resposta mostra o nome longo, sem trocar a situacao, e a thread nao relê sozinha.
    expect(within(screen.getByLabelText("Informações da thread")).getByText("Aguardando resposta do usuário")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Situação: Aguardando revisão\./ })).toBeInTheDocument();
    const reads = () => api.calls.filter((call) => call.method === "GET" && call.pathname === "/api/threads/t1").length;
    const before = reads();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reads()).toBe(before);
  } finally {
    vi.useRealTimers();
  }
});

// Sem pergunta, o que a execucao espera e a aprovacao (ADR 0095): responder por texto nao aprova.
test("na lista, a execucao que aguarda aprovacao diz para ver o pedido, sem por o foco no campo", async () => {
  install({ ...AWAITING, "agent-runs": AWAITING["agent-runs"].map((run) => ({ ...run, meta: {} })) });
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  const rows = within(screen.getByRole("list", { name: "Execuções da thread" })).getAllByRole("listitem");
  expect(within(rows[0]).queryByRole("link", { name: "Responder na conversa" })).toBeNull();
  const open = within(rows[0]).getByRole("link", { name: "Ver o pedido de aprovação na conversa" });
  expect(open).toHaveAttribute("href", "/user-1/execucoes/threads/t1/conversa#exec-r2");
  expect(open).toHaveAttribute("data-reply", "true");
});

test("a execucao terminada com pedidos esperando diz quantos na lista e leva aos cartoes dela; o decidido nao conta", async () => {
  install({
    [EXTERNAL_WRITES]: [
      externalWriteFixture({ id: "w1", runId: "r1", threadId: "t1" }),
      externalWriteFixture({ id: "w2", runId: "r1", threadId: "t1" }),
      externalWriteFixture({ id: "w3", runId: "r2", threadId: "t1", status: "done" }),
    ],
  });
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  const link = await screen.findByRole("link", { name: "2 pedidos aguardando aprovação" });
  expect(link).toHaveAttribute("href", "/user-1/execucoes/r1");
  expect(screen.getAllByRole("link", { name: /aguardando aprovação/ })).toHaveLength(1);
});

test("a rotina tem a marca fixa Rotina no lugar do seletor, a seta da conversa e as Informacoes da agenda", async () => {
  install({
    "agent-runs": [agentRunFixture({ id: "s1", threadId: "routine-1", kind: "scheduled-run", prompt: "Backup semanal", status: "succeeded", createdAt: "2026-12-11T09:00:00.000Z" })],
    "agent-threads": [
      threadFixture({
        id: "routine-1", kind: "routine", title: "Backup semanal", projectId: "p-casa",
        schedule: { mode: "repeat", nextRunAt: NEXT_RUN, awaitingActivation: false, rule: FAKE_ROUTINE_RULE, description: "Faça o backup", agentName: "Arquivista" },
      }),
    ],
  });
  render(<ThreadDetailScreen userId="user-1" threadId="routine-1" />);
  await screen.findByRole("heading", { name: "Backup semanal" });

  expect(screen.queryByRole("button", { name: /^Situação:/ })).toBeNull();
  const lead = screen.getByLabelText("Resumo da thread");
  expect(within(lead).getAllByText("Rotina").length).toBeGreaterThan(0);
  expect(within(lead).queryByRole("button", { name: /Rotina/ })).toBeNull();
  expect(within(lead).getByRole("link", { name: "Abrir a conversa" })).toHaveAttribute("href", "/user-1/execucoes/threads/routine-1/conversa");

  expect(termsOf()).toEqual(["Status", "Agenda", "Próximo disparo", "Agente", "Projeto"]);
  const facts = screen.getByLabelText("Informações da thread");
  expect(within(facts).getByText("Concluída")).toBeInTheDocument();
  expect(within(facts).getByText(scheduleLabel(FAKE_ROUTINE_RULE))).toBeInTheDocument();
  expect(within(facts).getByText(momentLabel(NEXT_RUN))).toBeInTheDocument();
  expect(within(facts).getByText("Arquivista")).toBeInTheDocument();
  expect(await within(facts).findByText("Casa")).toBeInTheDocument();
});

test("Editar rotina esta no menu da barra e leva a edicao da tarefa agendada; a thread comum nao a tem", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="routine-1" />);
  await screen.findByRole("heading", { name: "Backup semanal" });

  fireEvent.click(screen.getByRole("button", { name: "Mais ações" }));
  expect(screen.getByRole("menuitem", { name: "Editar rotina" })).toHaveAttribute("href", "/user-1/execucoes/agendadas/routine-1/editar");
  expect(screen.getByRole("menuitem", { name: "Copiar ID da thread" })).toBeInTheDocument();
});

test("a agendada de uma vez que ainda nao disparou diz Agendada (relogio) no lugar do seletor e nao tem conversa a abrir", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="once-1" />);
  await screen.findByRole("heading", { name: "Voos de março" });

  expect(screen.queryByRole("button", { name: /^Situação:/ })).toBeNull();
  expect(within(screen.getByLabelText("Resumo da thread")).getAllByText("Agendada").length).toBeGreaterThan(0);
  expect(screen.queryByRole("link", { name: "Abrir a conversa" })).toBeNull();
  expect(screen.getByText("Esta rotina ainda não disparou.")).toBeInTheDocument();
  expect(termsOf()).toEqual(["Status", "Agenda", "Próximo disparo", "Agente", "Projeto"]);
  expect(within(screen.getByLabelText("Informações da thread")).getByText("Agendada")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Cancelar rotina" })).toBeInTheDocument();
});

test("a thread comum nao tem Cancelar rotina", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  expect(screen.queryByRole("button", { name: "Cancelar rotina" })).toBeNull();
});

test("Cancelar rotina pede confirmacao; Manter rotina fecha sem fazer nada", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="routine-1" />);
  await screen.findByRole("heading", { name: "Backup semanal" });

  fireEvent.click(screen.getByRole("button", { name: "Cancelar rotina" }));
  const sheet = screen.getByRole("alertdialog", { name: "Cancelar a rotina?" });
  expect(sheet).toHaveTextContent("Ela não dispara mais e vai para Finalizadas. As execuções feitas continuam na thread.");
  fireEvent.click(within(sheet).getByRole("button", { name: "Manter rotina" }));

  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(deleteCalls()).toHaveLength(0);
  expect(screen.getByRole("button", { name: "Cancelar rotina" })).toBeInTheDocument();
});

test("a folha de Cancelar rotina toma o foco, segura o Tab dentro dela e devolve o foco ao botao que a abriu", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="routine-1" />);
  await screen.findByRole("heading", { name: "Backup semanal" });

  const opener = screen.getByRole("button", { name: "Cancelar rotina" });
  opener.focus();
  fireEvent.click(opener);
  const sheet = screen.getByRole("alertdialog", { name: "Cancelar a rotina?" });
  const confirm = within(sheet).getByRole("button", { name: "Cancelar rotina" });
  const keep = within(sheet).getByRole("button", { name: "Manter rotina" });
  expect(keep).toHaveFocus();

  // Do ultimo botao para o primeiro e do primeiro para o ultimo, sem sair da folha.
  fireEvent.keyDown(keep, { key: "Tab" });
  expect(confirm).toHaveFocus();
  fireEvent.keyDown(confirm, { key: "Tab", shiftKey: true });
  expect(keep).toHaveFocus();

  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(screen.getByRole("button", { name: "Cancelar rotina" })).toHaveFocus();
});

test("confirmar cancela a rotina (DELETE na tarefa agendada), a thread vai para Finalizadas e ganha o seletor", async () => {
  install({
    "agent-runs": [agentRunFixture({ id: "s1", threadId: "routine-1", kind: "scheduled-run", prompt: "Backup semanal", status: "succeeded", createdAt: "2026-12-11T09:00:00.000Z" })],
  });
  render(<ThreadDetailScreen userId="user-1" threadId="routine-1" />);
  await screen.findByRole("heading", { name: "Backup semanal" });

  fireEvent.click(screen.getByRole("button", { name: "Cancelar rotina" }));
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancelar rotina" }));

  expect(await screen.findByRole("button", { name: /^Situação: Finalizadas\./ })).toBeInTheDocument();
  expect(deleteCalls().map((call) => call.pathname)).toEqual(["/api/requests/scheduled/routine-1"]);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(screen.queryByRole("button", { name: "Cancelar rotina" })).toBeNull();
  // As execucoes feitas continuam na thread.
  expect(within(screen.getByRole("list", { name: "Execuções da thread" })).getAllByRole("listitem")).toHaveLength(1);
  expect(termsOf()).toEqual(["Status", "Projeto", "Atividade"]);
});

test("se a releitura depois do cancelamento falha, a thread ja aparece cancelada e avisa, sem mostrar o agendamento apagado", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="routine-1" />);
  await screen.findByRole("heading", { name: "Backup semanal" });

  let deleted = false;
  net.authedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    if (init?.method === "DELETE") deleted = true;
    else if (deleted && path === "/api/threads/routine-1") throw new Error("offline");
    return api.authedFetch(path, init);
  });
  fireEvent.click(screen.getByRole("button", { name: "Cancelar rotina" }));
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancelar rotina" }));

  expect(await screen.findByRole("button", { name: /^Situação: Finalizadas\./ })).toBeInTheDocument();
  expect(deleted).toBe(true);
  expect(screen.queryByRole("button", { name: "Cancelar rotina" })).toBeNull();
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(termsOf()).toEqual(["Projeto", "Atividade"]);
  expect(await screen.findByText(/A rotina foi cancelada, mas não foi possível atualizar a thread/)).toBeInTheDocument();
});

test("uma leitura que saiu antes do cancelamento e chega depois dele não traz a rotina de volta", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="routine-1" />);
  await screen.findByRole("heading", { name: "Backup semanal" });

  // A leitura velha ja foi atendida (com a rotina em pe), mas a resposta fica retida ate depois do cancelamento.
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let held = false;
  net.authedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    const answer = await api.authedFetch(path, init);
    if (!held && (init?.method ?? "GET") === "GET" && path === "/api/threads/routine-1") {
      held = true;
      await gate;
    }
    return answer;
  });
  const stale = currentPullRefresh()?.();
  await waitFor(() => expect(held).toBe(true));

  fireEvent.click(screen.getByRole("button", { name: "Cancelar rotina" }));
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancelar rotina" }));
  expect(await screen.findByRole("button", { name: /^Situação: Finalizadas\./ })).toBeInTheDocument();
  await waitFor(() => expect(deleteCalls()).toHaveLength(1));

  release();
  await stale;
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(screen.queryByRole("button", { name: "Cancelar rotina" })).toBeNull();
  expect(screen.getByRole("button", { name: /^Situação: Finalizadas\./ })).toBeInTheDocument();
  // A leitura retida trazia o agendamento (a situacao Rotinas e o "Cancelar rotina"): ela e descartada e a releitura do cancelamento fica.
  expect(screen.queryByRole("button", { name: /^Situação: Rotinas\./ })).toBeNull();
  expect(termsOf()).toEqual(["Projeto", "Atividade"]);
});

test("se a releitura do cancelamento falha, a leitura retida que chega depois também não traz a rotina de volta", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="routine-1" />);
  await screen.findByRole("heading", { name: "Backup semanal" });

  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let held = false;
  let deleted = false;
  net.authedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    const isRead = (init?.method ?? "GET") === "GET" && path === "/api/threads/routine-1";
    if (isRead && deleted) throw new Error("offline");
    const answer = await api.authedFetch(path, init);
    if (init?.method === "DELETE") deleted = true;
    if (isRead && !held) {
      held = true;
      await gate;
    }
    return answer;
  });
  const stale = currentPullRefresh()?.();
  await waitFor(() => expect(held).toBe(true));

  fireEvent.click(screen.getByRole("button", { name: "Cancelar rotina" }));
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancelar rotina" }));
  expect(await screen.findByText(/A rotina foi cancelada, mas não foi possível atualizar a thread/)).toBeInTheDocument();

  release();
  await stale;
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(screen.queryByRole("button", { name: "Cancelar rotina" })).toBeNull();
  expect(screen.getByRole("button", { name: /^Situação: Finalizadas\./ })).toBeInTheDocument();
  expect(termsOf()).toEqual(["Projeto", "Atividade"]);
});

test("se o servidor recusa o cancelamento a folha fica aberta e avisa", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="routine-1" />);
  await screen.findByRole("heading", { name: "Backup semanal" });

  fireEvent.click(screen.getByRole("button", { name: "Cancelar rotina" }));
  api.failNext("DELETE", "/api/requests/scheduled/routine-1", 500);
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancelar rotina" }));

  expect(await within(screen.getByRole("alertdialog")).findByRole("alert")).toHaveTextContent("Não foi possível cancelar a rotina. Tente de novo.");
  expect(screen.queryByRole("button", { name: /^Situação:/ })).toBeNull();
});

test("Copiar ID da thread, no menu da barra, copia o id e avisa", async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  render(<ThreadDetailScreen userId="user-1" threadId="t1" />);
  await screen.findByRole("heading", { name: "organize a semana" });

  fireEvent.click(screen.getByRole("button", { name: "Mais ações" }));
  expect(screen.queryByRole("menuitem", { name: "Editar rotina" })).toBeNull();
  fireEvent.click(screen.getByRole("menuitem", { name: "Copiar ID da thread" }));

  await waitFor(() => expect(writeText).toHaveBeenCalledWith("t1"));
  expect(await screen.findByText("ID copiado: t1")).toBeInTheDocument();
});

test("a thread que nao existe mostra o aviso", async () => {
  render(<ThreadDetailScreen userId="user-1" threadId="nao-existe" />);

  expect(await screen.findByText("Thread não encontrada.")).toBeInTheDocument();
});
