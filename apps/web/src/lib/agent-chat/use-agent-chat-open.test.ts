import { act, renderHook, waitFor } from "@testing-library/react";
import type { RequestDto, RequestTurnDto } from "@repo/contracts";
import { beforeEach, expect, test, vi } from "vitest";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { CLAUDE_CODE_PROVIDER, advanceRequest, modelOptionsFixture, requestFixture, requestsArea, PROVIDERS_FIXTURE } from "@/test/fake-api/requests";
import { resetModelSelectionStore } from "./model-selection-store";
import { useAgentChat } from "./use-agent-chat";

// Abrir uma conversa existente (a tarefa `chat`) no chat: os turnos viram mensagens e a pessoa continua nela.
const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

// O id de uma conversa: 26 caracteres, como a API falsa exige em `sessionId`.
const CHAT = "01JCHAT0000000000000000001";
const OTHER = "01JCHAT0000000000000000002";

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

const TURNS: RequestTurnDto[] = [
  turn({ id: "t1", runId: "run-1", text: "Monte meus treinos da semana", message: "Criei os três treinos." }),
  turn({ id: "t2", runId: "run-2", text: "Passe o de quinta para sexta", createdAt: "2026-11-28T08:03:00-03:00", message: "Pronto: foi para sexta." }),
];

function seed(conversations: RequestDto[], options: Parameters<typeof requestsArea>[0] = {}) {
  api = createFakeApi({ areas: [requestsArea(options)], seed: { requests: conversations } });
  // As conversas sao do usuario "u": a API falsa so deixa continuar a de quem a abriu.
  for (const item of conversations) api.store.table<string>("requestOwners").set(item.id, "u");
  net.authedFetch.mockReset();
  net.authedFetch.mockImplementation(api.authedFetch);
}

function conversation(overrides: Partial<RequestDto> = {}): RequestDto {
  const turns = overrides.turns ?? TURNS;
  const last = turns[turns.length - 1] as RequestTurnDto;
  return requestFixture({
    id: CHAT, kind: "chat", title: "Treinos da semana", status: last.status, text: last.text, turnId: last.id,
    ...(last.message ? { message: last.message } : {}), turns, ...overrides,
  });
}

function setup() {
  return renderHook(() => useAgentChat({ userId: "u", processPollMs: 5 }));
}

const posts = () => api.calls.filter((call) => call.method === "POST");

const summary = (messages: ReturnType<typeof useAgentChat>["messages"]) =>
  messages.map((message) => (message.role === "user" ? `user:${message.text}` : message.role === "assistant" ? `assistant:${message.text}` : message.role));

beforeEach(() => seed([conversation()]));

test("os turnos viram, em ordem, a mensagem da pessoa e a resposta de cada um", async () => {
  const { result } = setup();

  await act(async () => { await result.current.openConversation(CHAT); });

  expect(summary(result.current.messages)).toEqual(["user:Monte meus treinos da semana", "process", "user:Passe o de quinta para sexta", "process"]);
  const answers = result.current.messages.filter((message) => message.role === "process").map((message) => message.role === "process" && message.request?.message);
  expect(answers).toEqual(["Criei os três treinos.", "Pronto: foi para sexta."]);
  expect(result.current.pending).toBeNull();
  expect(result.current.conversation).toEqual({ id: CHAT, title: "Treinos da semana" });
  // Cada turno ganha o seu rastro, para a aba "Processo".
  expect(result.current.traces.map((trace) => trace.id)).toEqual(["t1", "t2"]);
});

test("a proxima mensagem e um turno da mesma tarefa: manda a conversa como sessao", async () => {
  const { result } = setup();
  await act(async () => { await result.current.openConversation(CHAT); });

  act(() => { result.current.send("e a segunda?"); });
  await waitFor(() => expect(posts()).toHaveLength(1));

  expect(posts()[0]?.pathname).toBe("/api/requests");
  expect(posts()[0]?.body).toMatchObject({ text: "e a segunda?", sessionId: CHAT });
  await waitFor(() => expect(result.current.pending?.requestId).toBe(CHAT));
});

test("uma conversa no modo modelo abre no modo modelo, com o modelo dela", async () => {
  const selection = { provider: "anthropic" as const, model: "claude-sonnet-5-5", effort: "medium" as const };
  seed(
    [conversation({ route: "model", model: selection, turns: TURNS.map((item) => ({ ...item, route: "model" as const })) })],
    { model: "on", modelOptions: modelOptionsFixture() },
  );
  const { result } = setup();
  await act(async () => { await result.current.openConversation(CHAT); });

  expect(result.current.agentMode).toBe("model");
  expect(result.current.conversation).toMatchObject({ id: CHAT, model: selection });
  expect(result.current.messages.at(-1)).toMatchObject({ role: "assistant", text: "Pronto: foi para sexta.", model: selection });
});

test("numa conversa aberta no modo modelo, o seletor mostra o modelo dela e trocar vale no turno seguinte sem mudar o padrao", async () => {
  const selection = { provider: "openai" as const, model: "gpt-6.2-sol", effort: "low" as const };
  seed(
    [conversation({ route: "model", model: selection, turns: TURNS.map((item) => ({ ...item, route: "model" as const })) })],
    { model: "on", modelOptions: modelOptionsFixture() },
  );
  const { result } = setup();
  await act(async () => { await result.current.openConversation(CHAT); });
  expect(result.current.conversationModel).toEqual(selection);
  await act(() => result.current.model.load());
  expect(result.current.model.selection).toEqual(selection);
  act(() => result.current.model.chooseProvider("anthropic"));

  act(() => { result.current.send("obrigado"); });
  await waitFor(() => expect(posts()).toHaveLength(1));

  const changed = { provider: "anthropic", model: "claude-sonnet-5-5", effort: "low" } as const;
  expect(posts()[0]?.pathname).toBe("/api/requests/model");
  expect(posts()[0]?.body).toMatchObject({ sessionId: CHAT, model: changed });
  expect(result.current.conversationModel).toEqual(changed);
});

test("numa conversa aberta no assistente, a mensagem seguinte leva o modelo gravado nela", async () => {
  const selection = { provider: "openai" as const, model: "gpt-6.2-sol", effort: "high" as const };
  seed([conversation({ model: selection })], { model: "on", modelOptions: modelOptionsFixture() });
  const { result } = setup();
  await act(async () => { await result.current.openConversation(CHAT); });
  await act(() => result.current.model.load());

  act(() => { result.current.send("e a segunda?"); });
  await waitFor(() => expect(posts()).toHaveLength(1));

  expect(posts()[0]?.body).toMatchObject({ sessionId: CHAT, model: selection });
});

test("um turno em andamento e acompanhado como um recem-enviado, ate o fim", async () => {
  seed([conversation({
    turns: [TURNS[0] as RequestTurnDto, turn({ id: "t2", text: "Passe o de quinta", status: "running", finishedAt: undefined })],
    status: "running", progress: "Editando a tarefa de quinta",
  })]);
  const { result } = setup();
  await act(async () => { await result.current.openConversation(CHAT); });

  expect(result.current.pending).toMatchObject({ id: "t2", requestId: CHAT });
  expect(result.current.traces.at(-1)).toMatchObject({ id: "t2", running: true });

  advanceRequest(api, CHAT, { status: "completed", message: "Pronto." });
  await waitFor(() => expect(result.current.pending).toBeNull());
  expect(result.current.traces.at(-1)).toMatchObject({ id: "t2", running: false });
});

test("um turno que falhou deixa o aviso de erro, sem tentar de novo o que a conversa ja leu", async () => {
  seed([conversation({
    turns: [turn({ id: "t1", text: "Monte", status: "failed", errorCode: "unavailable", message: undefined })], status: "failed", errorCode: "unavailable",
  })]);
  const { result } = setup();
  await act(async () => { await result.current.openConversation(CHAT); });

  expect(result.current.messages.map((message) => message.role)).toEqual(["user", "process", "error"]);
  expect(result.current.pending).toBeNull();
});

test("abrir a conversa que ja esta na tela nao a recarrega nem a duplica", async () => {
  const { result } = setup();
  await act(async () => { await result.current.openConversation(CHAT); });
  const before = result.current.messages;

  await act(async () => { await result.current.openConversation(CHAT); });

  expect(result.current.messages).toBe(before);
});

// O pedido de abrir pode trazer a execucao (a thread a conhece, o chat a leva ao turno) e o foco no campo.
test("sem execucao nem foco pedidos, o chat abre no fim, como sempre: nada a rolar nem a destacar", async () => {
  const { result } = setup();

  await act(async () => { await result.current.openConversation(CHAT); });

  expect(result.current.openTarget).toBeNull();
});

test("com a execucao pedida, o alvo e o turno dela (o clientMessageId), e consumi-lo o limpa", async () => {
  const { result } = setup();

  await act(async () => { await result.current.openConversation(CHAT, { runId: "run-1" }); });

  expect(result.current.openTarget).toMatchObject({ turnId: "t1", focus: false });
  act(() => result.current.consumeOpenTarget());
  expect(result.current.openTarget).toBeNull();
});

test("com o foco pedido (Responder), o alvo leva o foco no campo", async () => {
  const { result } = setup();

  await act(async () => { await result.current.openConversation(CHAT, { runId: "run-2", focus: true }); });

  expect(result.current.openTarget).toMatchObject({ turnId: "t2", focus: true });
});

test("execucao que nao esta entre os turnos carregados: abre no fim, sem erro, e o foco pedido segue valendo", async () => {
  const { result } = setup();

  await act(async () => { await result.current.openConversation(CHAT, { runId: "run-fora", focus: true }); });

  expect(result.current.openTarget).toMatchObject({ turnId: null, focus: true });
  expect(result.current.messages.map((message) => message.role)).not.toContain("error");
  expect(result.current.conversation).toEqual({ id: CHAT, title: "Treinos da semana" });
});

test("a conversa que ja esta na tela nao e recarregada, mas o pedido de turno e de foco vale", async () => {
  const { result } = setup();
  await act(async () => { await result.current.openConversation(CHAT); });
  const before = result.current.messages;
  const reads = api.calls.length;

  await act(async () => { await result.current.openConversation(CHAT, { runId: "run-1", focus: true }); });

  expect(result.current.messages).toBe(before);
  expect(api.calls).toHaveLength(reads);
  expect(result.current.openTarget).toMatchObject({ turnId: "t1", focus: true });
});

test("abrir outra conversa troca a tela: o turno que rodava na anterior segue por tras", async () => {
  seed([conversation(), conversation({ id: OTHER, title: "Compras", turns: [turn({ id: "c1", text: "Lista de compras", message: "Feito." })] })]);
  const { result } = setup();
  act(() => { result.current.send("comece algo"); });
  await waitFor(() => expect(result.current.pending?.requestId).toBeTruthy());
  const running = result.current.pending?.requestId as string;

  await act(async () => { await result.current.openConversation(OTHER); });

  expect(summary(result.current.messages)).toEqual(["user:Lista de compras", "process"]);
  expect(result.current.conversation).toEqual({ id: OTHER, title: "Compras" });
  expect(result.current.pending).toBeNull();
  await waitFor(() => expect(result.current.others.map((other) => other.id)).toEqual([running]));
});

test("o + limpa a conversa aberta e o link da tarefa", async () => {
  const { result } = setup();
  await act(async () => { await result.current.openConversation(CHAT); });

  act(() => result.current.startNewConversation());

  expect(result.current.messages).toEqual([]);
  expect(result.current.conversation).toBeNull();
});

test("ao recuperar pedidos abertos, a conversa aberta nao ganha as de outro lugar nem se repete", async () => {
  seed([
    conversation({ turns: [TURNS[0] as RequestTurnDto, turn({ id: "t2", text: "em curso", status: "running", finishedAt: undefined })], status: "running" }),
    requestFixture({ id: OTHER, kind: "chat", status: "running", title: "De outro aparelho", text: "outra coisa" }),
  ]);
  const { result } = setup();
  await act(async () => { await result.current.openConversation(CHAT); });

  await act(async () => { await result.current.recover(); });

  expect(result.current.messages.filter((message) => message.role === "user").map((message) => message.role === "user" && message.text)).toEqual(["Monte meus treinos da semana", "em curso"]);
  // A de outro aparelho nao entra na conversa da tela: vai para a faixa "Em andamento".
  await waitFor(() => expect(result.current.others).toEqual([{ id: OTHER, title: "De outro aparelho", status: "running" }]));
});

test("sem a conversa na API, o chat avisa e fica como estava", async () => {
  const { result } = setup();

  await act(async () => { await result.current.openConversation("01JNAEXISTE0000000000000001"); });

  expect(result.current.conversation).toBeNull();
  expect(result.current.messages.map((message) => message.role)).toEqual(["error"]);
});

test("a mensagem escrita antes de abrir outra conversa sai na conversa dela, nao na aberta durante a espera", async () => {
  seed([conversation()], {
    model: "on",
    modelOptions: modelOptionsFixture({
      providers: [...PROVIDERS_FIXTURE, CLAUDE_CODE_PROVIDER],
      default: { provider: "claude_code", model: "default", effort: "medium" },
    }),
  });
  resetModelSelectionStore();
  // As opcoes so chegam depois de a conversa abrir.
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  net.authedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path.includes("/api/requests/model/options")) await held;
    return api.authedFetch(path, init);
  });
  const { result } = setup();

  act(() => { result.current.send("/context"); });
  await act(async () => { await result.current.openConversation(CHAT); });
  expect(result.current.taskId).toBe(CHAT);
  await act(async () => { release(); });
  await waitFor(() => expect(posts().filter((call) => call.pathname === "/api/requests/model")).toHaveLength(1));

  const sent = posts().find((call) => call.pathname === "/api/requests/model");
  expect(sent?.body).toMatchObject({ text: "/context", model: { provider: "claude_code" } });
  expect(sent?.body).not.toHaveProperty("sessionId");
  // A conversa aberta fica na tela, sem a mensagem; a outra vai para a faixa.
  expect(result.current.taskId).toBe(CHAT);
  expect(summary(result.current.messages)).not.toContain("user:/context");
});
