import { FREE_LIMIT_REACHED_CODE, FREE_PROVIDER_ID } from "@repo/contracts";
import { sql } from "@repo/sqlite";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { CreateAgentRunUseCase } from "../../features/create-agent-run/create-agent-run.usecase";
import { startRequestRoute } from "../../features/start-request/start-request.route";
import { InMemoryIdempotencyStore } from "../../http/idempotency/testing/in-memory-idempotency-store";
import { createFastifyInstance, registerApiRoutes } from "../../server/route-registrar";
import { asAdmin, asUser, ChatCreationKit, GATEWAY_KEY } from "./testing/chat-creation-kit";

/**
 * O administrador no uso gratis (spec #436, ticket #492): sem limite e com qualquer modelo do OpenRouter, com a chave do app. O
 * papel vem so do auth (a sessao), nunca do corpo; a pessoa comum e recusada, e perder o papel vale no pedido seguinte.
 */
const MODEL = "~deepseek/deepseek-flash-latest";
const OTHER = "x-ai/grok-4.7";
const CATALOG = [
  { id: "groq", name: "Groq", models: [{ id: "gpt-oss", name: "GPT OSS" }] },
  { id: "openrouter", name: "OpenRouter", models: [{ id: MODEL, name: "DeepSeek" }, { id: OTHER, name: "Grok" }] },
];
let kit: ChatCreationKit;

afterEach(() => kit.close());

function setup(options: ConstructorParameters<typeof ChatCreationKit>[0] = {}) {
  process.env.FREE_MODEL = MODEL;
  process.env.FREE_REQUEST_LIMIT = "1";
  kit = new ChatCreationKit({ free: { model: MODEL, limit: 1 }, ...options });
  const app = createFastifyInstance();
  registerApiRoutes(app, [startRequestRoute(kit.starts, async () => CATALOG)], { authInternalServiceKey: GATEWAY_KEY, idempotencyStore: new InMemoryIdempotencyStore() });
  return app;
}

afterEach(() => {
  delete process.env.FREE_MODEL;
  delete process.env.FREE_REQUEST_LIMIT;
});

async function say(app: FastifyInstance, headers: Record<string, string>, text: string, clientMessageId: string, more: Record<string, unknown> = {}) {
  const response = await app.inject({ method: "POST", url: "/api/requests", headers, payload: { userId: headers["x-auth-user-id"], text, clientMessageId, ...more } });
  return { status: response.statusCode, body: response.body ? JSON.parse(response.body) : undefined };
}

const usage = async () =>
  kit.store.database.all<{ user_id: string; credential: string; provider: string | null; model: string | null }>(
    sql`SELECT user_id, credential, provider, model FROM agent_usage ORDER BY rowid`,
  );
const choice = (model: string) => ({ provider: FREE_PROVIDER_ID, model, effort: "low" });

describe("o administrador nao tem limite", () => {
  it("passa do limite que barra a pessoa comum: o registro e do administrador e nao gasta vaga", async () => {
    const app = setup();
    expect((await say(app, asUser("bia"), "um", "m1")).status).toBe(202);
    expect((await say(app, asUser("bia"), "dois", "m2")).body.code).toBe(FREE_LIMIT_REACHED_CODE);

    for (const index of [1, 2, 3]) expect((await say(app, asAdmin("ana"), `pedido ${index}`, `a${index}`)).status).toBe(202);

    expect(await usage()).toEqual([
      { user_id: "bia", credential: "free", provider: "openrouter", model: MODEL },
      ...[1, 2, 3].map(() => ({ user_id: "ana", credential: "admin", provider: "openrouter", model: MODEL })),
    ]);
    expect(await kit.store.usage.freeUsed("ana")).toBe(0);
    await app.close();
  });

  it("escolhe outro modelo do OpenRouter com a chave do app; o registro marca a origem e o modelo", async () => {
    const app = setup();

    const created = await say(app, asAdmin("ana"), "oi", "m1", { model: choice(OTHER) });

    expect(created.status).toBe(202);
    expect(await usage()).toEqual([{ user_id: "ana", credential: "admin", provider: "openrouter", model: OTHER }]);
    await app.close();
  });

  it("um modelo que o OpenRouter nao lista e recusado, tambem ao administrador", async () => {
    const app = setup();

    const refused = await say(app, asAdmin("ana"), "oi", "m1", { model: choice("x/inventado") });

    expect(refused).toMatchObject({ status: 400, body: { code: "model_retired" } });
    expect(await usage()).toEqual([]);
    await app.close();
  });
});

describe("a pessoa comum nao ganha o modelo do app", () => {
  it("e recusada com 403, sem execucao nem conversa nem registro", async () => {
    const app = setup();

    const refused = await say(app, asUser("bia"), "oi", "m1", { model: choice(OTHER) });

    expect(refused).toMatchObject({ status: 403, body: { code: "admin_only_model" } });
    expect(await usage()).toEqual([]);
    expect(await kit.store.runs.list("bia", {})).toEqual([]);
    expect(await kit.store.database.all(sql`SELECT id FROM agent_conversations`)).toEqual([]);
    await app.close();
  });

  it("o cabecalho de administrador sem sessao e o campo do corpo nao valem; com chave de acesso a rota nem abre", async () => {
    const app = setup();

    const noSession = await say(app, { ...asUser("bia"), "x-auth-admin": "true" }, "oi", "m1", { model: choice(OTHER), admin: true, role: "admin" });
    const accessKey = await say(app, { ...asUser("bia"), "x-auth-admin": "true", "x-auth-credential": "access-key" }, "oi", "m2", { model: choice(OTHER) });

    expect(noSession).toMatchObject({ status: 403, body: { code: "admin_only_model" } });
    expect(accessKey.status).toBe(403);
    expect(await usage()).toEqual([]);
    await app.close();
  });

  it("a pessoa comum que nao tem saldo fica com o 403 do limite, nao com o do modelo", async () => {
    const app = setup();
    await say(app, asUser("bia"), "um", "m1");

    expect((await say(app, asUser("bia"), "dois", "m2")).body.code).toBe(FREE_LIMIT_REACHED_CODE);
    await app.close();
  });
});

describe("quem deixa de ser administrador", () => {
  it("perde o modelo do app na mensagem seguinte da mesma conversa e no limite comum", async () => {
    const app = setup();
    const first = await say(app, asAdmin("ana"), "oi", "m1", { model: choice(OTHER) });
    const sessionId = first.body.requestId as string;
    expect(first.status).toBe(202);

    // O mesmo usuario, agora como pessoa comum (o auth deixou de mandar o papel): a conversa guarda o modelo do administrador.
    const refused = await say(app, asUser("ana"), "de novo", "m2", { sessionId });

    expect(refused).toMatchObject({ status: 403, body: { code: "admin_only_model" } });
    expect((await usage()).map((row) => row.credential)).toEqual(["admin"]);

    const common = await say(app, asUser("ana"), "novo assunto", "m3");
    expect(common.status).toBe(202);
    expect(await usage()).toHaveLength(2);
    expect((await usage())[1]).toMatchObject({ credential: "free", model: MODEL });
    expect((await say(app, asUser("ana"), "mais um", "m4")).body.code).toBe(FREE_LIMIT_REACHED_CODE);
    await app.close();
  });
});

describe("POST /api/agent-runs", () => {
  const agentRuns = () => new CreateAgentRunUseCase(kit.runtime, { find: async () => undefined }, kit.reserve);

  it("a execucao do administrador nao conta, e a da pessoa comum conta", async () => {
    setup();
    const admin = { userId: "ana", admin: true };

    await agentRuns().execute({ prompt: "um" }, admin);
    const second = await agentRuns().execute({ prompt: "dois" }, admin);
    await agentRuns().execute({ prompt: "tres" }, { userId: "bia" });

    expect(await kit.store.usage.get(second.id)).toMatchObject({ credential: "admin", model: MODEL });
    expect(await kit.store.usage.freeUsed("ana")).toBe(0);
    expect(await kit.store.usage.freeUsed("bia")).toBe(1);
    await expect(agentRuns().execute({ prompt: "quatro" }, { userId: "bia" })).rejects.toMatchObject({ status: 403 });
  });
});
