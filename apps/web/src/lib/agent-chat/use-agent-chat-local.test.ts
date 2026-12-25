import { act, renderHook, waitFor } from "@testing-library/react";
import type { RequestDto, RequestTurnDto } from "@repo/contracts";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { machineFixture, machineModelFixture, machinesArea } from "@/test/fake-api/machines";
import { advanceRequest, requestsArea } from "@/test/fake-api/requests";
import { FAKE_PERSONAL_PROJECT } from "@/test/fake-api/projects";
import { pick } from "@/test/pick-model";
import { chooseLocalModel, loadModelOptions, resetModelSelectionStore } from "./model-selection-store";
import { useAgentChat } from "./use-agent-chat";

// Uma conversa com o modelo do computador da pessoa (ADR 0093): a mensagem vai pela API ao computador, e o web acompanha o turno.
const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const MACHINE = "00000000-0000-4000-8000-000000000001";
const READY = machineModelFixture({ state: "ready" });
const TARGET = { machineId: MACHINE, modelId: READY.id, name: READY.name };

let api: FakeApi;

function serve(machines = [machineFixture({ models: [READY] })]) {
  api = createFakeApi({ areas: [requestsArea({ model: "on" }), machinesArea(machines)] });
  net.authedFetch.mockReset();
  net.authedFetch.mockImplementation(api.authedFetch);
}

const requests = () => api.store.table<RequestDto>("requests");
const posts = (path: string) => api.calls.filter((call) => call.method === "POST" && call.pathname === path);
const turnPosts = () => posts(`/api/ai/machines/${MACHINE}/turns`);

/** O computador escreve o turno aberto: o rascunho, ou o fim. */
function computerSays(id: string, top: Partial<RequestDto>, turn: Partial<RequestTurnDto>) {
  const current = requests().get(id) as RequestDto;
  advanceRequest(api, id, {
    ...top,
    turns: (current.turns ?? []).map((item, index, all) => (index === all.length - 1 ? { ...item, ...turn } : item)),
  });
}

function setup() {
  return renderHook(() => useAgentChat({ userId: "owner", processPollMs: 5 }));
}

type Chat = { current: ReturnType<typeof useAgentChat> };

async function ask(chat: Chat, text: string): Promise<string> {
  act(() => { chat.current.send(text); });
  await waitFor(() => expect(chat.current.pending?.requestId).toBeTruthy());
  return chat.current.pending?.requestId as string;
}

beforeEach(async () => {
  window.localStorage.clear();
  resetModelSelectionStore();
  serve();
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function chooseComputer(chat: Chat) {
  await act(async () => { await loadModelOptions(); });
  act(() => { chooseLocalModel(TARGET); });
  await waitFor(() => expect(chat.current.model.local).toEqual(TARGET));
}

test("com o modelo do computador escolhido a mensagem vai pela rota dos turnos, sem pedido ao agente, e o rascunho aparece aos poucos", async () => {
  const chat = setup().result;
  await chooseComputer(chat);
  const id = await ask(chat, "Quanto é 2 + 2?");

  expect(turnPosts()).toHaveLength(1);
  expect(turnPosts()[0]?.body).toEqual({ id: expect.any(String), modelId: "bonsai-2-9b", message: "Quanto é 2 + 2?" });
  expect(posts("/api/requests")).toHaveLength(0);
  expect(posts("/api/requests/model")).toHaveLength(0);
  expect(chat.current.pending).toMatchObject({ label: "Bonsai 2 9B respondendo no seu computador", requestId: id });
  expect(chat.current.readOnly).toBe(false);

  computerSays(id, { draft: "Quatro" }, { draft: "Quatro", status: "running" });
  await waitFor(() => expect(chat.current.messages.map((message) => message.role)).toEqual(["user", "assistant"]));
  expect(chat.current.messages[1]).toMatchObject({ id: expect.stringMatching(/-draft$/), text: "Quatro" });

  computerSays(id, { status: "completed", message: "Quatro." }, { status: "completed", message: "Quatro.", draft: undefined });
  await waitFor(() => expect(chat.current.pending).toBeNull());
  expect(chat.current.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
  expect(chat.current.messages[1]).toMatchObject({ id: expect.stringMatching(/-answer$/), text: "Quatro." });
});

test("a conversa continua no mesmo computador: a segunda mensagem leva o id da conversa", async () => {
  const chat = setup().result;
  await chooseComputer(chat);
  const id = await ask(chat, "um");
  computerSays(id, { status: "completed", message: "1" }, { status: "completed", message: "1" });
  await waitFor(() => expect(chat.current.pending).toBeNull());

  await ask(chat, "dois");
  expect(turnPosts()).toHaveLength(2);
  expect(turnPosts()[1]?.body).toMatchObject({ message: "dois", sessionId: id });
});

test("o turno que falhou no computador mostra o motivo que o app escreveu", async () => {
  const chat = setup().result;
  await chooseComputer(chat);
  const id = await ask(chat, "oi");
  computerSays(id, { status: "failed", errorCode: "internal", message: "O llama-server não está instalado neste computador." }, { status: "failed", errorCode: "internal", message: "O llama-server não está instalado neste computador." });
  await waitFor(() => expect(chat.current.pending).toBeNull());
  expect(chat.current.messages.at(-1)).toMatchObject({ role: "error", text: "O llama-server não está instalado neste computador." });
});

test("um computador desligado recusa a mensagem com o texto da API e a conversa não abre", async () => {
  const chat = setup().result;
  await chooseComputer(chat);
  api.failNext("POST", `/api/ai/machines/${MACHINE}/turns`, 409, "machine_offline");
  act(() => { chat.current.send("alguém aí?"); });
  await waitFor(() => expect(chat.current.messages.at(-1)).toMatchObject({ role: "error", text: "Esse computador está desligado. Abra o app dele e tente de novo." }));
  expect(chat.current.pending).toBeNull();
  expect(chat.current.taskId).toBeNull();
});

test("escolher um modelo da lista tira o do computador, e a mensagem vai ao servidor", async () => {
  const chat = setup().result;
  await chooseComputer(chat);
  act(() => { pick(chat.current.model, { effort: "low" }); });
  await waitFor(() => expect(chat.current.model.local).toBeNull());
  act(() => { chat.current.send("agora no servidor"); });
  await waitFor(() => expect(posts("/api/requests").length + posts("/api/requests/model").length).toBeGreaterThan(0));
  expect(turnPosts()).toHaveLength(0);
});

test("a conversa com o computador, deixada por um modelo da lista, abre outra conversa sem o id da primeira", async () => {
  const chat = setup().result;
  await chooseComputer(chat);
  const first = await ask(chat, "no computador");
  computerSays(first, { status: "completed", message: "ok" }, { status: "completed", message: "ok" });
  await waitFor(() => expect(chat.current.pending).toBeNull());

  act(() => { pick(chat.current.model, { effort: "low" }); });
  await waitFor(() => expect(chat.current.model.local).toBeNull());
  act(() => { chat.current.send("no servidor"); });
  await waitFor(() => expect(posts("/api/requests").length + posts("/api/requests/model").length).toBeGreaterThan(0));
  const sent = [...posts("/api/requests"), ...posts("/api/requests/model")][0]?.body as { sessionId?: string };
  expect(sent.sessionId).toBeUndefined();
  expect(chat.current.readOnly).toBe(false);
});

test("o envio que falhou ao sair do computador e tentado de novo sem o id da conversa do computador", async () => {
  const chat = setup().result;
  await chooseComputer(chat);
  const first = await ask(chat, "no computador");
  computerSays(first, { status: "completed", message: "ok" }, { status: "completed", message: "ok" });
  await waitFor(() => expect(chat.current.pending).toBeNull());

  act(() => { pick(chat.current.model, { effort: "low" }); });
  await waitFor(() => expect(chat.current.model.local).toBeNull());
  api.failNext("POST", "/api/requests", 500);
  act(() => { chat.current.send("no servidor"); });
  await waitFor(() => expect(chat.current.messages.at(-1)).toMatchObject({ role: "error" }));
  act(() => { chat.current.retry(chat.current.messages.at(-1)?.id as string); });
  await waitFor(() => expect(posts("/api/requests")).toHaveLength(2));
  for (const post of posts("/api/requests")) expect((post.body as { sessionId?: string }).sessionId).toBeUndefined();
});

test.each(["/claude no servidor", "/modelo no servidor"])("'%s' na conversa do computador abre outra, sem o id da primeira", async (text) => {
  const chat = setup().result;
  await chooseComputer(chat);
  const first = await ask(chat, "no computador");
  computerSays(first, { status: "completed", message: "ok" }, { status: "completed", message: "ok" });
  await waitFor(() => expect(chat.current.pending).toBeNull());

  act(() => { chat.current.send(text); });
  await waitFor(() => expect(posts("/api/requests/model")).toHaveLength(1));
  expect((posts("/api/requests/model")[0]?.body as { sessionId?: string }).sessionId).toBeUndefined();
  expect(chat.current.model.local).toBeNull();
  expect(chat.current.conversation?.machine).toBeUndefined();
  expect(turnPosts()).toHaveLength(1);
});

test("reaberta, a conversa do computador que falhou mostra o motivo que o app escreveu", async () => {
  const chat = setup().result;
  const id = advanceSeed("01FAIL", true);
  const reason = "O llama-server não está instalado neste computador.";
  computerSays(id, { status: "failed" }, { status: "failed", errorCode: "internal", message: reason });
  await act(async () => { await chat.current.openConversation(id); });
  expect(chat.current.messages.at(-1)).toMatchObject({ role: "error", text: reason });
});

test("abrir a conversa de um computador ligado a deixa continuar; a de um desligado só se lê", async () => {
  const chat = setup().result;
  const live = advanceSeed("01LIVE", true);
  await act(async () => { await chat.current.openConversation(live); });
  expect(chat.current.readOnly).toBe(false);
  expect(chat.current.model.local).toEqual(TARGET);

  const dead = advanceSeed("01DEAD", false);
  await act(async () => { await chat.current.openConversation(dead); });
  expect(chat.current.readOnly).toBe(true);
});

/** Uma conversa `local` do modelo do computador que o app já relatou: a API a entrega com o computador que a guarda. */
function advanceSeed(id: string, online: boolean): string {
  const turn: RequestTurnDto = {
    id: `${id}-t1`, route: "local", status: "completed", text: "pergunta", createdAt: "2026-12-24T12:00:00.000Z", steps: [], entities: [], message: "resposta",
  };
  requests().set(id, {
    id, kind: "chat", route: "local", status: "completed", title: "pergunta", project: FAKE_PERSONAL_PROJECT,
    createdAt: "2026-12-24T12:00:00.000Z", updatedAt: "2026-12-24T12:00:00.000Z", steps: [], entities: [], turns: [turn], turnId: turn.id,
    local: { program: "local-model", model: READY.name }, localSessionId: id, localMachine: { id: MACHINE, name: "mesa-linux", online },
  } as unknown as RequestDto);
  return id;
}
