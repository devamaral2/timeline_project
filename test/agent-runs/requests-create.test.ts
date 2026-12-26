import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { createFauxModel, systemSeenBy } from "@repo/agents/testing";
import { type ConversationProjectResult, type RequestDto, type SensitiveDataRefusalDto, sensitiveDataSavedText, sensitiveDataText } from "@repo/contracts";
import { requestSchema } from "@repo/contracts/schemas";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import type { Destination } from "../../apps/worker/src/agents/chat-turn/destination";
import { createFauxProvider } from "../../apps/worker/src/agents/chat-turn/model/faux-providers";
import { createFreeModel } from "../../apps/worker/src/agents/free-model/free-model";
import { type ApiWorkerSeam, startApiWorkerSeam, startHttpModelMock, until } from "../integration/api-worker-seam";

/**
 * A criacao dos pedidos de chat de ponta a ponta na costura API + worker (S20, spec #346): `POST /api/requests` e
 * `POST /api/requests/model` criam o turno `chat-turn` no `agents.db`, o worker (destinos de producao, roteadora simulada por HTTP
 * e modelo roteirizado do pi) o roda, e o resultado aparece em `GET /api/requests/:id` no contrato dos clientes. Desde a S22b
 * (#352) esse e o unico caminho de criacao da API.
 */
let seam: ApiWorkerSeam;
let stopMock: () => void;
const stores: AgentsStore[] = [];
/** A porta de producao com uma chave de mentira: o MSW responde no lugar do servico. */
const freeModel = createFreeModel({ apiKey: "chave-de-teste" });

beforeAll(async () => {
  stopMock = startHttpModelMock();
  seam = await startApiWorkerSeam({ leaseMs: 6000 });
}, 120_000);
afterEach(() => seam.stopWorkers());
afterAll(async () => {
  for (const store of stores) store.database.close();
  await seam?.close();
  stopMock?.();
});

const startWorker = (options: Parameters<ApiWorkerSeam["startWorker"]>[0]) => seam.startWorker({ freeModel, ...options });

const store = (): AgentsStore => {
  const opened = new AgentsStore(openUpToDateAgentsDatabase(seam.agentsPath));
  stores.push(opened);
  return opened;
};

let counter = 0;
const newUser = (): string => `create-${++counter}-${Date.now()}`;
const CARD = ["4111 1111", " 1111 1111"].join("");
const haiku = { provider: "anthropic", model: "claude-haiku-5-5", effort: "low" } as const;

const post = <T = unknown>(user: string, path: string, body: unknown) => seam.call<T>(user, "POST", path, body);
const get = (user: string, id: string) => seam.call<RequestDto>(user, "GET", `/api/requests/${id}`);

/** Todo `RequestDto` passa pelo `requestSchema` estrito: o contrato dos clientes (e dos fixtures do Android). */
const contract = (dto: RequestDto): RequestDto => {
  expect(requestSchema.parse(dto)).toEqual(dto);
  return dto;
};

type Faux = Awaited<ReturnType<typeof createFauxModel>>["faux"];
type Ai = Awaited<ReturnType<typeof createFauxModel>>["ai"];

/**
 * O roteiro do modelo: a chamada do titulo (que roda junto com o turno, em qualquer ordem) recebe `title`, e as demais
 * recebem, uma a uma, as respostas dadas. Cada posicao da fila decide na hora, entao a ordem das chamadas nao importa.
 */
function script(faux: Faux, ai: Ai, title: string, answers: unknown[]): void {
  const pending = [...answers];
  const entry = (context: Parameters<typeof systemSeenBy>[0]) => {
    const seen = systemSeenBy(context);
    if (seen.tools.includes("chat_title") || seen.text.includes("nome a uma conversa")) return ai.fauxAssistantMessage(`{"title":"${title}"}`);
    return pending.shift() as never;
  };
  faux.setResponses(Array.from({ length: answers.length + 4 }, () => entry) as never);
}

/** Espera o pedido chegar a um estado final pela leitura `GET /api/requests/:id`, a que o cliente acompanha. */
async function settled(user: string, id: string, timeoutMs = 20_000): Promise<RequestDto> {
  await until(async () => ["completed", "failed", "cancelled", "interrupted"].includes((await get(user, id)).json.status), timeoutMs, `o fim do pedido ${id}`);
  return contract((await get(user, id)).json);
}

test("POST /api/requests: 202 com o id da conversa, o worker roteia, o agente geral responde e o titulo aparece em GET /api/requests/:id", async () => {
  const user = newUser();
  const { faux, ai, model, streamFn } = await createFauxModel();
  script(faux, ai, "Curiosidades", [ai.fauxAssistantMessage("O mel nunca estraga.")]);
  await startWorker({ resolved: { faux, ai, model, streamFn } as never });

  const started = await post<{ requestId: string }>(user, "/api/requests", { userId: user, text: "me conta uma curiosidade", context: { screen: "agenda" }, clientMessageId: "msg-1" });

  expect(started.status).toBe(202);
  expect(Object.keys(started.json)).toEqual(["requestId"]);
  const dto = await settled(user, started.json.requestId);
  expect(dto).toMatchObject({
    id: started.json.requestId, kind: "chat", route: "steps", status: "completed", title: "Curiosidades", message: "O mel nunca estraga.",
    turns: [{ text: "me conta uma curiosidade", status: "completed" }],
  });
  const listed = (await seam.call<RequestDto[]>(user, "GET", "/api/requests")).json;
  expect(listed.map((item) => item.id)).toEqual([started.json.requestId]);
});

test("dado sensivel no pedido: a API responde 400 com o tipo e nada chega ao agents.db nem ao worker", async () => {
  const user = newUser();

  const refused = await post<SensitiveDataRefusalDto>(user, "/api/requests", { userId: user, text: `paga a conta com o cartão ${CARD}`, clientMessageId: "msg-1" });

  expect(refused.status).toBe(400);
  expect(refused.json).toEqual({ error: sensitiveDataText("card"), code: "sensitive_data", kind: "card" });
  expect((await seam.call<RequestDto[]>(user, "GET", "/api/requests")).json).toEqual([]);
});

test("um pedido que so fala de senha, com exemplo generico, vai do campo ate o agente", async () => {
  const user = newUser();
  const { faux, ai, model, streamFn } = await createFauxModel();
  script(faux, ai, "Senhas", [ai.fauxAssistantMessage("Use uma frase longa.")]);
  await startWorker({ resolved: { faux, ai, model, streamFn } as never });
  const text = "como crio uma senha forte? no exemplo use sua-senha-aqui";

  const started = await post<{ requestId: string }>(user, "/api/requests", { userId: user, text, clientMessageId: "msg-1" });

  expect(started.status).toBe(202);
  expect(await settled(user, started.json.requestId)).toMatchObject({ status: "completed", message: "Use uma frase longa.", turns: [{ text }] });
});

test("o valor que chega por outra origem e recusado pelo worker, e o pedido traz o mesmo texto da API, com o tipo", async () => {
  const user = newUser();
  const { faux, ai, model, streamFn } = await createFauxModel();
  faux.setResponses([ai.fauxAssistantMessage("nunca")]);
  const started = await post<{ requestId: string }>(user, "/api/requests", { userId: user, text: "paga a conta", clientMessageId: "msg-1" });
  const runId = (await get(user, started.json.requestId)).json.turns?.[0]?.runId as string;
  // O texto trocado no `agents.db` faz as vezes de um pedido que nao passou pela API (antes de o worker o pegar).
  const agents = store();
  await agents.runs.setPayload(runId, { text: `paga a conta com o cartão ${CARD}`, route: "steps" }, { userId: user });

  await startWorker({ resolved: { faux, ai, model, streamFn } as never });
  const dto = await settled(user, started.json.requestId);

  expect(dto).toMatchObject({ status: "failed", errorCode: "sensitive_data", message: sensitiveDataSavedText("card") });
  expect(dto.turns?.[0]).toMatchObject({ errorCode: "sensitive_data", message: sensitiveDataSavedText("card") });
});

test("POST /api/requests/model: 202 com o pedido, o turno roda no provedor escolhido e a ferramenta de dominio escreve", async () => {
  const user = newUser();
  // A tarefa nasce no projeto pessoal do usuario, que a API cria na primeira leitura dos projetos.
  await seam.call(user, "GET", "/api/projects");
  const { ai, faux, resolved } = await createFauxProvider("anthropic");
  script(faux, ai, "Tarefa nova", [
    ai.fauxAssistantMessage([ai.fauxToolCall("create_task", { name: "Tarefa do modo modelo" }, { id: "call-1" })], { stopReason: "toolUse" }),
    ai.fauxAssistantMessage("Criei a tarefa."),
  ]);
  await startWorker({ resolved: { faux, ai, model: resolved.model, streamFn: resolved.streamFn } as never });

  const started = await post<RequestDto>(user, "/api/requests/model", { userId: user, text: "crie uma tarefa", clientMessageId: "msg-1", model: haiku });

  expect(started.status).toBe(202);
  expect(contract(started.json)).toMatchObject({ kind: "chat", route: "model", status: "queued", model: haiku });
  const dto = await settled(user, started.json.id);
  expect(dto).toMatchObject({ route: "model", status: "completed", message: "Criei a tarefa.", model: haiku });
  expect(dto.turns?.[0]?.answeredBy).toEqual({ provider: "anthropic", model: "claude-haiku-5-5", effort: "low" });
  const [run] = await store().runs.list(user, {});
  const detail = await seam.call<{ tasks: { name: string; createdByRunId: string | null }[] }>(user, "GET", `/api/agent-runs/${run?.id}`);
  expect(detail.json.tasks).toMatchObject([{ name: "Tarefa do modo modelo", createdByRunId: run?.id }]);
});

test("a segunda mensagem da sessao e o proximo turno da mesma conversa, e o modelo trocado passa a valer nela", async () => {
  const user = newUser();
  const { ai, faux, resolved } = await createFauxProvider("anthropic");
  script(faux, ai, "Saudacao", [ai.fauxAssistantMessage("Oi!"), ai.fauxAssistantMessage("Tudo bem.")]);
  await startWorker({ resolved: { faux, ai, model: resolved.model, streamFn: resolved.streamFn } as never });

  const first = await post<RequestDto>(user, "/api/requests/model", { userId: user, text: "oi", clientMessageId: "msg-1", model: haiku });
  await settled(user, first.json.id);
  const second = await post<RequestDto>(user, "/api/requests/model", { userId: user, text: "tudo bem?", sessionId: first.json.id, clientMessageId: "msg-2", model: { ...haiku, model: "claude-opus-5-5" } });

  expect(second.json.id).toBe(first.json.id);
  const dto = await until(async () => (await get(user, first.json.id)).json.turns?.[1]?.status === "completed", 20_000).then(async () => (await get(user, first.json.id)).json);
  expect(contract(dto).turns?.map((turn) => [turn.text, turn.status])).toEqual([["oi", "completed"], ["tudo bem?", "completed"]]);
  expect(dto.model).toEqual({ ...haiku, model: "claude-opus-5-5" });
  expect((await store().conversations.list(user))).toHaveLength(1);
  // Cada turno rodou no modelo que a mensagem trouxe (a lista vem do mais novo ao mais antigo).
  expect((await store().runs.list(user, {})).map((run) => (run.payload as { model: unknown }).model)).toEqual([{ ...haiku, model: "claude-opus-5-5" }, haiku]);
});

/** Um destino que segura o turno ate o teste soltar: prova a fila de uma conversa sem depender do tempo do modelo. */
function gate() {
  const released = new Set<string>();
  const started: string[] = [];
  const destination: Destination = {
    name: "gate",
    async run(ctx) {
      started.push(ctx.turn.text);
      await until(() => released.has(ctx.turn.text) || ctx.signal.aborted, 20_000, `soltar ${ctx.turn.text}`);
      return { text: `feito: ${ctx.turn.text}` };
    },
  };
  return { destination, started, release: (text: string) => released.add(text) };
}

test("um turno aberto: a mensagem so entra na fila (202 na hora), roda depois dele e na ordem; so um turno por vez", async () => {
  const user = newUser();
  const held = gate();
  await startWorker({ resolved: await createFauxModel(), chatTurn: { destinations: [held.destination], resolveDestination: () => "gate" } });

  const first = await post<{ requestId: string }>(user, "/api/requests", { userId: user, text: "um", clientMessageId: "a1" });
  await until(() => held.started.includes("um"), 20_000, "o primeiro turno comecar");
  const second = await post<{ requestId: string }>(user, "/api/requests", { userId: user, text: "dois", sessionId: first.json.requestId, clientMessageId: "a2" });

  expect(second.status).toBe(202);
  expect(second.json.requestId).toBe(first.json.requestId);
  const open = (await get(user, first.json.requestId)).json;
  expect(contract(open).turns?.map((turn) => [turn.text, turn.status])).toEqual([["um", "running"], ["dois", "queued"]]);
  // O segundo nao comeca enquanto o primeiro nao termina.
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(held.started).toEqual(["um"]);

  held.release("um");
  await until(() => held.started.includes("dois"), 20_000, "o segundo turno comecar");
  held.release("dois");
  const dto = await settled(user, first.json.requestId);
  expect(dto.turns?.map((turn) => [turn.text, turn.status])).toEqual([["um", "completed"], ["dois", "completed"]]);
  expect(held.started).toEqual(["um", "dois"]);
});

test("reenviar o clientMessageId (com ou sem sessao) devolve o mesmo pedido: uma conversa e um turno so", async () => {
  const user = newUser();
  const body = { userId: user, text: "oi", clientMessageId: "dup-1" };

  const first = await post<{ requestId: string }>(user, "/api/requests", body);
  const again = await post<{ requestId: string }>(user, "/api/requests", body);
  const follow = await post<{ requestId: string }>(user, "/api/requests", { ...body, text: "e agora?", sessionId: first.json.requestId, clientMessageId: "dup-2" });
  const followAgain = await post<{ requestId: string }>(user, "/api/requests", { ...body, text: "e agora?", sessionId: first.json.requestId, clientMessageId: "dup-2" });

  expect([again.status, followAgain.status]).toEqual([202, 202]);
  expect([again.json.requestId, follow.json.requestId, followAgain.json.requestId]).toEqual([first.json.requestId, first.json.requestId, first.json.requestId]);
  expect((await seam.call<RequestDto[]>(user, "GET", "/api/requests")).json).toHaveLength(1);
  expect((await get(user, first.json.requestId)).json.turns).toHaveLength(2);
});

test("o id que a criacao devolve e o que as rotas por id e o MCP usam: a conversa muda de projeto por ele", async () => {
  const user = newUser();
  const project = (await post<{ id: string }>(user, "/api/projects", { name: "Viagem Rápida" })).json.id;
  const started = await post<{ requestId: string }>(user, "/api/requests", { userId: user, text: "oi", clientMessageId: "p-1" });

  const moved = await seam.call<ConversationProjectResult>(user, "PUT", `/api/requests/${started.json.requestId}/project`, { project: "Viagem Rápida" });

  expect(moved.json).toMatchObject({ moved: true, project: { id: project } });
  expect(contract((await get(user, started.json.requestId)).json).project).toMatchObject({ id: project });
  // O proximo turno herda o projeto novo; o primeiro, o mais antigo, ja tinha nascido no projeto padrao e a mudanca de projeto o leva junto.
  await post(user, "/api/requests", { userId: user, text: "e agora?", sessionId: started.json.requestId, clientMessageId: "p-2" });
  expect((await store().runs.list(user, {})).map((run) => run.projectId)).toEqual([project, project]);
});

test("a validacao e o isolamento da API de verdade: modelo fora da lista 400, sessao de outro 404, outro usuario 403, a rota que saiu 404", async () => {
  const user = newUser();
  const other = newUser();
  const theirs = await post<{ requestId: string }>(other, "/api/requests", { userId: other, text: "oi", clientMessageId: "o-1" });

  expect((await post(user, "/api/requests/model", { userId: user, text: "oi", clientMessageId: "v-1", model: { ...haiku, model: "claude-3" } })).status).toBe(400);
  expect((await post(user, "/api/requests", { userId: user, text: "oi", sessionId: theirs.json.requestId })).status).toBe(404);
  expect((await post(user, "/api/requests", { userId: other, text: "oi" })).status).toBe(403);
  // A rota do agente externo que saiu (S27): os clientes antigos ainda a chamam e leem o 404 como "nao existe".
  const removed = await post(user, "/api/requests/hermes", { userId: user, text: "oi", clientMessageId: "h-1" });
  expect(removed.status).toBe(404);
  expect((await seam.call<RequestDto[]>(user, "GET", "/api/requests")).json).toEqual([]);
});

test("sem provedor ligado as opcoes do modo modelo sao 404, mesmo com chave no ambiente, e o Claude Code sem dono tambem", async () => {
  const user = newUser();

  expect((await seam.call(user, "GET", "/api/requests/model/options")).status).toBe(404);
  expect((await seam.call(user, "GET", "/api/requests/model/claude-code/commands")).status).toBe(404);
});

test("uma tabela de 200 linhas e 5 colunas mandada pelo chat chega inteira ao agente", async () => {
  const user = newUser();
  const { faux, ai, model, streamFn } = await createFauxModel();
  const rows = Array.from({ length: 200 }, (_, index) => `linha ${index + 1};luz de maio;casa;R$ 87,40;paga`);
  const table = ["linha;conta;lugar;valor;situação", ...rows].join("\n");
  // O tamanho do caso do ticket: bem acima dos 4.000 de antes.
  expect(table.length).toBeGreaterThan(8000);
  const read: string[] = [];
  const answer = (context: Parameters<typeof systemSeenBy>[0]) => {
    const seen = systemSeenBy(context);
    if (seen.tools.includes("chat_title") || seen.text.includes("nome a uma conversa")) return ai.fauxAssistantMessage('{"title":"Contas"}');
    for (const message of (context as { messages: { content: unknown }[] }).messages) {
      const parts = typeof message.content === "string" ? [{ text: message.content }] : (message.content as { text?: string }[]);
      read.push(parts.map((part) => part.text ?? "").join(""));
    }
    return ai.fauxAssistantMessage("Guardei.");
  };
  // Folga: o worker tambem atende os turnos que os testes anteriores deixaram na fila.
  faux.setResponses(Array.from({ length: 50 }, () => answer) as never);
  await startWorker({ resolved: { faux, ai, model, streamFn } as never });

  const started = await post<{ requestId: string }>(user, "/api/requests", { userId: user, text: table, clientMessageId: "msg-tabela" });

  expect(started.status).toBe(202);
  const dto = await settled(user, started.json.requestId);
  expect(dto.status).toBe("completed");
  expect(read.some((message) => message.includes(table))).toBe(true);
  expect(dto.turns?.[0]?.text).toBe(table);
});
