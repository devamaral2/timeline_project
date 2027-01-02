import { act, renderHook, waitFor } from "@testing-library/react";
import type { ModelSelection, RequestDto, RequestTurnDto } from "@repo/contracts";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { advanceRequest, machineCompanyFixture, MACHINE_PROVIDER_FIXTURE, modelOptionsFixture, requestsArea } from "@/test/fake-api/requests";
import { FAKE_PERSONAL_PROJECT } from "@/test/fake-api/projects";
import { isModelSettingsFailure } from "./chat-failures";
import { chooseInConversation, loadModelOptions, resetModelSelectionStore } from "./model-selection-store";
import { useAgentChat } from "./use-agent-chat";

// Um modelo no computador da pessoa é um provedor como os outros (ADR 0107): a conversa é a comum, com o agente do servidor.
const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const ON_COMPUTER: ModelSelection = { provider: MACHINE_PROVIDER_FIXTURE, model: "bonsai-2-9b", effort: "medium" };
const OFFLINE = "O computador mesa-linux está desligado. Abra o Candeia nele e tente de novo, ou escolha outro modelo.";

let api: FakeApi;

const requests = () => api.store.table<RequestDto>("requests");
const posts = () => api.calls.filter((call) => call.method === "POST" && call.pathname.startsWith("/api/requests"));

function setup() {
  return renderHook(() => useAgentChat({ userId: "owner", processPollMs: 5 }));
}

type Chat = { current: ReturnType<typeof useAgentChat> };

async function chooseComputer() {
  await act(async () => { await loadModelOptions(); });
  act(() => { chooseInConversation({ asked: ON_COMPUTER, memory: { thinkOff: {}, ultracode: {}, fast: {}, noDataCollection: {} } }); });
}

async function ask(chat: Chat, text: string): Promise<string> {
  act(() => { chat.current.send(text); });
  await waitFor(() => expect(chat.current.pending?.requestId).toBeTruthy());
  return chat.current.pending?.requestId as string;
}

function fail(id: string, errorCode: "machine_offline" | "machine_failed", message: string) {
  const current = requests().get(id) as RequestDto;
  advanceRequest(api, id, {
    status: "failed", errorCode, message,
    turns: (current.turns ?? []).map((turn) => ({ ...turn, status: "failed" as const, errorCode, message })),
  });
}

beforeEach(() => {
  window.localStorage.clear();
  resetModelSelectionStore();
  const options = modelOptionsFixture();
  api = createFakeApi({ areas: [requestsArea({ model: "on", modelOptions: { ...options, companies: [...options.companies, machineCompanyFixture()] } })] });
  net.authedFetch.mockReset();
  net.authedFetch.mockImplementation(api.authedFetch);
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("com o modelo de um computador escolhido a mensagem é um pedido comum, com o provedor do computador na escolha", async () => {
  const chat = setup().result;
  await chooseComputer();
  await ask(chat, "Quanto é 2 + 2?");

  expect(posts().map((call) => call.pathname)).toEqual(["/api/requests"]);
  expect(posts()[0]?.body).toMatchObject({ text: "Quanto é 2 + 2?", model: ON_COMPUTER });
  expect(api.calls.some((call) => call.pathname.startsWith("/api/ai/machines"))).toBe(false);
  expect(chat.current.readOnly).toBe(false);
});

test.each([
  ["machine_offline", OFFLINE],
  ["machine_failed", "O computador ficou sem memória para abrir esse modelo."],
] as const)("o pedido que falhou com %s mostra a frase que o servidor escreveu, com o atalho", async (code, sentence) => {
  const chat = setup().result;
  await chooseComputer();
  const id = await ask(chat, "oi");
  fail(id, code, sentence);
  await waitFor(() => expect(chat.current.pending).toBeNull());
  expect(chat.current.messages.at(-1)).toMatchObject({ role: "error", text: sentence, failureCode: code });
  expect(isModelSettingsFailure(code)).toBe(true);
});

test("reaberta, a conversa cujo pedido falhou com o computador desligado ainda mostra a frase do servidor", async () => {
  const turn: RequestTurnDto = {
    id: "01OFF-t1", route: "model", status: "failed", text: "oi", createdAt: "2027-01-01T12:00:00.000Z", steps: [], entities: [],
    errorCode: "machine_offline", message: OFFLINE,
  };
  const chat = setup().result;
  requests().set("01OFF", {
    id: "01OFF", kind: "chat", route: "model", status: "failed", title: "oi", project: FAKE_PERSONAL_PROJECT, model: ON_COMPUTER,
    createdAt: "2027-01-01T12:00:00.000Z", updatedAt: "2027-01-01T12:00:00.000Z", steps: [], entities: [], turns: [turn], turnId: turn.id,
    errorCode: "machine_offline", message: OFFLINE,
  });
  await act(async () => { await chat.current.openConversation("01OFF"); });

  expect(chat.current.messages.at(-1)).toMatchObject({ role: "error", text: OFFLINE, failureCode: "machine_offline" });
  expect(chat.current.readOnly).toBe(false);
});

test("o modelo do computador pode passar do prazo dos outros sem o chat desistir", async () => {
  const chat = setup().result;
  await chooseComputer();
  const id = await ask(chat, "um texto comprido");
  const reads = () => api.calls.filter((call) => call.method === "GET" && call.pathname === `/api/requests/${id}`).length;
  await waitFor(() => expect(reads()).toBeGreaterThan(0));

  const later = Date.now() + 10 * 60_000;
  vi.spyOn(Date, "now").mockReturnValue(later);
  const before = reads();
  await waitFor(() => expect(reads()).toBeGreaterThan(before + 2));
  expect(chat.current.pending?.requestId).toBe(id);
  expect(chat.current.messages.some((message) => message.role === "error")).toBe(false);
});

test("a conversa antiga do modelo do computador continua legível, com o nome do modelo, e não se continua", async () => {
  const turn: RequestTurnDto = {
    id: "01OLD-t1", route: "local", status: "completed", text: "pergunta", createdAt: "2026-12-24T12:00:00.000Z", steps: [], entities: [], message: "resposta",
  };
  const chat = setup().result;
  requests().set("01OLD", {
    id: "01OLD", kind: "chat", route: "local", status: "completed", title: "pergunta", project: FAKE_PERSONAL_PROJECT,
    createdAt: "2026-12-24T12:00:00.000Z", updatedAt: "2026-12-24T12:00:00.000Z", steps: [], entities: [], turns: [turn], turnId: turn.id,
    local: { program: "local-model", model: "Bonsai 2 9B" }, localSessionId: "01OLD",
  });
  await act(async () => { await chat.current.openConversation("01OLD"); });

  expect(chat.current.messages.map((message) => ("text" in message ? message.text : ""))).toEqual(["pergunta", "resposta"]);
  expect(chat.current.readOnly).toBe(true);
  expect(chat.current.localResponder).toEqual({ program: "local-model", model: "Bonsai 2 9B" });
});
