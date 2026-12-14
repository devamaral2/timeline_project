import { randomUUID } from "node:crypto";
import { AgentsStore, openUpToDateAgentsDatabase } from "@repo/agents/store";
import { createFauxModel } from "@repo/agents/testing";
import type { RequestDto } from "@repo/contracts";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { agentDestination } from "../../apps/worker/src/agents/chat-turn/destinations/agent";
import { SEND_TO_REVIEW_TOOL, SET_PROJECT_TOOL } from "../../apps/worker/src/agents/chat-turn/conversation-actions/conversation-actions";
import { type ApiWorkerSeam, startApiWorkerSeam } from "../integration/api-worker-seam";

/**
 * As ferramentas da conversa (S26b, spec #346) de ponta a ponta na costura API + worker: o modelo roteirizado do agente geral as chama,
 * o worker muda a conversa no `agents.db` e a leitura compativel (`GET /api/requests/:id`, a mesma dos clientes) mostra o projeto
 * e a revisao; as rotas `PUT :id/project` e `PUT :id/skip-review` continuam valendo sobre o que a ferramenta deixou.
 */
let seam: ApiWorkerSeam;
const stores: AgentsStore[] = [];
const AGENT_TURNS = { destinations: [agentDestination], resolveDestination: () => "agent" };

beforeAll(async () => {
  seam = await startApiWorkerSeam({ leaseMs: 6000 });
}, 120_000);
afterEach(() => seam.stopWorkers());
afterAll(async () => {
  for (const store of stores) store.database.close();
  await seam.close();
});

const newUser = () => `ca-${randomUUID()}`;
const get = (user: string, id: string) => seam.call<RequestDto>(user, "GET", `/api/requests/${id}`);

async function newProject(user: string, name: string): Promise<string> {
  const created = await seam.call<{ id: string }>(user, "POST", "/api/projects", { name });
  expect(created.status).toBe(201);
  return created.json.id;
}

async function turn(user: string, text: string) {
  const store = new AgentsStore(openUpToDateAgentsDatabase(seam.agentsPath));
  stores.push(store);
  const { conversation } = await store.conversations.create({ userId: user });
  const { run } = await store.enqueueTurn(conversation.id, { userId: user, turnId: randomUUID(), payload: { text, route: "steps" } });
  return { store, conversation, run };
}

async function callTool(resolved: Awaited<ReturnType<typeof createFauxModel>>, name: string, args: Record<string, unknown>, answer: string) {
  resolved.faux.setResponses([
    resolved.ai.fauxAssistantMessage([resolved.ai.fauxToolCall(name, args as never, { id: "call-1" })], { stopReason: "toolUse" }),
    resolved.ai.fauxAssistantMessage(answer),
  ]);
}

test("set_conversation_project: a conversa passa ao projeto dito e GET /api/requests/:id o mostra", async () => {
  const user = newUser();
  const projectId = await newProject(user, "Viagem Rápida");
  const { store, conversation, run } = await turn(user, "coloque esta conversa no projeto viagem rapida");
  const resolved = await createFauxModel();
  await callTool(resolved, SET_PROJECT_TOOL, { project: "viagem rapida" }, "A conversa está no projeto Viagem Rápida.");

  await seam.startWorker({ resolved, chatTurn: AGENT_TURNS });
  const done = await seam.finished(user, run.id);

  expect(done.status).toBe("succeeded");
  expect((await store.conversations.get(conversation.id, user))?.projectId).toBe(projectId);
  const request = await get(user, conversation.id);
  expect(request.status).toBe(200);
  expect(request.json).toMatchObject({ status: "completed", project: { id: projectId, name: "Viagem Rápida" } });
  expect(request.json.turns?.[0]?.text).toBe("coloque esta conversa no projeto viagem rapida");
});

test("set_conversation_project com um nome que nao existe: o turno conclui, a conversa fica no diario e o log marca a ferramenta com erro", async () => {
  const user = newUser();
  const { conversation, run } = await turn(user, "coloque esta conversa no projeto Marte");
  const resolved = await createFauxModel();
  await callTool(resolved, SET_PROJECT_TOOL, { project: "Marte" }, "Não achei o projeto Marte.");

  await seam.startWorker({ resolved, chatTurn: AGENT_TURNS });
  const done = await seam.finished(user, run.id);

  expect(done.status).toBe("succeeded");
  const request = await get(user, conversation.id);
  expect(request.json.project).toMatchObject({ personal: true, name: "diario" });
  const page = await seam.call<{ items: { type: string; data: { name?: string; isError?: boolean } }[] }>(user, "GET", `/api/agent-runs/${run.id}/updates?after=0&limit=500`);
  expect(page.json.items.find((item) => item.type === "tool.finished")?.data).toMatchObject({ name: SET_PROJECT_TOOL, isError: true });
});

test("send_conversation_to_review: a conversa termina para revisao, e o PUT skip-review continua valendo depois", async () => {
  const user = newUser();
  const { conversation, run } = await turn(user, "manda esta conversa para revisão");
  const resolved = await createFauxModel();
  await callTool(resolved, SEND_TO_REVIEW_TOOL, {}, "A conversa está para revisão.");

  await seam.startWorker({ resolved, chatTurn: AGENT_TURNS });
  const done = await seam.finished(user, run.id);

  expect(done.status).toBe("succeeded");
  const request = await get(user, conversation.id);
  expect(request.json).toMatchObject({ status: "completed", skipReview: false, bookmarked: false, situation: "to_review" });

  const thread = await seam.call<{ situation: string | null }>(user, "GET", `/api/threads/${conversation.id}`);
  expect(thread.json.situation).toBe("awaiting_review");

  // A pessoa muda de ideia no app: a rota existente decide a thread na hora (a conversa ja terminou).
  const reviewed = await seam.call<{ choice: string; situation?: string }>(user, "PUT", `/api/requests/${conversation.id}/skip-review`, { choice: "reviewed" });
  expect(reviewed.json).toMatchObject({ choice: "reviewed", situation: "reviewed" });
  expect((await get(user, conversation.id)).json).toMatchObject({ skipReview: true, situation: "reviewed" });
  expect((await seam.call<{ situation: string | null }>(user, "GET", `/api/threads/${conversation.id}`)).json.situation).toBe("finished");
});

test("uma conversa que nao pediu revisao termina para revisao: toda thread nasce em Aguardando revisao (ADR 0045)", async () => {
  const user = newUser();
  const { conversation, run } = await turn(user, "oi");
  const resolved = await createFauxModel();
  resolved.faux.setResponses([resolved.ai.fauxAssistantMessage("Oi!")]);

  await seam.startWorker({ resolved, chatTurn: AGENT_TURNS });
  await seam.finished(user, run.id);

  expect((await get(user, conversation.id)).json).toMatchObject({ status: "completed", skipReview: false, situation: "to_review" });
});
