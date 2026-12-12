import { randomUUID } from "node:crypto";
import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import type { ConversationProjectResult, RequestDto } from "@repo/contracts";
import { sql } from "@repo/sqlite";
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

/**
 * O job do turno em andamento, como o worker o deixa ao pega-lo (`running`, com lease). `jobs.claim` pegaria o primeiro job
 * da fila, de qualquer teste deste arquivo, entao a escrita e a mesma que ele faz, so que no job pedido.
 */
async function claim(runId: string): Promise<void> {
  const at = new Date();
  await agents.database.execute(sql`UPDATE agent_jobs SET status = 'running', attempts = 1, fencing_token = 1, lease_until = ${new Date(at.getTime() + 60_000)}, updated_at = ${at} WHERE run_id = ${runId}`);
  await agents.database.execute(sql`UPDATE agent_runs SET status = 'running', started_at = ${at}, updated_at = ${at} WHERE id = ${runId}`);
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

describe("POST /api/requests/:id/cancel", () => {
  test("o turno ainda na fila se cancela na hora", async () => {
    const user = newUser();
    const { conversation, turns } = await chat(user);

    const response = await cancel(user, conversation.id);

    expect(response.status).toBe(200);
    expect(contract(response.json)).toMatchObject({ id: conversation.id, status: "cancelled", turns: [{ status: "cancelled" }] });
    expect((await agents.runs.get(turns[0]!.id))?.status).toBe("cancelled");
  });

  test("o turno em andamento so recebe pedido: segue running com o progresso Cancelando ate o worker cumprir", async () => {
    const user = newUser();
    const { conversation, turns } = await chat(user);
    await claim(turns[0]!.id);

    const response = await cancel(user, conversation.id);

    expect(response.status).toBe(200);
    expect(contract(response.json)).toMatchObject({ status: "running", progress: "Cancelando", turns: [{ status: "running", progress: "Cancelando" }] });
    expect((await agents.jobs.forRun(turns[0]!.id))?.cancelRequested).toBe(true);
  });

  test("cancela o turno aberto mais antigo da conversa; o que espera atras dele segue", async () => {
    const user = newUser();
    const { conversation, turns } = await chat(user, ["um", "dois"]);
    await claim(turns[0]!.id);

    const response = await cancel(user, conversation.id);

    expect(response.json.turns?.map((turn) => [turn.text, turn.status, turn.progress])).toEqual([["um", "running", "Cancelando"], ["dois", "queued", undefined]]);
    expect((await agents.jobs.forRun(turns[1]!.id))?.cancelRequested).toBe(false);
  });

  test("o id de um turno cancela esse turno; sem nada aberto, a conversa volta como esta", async () => {
    const user = newUser();
    const { conversation, turns } = await chat(user, ["um", "dois"]);

    const second = await cancel(user, turns[1]!.id);
    expect(second.json).toMatchObject({ id: conversation.id, turns: [{ status: "queued" }, { status: "cancelled" }] });

    await cancel(user, turns[0]!.id);
    const again = await cancel(user, conversation.id);
    expect(again.status).toBe(200);
    expect(again.json).toMatchObject({ status: "cancelled", turns: [{ status: "cancelled" }, { status: "cancelled" }] });
  });

  test("a execucao avulsa de voz, de edicao e a agendada se cancelam", async () => {
    const user = newUser();
    const voice = (await agents.enqueueRun({ userId: user, kind: "voice", payload: { transcript: "x" } })).run;
    const edit = (await agents.enqueueRun({ userId: user, kind: "entity-edit", payload: { text: "y" } })).run;
    const { agent } = await agentOf(user);
    const scheduled = (await agents.enqueueRun({ userId: user, kind: "scheduled-run", agentId: agent, payload: {} })).run;

    for (const run of [voice, edit, scheduled]) {
      const response = await cancel(user, run.id);
      expect(response.status, run.kind).toBe(200);
      expect(response.json.status, run.kind).toBe("cancelled");
    }
  });

  test("409: o alimento (apague o artefato) e a conversa local (so o desktop cancela)", async () => {
    const user = newUser();
    const food = (await agents.enqueueRun({ userId: user, kind: "food-generation", payload: { name: "pao" } })).run;
    const { conversation } = await agents.conversations.create({ userId: user, kind: "local", externalKey: `local-${randomUUID()}` });
    const localTurn = (await agents.recordRun({ userId: user, kind: "local-chat-turn", conversationId: conversation.id, payload: { message: "oi" } })).run;

    expect((await cancel(user, food.id)).json.error).toBe("Delete the food artifact to stop its generation");
    expect((await cancel(user, food.id)).status).toBe(409);
    for (const id of [conversation.id, localTurn.id]) {
      const response = await cancel(user, id);
      expect(response.status, id).toBe(409);
      expect(response.json.error).toBe("A local chat turn is cancelled on the desktop only; the API does not run it");
    }
    expect((await agents.runs.get(food.id))?.status).toBe("queued");
  });

  test("o pedido do armazenamento antigo continua se cancelando", async () => {
    const user = newUser();
    const id = await legacyChat(user);

    const response = await cancel(user, id);

    expect(response.status).toBe(200);
    expect(contract(response.json)).toMatchObject({ id, status: "cancelled" });
  });

  test("o pedido de outra pessoa e o id que nao existe respondem 404 e nada muda", async () => {
    const owner = newUser();
    const stranger = newUser();
    const { conversation, turns } = await chat(owner);
    const id = await legacyChat(owner);

    for (const target of [conversation.id, turns[0]!.id, id, "nao-existe"]) expect((await cancel(stranger, target)).status, target).toBe(404);
    expect((await agents.runs.get(turns[0]!.id))?.status).toBe("queued");
    expect((await get(owner, id)).json.status).not.toBe("cancelled");
  });
});

const agentOf = async (user: string) => {
  const agent = await agents.agents.create({ userId: user, name: "agenda", config: { instruction: "faca" } });
  return { agent: agent.id };
};

const putProject = (user: string, id: string, project: string) =>
  seam.call<ConversationProjectResult & { error?: string }>(user, "PUT", `/api/requests/${id}/project`, { project });

describe("PUT /api/requests/:id/project", () => {
  async function newProject(user: string, name: string): Promise<string> {
    const created = await seam.call<{ id: string }>(user, "POST", "/api/projects", { name });
    expect(created.status).toBe(201);
    return created.json.id;
  }

  test("a conversa do agents.db passa ao projeto dito pelo nome (sem ligar para caixa nem acento) e a leitura o mostra", async () => {
    const user = newUser();
    const projectId = await newProject(user, "Viagem Rápida");
    const { conversation, turns } = await chat(user);

    const response = await putProject(user, conversation.id, "viagem rapida");

    expect(response.status).toBe(200);
    expect(response.json).toMatchObject({ moved: true, project: { id: projectId, name: "Viagem Rápida" }, message: "A conversa está no projeto Viagem Rápida." });
    expect((await get(user, conversation.id)).json.project).toMatchObject({ id: projectId });
    expect((await agents.conversations.get(conversation.id, user))?.projectId).toBe(projectId);
    // O id de um turno vale pela conversa dele.
    expect((await putProject(user, turns[0]!.id, projectId)).json).toMatchObject({ moved: true });
  });

  test("um nome que nao existe responde moved false com os projetos e nada muda", async () => {
    const user = newUser();
    const { conversation } = await chat(user);

    const response = await putProject(user, conversation.id, "nao existe");

    expect(response.status).toBe(200);
    expect(response.json).toMatchObject({ moved: false, projects: [{ name: "diario" }] });
    expect((await agents.conversations.get(conversation.id, user))?.projectId).toBeNull();
  });

  test("a conversa local tambem muda de projeto; a execucao avulsa nao e conversa e responde 404", async () => {
    const user = newUser();
    const projectId = await newProject(user, "casa");
    const { conversation } = await agents.conversations.create({ userId: user, kind: "local", externalKey: `local-${randomUUID()}` });
    const voice = (await agents.enqueueRun({ userId: user, kind: "voice", payload: { transcript: "x" } })).run;

    expect((await putProject(user, conversation.id, "casa")).json).toMatchObject({ moved: true, project: { id: projectId } });
    expect((await putProject(user, voice.id, "casa")).status).toBe(404);
  });

  test("a conversa do armazenamento antigo continua mudando de projeto", async () => {
    const user = newUser();
    const projectId = await newProject(user, "estudo");
    const id = await legacyChat(user);

    const response = await putProject(user, id, "estudo");

    expect(response.json).toMatchObject({ moved: true, project: { id: projectId } });
    expect((await get(user, id)).json.project.id).toBe(projectId);
  });

  test("o pedido de outra pessoa, e um id que nao existe, respondem 404", async () => {
    const owner = newUser();
    const stranger = newUser();
    await newProject(stranger, "casa");
    const { conversation } = await chat(owner);
    const id = await legacyChat(owner);

    for (const target of [conversation.id, id, "nao-existe"]) expect((await putProject(stranger, target, "casa")).status, target).toBe(404);
    expect((await agents.conversations.get(conversation.id, owner))?.projectId).toBeNull();
  });
});

const putSkipReview = (user: string, id: string, body: unknown) =>
  seam.call<{ skipReview: boolean; bookmarked: boolean; choice: string; situation?: string; message: string; error?: string }>(user, "PUT", `/api/requests/${id}/skip-review`, body);

/** O turno chega ao fim como o worker o deixa. */
async function finish(runId: string): Promise<void> {
  const job = await agents.jobs.forRun(runId);
  await agents.jobs.complete({ jobId: job!.id, fencingToken: job!.fencingToken }, { status: "succeeded", result: { text: "feito" } });
}

describe("PUT /api/requests/:id/skip-review", () => {
  test("a conversa nova esta revisada; com o turno aberto so a escolha muda e a leitura deriva a situacao no fim", async () => {
    const user = newUser();
    const { conversation, turns } = await chat(user);

    const result = await putSkipReview(user, conversation.id, { choice: "to_review" });

    expect(result.status).toBe(200);
    expect(result.json).toEqual({ skipReview: false, bookmarked: false, choice: "to_review", message: "A conversa está para revisão: Revisada e Guardada ficaram desligadas." });
    expect(contract((await get(user, conversation.id)).json)).toMatchObject({ skipReview: false, bookmarked: false });
    await claim(turns[0]!.id);
    await finish(turns[0]!.id);
    expect((await get(user, conversation.id)).json).toMatchObject({ status: "completed", situation: "to_review" });
  });

  test("com a conversa fora de um turno a situacao muda na hora, e Guardada desliga Revisada", async () => {
    const user = newUser();
    const { conversation, turns } = await chat(user);
    await claim(turns[0]!.id);
    await finish(turns[0]!.id);
    expect((await get(user, conversation.id)).json).toMatchObject({ situation: "reviewed", skipReview: true });

    const bookmarked = await putSkipReview(user, conversation.id, { choice: "bookmarked" });
    expect(bookmarked.json).toMatchObject({ skipReview: false, bookmarked: true, choice: "bookmarked", situation: "bookmarked" });
    expect((await get(user, conversation.id)).json).toMatchObject({ situation: "bookmarked", skipReview: false, bookmarked: true });

    // A chave antiga `skipReview` segue valendo; uma situacao anterior na meta nao sobrevive a escolha nova.
    const reviewed = await putSkipReview(user, turns[0]!.id, { skipReview: true });
    expect(reviewed.json).toMatchObject({ skipReview: true, bookmarked: false, choice: "reviewed", situation: "reviewed" });
    const toReview = await putSkipReview(user, conversation.id, { skipReview: false });
    expect(toReview.json).toMatchObject({ choice: "to_review", situation: "to_review" });
    expect((await get(user, conversation.id)).json).toMatchObject({ situation: "to_review" });
  });

  test("o corpo invalido e 400, e a execucao avulsa nao e conversa (404)", async () => {
    const user = newUser();
    const { conversation } = await chat(user);
    const voice = (await agents.enqueueRun({ userId: user, kind: "voice", payload: { transcript: "x" } })).run;

    expect((await putSkipReview(user, conversation.id, { skipReview: true, choice: "reviewed" })).status).toBe(400);
    expect((await putSkipReview(user, voice.id, { choice: "reviewed" })).status).toBe(404);
  });

  test("a conversa do armazenamento antigo continua gravando a escolha", async () => {
    const user = newUser();
    const id = await legacyChat(user);

    const result = await putSkipReview(user, id, { choice: "bookmarked" });

    expect(result.json).toMatchObject({ skipReview: false, bookmarked: true, choice: "bookmarked" });
    expect((await get(user, id)).json).toMatchObject({ bookmarked: true });
  });

  test("o pedido de outra pessoa, e um id que nao existe, respondem 404 e a escolha nao muda", async () => {
    const owner = newUser();
    const stranger = newUser();
    const { conversation } = await chat(owner);
    const id = await legacyChat(owner);

    for (const target of [conversation.id, id, "nao-existe"]) expect((await putSkipReview(stranger, target, { choice: "to_review" })).status, target).toBe(404);
    expect((await get(owner, conversation.id)).json.skipReview).toBe(true);
    expect((await get(owner, id)).json.skipReview).toBe(true);
  });
});
