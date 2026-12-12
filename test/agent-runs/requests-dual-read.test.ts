import { randomUUID } from "node:crypto";
import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import type { ConversationProjectResult, RequestDto } from "@repo/contracts";
import { requestSchema } from "@repo/contracts/schemas";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { REQUEST_JOBS } from "../../apps/api/src/api-core/requests/request-steps";
import { SqliteRequestStore } from "../../apps/api/src/infrastructure/persistence/requests/sqlite-request.store";
import { type ApiWorkerSeam, startApiWorkerSeam } from "../integration/api-worker-seam";

/**
 * As rotas de leitura e de acao por id de `/api/requests` com a leitura dupla (S22a, spec #346): o `agents.db` primeiro, o
 * armazenamento antigo para o id que ele nao conhece. A API e de verdade (Fastify no loopback, `app.db` e `agents.db`
 * temporarios); o que a escrita antiga faria (a criacao ainda e legada) e o que o worker faria sao escritos aqui, pelas
 * duas portas de armazenamento. Todo `RequestDto` passa pelo `requestSchema` estrito: o mesmo contrato dos fixtures do Android.
 */
let seam: ApiWorkerSeam;
let legacy: SqliteRequestStore;
let agents: AgentsStore;

beforeAll(async () => {
  seam = await startApiWorkerSeam();
  legacy = new SqliteRequestStore(seam.appDb.database);
  agents = new AgentsStore(openUpToDateAgentsDatabase(seam.agentsPath));
}, 120_000);
afterAll(async () => {
  agents.database.close();
  await seam.close();
});

let counter = 0;
const newUser = (): string => `reader-${++counter}-${randomUUID()}`;
const pause = (ms = 12) => new Promise((resolve) => setTimeout(resolve, ms));

const get = (user: string, id: string) => seam.call<RequestDto & { error?: string }>(user, "GET", `/api/requests/${id}`);
const cancel = (user: string, id: string) => seam.call<RequestDto & { error?: string }>(user, "POST", `/api/requests/${id}/cancel`);

/** Um `RequestDto` valido para o contrato dos clientes; o `parse` estrito recusa campo que nao e dele. */
function contract(dto: RequestDto): RequestDto {
  expect(requestSchema.parse(dto)).toEqual(dto);
  return dto;
}

/** Uma conversa do `agents.db` com um turno por texto, como o worker os deixa. */
async function chat(user: string, texts: string[] = ["oi"], options: { projectId?: string } = {}) {
  const { conversation } = await agents.conversations.create({ userId: user, ...(options.projectId ? { projectId: options.projectId } : {}) });
  const turns = [];
  for (const [index, text] of texts.entries()) {
    turns.push((await agents.enqueueTurn(conversation.id, { userId: user, turnId: `${conversation.id}-t${index}`, payload: { text, route: "steps" } })).run);
  }
  return { conversation, turns };
}

/** O job do turno em andamento, como o worker o pega (`running`, ainda sem terminar). */
async function claim(runId: string): Promise<void> {
  const [job] = await agents.jobs.claim(["chat-turn"], 5);
  expect(job?.runId).toBe(runId);
}

async function legacyChat(user: string, text = "oi do antigo"): Promise<string> {
  const { requestId } = await legacyStart(user, text);
  return requestId;
}
const legacyStart = (user: string, text: string) =>
  legacy.start({ userId: user, kind: "chat", route: "hermes", text, clientMessageId: randomUUID(), job: REQUEST_JOBS.hermes });

describe("GET /api/requests/:id", () => {
  test("a conversa do agents.db sai com o contrato do pedido, com os turnos e o projeto pessoal", async () => {
    const user = newUser();
    const { conversation, turns } = await chat(user, ["oi", "e agora?"]);

    const response = await get(user, conversation.id);

    expect(response.status).toBe(200);
    const dto = contract(response.json);
    expect(dto).toMatchObject({
      id: conversation.id, kind: "chat", route: "steps", status: "queued", skipReview: true, bookmarked: false,
      project: { personal: true, name: "diario" },
      turns: [{ id: `${conversation.id}-t0`, text: "oi", status: "queued" }, { id: `${conversation.id}-t1`, text: "e agora?", status: "queued" }],
    });
    expect(turns).toHaveLength(2);
  });

  test("o id de um turno devolve a conversa inteira (o id da resposta e o da conversa)", async () => {
    const user = newUser();
    const { conversation, turns } = await chat(user, ["um", "dois"]);

    const response = await get(user, turns[0]!.id);

    expect(response.status).toBe(200);
    expect(contract(response.json)).toMatchObject({ id: conversation.id, turns: [{ text: "um" }, { text: "dois" }] });
  });

  test("a execucao avulsa (voz) sai como pedido, sem turnos", async () => {
    const user = newUser();
    const { run } = await agents.enqueueRun({ userId: user, kind: "voice", payload: { transcript: "comprar leite" } });

    const response = await get(user, run.id);

    expect(response.status).toBe(200);
    const dto = contract(response.json);
    expect(dto).toMatchObject({ id: run.id, kind: "request", route: "voice", status: "queued", title: "comprar leite" });
    expect(dto.turns).toBeUndefined();
  });

  test("o pedido do armazenamento antigo continua saindo, com o mesmo contrato", async () => {
    const user = newUser();
    const id = await legacyChat(user);

    const response = await get(user, id);

    expect(response.status).toBe(200);
    expect(contract(response.json)).toMatchObject({ id, kind: "chat", route: "hermes", turns: [{ text: "oi do antigo" }] });
  });

  test("a conversa e a do antigo tem as mesmas chaves de primeiro nivel", async () => {
    const user = newUser();
    const { conversation } = await chat(user);
    const id = await legacyChat(user);

    const fresh = (await get(user, conversation.id)).json;
    const old = (await get(user, id)).json;

    // O que so um lado guarda e opcional no contrato (`sessionId`, `trace`, `model`...); o que os dois mostram e igual.
    const required = Object.keys(requestSchema.shape).filter((key) => !requestSchema.shape[key as keyof typeof requestSchema.shape].isOptional());
    for (const key of required) {
      expect(Object.hasOwn(fresh, key), `agents.db: ${key}`).toBe(true);
      expect(Object.hasOwn(old, key), `antigo: ${key}`).toBe(true);
    }
  });

  test("o pedido de outra pessoa e um id que nao existe respondem 404 igual, dos dois armazenamentos", async () => {
    const owner = newUser();
    const stranger = newUser();
    const { conversation } = await chat(owner);
    const id = await legacyChat(owner);

    for (const target of [conversation.id, id, "nao-existe"]) {
      const response = await get(stranger, target);
      expect(response.status, target).toBe(404);
      expect(response.json).toEqual({ error: "Request not found" });
    }
  });
});

describe("GET /api/requests", () => {
  test("junta os dois armazenamentos do mais novo para o mais antigo, intercalados, sem os turnos", async () => {
    const user = newUser();
    const first = await legacyChat(user, "antigo 1");
    await pause();
    const second = (await chat(user, ["novo 1"])).conversation.id;
    await pause();
    const third = await legacyChat(user, "antigo 2");
    await pause();
    const fourth = (await chat(user, ["novo 2"])).conversation.id;

    const response = await seam.call<RequestDto[]>(user, "GET", "/api/requests");

    expect(response.status).toBe(200);
    expect(response.json.map((item) => item.id)).toEqual([fourth, third, second, first]);
    for (const item of response.json) {
      contract(item);
      expect(item.turns).toBeUndefined();
    }
  });

  test("so lista os pedidos do usuario e respeita o limite", async () => {
    const user = newUser();
    const other = newUser();
    await chat(other);
    await legacyChat(other);
    await legacyChat(user);
    await pause();
    const newest = (await chat(user)).conversation.id;

    const all = await seam.call<RequestDto[]>(user, "GET", "/api/requests");
    const one = await seam.call<RequestDto[]>(user, "GET", "/api/requests?limit=1");

    expect(all.json).toHaveLength(2);
    expect(one.json.map((item) => item.id)).toEqual([newest]);
  });
});
