import { act, renderHook, waitFor } from "@testing-library/react";
import type { RequestDto, RequestEntityDto } from "@repo/contracts";
import { beforeEach, expect, test, vi } from "vitest";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { advanceRequest, requestsArea } from "@/test/fake-api/requests";
import { useAgentChat } from "./use-agent-chat";

// O "+" nunca trava: a conversa que o chat deixa segue no servidor e o chat a acompanha por tras.
const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

let api: FakeApi;

beforeEach(() => {
  api = createFakeApi({ areas: [requestsArea()] });
  net.authedFetch.mockReset();
  net.authedFetch.mockImplementation(api.authedFetch);
});

const requests = () => api.store.table<RequestDto>("requests");
const posts = () => api.calls.filter((call) => call.method === "POST" && call.pathname === "/api/requests");
const bodyOf = (index: number) => posts()[index]?.body as Record<string, unknown>;

function setup() {
  const onEntitiesChanged = vi.fn();
  const hook = renderHook(() => useAgentChat({ userId: "u", onEntitiesChanged, processPollMs: 5 }));
  return { ...hook, onEntitiesChanged };
}

type Chat = { current: ReturnType<typeof useAgentChat> };

/** Manda uma mensagem e espera a API aceita-la: devolve o id da conversa. */
async function ask(chat: Chat, text: string): Promise<string> {
  act(() => { chat.current.send(text); });
  await waitFor(() => expect(chat.current.pending?.requestId).toBeTruthy());
  return chat.current.pending?.requestId as string;
}

const created: RequestEntityDto = { kind: "task", id: "e1", name: "Treino", operation: "create", linkedTo: [] };

test("com um turno em andamento o + abre uma conversa vazia na hora, sem cancelar o turno", async () => {
  const { result } = setup();
  const first = await ask(result, "marque um treino");

  act(() => result.current.startNewConversation());

  expect(result.current.messages).toEqual([]);
  expect(result.current.pending).toBeNull();
  expect(requests().get(first)).toMatchObject({ status: "queued" });
  expect(api.calls.some((call) => call.pathname.endsWith("/cancel"))).toBe(false);
});

test("a conversa nova envia na hora, sem sessao e sem esperar o turno da anterior", async () => {
  const { result } = setup();
  const first = await ask(result, "primeira");

  act(() => result.current.startNewConversation());
  const second = await ask(result, "segunda");

  expect(second).not.toBe(first);
  expect(bodyOf(1)).not.toHaveProperty("sessionId");
  // As duas estao abertas ao mesmo tempo no servidor.
  expect(requests().get(first)).toMatchObject({ status: "queued" });
  expect(requests().get(second)).toMatchObject({ status: "queued" });
});

test("o turno da conversa deixada termina: a agenda atualiza e a resposta nao entra na conversa nova", async () => {
  const { result, onEntitiesChanged } = setup();
  const first = await ask(result, "marque um treino");
  act(() => result.current.startNewConversation());
  await ask(result, "outra coisa");

  advanceRequest(api, first, { status: "completed", message: "Treino marcado.", entities: [created] });

  await waitFor(() => expect(onEntitiesChanged).toHaveBeenCalledTimes(1));
  expect(JSON.stringify(result.current.messages)).not.toContain("Treino marcado.");
  expect(result.current.messages.map((message) => message.role)).toEqual(["user", "process"]);
  expect(result.current.pending).toMatchObject({ label: "Realizando processos" });
});

test("o + durante o envio nao deixa a sessao da conversa anterior na conversa nova", async () => {
  const { result, onEntitiesChanged } = setup();
  act(() => { result.current.send("primeira"); });
  // Ainda sem resposta da API: o id da conversa nao chegou.
  act(() => result.current.startNewConversation());
  await waitFor(() => expect(posts()).toHaveLength(1));
  const [first] = [...requests().keys()];

  await ask(result, "segunda");
  expect(bodyOf(1)).not.toHaveProperty("sessionId");
  expect(result.current.messages.map((message) => (message.role === "user" ? message.text : message.role))).toEqual(["segunda", "process"]);

  advanceRequest(api, first as string, { status: "completed", entities: [created] });
  await waitFor(() => expect(onEntitiesChanged).toHaveBeenCalledTimes(1));
});

test("outras lista as conversas deixadas com turno rodando, com titulo e status, e esvazia quando terminam", async () => {
  const { result } = setup();
  expect(result.current.others).toEqual([]);

  const first = await ask(result, "voos para marco");
  act(() => result.current.startNewConversation());
  const second = await ask(result, "compras do mes");
  act(() => result.current.startNewConversation());

  await waitFor(() => expect(result.current.others).toHaveLength(2));
  advanceRequest(api, first, { status: "running" });
  await waitFor(() =>
    expect(result.current.others).toEqual([
      { id: first, title: "voos para marco", status: "running" },
      { id: second, title: "compras do mes", status: "queued" },
    ]));

  advanceRequest(api, first, { status: "completed" });
  await waitFor(() => expect(result.current.others).toEqual([{ id: second, title: "compras do mes", status: "queued" }]));
  advanceRequest(api, second, { status: "failed", errorCode: "internal" });
  await waitFor(() => expect(result.current.others).toEqual([]));
});

test("a conversa que esta na tela nao entra em outras", async () => {
  const { result } = setup();
  await ask(result, "primeira");
  expect(result.current.others).toEqual([]);
});
