import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { RequestDto, RequestTurnDto } from "@repo/contracts";
import { hubOpenEvent } from "@/components/hub/hub-open";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { advanceRequest, requestFixture, requestsArea } from "@/test/fake-api/requests";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }), usePathname: () => "/user-1/tarefas/chat-1" }));
const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const { ChatTaskDetailView } = await import("./ChatTaskDetailView");

let api: FakeApi;

function turn(overrides: Partial<RequestTurnDto> & { id: string }): RequestTurnDto {
  return {
    route: "steps",
    status: "completed",
    text: "mensagem",
    createdAt: "2026-11-28T07:42:00-03:00",
    finishedAt: "2026-11-28T07:43:00-03:00",
    steps: [],
    entities: [],
    ...overrides,
  };
}

/** A conversa como a API de pedidos a devolve (com os turnos): é a única coisa que a tela lê. */
function seed(request: Partial<RequestDto>, hermes: "on" | "off" = "off", model: "on" | "off" = "off") {
  const turns = request.turns ?? [
    turn({ id: "t1", text: "Monte meus treinos da semana: força na terça e na quinta." }),
    turn({ id: "t2", text: "Troque a quinta", createdAt: "2026-11-28T08:00:00-03:00", finishedAt: "2026-11-28T08:04:00-03:00" }),
  ];
  api = createFakeApi({
    areas: [requestsArea({ hermes, model })],
    seed: {
      requests: [requestFixture({
        id: "chat-1", kind: "chat", status: "completed", situation: "reviewed", title: "Treinos da semana",
        createdAt: "2026-11-28T07:42:00-03:00", updatedAt: "2026-11-28T08:04:00-03:00", turns, ...request,
      })],
    },
  });
  net.authedFetch.mockImplementation(api.authedFetch);
}

function openedDetail(listener: ReturnType<typeof vi.fn>) {
  const first = listener.mock.calls[0]?.[0];
  return first instanceof CustomEvent ? first.detail : undefined;
}

function view() {
  return render(<ChatTaskDetailView userId="user-1" conversationId="chat-1" />);
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-11-28T15:00:00-03:00"));
});
afterEach(() => vi.useRealTimers());

test("a conversa terminada: topo com situacao e status, previa e informacoes, sem as secoes do detalhe de agente", async () => {
  seed({});
  view();

  expect(await screen.findByRole("heading", { level: 1, name: "Treinos da semana" })).toBeInTheDocument();
  expect(screen.getByText("chat")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Revisada. Mudar situação" })).toBeInTheDocument();
  expect(screen.getByText("Concluído")).toBeInTheDocument();

  const conversation = screen.getByRole("region", { name: "Conversa" });
  expect(within(conversation).getByText("2 turnos")).toBeInTheDocument();
  expect(within(conversation).getByText("primeiro pedido · 07:42")).toBeInTheDocument();
  expect(within(conversation).getByText("Monte meus treinos da semana: força na terça e na quinta.")).toBeInTheDocument();
  expect(within(conversation).getByText("Continuar de onde parou")).toBeInTheDocument();
  expect(within(conversation).getByText("08:04")).toBeInTheDocument();

  for (const old of ["Entradas", "Passos", "Sessão"]) {
    expect(screen.queryByRole("heading", { name: old })).not.toBeInTheDocument();
  }
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
});

test("a previa abre o chat com a conversa desta tarefa carregada", async () => {
  const opened = vi.fn();
  window.addEventListener(hubOpenEvent, opened);
  seed({});
  view();
  fireEvent.click(await screen.findByRole("button", { name: "Continuar a conversa de onde parou" }));
  window.removeEventListener(hubOpenEvent, opened);
  expect(opened).toHaveBeenCalledTimes(1);
  expect(openedDetail(opened)).toEqual({ conversation: { id: "chat-1", hermes: false } });
});

test("a conversa do Hermes pede o chat no modo dele", async () => {
  const opened = vi.fn();
  window.addEventListener(hubOpenEvent, opened);
  seed({ route: "hermes" }, "on");
  view();
  fireEvent.click(await screen.findByRole("button", { name: "Continuar a conversa de onde parou" }));
  window.removeEventListener(hubOpenEvent, opened);
  expect(openedDetail(opened)).toEqual({ conversation: { id: "chat-1", hermes: true } });
});

test("o turno rodando: sem controle de situacao, com o passo em curso e 'agora' na previa", async () => {
  seed({
    status: "running", situation: undefined, progress: "Editando a tarefa de quinta",
    turns: [turn({ id: "t1", text: "Monte meus treinos" }), turn({ id: "t2", status: "running", finishedAt: undefined })],
  });
  view();

  expect(await screen.findByText("Trabalhando")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Mudar situação/ })).not.toBeInTheDocument();
  const conversation = screen.getByRole("region", { name: "Conversa" });
  const progress = within(conversation).getByText("Editando a tarefa de quinta");
  expect(progress).toBeInTheDocument();
  // O símbolo do passo em curso gira (`chat-task-detail.module.css`, fora com o movimento reduzido do sistema).
  expect(progress.parentElement?.querySelector("svg[data-spin]")).not.toBeNull();
  expect(within(conversation).getByText("agora")).toBeInTheDocument();
});

test("o passo em curso acompanha a releitura e some quando o turno termina", async () => {
  seed({ status: "running", situation: undefined, progress: "Lendo a agenda", turns: [turn({ id: "t1", status: "running", finishedAt: undefined })] });
  view();
  expect(await screen.findByText("Lendo a agenda")).toBeInTheDocument();

  advanceRequest(api, "chat-1", { status: "completed", situation: "reviewed", progress: undefined, turns: [turn({ id: "t1" })] });
  await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
  await waitFor(() => expect(screen.queryByText("Lendo a agenda")).not.toBeInTheDocument());
  expect(screen.getByText("Concluído")).toBeInTheDocument();
});

const SONNET = { provider: "anthropic", model: "claude-sonnet-5-5" } as const;

/** As linhas dos modelos, na ordem: as marcas (o Hermes, quando foi ele, e o provedor), pelo nome acessivel, e o nome do modelo. */
function modelsIn(info: HTMLElement) {
  return within(within(info).getByRole("list", { name: "Modelos usados" })).getAllByRole("listitem").map((item) => [
    within(item).getAllByRole("img").map((mark) => mark.getAttribute("aria-label") ?? mark.getAttribute("alt")).join(" + "),
    item.textContent,
  ]);
}

test("informacoes: a linha Modelos com a marca do provedor e o nome do modelo, projeto, sem as datas", async () => {
  seed({ turns: [turn({ id: "t1", answeredBy: SONNET })] }, "off", "on");
  view();
  const info = await screen.findByRole("region", { name: "Informações" });
  await waitFor(() => expect(modelsIn(info)).toEqual([["Anthropic", "Sonnet 5.5"]]));
  expect(within(info).getByText("Modelos")).toBeInTheDocument();
  expect(within(info).queryByText("Provedor")).not.toBeInTheDocument();
  expect(within(info).queryByText(/hoje,/)).not.toBeInTheDocument();
  expect(within(info).getByText("diario")).toBeInTheDocument();
});

test("as Informacoes nao tem Tags: a conversa nao as tem", async () => {
  seed({});
  view();
  const info = await screen.findByRole("region", { name: "Informações" });
  expect(within(info).queryByText("Tags")).not.toBeInTheDocument();
});

test("o Registro fecha o detalhe com a criacao e a ultima alteracao", async () => {
  seed({});
  view();
  const record = await screen.findByRole("region", { name: "Registro" });
  expect(within(record).getByText("hoje, 07:42")).toBeInTheDocument();
  expect(within(record).getByText("hoje, 08:04")).toBeInTheDocument();
  const info = screen.getByRole("region", { name: "Informações" });
  expect(info.compareDocumentPosition(record) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("com o turno rodando, a ultima alteracao no Registro e 'agora'", async () => {
  seed({ status: "running", situation: undefined, turns: [turn({ id: "t1", status: "running", finishedAt: undefined })] });
  view();
  const record = await screen.findByRole("region", { name: "Registro" });
  expect(within(record).getByText("agora")).toBeInTheDocument();
});

test("a conversa com varios modelos lista cada um uma vez, na ordem em que apareceu, com o Hermes antes do provedor", async () => {
  const hermes = { provider: "openrouter", model: "deepseek/deepseek-v4.1-flash", hermes: true } as const;
  seed({
    turns: [
      turn({ id: "t1", answeredBy: SONNET }),
      turn({ id: "t2", route: "hermes", answeredBy: hermes }),
      turn({ id: "t3", answeredBy: SONNET }),
      // O mesmo modelo por outro provedor e outro par.
      turn({ id: "t4", route: "model", answeredBy: { provider: "openrouter", model: "claude-sonnet-5-5" } }),
      turn({ id: "t5", route: "model", answeredBy: { provider: "openai", model: "gpt-6.2-sol" } }),
      // Sem o nome do modelo (o Hermes pode nao dizer) nao ha o que listar: o provedor nao e um modelo.
      turn({ id: "t6", route: "hermes", answeredBy: { provider: "openrouter", hermes: true } }),
      // O mesmo modelo, pelo mesmo provedor, sem o Hermes e outra linha.
      turn({ id: "t7", route: "model", answeredBy: { provider: "openrouter", model: "deepseek/deepseek-v4.1-flash" } }),
    ],
  }, "off", "on");
  view();
  const info = await screen.findByRole("region", { name: "Informações" });
  await waitFor(() => expect(modelsIn(info)).toEqual([
    ["Anthropic", "Sonnet 5.5"],
    ["Hermes + OpenRouter", "deepseek/deepseek-v4.1-flash"],
    ["OpenRouter", "claude-sonnet-5-5"],
    ["OpenAI", "GPT 6.2 Sol"],
    ["OpenRouter", "deepseek/deepseek-v4.1-flash"],
  ]));
});

test("um modelo que o servidor nao oferece mais aparece pelo id", async () => {
  seed({ turns: [turn({ id: "t1", answeredBy: { provider: "openrouter", model: "vendor/modelo-antigo" } })] });
  view();
  const info = await screen.findByRole("region", { name: "Informações" });
  expect(within(info).getByText("vendor/modelo-antigo")).toBeInTheDocument();
});

test("a conversa do Hermes que nao diz o modelo fica sem a linha Modelos, e nunca mostra o provedor no lugar", async () => {
  seed({ route: "hermes", model: { ...SONNET, effort: "medium" }, turns: [turn({ id: "t1", route: "hermes", answeredBy: { provider: "openrouter" } })] });
  view();
  const info = await screen.findByRole("region", { name: "Informações" });
  expect(within(info).queryByText("Modelos")).not.toBeInTheDocument();
  expect(within(info).queryByText("OpenRouter")).not.toBeInTheDocument();
  expect(within(info).queryByRole("img", { name: "Conversa com o Hermes" })).not.toBeInTheDocument();
  expect(within(info).getByText("diario")).toBeInTheDocument();
});

test("sem nenhum modelo que respondeu, a linha Modelos some, sem supor um", async () => {
  seed({ model: { ...SONNET, effort: "medium" } });
  view();
  const info = await screen.findByRole("region", { name: "Informações" });
  expect(within(info).queryByText("Modelos")).not.toBeInTheDocument();
  expect(within(info).queryByText("Anthropic")).not.toBeInTheDocument();
});

test("a conversa de um turno so", async () => {
  seed({ turns: [turn({ id: "t1", text: "Oi" })] });
  view();
  expect(await screen.findByText("1 turno")).toBeInTheDocument();
});

test("a chave Pular revisão saiu das Informações: Revisada e Guardada moram embaixo da última resposta do chat", async () => {
  seed({});
  view();
  const info = await screen.findByRole("region", { name: "Informações" });

  expect(within(info).queryByRole("switch")).not.toBeInTheDocument();
  expect(screen.queryByText("Pular revisão")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Guardar" })).not.toBeInTheDocument();
});

const CLAUDE_LOCAL = { provider: "anthropic", model: "claude-opus-5" } as const;

/** O chat local (ADR 0032): a conversa tem a rota `local`, com o Claude da maquina de origem. */
function seedLocal() {
  seed({
    route: "local", situation: "to_review",
    turns: [turn({ id: "t1", route: "local", text: "Ajuste o desktop", message: "Ajustei.", answeredBy: CLAUDE_LOCAL })],
  });
}

test("o chat local diz a rota Claude (local) nas Informacoes, ao lado do modelo que respondeu", async () => {
  seedLocal();
  view();
  const info = await screen.findByRole("region", { name: "Informações" });
  expect(within(info).getByText("Rota")).toBeInTheDocument();
  expect(within(info).getByText("Claude (local)")).toBeInTheDocument();
  await waitFor(() => expect(modelsIn(info)).toEqual([["Anthropic", "claude-opus-5"]]));
});

test("o chat comum nao tem a linha Rota", async () => {
  seed({});
  view();
  const info = await screen.findByRole("region", { name: "Informações" });
  expect(within(info).queryByText("Rota")).not.toBeInTheDocument();
});

test("o chat local e so leitura: a faixa leva a ler a conversa e explica que so o computador de origem a continua", async () => {
  const opened = vi.fn();
  window.addEventListener(hubOpenEvent, opened);
  seedLocal();
  view();
  const conversation = await screen.findByRole("region", { name: "Conversa" });
  expect(within(conversation).queryByText("Continuar de onde parou")).not.toBeInTheDocument();
  expect(within(conversation).getByText(/Só o computador de origem continua esta conversa/)).toBeInTheDocument();
  fireEvent.click(within(conversation).getByRole("button", { name: "Ler a conversa" }));
  window.removeEventListener(hubOpenEvent, opened);
  expect(openedDetail(opened)).toEqual({ conversation: { id: "chat-1", hermes: false } });
});

test("a situacao do chat local continua mudando no topo do detalhe", async () => {
  seedLocal();
  view();
  expect(await screen.findByRole("button", { name: "Para revisar. Mudar situação" })).toBeInTheDocument();
});

/** As chamadas que a tela fez a API: o metodo e o caminho de cada uma. */
function calls(): string[] {
  return net.authedFetch.mock.calls.map(([path, init]) => `${(init as RequestInit | undefined)?.method ?? "GET"} ${String(path).replace(/^https?:\/\/[^/]+/, "")}`);
}

test("a tela le so a conversa (GET /api/requests/:id), nunca a tarefa", async () => {
  seed({});
  view();
  await screen.findByRole("heading", { level: 1, name: "Treinos da semana" });
  expect(calls()).toContain("GET /api/requests/chat-1");
  expect(calls().filter((call) => call.includes("/api/tasks"))).toEqual([]);
});

test("mudar a situacao no topo grava pela conversa (skip-review), nao pela tarefa", async () => {
  seed({ situation: "reviewed" });
  view();
  fireEvent.click(await screen.findByRole("button", { name: "Revisada. Mudar situação" }));
  fireEvent.click(await screen.findByRole("option", { name: /Guardada/ }));

  expect(await screen.findByRole("button", { name: "Guardada. Mudar situação" })).toBeInTheDocument();
  expect(calls()).toContain("PUT /api/requests/chat-1/skip-review");
  expect(calls().filter((call) => call.includes("/api/tasks"))).toEqual([]);
});

test("a gravacao da situacao que falha volta a anterior e avisa", async () => {
  seed({ situation: "reviewed" });
  view();
  const picker = await screen.findByRole("button", { name: "Revisada. Mudar situação" });
  api.failNext("PUT", "/api/requests/chat-1/skip-review", 500);
  fireEvent.click(picker);
  fireEvent.click(await screen.findByRole("option", { name: /Guardada/ }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível mudar a situação");
  expect(screen.getByRole("button", { name: "Revisada. Mudar situação" })).toBeInTheDocument();
});

test("o voltar e o link do projeto levam a lugares que existem para a conversa", async () => {
  seed({});
  view();
  const back = await screen.findByRole("link", { name: "Voltar para Lista de tarefas" });
  expect(back).toHaveAttribute("href", "/user-1/tarefas");
  expect(screen.getByRole("link", { name: /diario/ }).getAttribute("href")).toContain("de=%2Fuser-1%2Fconversas%2Fchat-1");
});

test("a conversa que nao existe mostra 'Conversa nao encontrada'", async () => {
  seed({});
  render(<ChatTaskDetailView userId="user-1" conversationId="nao-existe" />);
  expect(await screen.findByText("Conversa não encontrada.")).toBeInTheDocument();
});
