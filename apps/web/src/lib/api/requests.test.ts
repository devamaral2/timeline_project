import { beforeEach, describe, expect, test, vi } from "vitest";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { advanceRequest, requestsArea } from "@/test/fake-api/requests";
import { ApiRequestError } from "./client-request";
import {
  cancelRequest,
  FoodCancelConflictError,
  getRequest,
  ModelOffError,
  listRequests,
  REQUEST_STARTED_SIGNAL,
  sendModelMessage,
  startEditRequest,
  startRequest,
  startVoiceRequest,
} from "./requests";

// A tela troca o authedFetch pela API falsa: a mesma costura dos testes de tarefas.
const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

let api: FakeApi;

function install(model: "on" | "off" = "off") {
  api = createFakeApi({ areas: [requestsArea({ model })] });
  net.authedFetch.mockImplementation(api.authedFetch);
}

beforeEach(() => install());

const ana = { userId: "ana", text: "Quanto falta para a prova?" };

describe("contrato na API falsa", () => {
  test("um pedido com texto vazio não passa no esquema, e o teste quebra no lugar do bug", async () => {
    await expect(startRequest({ userId: "ana", text: "   " })).rejects.toThrow(/Fora do contrato em POST \/api\/requests; corpo recebido/);
  });
});

describe("pedido em texto", () => {
  test("abre o pedido e devolve só o id; a leitura mostra a fila", async () => {
    const requestId = await startRequest(ana);

    expect(requestId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    const request = await getRequest(requestId);
    expect(request).toMatchObject({ id: requestId, status: "queued", route: "steps", text: ana.text });
  });

  test("o teste avança o pedido entre duas leituras: executando, depois feito com passos, entidades e resposta", async () => {
    const requestId = await startRequest(ana);
    expect((await getRequest(requestId)).status).toBe("queued");

    advanceRequest(api, requestId, {
      status: "running",
      progress: "Consultando a agenda",
      steps: [{ id: "s1", agent: "agenda", label: "Lendo a agenda", status: "running" }],
    });
    expect(await getRequest(requestId)).toMatchObject({ status: "running", progress: "Consultando a agenda" });

    advanceRequest(api, requestId, {
      status: "completed",
      progress: undefined,
      message: "Faltam 3 dias.",
      steps: [{ id: "s1", agent: "agenda", label: "Lendo a agenda", status: "completed" }],
      entities: [{ kind: "task", id: "ev-9", name: "Prova", operation: "create", linkedTo: [] }],
    });
    const done = await getRequest(requestId);
    expect(done).toMatchObject({ status: "completed", message: "Faltam 3 dias." });
    expect(done.steps.map((step) => step.status)).toEqual(["completed"]);
    expect(done.entities.map((entity) => entity.id)).toEqual(["ev-9"]);
  });

  test("o título é o começo do texto numa linha, com no máximo 80 caracteres", async () => {
    const requestId = await startRequest({ userId: "ana", text: "a".repeat(120) });

    expect((await getRequest(requestId)).title).toBe(`${"a".repeat(79)}…`);
  });

  test("reenviar o mesmo id de mensagem devolve o pedido já aceito, sem abrir outro", async () => {
    const first = await startRequest({ ...ana, clientMessageId: "msg-1" });
    const again = await startRequest({ ...ana, clientMessageId: "msg-1" });

    expect(again).toBe(first);
    expect(await listRequests()).toHaveLength(1);
  });

  test("um sessionId que não é pedido do usuário responde não encontrado", async () => {
    const anaFirst = await startRequest(ana);

    await expect(startRequest({ userId: "bia", text: "oi", sessionId: anaFirst })).rejects.toMatchObject({
      kind: "not_found",
    });
  });

  test("a mensagem com o id da conversa é mais um turno dela: o mesmo id, e a leitura traz os turnos em ordem", async () => {
    const first = await startRequest({ ...ana, text: "primeira", clientMessageId: "m1" });
    const second = await startRequest({ ...ana, text: "segunda", sessionId: first, clientMessageId: "m2" });

    expect(second).toBe(first);
    expect(await listRequests()).toHaveLength(1);
    const view = await getRequest(first);
    expect(view).toMatchObject({ kind: "chat", turnId: "m2", text: "segunda" });
    expect(view.sessionId).toBeUndefined();
    expect(view.turns?.map((turn) => [turn.id, turn.text])).toEqual([["m1", "primeira"], ["m2", "segunda"]]);
  });
});

describe("edição da entidade aberta e voz", () => {
  test("o pedido de edição devolve o id do pedido", async () => {
    const requestId = await startEditRequest({
      userId: "ana",
      text: "Mude o nome",
      entityType: "task",
      entityId: "ev-1",
    });

    expect(await getRequest(requestId)).toMatchObject({ id: requestId, status: "queued" });
  });

  test("o pedido de voz devolve o id; a tarefa criada aparece nas entidades quando o pedido termina", async () => {
    const requestId = await startVoiceRequest({ transcript: "Dentista amanhã às 10", clientMessageId: "voz-1" });
    advanceRequest(api, requestId, {
      status: "completed",
      entities: [{ kind: "task", id: "ev-2", name: "Dentista", operation: "create", linkedTo: [] }],
    });

    const request = await getRequest(requestId);
    expect(request).toMatchObject({ route: "voice", status: "completed" });
    expect(request.entities[0]).toMatchObject({ kind: "task", id: "ev-2", operation: "create" });
  });
});

describe("modo modelo", () => {
  const sonnet = { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" } as const;

  test("com o modo ligado, a mensagem devolve o pedido inteiro, e não só o id", async () => {
    install("on");

    const request = await sendModelMessage({ userId: "ana", text: "oi", clientMessageId: "m-1", model: sonnet });

    expect(request).toMatchObject({ route: "model", status: "queued", text: "oi" });
    expect(request.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  test("com o modo desligado, a rota responde não encontrado antes de ler o corpo, e o cliente diz que está desligado", async () => {
    // Corpo inválido de propósito: a resposta tem de ser 404, não 400.
    await expect(
      api.authedFetch("/api/requests/model", { method: "POST", body: JSON.stringify({ userId: "ana" }) }),
    ).rejects.toMatchObject({ status: 404 });

    await expect(sendModelMessage({ userId: "ana", text: "oi", clientMessageId: "m-2", model: sonnet })).rejects.toBeInstanceOf(
      ModelOffError,
    );
  });

  test("a mensagem ao modelo com o mesmo id de cliente devolve o pedido já aceito", async () => {
    install("on");

    const first = await sendModelMessage({ userId: "ana", text: "oi", clientMessageId: "m-3", model: sonnet });
    const again = await sendModelMessage({ userId: "ana", text: "oi de novo", clientMessageId: "m-3", model: sonnet });

    expect(again.id).toBe(first.id);
    expect(await listRequests()).toHaveLength(1);
  });
});

describe("acompanhar, listar e cancelar", () => {
  test("a lista traz os pedidos do mais novo para o mais antigo", async () => {
    const older = await startRequest({ ...ana, text: "primeiro" });
    const newer = await startRequest({ ...ana, text: "segundo" });

    const list = await listRequests();

    expect(list.map((request) => request.id)).toEqual([newer, older]);
  });

  test("cancelar um pedido em andamento devolve o pedido cancelado", async () => {
    const requestId = await startRequest(ana);
    advanceRequest(api, requestId, { status: "running" });

    const cancelled = await cancelRequest(requestId);

    expect(cancelled.status).toBe("cancelled");
    expect((await getRequest(requestId)).status).toBe("cancelled");
  });

  test("cancelar um pedido que já terminou devolve o pedido como estava", async () => {
    const requestId = await startRequest(ana);
    advanceRequest(api, requestId, { status: "completed", message: "Feito." });

    const result = await cancelRequest(requestId);

    expect(result).toMatchObject({ status: "completed", message: "Feito." });
  });

  test("cancelar um pedido que calcula um alimento devolve o conflito próprio desse caso", async () => {
    const requestId = await startRequest(ana);
    advanceRequest(api, requestId, { route: "food", status: "running" });

    await expect(cancelRequest(requestId)).rejects.toBeInstanceOf(FoodCancelConflictError);
    expect((await getRequest(requestId)).status).toBe("running");
  });

  test("ler um pedido que não existe é não encontrado", async () => {
    await expect(getRequest("01ARZ3NDEKTSV4RRFFQ69G5FAV")).rejects.toBeInstanceOf(ApiRequestError);
    await expect(getRequest("01ARZ3NDEKTSV4RRFFQ69G5FAV")).rejects.toMatchObject({ kind: "not_found" });
  });
});

describe("aviso de pedido aberto", () => {
  test("abrir um pedido avisa a janela, para a gaveta de execução se reler logo; pedido que falha não avisa", async () => {
    const heard = vi.fn();
    window.addEventListener(REQUEST_STARTED_SIGNAL, heard);
    try {
      await startRequest(ana);
      expect(heard).toHaveBeenCalledTimes(1);
      await startVoiceRequest({ transcript: "Dentista amanhã às 10", clientMessageId: "voz-2" });
      expect(heard).toHaveBeenCalledTimes(2);
      await expect(startRequest({ userId: "ana", text: "   " })).rejects.toThrow();
      const afterFailure = heard.mock.calls.length;
      await expect(startRequest({ userId: "ana", text: "   " })).rejects.toThrow();
      expect(heard.mock.calls.length).toBe(afterFailure);
    } finally {
      window.removeEventListener(REQUEST_STARTED_SIGNAL, heard);
    }
  });
});
