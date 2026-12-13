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

const { ThreadsScreen } = await import("./ThreadsScreen");
const { SectionMenu } = await import("@/components/shell/section-menu");

let api: FakeApi;
const home = projectFixture("p-casa", "Casa");
const work = projectFixture("p-trabalho", "Trabalho");

function install(seed: Record<string, unknown[]> = {}) {
  api = createFakeApi({
    areas: [agentRunsArea, threadsArea, projectsArea],
    seed: {
      projects: [home, work],
      "agent-runs": [
        agentRunFixture({ id: "r1", threadId: "t-review", prompt: "organize a semana", status: "succeeded", projectId: "p-casa", createdAt: "2026-12-11T09:00:00.000Z" }),
        agentRunFixture({ id: "r2", threadId: "t-review", prompt: "agora a de sexta", status: "failed", projectId: "p-casa", createdAt: "2026-12-11T09:30:00.000Z" }),
        agentRunFixture({ id: "r3", threadId: "t-recent", prompt: "resuma os e-mails", status: "succeeded", projectId: "p-trabalho", createdAt: "2026-12-11T10:00:00.000Z" }),
        agentRunFixture({ id: "r4", threadId: "t-routine", prompt: "resumo da manhã", status: "succeeded", projectId: "p-casa", createdAt: "2026-12-11T07:00:00.000Z" }),
        agentRunFixture({ id: "r5", threadId: "t-done", prompt: "pesquise passagens", status: "succeeded", projectId: "p-casa", createdAt: "2026-12-10T07:00:00.000Z" }),
      ],
      "agent-threads": [
        threadFixture({ id: "t-review", situation: "awaiting_review" }),
        threadFixture({ id: "t-routine", kind: "routine", title: "Resumo da manhã" }),
        threadFixture({ id: "t-done", situation: "finished" }),
        threadFixture({ id: "t-empty", kind: "routine", title: "Backup semanal", projectId: "p-casa" }),
      ],
      ...seed,
    },
  });
  net.authedFetch.mockImplementation(api.authedFetch);
}
const group = (name: string) => screen.getByRole("region", { name });
const titles = (region: HTMLElement) => [...region.querySelectorAll("[data-part=title]")].map((title) => title.textContent);
const putCalls = () => api.calls.filter((call) => call.method === "PUT");
const rowOf = (name: RegExp) => screen.getByRole("link", { name }).closest("li") as HTMLElement;

beforeEach(() => {
  net.authedFetch.mockReset();
  install();
});

test("as threads se repartem nos grupos pela decisao: Aguardando revisao primeiro e destacado, Finalizadas recolhida", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Aguardando revisão" });

  const order = screen.getAllByRole("region").map((region) => region.getAttribute("aria-label")).filter((name) => ["Aguardando revisão", "Rotinas", "Reservados", "Finalizadas", "Recentes"].includes(name ?? ""));
  expect(order).toEqual(["Aguardando revisão", "Rotinas", "Finalizadas", "Recentes"]);
  expect(group("Aguardando revisão")).toHaveAttribute("data-highlight", "true");
  expect(titles(group("Aguardando revisão"))).toEqual(["organize a semana"]);
  expect(titles(group("Rotinas"))).toEqual(["Backup semanal", "Resumo da manhã"]);
  expect(titles(group("Recentes"))).toEqual(["resuma os e-mails"]);
  expect(titles(group("Finalizadas"))).toEqual([]);
});

test("a lista nao tem o cabecalho grande: so a barra com Agenda, Execucoes, Tarefas agendadas e Nova conversa", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Aguardando revisão" });

  const nav = screen.getByRole("navigation", { name: "Navegação das execuções" });
  expect(within(nav).getByRole("link", { name: "Voltar à agenda" })).toHaveAttribute("href", "/user-1");
  expect(within(nav).getByText("Execuções")).toBeInTheDocument();
  expect(within(nav).getByRole("link", { name: "Tarefas agendadas" })).toHaveAttribute("href", "/user-1/execucoes/agendadas");
  expect(within(nav).getByRole("link", { name: "Nova conversa" })).toHaveAttribute("href", "/user-1/assistente");
  expect(screen.queryByRole("heading", { name: "Threads" })).toBeNull();
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByRole("searchbox")).toBeNull();
  expect(screen.queryByRole("combobox")).toBeNull();
});

test("a thread aguardando resposta mostra Aguardando resposta na linha, fica no grupo da decisao e nao dispara releitura automatica", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    install({
      "agent-runs": [agentRunFixture({ id: "r9", threadId: "t-ask", conversationId: "t-ask", prompt: "qual o dia?", status: "awaiting_user", projectId: "p-casa", createdAt: "2026-12-11T09:00:00.000Z" })],
      "agent-threads": [threadFixture({ id: "t-ask", kind: "chat", situation: "reserved" })],
    });
    render(<ThreadsScreen userId="user-1" />);
    const reserved = await screen.findByRole("region", { name: "Reservados" });

    // A situacao e a decisao da pessoa (Reservados); o status e o do agente (parou numa pergunta): as duas coisas aparecem juntas.
    expect(within(reserved).getByText("Aguardando resposta")).toBeInTheDocument();
    expect(titles(reserved)).toEqual(["qual o dia?"]);

    const reads = () => api.calls.filter((call) => call.method === "GET" && call.pathname === "/api/threads").length;
    const before = reads();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reads()).toBe(before);
  } finally {
    vi.useRealTimers();
  }
});

test("a linha mostra o titulo, o projeto, o status da ultima execucao, a contagem e leva ao detalhe da thread", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Aguardando revisão" });

  const row = within(group("Aguardando revisão")).getByRole("link", { name: /^organize a semana/ });
  expect(row).toHaveAttribute("href", "/user-1/execucoes/threads/t-review");
  // O status e o da ULTIMA execucao (a que falhou), nao o da primeira.
  expect(within(row).getByText("Falhou")).toBeInTheDocument();
  expect(within(row).getByText("2 execuções")).toBeInTheDocument();
  expect(within(row).getByText("Casa")).toBeInTheDocument();
});

test("a rotina que ainda nao disparou aparece sem status e sem execucoes", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Rotinas" });

  const row = within(group("Rotinas")).getByRole("link", { name: /^Backup semanal/ });
  expect(within(row).getByText("Aguardando o primeiro disparo")).toBeInTheDocument();
  expect(within(row).getByText("sem execuções")).toBeInTheDocument();
});

test("a gaveta de Finalizadas abre ao clicar", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Finalizadas" });

  fireEvent.click(screen.getByRole("button", { name: /Finalizadas/ }));

  expect(titles(group("Finalizadas"))).toEqual(["pesquise passagens"]);
});

test("o icone da situacao abre a escolha e trocar move a linha de grupo, gravando na thread (PUT)", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Aguardando revisão" });

  const row = within(group("Recentes")).getByRole("button", { name: "Situação de “resuma os e-mails”: Sem marcação" }).closest("li") as HTMLElement;
  fireEvent.click(within(row).getByRole("button", { name: /Situação de/ }));
  const list = within(row).getByRole("listbox", { name: "Situação da thread" });
  expect(within(list).getAllByRole("option").map((option) => option.textContent)).toEqual(["Aguardar revisão", "Reservar", "Finalizar", "Sem marcação"]);
  expect(within(list).getByRole("option", { name: "Sem marcação" })).toHaveAttribute("aria-selected", "true");
  fireEvent.click(within(list).getByRole("option", { name: "Reservar" }));

  // A linha muda de grupo na hora e a decisao vai para a thread.
  expect(titles(await screen.findByRole("region", { name: "Reservados" }))).toEqual(["resuma os e-mails"]);
  expect(screen.queryByRole("region", { name: "Recentes" })).toBeNull();
  await waitFor(() => expect(putCalls().map((call) => [call.pathname, call.body])).toEqual([["/api/threads/t-recent/situation", { situation: "reserved" }]]));
  expect(screen.queryByRole("listbox")).toBeNull();
});

test("Sem marcacao limpa a situacao: a thread volta a Recentes e a rotina a Rotinas, onde a opcao se chama Padrao (Rotinas)", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Aguardando revisão" });

  fireEvent.click(screen.getByRole("button", { name: "Situação de “organize a semana”: Aguardando revisão" }));
  fireEvent.click(screen.getByRole("option", { name: "Sem marcação" }));
  expect(titles(await screen.findByRole("region", { name: "Recentes" })).sort()).toEqual(["organize a semana", "resuma os e-mails"]);
  expect(screen.queryByRole("region", { name: "Aguardando revisão" })).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Situação de “Resumo da manhã”: Padrão (Rotinas)" }));
  expect(screen.getByRole("option", { name: "Padrão (Rotinas)" })).toHaveAttribute("aria-selected", "true");
  fireEvent.click(screen.getByRole("option", { name: "Finalizar" }));
  // Finalizadas abre recolhida: a linha que chega a ela so aparece com a gaveta aberta.
  fireEvent.click(await screen.findByRole("button", { name: /Finalizadas/ }));
  expect(titles(group("Finalizadas")).sort()).toEqual(["Resumo da manhã", "pesquise passagens"]);

  fireEvent.click(screen.getByRole("button", { name: "Situação de “Resumo da manhã”: Finalizada" }));
  fireEvent.click(screen.getByRole("option", { name: "Padrão (Rotinas)" }));
  await waitFor(() => expect(titles(group("Rotinas"))).toContain("Resumo da manhã"));
  expect(putCalls().map((call) => call.body)).toEqual([{ situation: null }, { situation: "finished" }, { situation: null }]);
});

test("escolher a situacao que a linha ja tem nao grava nada", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Aguardando revisão" });

  fireEvent.click(screen.getByRole("button", { name: "Situação de “organize a semana”: Aguardando revisão" }));
  fireEvent.click(screen.getByRole("option", { name: "Aguardar revisão" }));

  expect(screen.queryByRole("listbox")).toBeNull();
  expect(putCalls()).toHaveLength(0);
});

test("a situacao que o servidor recusa volta ao que era e avisa", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Aguardando revisão" });

  net.authedFetch.mockImplementationOnce(async () => { throw new Error("offline"); });
  fireEvent.click(screen.getByRole("button", { name: "Situação de “organize a semana”: Aguardando revisão" }));
  fireEvent.click(screen.getByRole("option", { name: "Finalizar" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível guardar a situação");
  expect(titles(group("Aguardando revisão"))).toEqual(["organize a semana"]);
  expect(within(group("Finalizadas")).queryByText("organize a semana")).toBeNull();
});

test("o balao da thread de chat abre o chat no turno da ultima execucao, sem sair da lista", async () => {
  install({
    "agent-runs": [
      agentRunFixture({ id: "r1", threadId: "t-chat", conversationId: "t-chat", prompt: "oi", status: "succeeded", createdAt: "2026-12-11T09:00:00.000Z" }),
      agentRunFixture({ id: "r2", threadId: "t-chat", conversationId: "t-chat", prompt: "e agora?", status: "succeeded", createdAt: "2026-12-11T09:30:00.000Z" }),
    ],
    "agent-threads": [threadFixture({ id: "t-chat", kind: "chat" })],
  });
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Recentes" });

  const opened: unknown[] = [];
  const onOpen = (event: Event) => opened.push((event as CustomEvent<HubOpenDetail>).detail);
  window.addEventListener(hubOpenEvent, onOpen);
  fireEvent.click(within(rowOf(/^oi/)).getByRole("link", { name: "Conversa de “oi”" }));
  window.removeEventListener(hubOpenEvent, onOpen);

  expect(opened).toEqual([{ conversation: { id: "t-chat", runId: "r2" } }]);
});

test("o balao das threads que nao sao chat leva a conversa de leitura, na ultima execucao, e o titulo segue para o detalhe", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Aguardando revisão" });

  const row = rowOf(/^resuma os e-mails/);
  expect(within(row).getByRole("link", { name: "Conversa de “resuma os e-mails”" })).toHaveAttribute("href", "/user-1/execucoes/threads/t-recent/conversa#exec-r3");
  expect(within(row).getByRole("link", { name: /^resuma os e-mails/ })).toHaveAttribute("href", "/user-1/execucoes/threads/t-recent");
  // A rotina que ainda nao disparou nao tem conversa a ler.
  expect(within(rowOf(/^Backup semanal/)).queryByRole("link", { name: /^Conversa de/ })).toBeNull();
});

test("a thread aguardando resposta tem o balao Responder em ambar, que abre o chat no turno com o foco no campo", async () => {
  install({
    "agent-runs": [agentRunFixture({ id: "r9", threadId: "t-ask", conversationId: "t-ask", prompt: "qual o dia?", status: "awaiting_user", createdAt: "2026-12-11T09:00:00.000Z" })],
    "agent-threads": [threadFixture({ id: "t-ask", kind: "chat" })],
  });
  render(<ThreadsScreen userId="user-1" />);
  const recent = await screen.findByRole("region", { name: "Recentes" });

  const opened: unknown[] = [];
  const onOpen = (event: Event) => opened.push((event as CustomEvent<HubOpenDetail>).detail);
  window.addEventListener(hubOpenEvent, onOpen);
  const reply = within(recent).getByRole("link", { name: "Responder em “qual o dia?”" });
  expect(reply).toHaveTextContent("Responder");
  expect(reply).toHaveAttribute("data-reply", "true");
  fireEvent.click(reply);
  window.removeEventListener(hubOpenEvent, onOpen);

  expect(opened).toEqual([{ conversation: { id: "t-ask", runId: "r9", focus: true } }]);
});

test("sem thread ativa nao ha faixa Em andamento", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Aguardando revisão" });

  expect(screen.queryByRole("region", { name: "Em andamento" })).toBeNull();
  expect(screen.queryByText("Em andamento")).toBeNull();
});

test("Em andamento aceita threads de qualquer tipo, pelo status da ultima execucao, e vem antes dos grupos", async () => {
  install({
    "agent-runs": [
      agentRunFixture({ id: "a1", threadId: "t-fila", prompt: "na fila", status: "queued", projectId: "p-casa", createdAt: "2026-12-11T09:00:00.000Z" }),
      agentRunFixture({ id: "a2", threadId: "t-roda", kind: "scheduled-run", prompt: "rodando", status: "running", projectId: "p-casa", createdAt: "2026-12-11T09:10:00.000Z" }),
      agentRunFixture({ id: "a3", threadId: "t-pergunta", conversationId: "t-pergunta", prompt: "qual o dia?", status: "awaiting_user", projectId: "p-casa", createdAt: "2026-12-11T09:20:00.000Z" }),
      agentRunFixture({ id: "a4", threadId: "t-pronta", prompt: "pronta", status: "succeeded", projectId: "p-casa", createdAt: "2026-12-11T09:30:00.000Z" }),
    ],
    "agent-threads": [threadFixture({ id: "t-pergunta", kind: "chat" })],
  });
  render(<ThreadsScreen userId="user-1" />);

  const strip = await screen.findByRole("region", { name: "Em andamento" });
  expect(within(strip).getByRole("heading", { name: /Em andamento/ })).toHaveTextContent("3");
  expect(titles(strip)).toEqual(["qual o dia?", "rodando", "na fila"]);
  const waiting = within(strip).getByRole("link", { name: /^qual o dia\?/ });
  expect(waiting).toHaveAttribute("href", "/user-1/execucoes/threads/t-pergunta");
  expect(within(waiting).getByText("Aguardando resposta")).toBeInTheDocument();
  expect(within(strip).getByRole("link", { name: /^rodando/ })).toHaveTextContent("Em andamento");
  expect(within(strip).getByRole("link", { name: /^na fila/ })).toHaveTextContent("Na fila");
  // A faixa vem antes dos grupos.
  expect(strip.compareDocumentPosition(screen.getByRole("region", { name: "Recentes" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("o seta da faixa abre a conversa no momento atual: o chat no turno, ou a leitura da thread", async () => {
  install({
    "agent-runs": [
      agentRunFixture({ id: "a2", threadId: "t-roda", kind: "scheduled-run", prompt: "rodando", status: "running", createdAt: "2026-12-11T09:10:00.000Z" }),
      agentRunFixture({ id: "a3", threadId: "t-pergunta", conversationId: "t-pergunta", prompt: "qual o dia?", status: "awaiting_user", createdAt: "2026-12-11T09:20:00.000Z" }),
    ],
    "agent-threads": [threadFixture({ id: "t-pergunta", kind: "chat" })],
  });
  render(<ThreadsScreen userId="user-1" />);
  const strip = await screen.findByRole("region", { name: "Em andamento" });

  expect(within(strip).getByRole("link", { name: "Abrir a conversa de “rodando”" })).toHaveAttribute("href", "/user-1/execucoes/threads/t-roda/conversa#exec-a2");
  const opened: unknown[] = [];
  const onOpen = (event: Event) => opened.push((event as CustomEvent<HubOpenDetail>).detail);
  window.addEventListener(hubOpenEvent, onOpen);
  fireEvent.click(within(strip).getByRole("link", { name: "Abrir a conversa de “qual o dia?”" }));
  window.removeEventListener(hubOpenEvent, onOpen);

  expect(opened).toEqual([{ conversation: { id: "t-pergunta", runId: "a3" } }]);
});

/** A lista com a gaveta de filtros da barra aberta (a que Tarefas, Agenda e Artefatos usam): a busca e as fichas moram nela. */
function renderWithDrawer() {
  render(
    <>
      <ThreadsScreen userId="user-1" />
      <SectionMenu id="menu-execucoes" section="threads" title="Execuções" open onClose={() => {}} />
    </>,
  );
  return within(screen.getByRole("region", { name: "Opções de execuções" }));
}
const search = (drawer: ReturnType<typeof within>, text: string) => fireEvent.change(drawer.getByRole("searchbox", { name: "Buscar nas execuções" }), { target: { value: text } });
const chip = (drawer: ReturnType<typeof within>, name: string) => drawer.getByRole("button", { name });

test("a lista mantem a barra inferior, de onde a gaveta de filtros abre (o detalhe da thread a esconde)", async () => {
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("region", { name: "Aguardando revisão" });

  expect(screen.getByRole("main")).toHaveAttribute("data-keeps-bar", "true");
});

test("a gaveta de filtros tem a busca e uma ficha por projeto, e o titulo conta as threads", async () => {
  const drawer = renderWithDrawer();
  await screen.findByRole("region", { name: "Aguardando revisão" });

  expect(drawer.getByRole("heading", { name: /Execuções/ })).toHaveTextContent("5");
  expect(drawer.getByRole("group", { name: "Projeto" })).toBeInTheDocument();
  expect(chip(drawer, "Casa")).toHaveAttribute("aria-pressed", "false");
  expect(chip(drawer, "Trabalho")).toHaveAttribute("aria-pressed", "false");
  expect(drawer.getByRole("searchbox", { name: "Buscar nas execuções" })).toBeInTheDocument();
  expect(drawer.queryByRole("button", { name: "Limpar filtros" })).toBeNull();
});

test("a busca por titulo e a ficha de projeto filtram as threads em todos os grupos", async () => {
  const drawer = renderWithDrawer();
  await screen.findByRole("region", { name: "Aguardando revisão" });

  fireEvent.click(chip(drawer, "Trabalho"));
  expect(screen.queryByRole("region", { name: "Aguardando revisão" })).toBeNull();
  expect(screen.queryByRole("region", { name: "Rotinas" })).toBeNull();
  expect(titles(group("Recentes"))).toEqual(["resuma os e-mails"]);
  expect(drawer.getByRole("heading", { name: /Execuções/ })).toHaveTextContent("1 de 5");
  expect(drawer.getByRole("button", { name: "Limpar filtros" })).toBeInTheDocument();

  fireEvent.click(chip(drawer, "Trabalho"));
  fireEvent.click(chip(drawer, "Casa"));
  expect(screen.queryByRole("region", { name: "Recentes" })).toBeNull();
  expect(titles(group("Aguardando revisão"))).toEqual(["organize a semana"]);
  search(drawer, "manhã");
  expect(screen.queryByRole("region", { name: "Aguardando revisão" })).toBeNull();
  expect(titles(group("Rotinas"))).toEqual(["Resumo da manhã"]);
});

test("Limpar volta a lista inteira", async () => {
  const drawer = renderWithDrawer();
  await screen.findByRole("region", { name: "Aguardando revisão" });

  fireEvent.click(chip(drawer, "Trabalho"));
  search(drawer, "e-mails");
  expect(titles(group("Recentes"))).toEqual(["resuma os e-mails"]);
  fireEvent.click(drawer.getByRole("button", { name: "Limpar filtros" }));

  expect(titles(group("Aguardando revisão"))).toEqual(["organize a semana"]);
  expect(titles(group("Rotinas"))).toEqual(["Backup semanal", "Resumo da manhã"]);
  expect(titles(group("Recentes"))).toEqual(["resuma os e-mails"]);
  expect(drawer.getByRole("searchbox", { name: "Buscar nas execuções" })).toHaveValue("");
  expect(chip(drawer, "Trabalho")).toHaveAttribute("aria-pressed", "false");
});

test("sem resultado a lista diz que nada combina e oferece limpar", async () => {
  const drawer = renderWithDrawer();
  await screen.findByRole("region", { name: "Aguardando revisão" });

  search(drawer, "nada disso existe");
  expect(await screen.findByText("Nenhuma thread encontrada")).toBeInTheDocument();
  expect(screen.getByText("Nada combina com a busca ou o projeto escolhido.")).toBeInTheDocument();
  fireEvent.click(within(screen.getByRole("main")).getByRole("button", { name: "Limpar filtros" }));

  expect(titles(group("Aguardando revisão"))).toEqual(["organize a semana"]);
  expect(drawer.getByRole("searchbox", { name: "Buscar nas execuções" })).toHaveValue("");
});

test("a faixa Em andamento continua mostrando o que anda, com filtro e ate quando nada combina", async () => {
  install({
    "agent-runs": [
      agentRunFixture({ id: "a1", threadId: "t-roda", prompt: "rodando agora", status: "running", projectId: "p-trabalho", createdAt: "2026-12-11T09:10:00.000Z" }),
      agentRunFixture({ id: "a2", threadId: "t-casa", prompt: "arrume a casa", status: "succeeded", projectId: "p-casa", createdAt: "2026-12-11T09:20:00.000Z" }),
    ],
    "agent-threads": [],
  });
  const drawer = renderWithDrawer();
  await screen.findByRole("region", { name: "Em andamento" });

  fireEvent.click(chip(drawer, "Casa"));
  expect(titles(screen.getByRole("region", { name: "Em andamento" }))).toEqual(["rodando agora"]);
  expect(titles(group("Recentes"))).toEqual(["arrume a casa"]);

  search(drawer, "nada disso existe");
  expect(await screen.findByText("Nenhuma thread encontrada")).toBeInTheDocument();
  expect(titles(screen.getByRole("region", { name: "Em andamento" }))).toEqual(["rodando agora"]);
});

test("sem nenhuma thread o aviso leva ao assistente; lista que nao carrega mostra o erro e Tentar de novo recarrega", async () => {
  install({ "agent-runs": [], "agent-threads": [] });
  const first = render(<ThreadsScreen userId="user-1" />);
  expect(await screen.findByText("Nenhuma execução ainda")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Abrir o assistente" })).toHaveAttribute("href", "/user-1/assistente");
  first.unmount();

  net.authedFetch.mockReset();
  net.authedFetch.mockRejectedValueOnce(new Error("offline"));
  net.authedFetch.mockImplementation(api.authedFetch);
  net.authedFetch.mockRejectedValueOnce(new Error("offline"));
  render(<ThreadsScreen userId="user-1" />);
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});
