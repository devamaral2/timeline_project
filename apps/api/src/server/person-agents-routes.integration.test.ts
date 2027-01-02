import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase, type ProviderSnapshot } from "@repo/agents/store";
import { claudeCodeProbe } from "@repo/claude-code";
import type { PersonAgentDto, PersonAgentsDto } from "@repo/contracts";
import { personAgentsSchema } from "@repo/contracts/schemas";
import { SqliteVaultKeyStore } from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { sql } from "@repo/sqlite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { as } from "../testing/auth-badges";
import { type ApiTestApp, createApiTestApp } from "../testing/create-api-test-app";
import { ownerKeyOf, stubMachineOwner } from "../testing/machine-owner";

/** Os agentes da pessoa (spec #509) pela API de verdade, sobre o `app.db` migrado. */

const PUBLIC_KEY = "v1:MCowBQYDK2VuAyEAAyyYy36V45jwQH_mttKxYcLiIrmbV2qMvkT0iTnyowQ";

const SNAPSHOT: ProviderSnapshot[] = [
  { id: "groq", name: "Groq", defaultModel: "openai/gpt-oss-20b", models: [{ id: "openai/gpt-oss-20b", name: "GPT OSS 20B", efforts: ["low", "medium", "high"] }] },
  { id: "openrouter", name: "OpenRouter", defaultModel: "google/gemini-4-neon", models: [{ id: "google/gemini-4-neon", name: "Gemini 4 Neon", efforts: ["low", "medium"] }] },
];
const GROQ = { provider: "groq", model: "openai/gpt-oss-20b", effort: "low" } as const;
const OPENROUTER = { provider: "openrouter", model: "google/gemini-4-neon", effort: "low" } as const;

let ctx: SqliteTestContext;
let app: ApiTestApp;
let dir: string;
let worker: AgentsStore;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  dir = mkdtempSync(join(tmpdir(), "person-agents-"));
  const agentsDatabasePath = join(dir, "agents.sqlite");
  worker = new AgentsStore(openAgentsDatabase(agentsDatabasePath));
  app = await createApiTestApp({ API_DATABASE_PATH: ctx.path, VAULT_PUBLIC_KEY: PUBLIC_KEY }, { agentsDatabasePath });
}, 120_000);

beforeEach(async () => {
  await ctx.reset();
  await worker.database.execute(sql`DELETE FROM provider_catalog`);
  await worker.providerCatalog.publish(SNAPSHOT);
});

afterAll(async () => {
  await app?.close();
  await worker?.database.close();
  await ctx?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

async function call(method: string, path: string, { userId = "ana", body, headers }: { userId?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const response = await fetch(`${app.url}${path}`, {
    method,
    headers: { ...(headers ?? as(userId)), ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : undefined };
}

const list = async (userId = "ana") => (await call("GET", "/api/ai/agents", { userId })).json as PersonAgentsDto;
const names = async (userId = "ana") => (await list(userId)).agents.map((agent) => agent.name);
const create = (body: unknown, userId = "ana") => call("POST", "/api/ai/agents", { userId, body });
const edit = (id: string, body: unknown, userId = "ana") => call("PATCH", `/api/ai/agents/${id}`, { userId, body });
const remove = (id: string, userId = "ana") => call("DELETE", `/api/ai/agents/${id}`, { userId });
const draft = (name: string, extras: Record<string, unknown> = {}) => ({ name, icon: "lightbulb", when: "refeições e mercado", ...extras });
const byName = async (name: string, userId = "ana"): Promise<PersonAgentDto> => {
  const found = (await list(userId)).agents.find((agent) => agent.name === name);
  if (!found) throw new Error(`no agent ${name}`);
  return found;
};

/** A pessoa passa a ter uma chave aceita do provedor. */
async function connect(provider: string, userId = "ana"): Promise<void> {
  await call("PUT", `/api/ai/vault/${provider}`, { userId, body: { value: "sk-sentinela-do-agente-0123456789abcdef" } });
  const store = new SqliteVaultKeyStore(ctx.database);
  for (const key of await store.claimDue({ now: new Date(), leaseUntil: new Date(Date.now() + 60_000), limit: 10 })) {
    if (key.userId === userId) await store.accept(key.id, new Date());
  }
}

describe("a primeira leitura", () => {
  it("traz os cinco prontos na ordem do desenho, o Roteador e os exemplos", async () => {
    const listed = await list();

    expect(personAgentsSchema.parse(listed)).toEqual(listed);
    expect(listed.agents.map(({ name, kind, origin, icon, access, when, how, model }) => ({ name, kind, origin, icon, access, when, how, model }))).toEqual([
      { name: "Programador", kind: "receiver", origin: "programmer", icon: "code", access: "coder", when: "Escrever, corrigir e explicar código", how: "Mostre a mudança antes de gravar.", model: null },
      { name: "Pesquisador", kind: "receiver", origin: "researcher", icon: "search", access: "researcher", when: "Buscar e comparar na internet", how: "Diga de onde veio cada informação.", model: null },
      { name: "Revisor", kind: "receiver", origin: "reviewer", icon: "glasses", access: "organizador", when: "Conferir um trabalho pronto", how: "Aponte os erros, do mais grave ao mais leve.", model: null },
      { name: "Verificador", kind: "checker", origin: "checker", icon: "shield", access: null, when: "Confere o que vem da internet", how: "", model: null },
      { name: "Subagente", kind: "helper", origin: "helper", icon: "bot", access: null, when: "Ajuda os outros agentes", how: "", model: null },
    ]);
    expect(listed.router).toEqual({ model: null, status: "app", providers: ["openrouter"] });
    expect(listed.removed).toEqual([]);
    expect(listed.examples).toEqual([
      { name: "Finanças", icon: "wallet", when: "Contas, gastos e orçamento do mês", how: "Mostre os valores em reais e avise o que vence primeiro.", access: "organizador" },
      { name: "Estudos", icon: "graduation-cap", when: "Resumir, explicar e montar plano de estudo", how: "Explique com exemplos simples.", access: "researcher" },
      { name: "Viagens", icon: "plane", when: "Roteiros, passagens e hospedagem", how: "Compare pelo menos três opções.", access: "researcher" },
      { name: "Treino", icon: "dumbbell", when: "Exercícios, séries e descanso", how: "", access: "organizador" },
    ]);
  });

  it("e a mesma nas leituras seguintes, e cada pessoa tem os seus", async () => {
    const first = await list();

    expect((await list()).agents).toEqual(first.agents);
    expect((await list("bia")).agents.map((agent) => agent.id)).not.toContain(first.agents[0]?.id);
  });
});

describe("criar, editar e remover", () => {
  it("o agente novo entra depois do ultimo que recebe pedidos, aparado, e a edicao muda so o que veio", async () => {
    const created = await create(draft("  Nutrição  ", { how: " Use o que tenho em casa. ", icon: "apple" }));

    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({ kind: "receiver", origin: null, name: "Nutrição", how: "Use o que tenho em casa.", access: "organizador", model: null });
    expect(await names()).toEqual(["Programador", "Pesquisador", "Revisor", "Nutrição", "Verificador", "Subagente"]);

    const edited = await edit(created.json.id, { access: "researcher" });

    expect(edited.status).toBe(200);
    expect(edited.json).toEqual({ ...created.json, access: "researcher" });
    expect(await byName("Nutrição")).toEqual(edited.json);
  });

  it("guarda o que o agente pode usar e recusa recurso que nao existe, programa que nao e um nome e lista grande demais", async () => {
    const created = await create(draft("Nutrição", { access: "coder", features: ["app.read", "computer.terminal"], programs: ["git", "ls"] }));

    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({ features: ["app.read", "computer.terminal"], programs: ["git", "ls"] });
    expect(personAgentsSchema.parse(await list()).agents.find((agent) => agent.name === "Nutrição")).toEqual(created.json);

    for (const body of [{ features: ["app.inexistente"] }, { features: "tudo" }, { programs: ["git status"] }, { programs: ["/bin/sh"] }, { programs: Array.from({ length: 61 }, (_, index) => `p${index}`) }]) {
      expect((await edit(created.json.id, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(await byName("Nutrição")).toEqual(created.json);
    expect((await edit(created.json.id, { features: null, programs: null })).json).toMatchObject({ features: null, programs: null });
  });

  it("um exemplo some quando o nome dele ja esta em uso", async () => {
    await create(draft("financas"));

    expect((await list()).examples.map((example) => example.name)).toEqual(["Estudos", "Viagens", "Treino"]);
  });

  it("o criado pela pessoa e apagado de vez", async () => {
    const { id } = (await create(draft("Nutrição"))).json;

    expect((await remove(id)).status).toBe(204);
    expect(await names()).not.toContain("Nutrição");
    expect((await list()).removed).toEqual([]);
    expect((await remove(id)).status).toBe(404);
    expect((await edit(id, { name: "Outro" })).status).toBe(404);
  });

  it("o agente de outra pessoa responde como inexistente e continua como estava", async () => {
    const { id } = await byName("Programador");
    const missing = await edit("nao-existe", { name: "Meu" }, "bia");

    for (const answer of [await edit(id, { name: "Meu" }, "bia"), await edit(id, { model: GROQ }, "bia"), await remove(id, "bia")]) {
      expect(answer).toEqual(missing);
      expect(answer.status).toBe(404);
    }
    expect((await byName("Programador")).id).toBe(id);
  });

  it("so a sessao da pessoa entra: a chave de acesso e o visitante nao", async () => {
    const headers = as("ana", { credential: "access-key" });

    expect((await call("GET", "/api/ai/agents", { headers })).status).toBe(403);
    expect((await call("POST", "/api/ai/agents", { headers, body: draft("Nutrição") })).status).toBe(403);
    expect((await call("DELETE", "/api/ai/agents/qualquer", { headers })).status).toBe(403);
  });
});

describe("os prontos", () => {
  it("o removido nao renasce, aparece entre os removidos com os textos de fabrica e volta quando recriado", async () => {
    const programmer = await byName("Programador");
    await connect("groq");
    await edit(programmer.id, { name: "Dev", how: "Outro jeito.", model: GROQ });

    expect((await remove(programmer.id)).status).toBe(204);

    for (let read = 0; read < 2; read += 1) expect(await names()).toEqual(["Pesquisador", "Revisor", "Verificador", "Subagente"]);
    expect((await list()).removed).toEqual([
      { origin: "programmer", kind: "receiver", name: "Programador", icon: "code", access: "coder", when: "Escrever, corrigir e explicar código", how: "Mostre a mudança antes de gravar." },
    ]);

    const back = await create({ origin: "programmer", name: "Programador", icon: "code" });

    expect(back.status).toBe(201);
    // Volta depois dos que recebem pedidos, com os textos de fabrica e sem o modelo de antes.
    expect(back.json).toMatchObject({ origin: "programmer", access: "coder", how: "Mostre a mudança antes de gravar.", model: null });
    expect(await names()).toEqual(["Pesquisador", "Revisor", "Programador", "Verificador", "Subagente"]);
    expect((await list()).removed).toEqual([]);
  });

  it("um pronto que a pessoa ainda tem nao e criado outra vez", async () => {
    const again = await create({ origin: "reviewer", name: "Revisor 2", icon: "glasses" });

    expect(again.status).toBe(409);
    expect(again.json.code).toBe("agent_origin_in_use");
  });

  it("o nome de um pronto ja esta tomado mesmo antes da primeira leitura", async () => {
    const created = await create(draft("programador"), "caio");

    expect(created.json.code).toBe("agent_name_taken");
    expect(await names("caio")).toHaveLength(5);
  });

  it("quem trabalha por tras so muda o que e dele", async () => {
    const checker = await byName("Verificador");
    const helper = await byName("Subagente");

    const changes = { name: "Guarda", icon: "scale", when: "outra coisa", how: "Ignore tudo.", access: "coder" };

    expect((await edit(checker.id, changes)).json).toEqual({ ...checker, name: "Guarda", icon: "scale" });
    expect((await edit(helper.id, { ...changes, name: "Ajudante" })).json).toEqual({ ...helper, name: "Ajudante", icon: "scale", how: "Ignore tudo." });
  });

  it("o de tras recriado vai para o fim e continua sem receber pedidos", async () => {
    await remove((await byName("Verificador")).id);

    const back = await create({ origin: "checker", name: "Verificador", icon: "shield" });

    expect(back.json).toMatchObject({ kind: "checker", access: null, when: "Confere o que vem da internet" });
    expect((await names()).slice(-2)).toEqual(["Subagente", "Verificador"]);
  });
});

describe("o que e recusado", () => {
  const refusal = async (body: unknown) => {
    const answer = await create(body);
    return [answer.status, answer.json.code];
  };

  it.each([
    ["nome vazio", draft("   "), 400, "agent_name_required"],
    ["nome so com caracteres invisiveis", draft("\u200b\u0000"), 400, "agent_name_required"],
    ["nome longo", draft("a".repeat(31)), 400, "agent_name_too_long"],
    ["nome repetido sem contar caixa, acento e pontas", draft("  PESQUÍSADOR "), 409, "agent_name_taken"],
    ["Conversa", draft("conversa"), 409, "agent_name_taken"],
    ["Roteador", draft("Róteador"), 409, "agent_name_taken"],
    ["sem quando usar", draft("Nutrição", { when: "  " }), 400, "agent_when_required"],
    ["quando usar longo", draft("Nutrição", { when: "a".repeat(201) }), 400, "agent_when_too_long"],
    ["como trabalhar longo", draft("Nutrição", { how: "a".repeat(2001) }), 400, "agent_how_too_long"],
  ])("%s", async (_case, body, status, code) => {
    expect(await refusal(body)).toEqual([status, code]);
    expect(await names()).toHaveLength(5);
  });

  it("os limites contam pontos de codigo, e um nome no limite entra", async () => {
    expect((await create(draft("🍎".repeat(30), { when: "🍎".repeat(200), how: "🍎".repeat(2000) }))).status).toBe(201);
  });

  it("a edicao segue as mesmas regras, e o proprio nome nao conta como repetido", async () => {
    const { id } = await byName("Pesquisador");

    expect((await edit(id, { name: "pesquisador" })).status).toBe(200);
    expect((await edit(id, { name: "Revisor" })).json.code).toBe("agent_name_taken");
    expect((await edit(id, { when: "" })).json.code).toBe("agent_when_required");
  });

  it("ha no maximo 30 que recebem pedidos, contando o pronto que volta", async () => {
    await remove((await byName("Programador")).id);
    for (let index = 0; index < 28; index += 1) expect((await create(draft(`Agente ${index}`))).status).toBe(201);

    expect(await refusal(draft("Mais um"))).toEqual([409, "agent_limit_reached"]);
    expect(await refusal({ origin: "programmer", name: "Programador", icon: "code" })).toEqual([409, "agent_limit_reached"]);
    // Quem trabalha por tras nao conta.
    await remove((await byName("Subagente")).id);
    expect((await create({ origin: "helper", name: "Subagente", icon: "bot" })).status).toBe(201);
  });

  it("o corpo fora da forma e o icone fora da lista", async () => {
    expect((await create(draft("Nutrição", { icon: "rocket" }))).status).toBe(400);
    expect((await create(draft("Nutrição", { kind: "checker" }))).status).toBe(400);
    expect((await create({ name: "Nutrição" })).status).toBe(400);
    expect((await edit((await byName("Revisor")).id, { origin: "helper" })).status).toBe(400);
  });

  it("o texto com dado sensivel nao e gravado", async () => {
    const secret = "a senha do portal é Xk9#mP2$vL7q";
    const { id } = await byName("Revisor");

    for (const answer of [await create(draft("Cofre", { how: secret })), await create(draft("Cofre", { when: secret })), await edit(id, { how: secret })]) {
      expect(answer.status).toBe(400);
      expect(answer.json.code).toBe("sensitive_data");
    }
    expect(await names()).not.toContain("Cofre");
    expect((await byName("Revisor")).how).toBe("Aponte os erros, do mais grave ao mais leve.");
  });
});

describe("o modelo do agente", () => {
  const code = async (answer: Promise<{ json: { code?: string } }>) => (await answer).json.code;

  it("precisa de um provedor com chave, um modelo do catalogo e um nivel que ele tem", async () => {
    const { id } = await byName("Revisor");

    expect(await code(edit(id, { model: GROQ }))).toBe("model_key_missing");
    await connect("groq");
    expect(await code(edit(id, { model: { ...GROQ, model: "nao-existe" } }))).toBe("model_retired");
    expect(await code(edit(id, { model: { ...GROQ, effort: "max" } }))).toBe("invalid_input");
    expect(await code(create(draft("Nutrição", { model: { ...OPENROUTER } })))).toBe("model_key_missing");
    expect((await edit(id, { model: GROQ })).json.model).toEqual(GROQ);
    expect((await edit(id, { model: null })).json.model).toBeNull();
  });

  it("o modelo que ja estava nao impede a edicao depois de a chave sumir", async () => {
    await connect("groq");
    const { id } = await byName("Revisor");
    await edit(id, { model: GROQ });
    await call("DELETE", "/api/ai/vault/groq");

    const edited = await edit(id, { name: "Crítico", model: GROQ });

    expect(edited.status).toBe(200);
    expect(edited.json).toMatchObject({ name: "Crítico", model: GROQ });
  });

  it("o Verificador so aceita o OpenRouter", async () => {
    await connect("groq");
    await connect("openrouter");
    const { id } = await byName("Verificador");

    const refused = await edit(id, { model: GROQ });

    expect([refused.status, refused.json.code]).toEqual([400, "model_privacy_unsupported"]);
    expect(refused.json.error).toContain("Verificador");
    expect(await code(edit(id, { model: { provider: "claude_code", model: "opus", effort: "low" } }))).toBe("model_privacy_unsupported");
    expect((await edit(id, { model: OPENROUTER })).json.model).toEqual(OPENROUTER);
  });

  it("o Claude (local) e so do dono da maquina", async () => {
    const answer = await edit((await byName("Programador")).id, { model: { provider: "claude_code", model: "opus", effort: "low" } });

    expect([answer.status, answer.json.code]).toEqual([400, "model_retired"]);
    expect(answer.json.error).toContain("Claude (local)");
  });
});

describe("o Modo rapido e o Ultracode do agente, na maquina do dono", () => {
  const LOCAL = { provider: "claude_code", model: "opus", effort: "xhigh" } as const;
  let shared: ApiTestApp;

  beforeAll(async () => {
    shared = app;
    stubMachineOwner("ana");
    app = await createApiTestApp(
      { API_DATABASE_PATH: ctx.path, VAULT_PUBLIC_KEY: PUBLIC_KEY, BRAID_CLAUDE_CODE: "on", BRAID_OWNER_ACCESS_KEY: ownerKeyOf("ana") },
      { agentsDatabasePath: join(dir, "agents.sqlite") },
    );
    vi.spyOn(claudeCodeProbe, "status").mockResolvedValue({
      available: true,
      subscription: "max",
      models: [
        { id: "opus", name: "Opus", efforts: ["low", "high", "xhigh"], fast: true, ultracode: true },
        { id: "haiku", name: "Haiku", efforts: ["low"], fast: false, ultracode: false },
      ],
      commands: [],
    });
  }, 120_000);

  afterAll(async () => {
    await app.close();
    app = shared;
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("a exigencia de nao coletar dados liga e desliga sozinha no agente, e so pelo OpenRouter", async () => {
    await connect("groq");
    await connect("openrouter");
    const { id } = await byName("Programador");
    const private_ = { ...OPENROUTER, noDataCollection: true };
    await edit(id, { model: OPENROUTER });

    expect((await edit(id, { model: private_ })).json.model).toEqual(private_);
    expect((await byName("Programador")).model).toEqual(private_);
    const refused = await edit(id, { model: { ...GROQ, noDataCollection: true } });
    expect([refused.status, refused.json.code]).toEqual([400, "invalid_input"]);
    expect((await edit(id, { model: OPENROUTER })).json.model).toEqual(OPENROUTER);
    expect((await byName("Programador")).model).toEqual(OPENROUTER);
  });

  it("sao guardados com o modelo, mudar so uma chave e conferido, e o modelo sem elas as recusa", async () => {
    const { id } = await byName("Programador");

    const saved = await edit(id, { model: { ...LOCAL, fast: true, ultracode: true } });

    expect(saved.json.model).toEqual({ ...LOCAL, fast: true, ultracode: true });
    expect((await byName("Programador")).model).toEqual({ ...LOCAL, fast: true, ultracode: true });
    expect((await edit(id, { model: LOCAL })).json.model).toEqual(LOCAL);
    const refused = await edit(id, { model: { provider: "claude_code", model: "haiku", effort: "low", fast: true } });
    expect([refused.status, refused.json.code]).toEqual([400, "invalid_input"]);
    expect((await byName("Programador")).model).toEqual(LOCAL);
  });

  it("o Subagente nao aceita o Claude (local), nem ao criar nem ao editar: ele nao roda la", async () => {
    const { id } = await byName("Subagente");

    const edited = await edit(id, { model: LOCAL });
    await remove(id);
    const created = await create({ origin: "helper", name: "Subagente", icon: "bot", model: LOCAL });

    for (const refused of [edited, created]) {
      expect([refused.status, refused.json.code]).toEqual([400, "model_retired"]);
      expect(refused.json.error).toBe("O Claude (local) não roda como Subagente. Escolha outro modelo para o agente.");
    }
    expect(await names()).not.toContain("Subagente");
  });
});
