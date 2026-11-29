import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { RequestDto, RequestTurnDto, TaskDto } from "@repo/contracts";
import { hubOpenEvent } from "@/components/hub/hub-open";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { advanceRequest, requestFixture, requestsArea } from "@/test/fake-api/requests";
import { taskFixture } from "@/test/fake-api/tasks";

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

/** A conversa: tarefa (o que a página lê) e pedido (o que a API de pedidos devolve, com os turnos). */
function seed(task: Partial<TaskDto>, request: Partial<RequestDto>, hermes: "on" | "off" = "off", model: "on" | "off" = "off") {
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
  return taskFixture({
    id: "chat-1", actor: "agent", kind: "chat", status: "completed", name: "Treinos da semana", tags: ["treino"],
    createdAt: "2026-11-28T07:42:00-03:00", updatedAt: "2026-11-28T08:04:00-03:00", ...task,
  });
}

function openedDetail(listener: ReturnType<typeof vi.fn>) {
  const first = listener.mock.calls[0]?.[0];
  return first instanceof CustomEvent ? first.detail : undefined;
}

function view(task: TaskDto) {
  return render(<ChatTaskDetailView userId="user-1" task={task} onChanged={async () => {}} onPull={async () => {}} />);
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-11-28T15:00:00-03:00"));
});
afterEach(() => vi.useRealTimers());

test("a conversa terminada: topo com situacao e status, previa e informacoes, sem as secoes do detalhe de agente", async () => {
  view(seed({}, {}));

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
  view(seed({}, {}));
  fireEvent.click(await screen.findByRole("button", { name: "Continuar a conversa de onde parou" }));
  window.removeEventListener(hubOpenEvent, opened);
  expect(opened).toHaveBeenCalledTimes(1);
  expect(openedDetail(opened)).toEqual({ conversation: { id: "chat-1", hermes: false } });
});

test("a conversa do Hermes pede o chat no modo dele", async () => {
  const opened = vi.fn();
  window.addEventListener(hubOpenEvent, opened);
  view(seed({ hermes: true }, {}, "on"));
  fireEvent.click(await screen.findByRole("button", { name: "Continuar a conversa de onde parou" }));
  window.removeEventListener(hubOpenEvent, opened);
  expect(openedDetail(opened)).toEqual({ conversation: { id: "chat-1", hermes: true } });
});

test("o turno rodando: sem controle de situacao, com o passo em curso e 'agora' na previa", async () => {
  view(seed(
    { status: "running" },
    {
      status: "running", situation: undefined, progress: "Editando a tarefa de quinta",
      turns: [turn({ id: "t1", text: "Monte meus treinos" }), turn({ id: "t2", status: "running", finishedAt: undefined })],
    },
  ));

  expect(await screen.findByText("Trabalhando")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Mudar situação/ })).not.toBeInTheDocument();
  const conversation = screen.getByRole("region", { name: "Conversa" });
  expect(within(conversation).getByText("Editando a tarefa de quinta")).toBeInTheDocument();
  expect(within(conversation).getByText("agora")).toBeInTheDocument();
});

test("o passo em curso acompanha a releitura e some quando o turno termina", async () => {
  view(seed({ status: "running" }, { status: "running", situation: undefined, progress: "Lendo a agenda", turns: [turn({ id: "t1", status: "running", finishedAt: undefined })] }));
  expect(await screen.findByText("Lendo a agenda")).toBeInTheDocument();

  advanceRequest(api, "chat-1", { status: "completed", situation: "reviewed", progress: undefined, turns: [turn({ id: "t1" })] });
  await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
  await waitFor(() => expect(screen.queryByText("Lendo a agenda")).not.toBeInTheDocument());
  expect(screen.getByText("Concluído")).toBeInTheDocument();
});

test("informacoes: provedor com a marca, projeto e tags, sem as datas", async () => {
  view(seed({ model: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" } }, {}));
  const info = await screen.findByRole("region", { name: "Informações" });
  expect(within(info).getByText("Anthropic")).toBeInTheDocument();
  expect(within(info).getByText("Modelo")).toBeInTheDocument();
  expect(within(info).queryByRole("img", { name: "Conversa com o Hermes" })).not.toBeInTheDocument();
  expect(within(info).queryByText(/hoje,/)).not.toBeInTheDocument();
  expect(within(info).getByText("diario")).toBeInTheDocument();
  expect(within(info).getByText("#treino")).toBeInTheDocument();
});

test("o Registro fecha o detalhe com a criacao e a ultima alteracao", async () => {
  view(seed({}, {}));
  const record = await screen.findByRole("region", { name: "Registro" });
  expect(within(record).getByText("hoje, 07:42")).toBeInTheDocument();
  expect(within(record).getByText("hoje, 08:04")).toBeInTheDocument();
  const info = screen.getByRole("region", { name: "Informações" });
  expect(info.compareDocumentPosition(record) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("com o turno rodando, a ultima alteracao no Registro e 'agora'", async () => {
  view(seed(
    { status: "running" },
    { status: "running", situation: undefined, turns: [turn({ id: "t1", status: "running", finishedAt: undefined })] },
  ));
  const record = await screen.findByRole("region", { name: "Registro" });
  expect(within(record).getByText("agora")).toBeInTheDocument();
});

test("a conversa com o Hermes mostra a marca do OpenRouter e o robo ao lado", async () => {
  view(seed({ hermes: true }, { route: "hermes", turns: [turn({ id: "t1", route: "hermes" })] }));
  const info = await screen.findByRole("region", { name: "Informações" });
  expect(within(info).getByText("OpenRouter")).toBeInTheDocument();
  expect(within(info).getByRole("img", { name: "Conversa com o Hermes" })).toBeInTheDocument();
});

test("o modelo aparece com o nome curto do seletor; fora da lista, com o proprio id", async () => {
  view(seed({ model: { provider: "openai", model: "gpt-6.2-sol", effort: "high" } }, {}, "off", "on"));
  const info = await screen.findByRole("region", { name: "Informações" });
  expect(await within(info).findByText("GPT 6.2 Sol")).toBeInTheDocument();
});

test("um modelo que o servidor nao oferece mais aparece pelo id", async () => {
  view(seed({ model: { provider: "openrouter", model: "vendor/modelo-antigo", effort: "low" } }, {}));
  const info = await screen.findByRole("region", { name: "Informações" });
  expect(within(info).getByText("vendor/modelo-antigo")).toBeInTheDocument();
});

test("o Hermes mostra o modelo que o rastro diz que respondeu", async () => {
  const trace = { route: "hermes" as const, status: "done" as const, entries: [], fields: [{ label: "Modelo", value: "nous/hermes-5" }] };
  view(seed({ hermes: true }, { route: "hermes", trace, turns: [turn({ id: "t1", route: "hermes", trace })] }, "on"));
  const info = await screen.findByRole("region", { name: "Informações" });
  expect(within(info).getByText("nous/hermes-5")).toBeInTheDocument();
});

test("o pedido que caiu no Hermes nao atribui a resposta ao modelo que a pessoa escolheu", async () => {
  view(seed(
    { model: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" } },
    { route: "hermes", turns: [turn({ id: "t1", route: "hermes" })] },
    "on",
  ));
  const info = await screen.findByRole("region", { name: "Informações" });
  expect(within(info).getByText("OpenRouter")).toBeInTheDocument();
  expect(within(info).getByRole("img", { name: "Conversa com o Hermes" })).toBeInTheDocument();
  expect(within(info).queryByText("Anthropic")).not.toBeInTheDocument();
  expect(within(info).queryByText("Modelo")).not.toBeInTheDocument();
});

test("sem saber quem respondeu, a linha Modelo some", async () => {
  view(seed({}, {}));
  const info = await screen.findByRole("region", { name: "Informações" });
  expect(within(info).queryByText("Modelo")).not.toBeInTheDocument();
});

test("sem escolha de modelo e sem Hermes, o provedor e o dos agentes do assistente: Anthropic", async () => {
  view(seed({}, {}));
  const info = await screen.findByRole("region", { name: "Informações" });
  expect(within(info).getByText("Anthropic")).toBeInTheDocument();
});

test("o modo modelo mostra o provedor escolhido", async () => {
  view(seed({ model: { provider: "openai", model: "gpt-6.2-sol", effort: "high" } }, { route: "model", turns: [turn({ id: "t1", route: "model" })] }));
  const info = await screen.findByRole("region", { name: "Informações" });
  expect(within(info).getByText("OpenAI")).toBeInTheDocument();
});

test("a conversa de um turno so", async () => {
  view(seed({}, { turns: [turn({ id: "t1", text: "Oi" })] }));
  expect(await screen.findByText("1 turno")).toBeInTheDocument();
});

test("a chave Pular revisão saiu das Informações: Revisada e Guardada moram embaixo da última resposta do chat", async () => {
  view(seed({}, {}));
  const info = await screen.findByRole("region", { name: "Informações" });

  expect(within(info).queryByRole("switch")).not.toBeInTheDocument();
  expect(screen.queryByText("Pular revisão")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Guardar" })).not.toBeInTheDocument();
});
