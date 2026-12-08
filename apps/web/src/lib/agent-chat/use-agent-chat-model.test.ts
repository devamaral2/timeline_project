import { act, renderHook, waitFor } from "@testing-library/react";
import type { ModelOptionsDto, RequestDto } from "@repo/contracts";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { CLAUDE_CODE_PROVIDER, advanceRequest, modelOptionsFixture, requestFixture, requestsArea } from "@/test/fake-api/requests";
import { nextTurnIsClaudeCode } from "./claude-commands";
import { MODEL_SELECTION_KEY } from "./model-selection";
import { resetModelSelectionStore } from "./model-selection-store";
import { useAgentChat } from "./use-agent-chat";

// O modo modelo conversa pela API de pedidos, como o Hermes (ADR 0019).
const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

let api: FakeApi;

/** A API falsa com o modo modelo ligado ou desligado (nenhuma chave de provedor); o Hermes fica ligado. */
function serve(model: "on" | "off", modelOptions?: ModelOptionsDto) {
  api = createFakeApi({ areas: [requestsArea({ hermes: "on", model, modelOptions })] });
  net.authedFetch.mockReset();
  net.authedFetch.mockImplementation(api.authedFetch);
}

const requests = () => api.store.table<RequestDto>("requests");
const ids = () => [...requests().keys()];
const posts = (path: string) => api.calls.filter((call) => call.method === "POST" && call.pathname === path);
const modelPosts = () => posts("/api/requests/model");
const optionsCalls = () => api.calls.filter((call) => call.method === "GET" && call.pathname === "/api/requests/model/options");
const stored = () => JSON.parse(window.localStorage.getItem(MODEL_SELECTION_KEY) ?? "null");

function setup() {
  const onEntitiesChanged = vi.fn();
  const hook = renderHook(() => useAgentChat({ userId: "owner", onEntitiesChanged, processPollMs: 5 }));
  return { ...hook, onEntitiesChanged };
}

type Chat = { current: ReturnType<typeof useAgentChat> };

async function ask(chat: Chat, text: string): Promise<string> {
  act(() => { chat.current.send(text); });
  await waitFor(() => expect(chat.current.pending?.requestId).toBeTruthy());
  return chat.current.pending?.requestId as string;
}

/** Entra no modo (sem mensagem) e espera o aviso de entrada. */
async function enter(chat: Chat, command: string) {
  act(() => { chat.current.send(command); });
  await waitFor(() => expect(chat.current.pending).toBeNull());
}

const working = (status: "running" | "done") => ({
  route: "model" as const,
  status,
  fields: [],
  entries: [
    { id: "thought-1", kind: "thought" as const, label: "Pensou", status: "done" as const, sections: [{ title: "Raciocínio", text: "Ver a agenda de amanhã." }] },
    { id: "toolu_1", kind: "tool" as const, label: "Listou a agenda", source: "list_agenda_tasks", status },
  ],
});

beforeEach(() => {
  window.localStorage.clear();
  serve("on");
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("/claude abre um pedido na rota do modelo com a escolha, mostra os passos e a resposta, e a agenda atualiza", async () => {
  const { result, onEntitiesChanged } = setup();
  const id = await ask(result, "/claude o que tenho amanhã?");

  expect(modelPosts()[0]?.body).toEqual({
    userId: "owner",
    text: "o que tenho amanhã?",
    clientMessageId: expect.any(String),
    model: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" },
  });
  expect(posts("/api/requests")).toHaveLength(0);
  expect(result.current.agentMode).toBe("model");
  expect(result.current.pending).toMatchObject({ label: "Falando com Sonnet 5.5", requestId: id });

  advanceRequest(api, id, { status: "running", trace: working("running") });
  await waitFor(() => expect(result.current.messages.map((message) => message.role)).toEqual(["user", "hermes-steps"]));
  expect(result.current.messages[1]).toMatchObject({
    running: true,
    steps: [
      { kind: "thought", label: "Pensou", detail: "Ver a agenda de amanhã.", status: "done" },
      { kind: "tool", label: "Listou a agenda", status: "running" },
    ],
  });

  advanceRequest(api, id, { status: "completed", trace: working("done"), message: "Amanhã você tem dentista às 9h." });
  await waitFor(() => expect(result.current.pending).toBeNull());

  expect(result.current.messages.map((message) => message.role)).toEqual(["user", "hermes-steps", "assistant"]);
  expect(result.current.messages[2]).toMatchObject({
    text: "Amanhã você tem dentista às 9h.",
    model: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" },
  });
  expect(result.current.traces).toEqual([expect.objectContaining({ id: result.current.messages[0]?.id, route: "model", running: false })]);
  expect(onEntitiesChanged).toHaveBeenCalledTimes(1);
});

test("/modelo sozinho so liga o modo; as mensagens seguintes vao ao modelo, na mesma sessao, ate /app", async () => {
  const { result } = setup();
  await enter(result, "/modelo");
  expect(result.current.agentMode).toBe("model");
  expect(result.current.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
  expect(result.current.messages.at(-1)).toMatchObject({
    text: "Agora você está falando com Sonnet 5.5 (Anthropic). Escreva /app para voltar ao assistente da agenda.",
  });
  expect(modelPosts()).toHaveLength(0);
  expect(optionsCalls()).toHaveLength(1);

  const first = await ask(result, "oi");
  advanceRequest(api, first, { status: "completed", message: "Oi!" });
  await waitFor(() => expect(result.current.pending).toBeNull());
  const second = await ask(result, "e amanhã?");

  expect(modelPosts()[0]?.body).not.toHaveProperty("sessionId");
  expect(modelPosts()[1]?.body).toMatchObject({ text: "e amanhã?", sessionId: first });
  expect(optionsCalls()).toHaveLength(1);
  advanceRequest(api, second, { status: "completed", message: "Nada marcado." });
  await waitFor(() => expect(result.current.pending).toBeNull());

  act(() => { result.current.send("/app"); });
  expect(result.current.agentMode).toBeNull();
});

test("/openai e /openrouter ja escolhem o provedor, com o modelo padrao dele, e a escolha fica no aparelho", async () => {
  const { result } = setup();
  await enter(result, "/openai");
  expect(result.current.model.selection).toEqual({ provider: "openai", model: "gpt-6.2-sol", effort: "medium" });
  expect(result.current.messages.at(-1)).toMatchObject({ text: expect.stringContaining("GPT 6.2 Sol (OpenAI)") });
  expect(stored().current).toEqual({ provider: "openai", model: "gpt-6.2-sol", effort: "medium" });

  await ask(result, "oi");
  expect(modelPosts()[0]?.body).toMatchObject({ model: { provider: "openai", model: "gpt-6.2-sol", effort: "medium" } });
  advanceRequest(api, ids()[0] as string, { status: "completed", message: "Oi." });
  await waitFor(() => expect(result.current.pending).toBeNull());

  await ask(result, "/openrouter e agora?");
  // O comando muda a escolha do aparelho (vale para a proxima conversa nova), mas o turno segue com o modelo da conversa.
  expect(modelPosts()[1]?.body).toMatchObject({ text: "e agora?", model: { provider: "openai", model: "gpt-6.2-sol", effort: "medium" } });
  expect(result.current.model.selection).toMatchObject({ provider: "openrouter", model: "google/gemini-4-neon" });
  expect(stored().current).toMatchObject({ provider: "openrouter", model: "google/gemini-4-neon" });
});

test("/modelo mantem a escolha salva; /claude troca so o provedor e retoma o modelo que ele tinha", async () => {
  window.localStorage.setItem(MODEL_SELECTION_KEY, JSON.stringify({
    current: { provider: "openai", model: "gpt-6.2-mini", effort: "high" },
    models: { openai: "gpt-6.2-mini", anthropic: "claude-opus-5-5" },
  }));
  const { result } = setup();
  await enter(result, "/modelo");
  expect(result.current.model.selection).toEqual({ provider: "openai", model: "gpt-6.2-mini", effort: "high" });

  await enter(result, "/claude");
  expect(result.current.model.selection).toEqual({ provider: "anthropic", model: "claude-opus-5-5", effort: "high" });
});

test("provedor sem chave neste ambiente: o chat avisa, nao entra no modo e nao envia", async () => {
  serve("on", modelOptionsFixture({ providers: [modelOptionsFixture().providers[0] as never] }));
  const { result } = setup();

  act(() => { result.current.send("/openai oi"); });
  await waitFor(() => expect(result.current.pending).toBeNull());

  expect(result.current.messages.at(-1)).toMatchObject({ role: "assistant", text: "A OpenAI não está ligada neste ambiente." });
  expect(result.current.agentMode).toBeNull();
  expect(modelPosts()).toHaveLength(0);

  act(() => { result.current.send("/openrouter"); });
  await waitFor(() => expect(result.current.pending).toBeNull());
  expect(result.current.messages.at(-1)).toMatchObject({ text: "O OpenRouter não está ligado neste ambiente." });
  expect(result.current.agentMode).toBeNull();
});

test("sem nenhum provedor (opcoes 404): o chat avisa e sai do modo", async () => {
  serve("off");
  const { result, onEntitiesChanged } = setup();

  act(() => { result.current.send("/claude oi"); });

  await waitFor(() => expect(result.current.pending).toBeNull());
  expect(optionsCalls()).toHaveLength(1);
  expect(modelPosts()).toHaveLength(0);
  expect(result.current.messages.at(-1)).toMatchObject({ role: "assistant", text: "O modo modelo está desligado neste ambiente." });
  expect(result.current.agentMode).toBeNull();
  expect(onEntitiesChanged).not.toHaveBeenCalled();
});

test("a escolha guardada vale contra as opcoes: provedor desconhecido volta ao padrao, modelo desconhecido ao padrao do provedor", async () => {
  window.localStorage.setItem(MODEL_SELECTION_KEY, JSON.stringify({
    current: { provider: "openai", model: "gpt-antigo", effort: "max" },
    models: {},
  }));
  const first = setup();
  await enter(first.result, "/modelo");
  expect(first.result.current.model.selection).toEqual({ provider: "openai", model: "gpt-6.2-sol", effort: "max" });
  first.unmount();

  // Outra visita a pagina: as opcoes sao lidas de novo, agora so com a Anthropic.
  resetModelSelectionStore();
  serve("on", modelOptionsFixture({ providers: [modelOptionsFixture().providers[0] as never] }));
  const second = setup();
  await enter(second.result, "/modelo");
  expect(second.result.current.model.selection).toEqual({ provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" });
});

test("trocar o provedor, o modelo e o esforco vale na hora, vai no proximo pedido e fica no aparelho", async () => {
  const { result } = setup();
  await enter(result, "/modelo");

  act(() => result.current.model.chooseModel("claude-opus-5-5"));
  act(() => result.current.model.chooseEffort("max"));
  act(() => result.current.model.chooseProvider("openai"));
  act(() => result.current.model.chooseModel("gpt-6.2-mini"));
  act(() => result.current.model.chooseProvider("anthropic"));
  expect(result.current.model.selection).toEqual({ provider: "anthropic", model: "claude-opus-5-5", effort: "max" });
  expect(stored()).toEqual({
    current: { provider: "anthropic", model: "claude-opus-5-5", effort: "max" },
    models: { anthropic: "claude-opus-5-5", openai: "gpt-6.2-mini" },
  });

  // Um modelo fora da lista do provedor atual nao entra.
  act(() => result.current.model.chooseModel("gpt-6.2-sol"));
  expect(result.current.model.selection?.model).toBe("claude-opus-5-5");

  await ask(result, "oi");
  expect(modelPosts()[0]?.body).toMatchObject({ model: { provider: "anthropic", model: "claude-opus-5-5", effort: "max" } });
});

test("sem armazenamento no aparelho a conversa segue com a escolha padrao", async () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("bloqueado"); });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("bloqueado"); });
  const { result } = setup();

  await enter(result, "/modelo");
  act(() => result.current.model.chooseEffort("high"));

  expect(result.current.agentMode).toBe("model");
  expect(result.current.model.selection).toEqual({ provider: "anthropic", model: "claude-sonnet-5-5", effort: "high" });
});

test("trocar de /hermes para /claude muda o destino: a rota e da conversa, entao o modelo abre a dele", async () => {
  const { result } = setup();
  const first = await ask(result, "/hermes oi");
  advanceRequest(api, first, { status: "completed", message: "Oi." });
  await waitFor(() => expect(result.current.pending).toBeNull());

  const second = await ask(result, "/claude e você?");

  expect(second).not.toBe(first);
  expect(result.current.agentMode).toBe("model");
  expect(posts("/api/requests/hermes")).toHaveLength(1);
  expect(modelPosts()[0]?.body).toMatchObject({ text: "e você?", sessionId: first });
});

test("nova conversa sai do modo modelo, mantem o seletor e le as opcoes de novo", async () => {
  const { result } = setup();
  await enter(result, "/modelo");
  expect(optionsCalls()).toHaveLength(1);

  act(() => result.current.startNewConversation());
  expect(result.current.agentMode).toBeNull();
  // O seletor nao some: a escolha segue no campo enquanto as opcoes sao lidas de novo.
  expect(result.current.model.selection).toEqual({ provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" });
  await waitFor(() => expect(optionsCalls()).toHaveLength(2));

  await enter(result, "/modelo");
  expect(optionsCalls()).toHaveLength(2);
});

test("no assistente da agenda o pedido leva a escolha que o campo mostra, sem precisar de comando", async () => {
  const { result } = setup();
  await act(() => result.current.model.load());
  expect(result.current.agentMode).toBeNull();
  expect(result.current.model.selection).toEqual({ provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" });

  act(() => result.current.model.chooseProvider("openai"));
  act(() => result.current.model.chooseEffort("high"));
  const id = await ask(result, "o que tenho amanhã?");

  expect(modelPosts()).toHaveLength(0);
  expect(posts("/api/requests")[0]?.body).toEqual({
    userId: "owner",
    text: "o que tenho amanhã?",
    clientMessageId: expect.any(String),
    model: { provider: "openai", model: "gpt-6.2-sol", effort: "high" },
  });
  expect(requests().get(id)).toMatchObject({ route: "steps", model: { provider: "openai", model: "gpt-6.2-sol", effort: "high" } });
});

test("a primeira mensagem ja leva a escolha, mesmo que o campo ainda nao tenha lido as opcoes", async () => {
  window.localStorage.setItem(MODEL_SELECTION_KEY, JSON.stringify({
    current: { provider: "anthropic", model: "claude-opus-5-5", effort: "max" },
    models: {},
  }));
  const { result } = setup();
  await ask(result, "o que tenho amanhã?");

  expect(posts("/api/requests")[0]?.body).toMatchObject({ model: { provider: "anthropic", model: "claude-opus-5-5", effort: "max" } });
  expect(result.current.model.selection).toEqual({ provider: "anthropic", model: "claude-opus-5-5", effort: "max" });
});

test("sem nenhum provedor neste ambiente o pedido do assistente vai sem escolha e as opcoes sao pedidas uma vez so", async () => {
  serve("off");
  const { result } = setup();
  const first = await ask(result, "o que tenho hoje?");
  advanceRequest(api, first, { status: "completed", message: "Nada." });
  await waitFor(() => expect(result.current.pending).toBeNull());
  await ask(result, "e amanhã?");

  expect(posts("/api/requests").map((call) => call.body)).toEqual([
    expect.not.objectContaining({ model: expect.anything() }),
    expect.not.objectContaining({ model: expect.anything() }),
  ]);
  expect(optionsCalls()).toHaveLength(1);
  expect(result.current.model.selection).toBeNull();
});

test("a troca feita num campo aparece em todo campo da pagina", async () => {
  const chat = setup();
  const other = setup();
  await act(() => chat.result.current.model.load());

  act(() => chat.result.current.model.chooseEffort("max"));

  expect(other.result.current.model.selection).toMatchObject({ effort: "max" });
});

test("uma conversa com o modelo que ficou aberta no servidor vai para a faixa ao abrir o chat, nao para a tela", async () => {
  api.store.table<RequestDto>("requests").set("01M7RVND35K7C0SC20A693SNSQ", requestFixture({
    id: "01M7RVND35K7C0SC20A693SNSQ",
    kind: "chat",
    route: "model",
    status: "running",
    title: "resuma minha semana",
    text: "resuma minha semana",
    model: { provider: "openai", model: "gpt-6.2-sol", effort: "low" },
  }));
  api.store.table<string>("requestOwners").set("01M7RVND35K7C0SC20A693SNSQ", "owner");
  const { result } = setup();

  await act(async () => { await result.current.recover(); });

  expect(result.current.messages).toEqual([]);
  expect(result.current.pending).toBeNull();
  await waitFor(() => expect(result.current.others).toEqual([{ id: "01M7RVND35K7C0SC20A693SNSQ", title: "resuma minha semana", status: "running" }]));
  advanceRequest(api, "01M7RVND35K7C0SC20A693SNSQ", { status: "completed", message: "Semana tranquila." });
  await waitFor(() => expect(result.current.others).toEqual([]));
  expect(result.current.messages).toEqual([]);
});

// O modelo e da conversa (o do primeiro turno): o seletor so vale para a primeira mensagem de uma conversa nova.
const FIRST = { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" } as const;

test("no modo modelo, os turnos seguintes mandam o modelo da conversa, nao o que o seletor mostra agora", async () => {
  const { result } = setup();
  await enter(result, "/modelo");
  const first = await ask(result, "oi");
  expect(result.current.conversationModel).toEqual(FIRST);
  advanceRequest(api, first, { status: "completed", message: "Oi!" });
  await waitFor(() => expect(result.current.pending).toBeNull());

  act(() => result.current.model.chooseModel("claude-opus-5-5"));
  act(() => result.current.model.chooseEffort("max"));
  await ask(result, "e amanhã?");

  expect(modelPosts()[1]?.body).toMatchObject({ text: "e amanhã?", sessionId: first, model: FIRST });
  expect(result.current.conversationModel).toEqual(FIRST);
  expect(result.current.model.selection).toEqual({ provider: "anthropic", model: "claude-opus-5-5", effort: "max" });
});

test("no assistente da agenda, os turnos seguintes mandam o modelo da conversa", async () => {
  const { result } = setup();
  await act(() => result.current.model.load());
  const first = await ask(result, "o que tenho hoje?");
  advanceRequest(api, first, { status: "completed", message: "Nada." });
  await waitFor(() => expect(result.current.pending).toBeNull());

  act(() => result.current.model.chooseProvider("openai"));
  await ask(result, "e amanhã?");

  expect(posts("/api/requests")[1]?.body).toMatchObject({ text: "e amanhã?", sessionId: first, model: FIRST });
});

test("a conversa nova volta a usar o seletor, e a que trocou de rota abre com o seletor tambem", async () => {
  const { result } = setup();
  await act(() => result.current.model.load());
  const first = await ask(result, "primeira");
  advanceRequest(api, first, { status: "completed", message: "Ok." });
  await waitFor(() => expect(result.current.pending).toBeNull());
  act(() => result.current.model.chooseEffort("high"));

  // /claude e outra rota: a mensagem abre outra conversa, que fixa o que o seletor mostra.
  const second = await ask(result, "/claude segunda");
  expect(modelPosts()[0]?.body).toMatchObject({ sessionId: first, model: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "high" } });
  advanceRequest(api, second, { status: "completed", message: "Ok." });
  await waitFor(() => expect(result.current.pending).toBeNull());
  expect(result.current.conversationModel).toMatchObject({ effort: "high" });

  act(() => result.current.startNewConversation());
  expect(result.current.conversationModel).toBeUndefined();
  act(() => result.current.model.chooseEffort("low"));
  await ask(result, "/modelo terceira");
  expect(modelPosts()[1]?.body).toMatchObject({ model: { effort: "low" } });
  expect(modelPosts()[1]?.body).not.toHaveProperty("sessionId");
});

test("o Hermes nao tem modelo da conversa", async () => {
  const { result } = setup();
  await ask(result, "/hermes oi");
  expect(result.current.conversationModel).toBeUndefined();
});

test("showConversationModel diz qual modelo a conversa usa e que outro so numa conversa nova", async () => {
  const { result } = setup();
  await enter(result, "/modelo");
  const first = await ask(result, "oi");
  advanceRequest(api, first, { status: "completed", message: "Oi!" });
  await waitFor(() => expect(result.current.pending).toBeNull());

  act(() => result.current.showConversationModel());

  expect(result.current.messages.at(-1)).toMatchObject({ role: "assistant", text: expect.stringContaining("Sonnet 5.5") });
  expect(result.current.messages.at(-1)).toMatchObject({ text: expect.stringContaining("conversa nova") });
});

test("com a assinatura do Claude escolhida, a mensagem fora de modo vai ao Claude Code pela rota do modelo, com o comando /", async () => {
  serve("on", modelOptionsFixture({ providers: [...modelOptionsFixture().providers, CLAUDE_CODE_PROVIDER] }));
  window.localStorage.setItem(MODEL_SELECTION_KEY, JSON.stringify({
    current: { provider: "claude_code", model: "default", effort: "medium" },
    models: {},
  }));
  const { result } = setup();
  await act(() => result.current.model.load());

  const id = await ask(result, "/context");
  expect(modelPosts()[0]?.body).toEqual({
    userId: "owner",
    text: "/context",
    clientMessageId: expect.any(String),
    model: { provider: "claude_code", model: "default", effort: "medium" },
  });
  expect(posts("/api/requests")).toHaveLength(0);
  // Nao e um modo: so a escolha do seletor manda a mensagem ao Claude Code.
  expect(result.current.agentMode).toBeNull();

  advanceRequest(api, id, { status: "completed", message: "Contexto: 12%" });
  await waitFor(() => expect(result.current.pending).toBeNull());
  await ask(result, "e agora?");
  expect(modelPosts()[1]?.body).toMatchObject({ text: "e agora?", sessionId: expect.any(String), model: { provider: "claude_code", model: "default" } });
  expect(posts("/api/requests")).toHaveLength(0);
});

test("a conversa do assistente da agenda segue nele mesmo depois de trocar para a assinatura do Claude", async () => {
  serve("on", modelOptionsFixture({ providers: [...modelOptionsFixture().providers, CLAUDE_CODE_PROVIDER] }));
  const { result } = setup();
  await act(() => result.current.model.load());

  const first = await ask(result, "o que tenho hoje?");
  advanceRequest(api, first, { status: "completed", message: "Nada." });
  await waitFor(() => expect(result.current.pending).toBeNull());
  act(() => { result.current.model.chooseProvider("claude_code"); });
  await ask(result, "e amanhã?");

  expect(posts("/api/requests")).toHaveLength(2);
  expect(modelPosts()).toHaveLength(0);
});

test("deixado o modo com /app, a conversa do modelo decide a rota e vai no pedido, mesmo com a assinatura no seletor", async () => {
  serve("on", modelOptionsFixture({ providers: [...modelOptionsFixture().providers, CLAUDE_CODE_PROVIDER] }));
  const { result } = setup();
  await act(() => result.current.model.load());

  const first = await ask(result, "/claude o que tenho hoje?");
  advanceRequest(api, first, { status: "completed", message: "Nada." });
  await waitFor(() => expect(result.current.pending).toBeNull());
  await enter(result, "/app");
  act(() => { result.current.model.chooseProvider("claude_code"); });
  await ask(result, "e amanhã?");

  // Uma so escolha: a do modelo da conversa, para a rota e para o pedido (nao o Claude Code do seletor).
  expect(modelPosts()).toHaveLength(1);
  expect(posts("/api/requests")[0]?.body).toMatchObject({ text: "e amanhã?", model: { provider: "anthropic" } });
});

test("a primeira mensagem vai ao Claude Code mesmo antes de o campo ter lido as opcoes", async () => {
  serve("on", modelOptionsFixture({ providers: [...modelOptionsFixture().providers, CLAUDE_CODE_PROVIDER] }));
  window.localStorage.setItem(MODEL_SELECTION_KEY, JSON.stringify({
    current: { provider: "claude_code", model: "haiku", effort: "low" },
    models: {},
  }));
  const { result } = setup();

  await ask(result, "/context");

  expect(modelPosts()[0]?.body).toMatchObject({ text: "/context", model: { provider: "claude_code", model: "haiku", effort: "low" } });
  expect(posts("/api/requests")).toHaveLength(0);
});

test("a conversa guarda a rota do primeiro turno, e o modo modelo depois do Hermes oferece os comandos do seletor", async () => {
  serve("on", modelOptionsFixture({ providers: [...modelOptionsFixture().providers, CLAUDE_CODE_PROVIDER] }));
  window.localStorage.setItem(MODEL_SELECTION_KEY, JSON.stringify({
    current: { provider: "claude_code", model: "default", effort: "medium" },
    models: {},
  }));
  const { result } = setup();
  await act(() => result.current.model.load());
  const next = () => nextTurnIsClaudeCode({
    agentMode: result.current.agentMode,
    route: result.current.conversationRoute,
    conversationModel: result.current.conversationModel,
    picked: result.current.model.selection ?? undefined,
  });
  expect(result.current.conversationRoute).toBeNull();

  const hermes = await ask(result, "/hermes Oi Hermes");
  advanceRequest(api, hermes, { status: "completed", message: "Oi." });
  await waitFor(() => expect(result.current.pending).toBeNull());
  expect(result.current.conversationRoute).toEqual({ mode: "hermes" });
  expect(next()).toBe(false);

  await enter(result, "/modelo");
  expect(next()).toBe(true);

  act(() => { result.current.startNewConversation(); });
  await waitFor(() => expect(result.current.conversationRoute).toBeNull());
});
