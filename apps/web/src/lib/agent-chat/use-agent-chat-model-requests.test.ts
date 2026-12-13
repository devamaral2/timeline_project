import { act, renderHook, waitFor } from "@testing-library/react";
import type { RequestDto } from "@repo/contracts";
import { beforeEach, expect, test, vi } from "vitest";
import { ApiError } from "@/lib/api/authed-fetch";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { advanceRequest, requestsArea } from "@/test/fake-api/requests";
import { useAgentChat } from "./use-agent-chat";

// O modo modelo conversa pela API de pedidos: a API falsa recebe o authedFetch, como nos outros testes do chat.
const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

let api: FakeApi;

/** A API falsa com o modo modelo ligado. */
function serve() {
  api = createFakeApi({ areas: [requestsArea({ model: "on" })] });
  net.authedFetch.mockReset();
  net.authedFetch.mockImplementation(api.authedFetch);
}

const requests = () => api.store.table<RequestDto>("requests");
const ids = () => [...requests().keys()];
const modelPosts = () => api.calls.filter((call) => call.method === "POST" && call.pathname === "/api/requests/model");
const stepsPosts = () => api.calls.filter((call) => call.method === "POST" && call.pathname === "/api/requests");
const bodyOf = (index: number) => modelPosts()[index]?.body as Record<string, unknown>;

function setup() {
  const onEntitiesChanged = vi.fn();
  const hook = renderHook(() => useAgentChat({ userId: "owner", onEntitiesChanged, processPollMs: 5 }));
  return { ...hook, onEntitiesChanged };
}

type Chat = { current: ReturnType<typeof useAgentChat> };

/**
 * Manda uma mensagem e espera a API aceitá-la e o cliente acompanhar o pedido: devolve o id que a API respondeu, o da
 * conversa (o mesmo em toda mensagem dela; outro quando a mensagem abre uma conversa nova).
 */
async function ask(chat: Chat, text: string): Promise<string> {
  act(() => { chat.current.send(text); });
  await waitFor(() => expect(chat.current.pending?.requestId).toBeDefined());
  return chat.current.pending?.requestId as string;
}

const thinking = (status: "running" | "done") => ({
  route: "model" as const,
  status,
  fields: [],
  entries: [{ id: "c1", kind: "tool" as const, label: "Executou um comando", summary: "date", status }],
});



beforeEach(() => {
  window.localStorage.clear();
  serve();
});

test("os passos do modelo aparecem enquanto ele trabalha, ficam depois e vem antes da resposta", async () => {
  const { result } = setup();
  const id = await ask(result, "/modelo que ano e hoje?");

  advanceRequest(api, id, { status: "running", trace: thinking("running") });
  await waitFor(() => expect(result.current.messages.map((message) => message.role)).toEqual(["user", "agent-steps"]));
  expect(result.current.messages[1]).toMatchObject({
    running: true,
    steps: [{ id: "c1", kind: "tool", label: "Executou um comando", detail: "date", status: "running" }],
  });

  advanceRequest(api, id, { status: "completed", trace: thinking("done"), message: "2026" });
  await waitFor(() => expect(result.current.pending).toBeNull());

  expect(result.current.messages.map((message) => message.role)).toEqual(["user", "agent-steps", "assistant"]);
  expect(result.current.messages[1]).toMatchObject({ running: false, steps: [{ status: "done" }] });
  expect(result.current.messages[2]).toMatchObject({ text: "2026" });
});

test("um pedido que falha mantem os passos ja dados e mostra o erro", async () => {
  const { result } = setup();
  const id = await ask(result, "/modelo leia o arquivo");
  advanceRequest(api, id, { status: "running", trace: thinking("running") });
  await waitFor(() => expect(result.current.messages.map((message) => message.role)).toEqual(["user", "agent-steps"]));

  advanceRequest(api, id, { status: "failed", errorCode: "unavailable", trace: thinking("running") });

  await waitFor(() => expect(result.current.messages.at(-1)).toMatchObject({ role: "error" }));
  expect(result.current.messages.map((message) => message.role)).toEqual(["user", "agent-steps", "error"]);
  expect(result.current.messages[1]).toMatchObject({ running: false });
  expect(result.current.messages.at(-1)).toMatchObject({ retryText: "/modelo leia o arquivo", text: expect.stringContaining("indisponível") });
  expect(result.current.pending).toBeNull();
});

test("um pedido comum segue pelo chat e nunca vai a rota do modelo", async () => {
  const { result } = setup();
  await ask(result, "almocei arroz e feijao");

  expect(stepsPosts()).toHaveLength(1);
  expect(modelPosts()).toHaveLength(0);
});

test("reenviar a mensagem depois de uma falha de rede nao manda uma segunda ao modelo", async () => {
  // A API aceita o pedido, mas a resposta se perde na rede.
  let lost = false;
  net.authedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    const response = await api.authedFetch(path, init);
    if (path === "/api/requests/model" && !lost) {
      lost = true;
      throw new TypeError("Failed to fetch");
    }
    return response;
  });
  const { result } = setup();
  act(() => { result.current.send("/modelo crie a tarefa"); });

  await waitFor(() => expect(result.current.messages.at(-1)).toMatchObject({ role: "error", retryText: "/modelo crie a tarefa" }));
  expect(requests().size).toBe(1);

  act(() => result.current.retry((result.current.messages.at(-1) as { id: string }).id));

  await waitFor(() => expect(modelPosts()).toHaveLength(2));
  expect(bodyOf(1)).toMatchObject({ clientMessageId: bodyOf(0).clientMessageId });
  expect(requests().size).toBe(1);
  expect(result.current.messages.filter((message) => message.role === "user")).toHaveLength(1);
});

test("sessao expirada ao iniciar vira erro de sessao", async () => {
  net.authedFetch.mockImplementation(async (path: string) => {
    if (path.startsWith("/api/requests/model/options")) return api.authedFetch(path);
    throw new ApiError(401, "POST /api/requests/model -> 401");
  });
  const { result } = setup();

  act(() => { result.current.send("/modelo oi"); });

  await waitFor(() => expect(result.current.messages.at(-1)).toMatchObject({ role: "error", text: expect.stringContaining("sessão") }));
});

test("o rastro do modelo abre ao enviar, cresce enquanto roda e fecha com a resposta", async () => {
  const { result } = setup();
  const id = await ask(result, "/modelo que horas sao?");

  expect(result.current.traces).toEqual([{ id: result.current.messages[0]?.id, request: "que horas sao?", route: "model", running: true, trace: null }]);

  advanceRequest(api, id, { status: "running", trace: thinking("running") });
  await waitFor(() => expect(result.current.traces).toEqual([
    { id: result.current.messages[0]?.id, request: "que horas sao?", route: "model", running: true, trace: thinking("running") },
  ]));

  advanceRequest(api, id, { status: "completed", trace: thinking("done"), message: "18h" });
  await waitFor(() => expect(result.current.pending).toBeNull());
  expect(result.current.traces).toEqual([
    { id: result.current.messages[0]?.id, request: "que horas sao?", route: "model", running: false, trace: thinking("done") },
  ]);

  act(() => { result.current.startNewConversation(); });
  expect(result.current.traces).toEqual([]);
});

test("um pedido do modelo que falha deixa o rastro parado; tentar de novo o tira junto com o pedido", async () => {
  const { result } = setup();
  const id = await ask(result, "/modelo oi");
  advanceRequest(api, id, { status: "failed", errorCode: "unavailable" });
  await waitFor(() => expect(result.current.pending).toBeNull());

  expect(result.current.traces).toMatchObject([{ request: "oi", route: "model", running: false, trace: null }]);
  const failedId = result.current.traces[0]?.id;

  act(() => { result.current.retry(`${failedId}-error`); });
  await waitFor(() => expect(modelPosts()).toHaveLength(2));
  await waitFor(() => expect(result.current.traces).toHaveLength(1));
  expect(result.current.traces[0]?.id).not.toBe(failedId);
  // A nova tentativa e mais um turno da mesma conversa.
  expect(ids()).toHaveLength(1);
});
