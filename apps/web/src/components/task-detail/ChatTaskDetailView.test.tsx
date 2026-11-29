import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { RequestDto, RequestTurnDto, TaskDto } from "@repo/contracts";
import { hubOpenEvent } from "@/components/hub/hub-open";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { getRequest } from "@/lib/api/requests";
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
function seed(task: Partial<TaskDto>, request: Partial<RequestDto>, hermes: "on" | "off" = "off") {
  const turns = request.turns ?? [
    turn({ id: "t1", text: "Monte meus treinos da semana: força na terça e na quinta." }),
    turn({ id: "t2", text: "Troque a quinta", createdAt: "2026-11-28T08:00:00-03:00", finishedAt: "2026-11-28T08:04:00-03:00" }),
  ];
  api = createFakeApi({
    areas: [requestsArea({ hermes })],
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

  for (const old of ["Entradas", "Passos", "Sessão", "Registro"]) {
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

test("informacoes: provedor com a marca, criada, atualizada, projeto e tags", async () => {
  view(seed({ model: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" } }, {}));
  const info = await screen.findByRole("region", { name: "Informações" });
  expect(within(info).getByText("Anthropic")).toBeInTheDocument();
  expect(within(info).queryByRole("img", { name: "Conversa com o Hermes" })).not.toBeInTheDocument();
  expect(within(info).getByText("hoje, 07:42")).toBeInTheDocument();
  expect(within(info).getByText("hoje, 08:04")).toBeInTheDocument();
  expect(within(info).getByText("diario")).toBeInTheDocument();
  expect(within(info).getByText("#treino")).toBeInTheDocument();
});

test("a conversa com o Hermes mostra a marca do OpenRouter e o robo ao lado", async () => {
  view(seed({ hermes: true }, { route: "hermes", turns: [turn({ id: "t1", route: "hermes" })] }));
  const info = await screen.findByRole("region", { name: "Informações" });
  expect(within(info).getByText("OpenRouter")).toBeInTheDocument();
  expect(within(info).getByRole("img", { name: "Conversa com o Hermes" })).toBeInTheDocument();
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

test("Pular revisao: a linha das informacoes vem ligada, com a dica de que cada turno concluído termina revisado", async () => {
  view(seed({}, {}));
  const info = await screen.findByRole("region", { name: "Informações" });

  expect(within(info).getByRole("switch", { name: "Pular revisão" })).toBeChecked();
  expect(within(info).getByText("Cada turno concluído termina revisado.")).toBeInTheDocument();
});

test("Pular revisao: desligar poe a situacao em para revisar na hora e grava na API; ligar de novo so liga a opcao", async () => {
  view(seed({}, { skipReview: true }));
  const chave = await screen.findByRole("switch", { name: "Pular revisão" });

  fireEvent.click(chave);

  expect(chave).not.toBeChecked();
  expect(screen.getByText("Cada turno termina para revisar.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Para revisar. Mudar situação" })).toBeInTheDocument();
  await waitFor(async () => expect(await getRequest("chat-1")).toMatchObject({ skipReview: false, situation: "to_review" }));

  fireEvent.click(chave);

  expect(chave).toBeChecked();
  expect(screen.getByText("Cada turno concluído termina revisado.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Para revisar. Mudar situação" })).toBeInTheDocument();
  await waitFor(async () => expect(await getRequest("chat-1")).toMatchObject({ skipReview: true, situation: "to_review" }));
});

test("Pular revisao: com o turno rodando desligar so muda a opcao, e o fim do turno e que decide a situacao", async () => {
  view(seed({ status: "running" }, { status: "running", situation: undefined, turns: [turn({ id: "t1", status: "running", finishedAt: undefined })] }));
  const chave = await screen.findByRole("switch", { name: "Pular revisão" });

  fireEvent.click(chave);

  expect(chave).not.toBeChecked();
  expect(screen.queryByRole("button", { name: /Mudar situação/ })).not.toBeInTheDocument();
  await waitFor(async () => expect(await getRequest("chat-1")).toMatchObject({ skipReview: false, status: "running" }));
  expect((await getRequest("chat-1")).situation).toBeUndefined();
});

test("Pular revisao: a gravacao que falha volta a chave e a situacao e avisa", async () => {
  view(seed({}, { skipReview: true }));
  const chave = await screen.findByRole("switch", { name: "Pular revisão" });
  api.failNext("PUT", "/api/requests/chat-1/skip-review", 500);

  fireEvent.click(chave);

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível mudar a opção. Tente novamente.");
  expect(chave).toBeChecked();
  expect(screen.getByRole("button", { name: "Revisada. Mudar situação" })).toBeInTheDocument();
});

test("Pular revisao: a conversa que o servidor devolve com a opcao desligada vem desligada", async () => {
  view(seed({}, { skipReview: false, situation: "to_review" }));
  const chave = await screen.findByRole("switch", { name: "Pular revisão" });

  expect(chave).not.toBeChecked();
  expect(screen.getByText("Cada turno termina para revisar.")).toBeInTheDocument();
});
