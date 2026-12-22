import { FREE_LIMIT_REACHED_CODE, FREE_PROVIDER_ID } from "@repo/contracts";
import { sql } from "@repo/sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { CreateAgentRunUseCase } from "../../features/create-agent-run/create-agent-run.usecase";
import { startModelRequestRoute } from "../../features/start-model-request/start-model-request.route";
import { startRequestRoute } from "../../features/start-request/start-request.route";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance } from "../../server/route-registrar";
import { registerApiRoutes } from "../../testing/auth-badges";
import { reserveUsageFromOffer } from "./free-offer";
import { asUser, ChatCreationKit } from "./testing/chat-creation-kit";

/**
 * O uso gratis (spec #436, ADR 0068) pelas rotas que criam pedidos: o registro nasce com a execucao, a vaga e tomada antes de
 * qualquer modelo e, sem vaga, o pedido e recusado com o erro proprio.
 */
const MODEL = "~deepseek/deepseek-flash-latest";
const CATALOG = [{ id: "groq", name: "Groq", models: [{ id: "gpt-oss", name: "GPT OSS" }] }];
let kit: ChatCreationKit;

afterEach(() => kit.close());

function setup(options: ConstructorParameters<typeof ChatCreationKit>[0] = {}) {
  kit = new ChatCreationKit({ free: { model: MODEL, limit: 1 }, ...options });
  const app = createFastifyInstance();
  const catalog = async () => CATALOG;
  registerApiRoutes(app, [startRequestRoute(kit.starts, catalog, kit.offer), startModelRequestRoute(kit.starts, catalog, kit.offer)], {
    idempotencyStore: new InMemoryIdempotencyStore(),
  });
  return app;
}

async function post(app: ReturnType<typeof setup>, url: string, payload: Record<string, unknown>, user = "ana") {
  const response = await app.inject({ method: "POST", url, headers: asUser(user), payload: { userId: user, ...payload } });
  return { status: response.statusCode, body: response.body ? JSON.parse(response.body) : undefined };
}

const say = (app: ReturnType<typeof setup>, text: string, clientMessageId: string, more: Record<string, unknown> = {}, user = "ana") =>
  post(app, "/api/requests", { text, clientMessageId, ...more }, user);

const usage = async () =>
  kit.store.database.all<{ user_id: string; credential: string; model: string | null; kind: string }>(
    sql`SELECT user_id, kind, credential, model FROM agent_usage ORDER BY rowid`,
  );

describe("o pedido de quem nao tem chave", () => {
  it("entra no uso gratis: 202, um turno sem modelo no payload e o registro com o modelo do app", async () => {
    const app = setup();

    const created = await say(app, "o que tenho amanha?", "m1");

    expect(created.status).toBe(202);
    expect(await usage()).toEqual([{ user_id: "ana", kind: "chat-turn", credential: "free", model: MODEL }]);
    const [turn] = await kit.store.runs.list("ana", {});
    expect(turn?.payload).toEqual({ text: "o que tenho amanha?", route: "steps" });
    await app.close();
  });

  it("no limite: 403 free_limit_reached com o usado e o limite, sem execucao nem conversa; o outro usuario segue", async () => {
    const app = setup();
    await say(app, "um", "m1");

    const refused = await say(app, "dois", "m2");

    expect(refused).toMatchObject({ status: 403, body: { code: FREE_LIMIT_REACHED_CODE, used: 1, limit: 1 } });
    expect(refused.body.error).toContain("1 pedidos grátis");
    expect(await kit.store.runs.list("ana", {})).toHaveLength(1);
    expect(await kit.store.database.all(sql`SELECT id FROM agent_conversations`)).toHaveLength(1);
    expect((await say(app, "oi", "m1", {}, "bia")).status).toBe(202);
    await app.close();
  });

  it("a oferta vem do agents.db, que o worker grava: sem gravacao nao ha uso gratis, e um limite novo vale sem reiniciar a API", async () => {
    kit = new ChatCreationKit();
    const live = new CreateAgentRunUseCase(kit.runtime, { find: async () => undefined }, reserveUsageFromOffer(kit.sources, () => kit.store.freeOffer.read()));
    const worker = kit.worker();

    // Antes da primeira gravacao a API diz que nao ha uso gratis.
    const before = await live.execute({ prompt: "antes" }, { userId: "ana" });
    expect(await kit.store.usage.get(before.id)).toMatchObject({ credential: "own" });

    await worker.freeOffer.publish({ model: MODEL, limit: 1 });
    const first = await live.execute({ prompt: "um" }, { userId: "ana" });
    expect(await kit.store.usage.get(first.id)).toMatchObject({ credential: "free", model: MODEL });
    await expect(live.execute({ prompt: "dois" }, { userId: "ana" })).rejects.toMatchObject({ status: 403, details: { used: 1, limit: 1 } });

    // O worker reiniciado com outro limite grava; a API o aplica no pedido seguinte, contando o que a pessoa ja usou.
    await worker.freeOffer.publish({ model: MODEL, limit: 2 });
    await live.execute({ prompt: "dois" }, { userId: "ana" });
    await expect(live.execute({ prompt: "tres" }, { userId: "ana" })).rejects.toMatchObject({ details: { used: 2, limit: 2 } });

    // Com a oferta desligada o valor antigo some: o pedido segue como proprio.
    await worker.freeOffer.publish(undefined);
    const off = await live.execute({ prompt: "depois" }, { userId: "ana" });
    expect(await kit.store.usage.get(off.id)).toMatchObject({ credential: "own" });
  });

  it("reenviar o clientMessageId no limite devolve o mesmo pedido, sem gastar", async () => {
    const app = setup();
    const first = await say(app, "um", "m1");

    const again = await say(app, "um", "m1");

    expect(again).toEqual(first);
    expect(await usage()).toHaveLength(1);
    await app.close();
  });

  it("o dado sensivel e recusado antes da reserva: nao gasta vaga", async () => {
    const app = setup();

    const refused = await say(app, "meu CPF e 529.982.247-25", "m1");

    expect(refused.status).toBe(400);
    expect(await usage()).toEqual([]);
    expect((await say(app, "um", "m2")).status).toBe(202);
    await app.close();
  });

  it("muitos pedidos ao mesmo tempo com uma vaga: so um entra, sem conversa vazia", async () => {
    const app = setup();

    const results = await Promise.all(Array.from({ length: 12 }, (_, index) => say(app, `pedido ${index}`, `m${index}`)));

    expect(results.map((result) => result.status).filter((status) => status === 202)).toHaveLength(1);
    expect(results.filter((result) => result.status === 403)).toHaveLength(11);
    expect(await kit.store.runs.list("ana", {})).toHaveLength(1);
    expect(await kit.store.database.all(sql`SELECT id FROM agent_conversations`)).toHaveLength(1);
    await app.close();
  });
});

describe("quando o pedido nao e gratis", () => {
  it("quem tem chave usa a dele: registrado como proprio, sem limite", async () => {
    const app = setup({ withKey: ["ana"] });

    await say(app, "um", "m1");
    await say(app, "dois", "m2");

    expect((await usage()).map((row) => [row.credential, row.model])).toEqual([["own", "gpt-oss"], ["own", "gpt-oss"]]);
    await app.close();
  });

  it("um padrao sem chave nao cai no gratis: o registro e proprio, com o modelo do padrao, e o worker falha", async () => {
    const app = setup();
    await kit.sources.preferences.setIfAbsent("ana", { provider: "groq", model: "gpt-oss", effort: "medium" });

    expect((await say(app, "um", "m1")).status).toBe(202);
    expect((await say(app, "dois", "m2")).status).toBe(202);

    expect((await usage()).map((row) => [row.credential, row.model])).toEqual([["own", "gpt-oss"], ["own", "gpt-oss"]]);
    await app.close();
  });

  it("sem o uso gratis ligado, o pedido segue como proprio e o worker recusa por falta de chave", async () => {
    const app = setup({ free: undefined });

    expect((await say(app, "um", "m1")).status).toBe(202);
    expect((await usage()).map((row) => [row.credential, row.model])).toEqual([["own", null]]);
    await app.close();
  });
});

describe("a escolha do uso gratis e o modo modelo", () => {
  const free = { provider: FREE_PROVIDER_ID, model: MODEL, effort: "low" };

  it("quem tem chave escolhe o gratis e ele conta; o modelo fora do FREE_MODEL e recusado", async () => {
    const app = setup({ withKey: ["ana"] });

    const other = await post(app, "/api/requests/model", { text: "oi", clientMessageId: "m0", model: { ...free, model: "openai/gpt-6.2-sol" } });
    const created = await post(app, "/api/requests/model", { text: "oi", clientMessageId: "m1", model: free });
    const refused = await post(app, "/api/requests/model", { text: "de novo", clientMessageId: "m2", model: free });

    // Outro modelo do OpenRouter com a chave do app e so do administrador (#492): a pessoa comum recebe 403, e nao mais o 400 de modelo aposentado.
    expect(other).toMatchObject({ status: 403, body: { code: "admin_only_model" } });
    expect(created.status).toBe(202);
    expect(refused).toMatchObject({ status: 403, body: { code: FREE_LIMIT_REACHED_CODE } });
    expect((await usage()).map((row) => row.credential)).toEqual(["free"]);
    await app.close();
  });

  it("com o uso gratis desligado, a escolha dele e recusada", async () => {
    const app = setup({ free: undefined });

    expect((await post(app, "/api/requests/model", { text: "oi", clientMessageId: "m1", model: free })).status).toBe(400);
    await app.close();
  });
});

describe("POST /api/agent-runs (criacao de execucao)", () => {
  const actor = { userId: "ana" };
  const agentRuns = () => new CreateAgentRunUseCase(kit.runtime, { find: async () => undefined }, kit.reserve);

  it("a execucao solta e o turno de uma conversa contam um cada, e o limite vale", async () => {
    kit = new ChatCreationKit({ free: { model: MODEL, limit: 2 } });
    const created = await agentRuns().execute({ prompt: "organize" }, actor);
    const conversationId = await kit.starts.start({ userId: "ana", text: "oi" }, actor);

    await expect(agentRuns().execute({ prompt: "mais", conversationId }, actor)).rejects.toMatchObject({ status: 403, details: { code: FREE_LIMIT_REACHED_CODE, used: 2, limit: 2 } });
    await expect(agentRuns().execute({ prompt: "mais" }, actor)).rejects.toMatchObject({ status: 403 });

    expect(await kit.store.usage.get(created.id)).toMatchObject({ kind: "general-agent", credential: "free", model: MODEL });
  });

  it("o Idempotency-Key repetido do turno nao gasta outra vaga", async () => {
    kit = new ChatCreationKit({ free: { model: MODEL, limit: 2 } });
    const conversationId = await kit.starts.start({ userId: "ana", text: "oi" }, actor);

    const first = await agentRuns().execute({ prompt: "p", conversationId }, actor, { idempotencyKey: "k1" });
    const again = await agentRuns().execute({ prompt: "p", conversationId }, actor, { idempotencyKey: "k1" });

    expect(again.id).toBe(first.id);
    expect(await kit.store.usage.freeUsed("ana")).toBe(2);
  });
});
