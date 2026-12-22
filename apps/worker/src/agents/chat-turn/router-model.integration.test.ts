import { createFauxModel } from "@repo/agents/testing";
import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import { SqliteModelPreferenceStore, SqliteVaultKeyStore } from "@repo/domain/persistence";
import { Logger } from "@repo/runtime";
import { sql } from "@repo/sqlite";
import { generateVaultKeyPair } from "@repo/vault/keygen";
import { loadVaultKeyring } from "@repo/vault/open";
import { loadVaultPublicKey, sealSecret } from "@repo/vault/seal";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createFreeModel, createFreeSchemaModel } from "../free-model/free-model";
import { fixedModels } from "../model-choice/testing";
import { createRunKeys } from "../run-keys/run-keys";
import type { ChatTurnHandlerOptions } from "./chat-turn";
import type { Destination } from "./destination";
import { queryDestination } from "./destinations/query";
import { writeDestination } from "./destinations/write";
import { createResolveDestination } from "./route";
import { namedDestination, openTurnHost, type TurnHost } from "./test-host";

/**
 * O modelo do roteador que a pessoa escolheu (spec #434, ticket #481), pelo laco de verdade do worker, com as chaves no vault e
 * um OpenRouter de mentira atras das duas portas do modelo barato: o que sai (modelo, chave, exigencias de privacidade), o que
 * fica gravado quando a chave falta ou e recusada, e que a chave do app nunca vai no lugar dela.
 */
const USER = "u1";
const APP_KEY = "sk-or-chave-do-app-de-mentira-0000";
const APP_MODEL = "do-app/modelo";
const PERSON_KEY = "sk-or-chave-da-pessoa-de-mentira-1111";
const PERSON_MODEL = "da-pessoa/modelo";
const pair = generateVaultKeyPair(1);
const publicKey = loadVaultPublicKey(pair.publicKey);
const keyring = loadVaultKeyring(pair.privateKey);

interface Sent {
  authorization: string;
  model: string;
  provider: unknown;
  format: string;
}

let sent: Sent[];
/** O que o OpenRouter de mentira responde; sem valor, o rotulo `conversa` na lista e `outro` no esquema. */
let respond: ((request: Sent) => Response | undefined) | undefined;
/** O comando do caminho rapido; os campos que ele nao traz vao como `null`. */
let command: Record<string, unknown>;

const answer = (content: unknown) => new Response(JSON.stringify({ model: "modelo/usado", choices: [{ message: { content: JSON.stringify(content) } }] }));

const fakeFetch: typeof fetch = async (_url, init) => {
  const body = JSON.parse(String(init?.body));
  const request: Sent = {
    authorization: (init?.headers as Record<string, string> | undefined)?.Authorization ?? "",
    model: body.model,
    provider: body.provider,
    format: body.response_format.json_schema.name,
  };
  sent.push(request);
  const custom = respond?.(request);
  if (custom) return custom;
  if (request.format === "resposta") {
    const choices = body.response_format.json_schema.schema.properties.answer.enum as string[];
    return answer({ answer: choices.includes("conversa") ? "conversa" : "não" });
  }
  const required = body.response_format.json_schema.schema.required as string[];
  return answer({ ...Object.fromEntries(required.map((key) => [key, null])), ...command });
};

const complete = createFreeModel({ apiKey: APP_KEY, model: APP_MODEL, fetch: fakeFetch });
const freeSchema = createFreeSchemaModel({ apiKey: APP_KEY, model: APP_MODEL, fetch: fakeFetch });

let host: TurnHost;
beforeAll(async () => {
  host = await openTurnHost();
}, 60_000);
beforeEach(async () => {
  await host.reset();
  await host.app.reset();
  sent = [];
  respond = undefined;
  command = { op: "outro" };
});
afterAll(() => host.close());

const vault = () => new SqliteVaultKeyStore(host.app.database);
const preferences = () => new SqliteModelPreferenceStore(host.app.database);

/** A chave do OpenRouter da pessoa, aceita. */
async function saveKey(): Promise<void> {
  const now = new Date();
  await vault().saveCandidate({
    userId: USER,
    name: "openrouter",
    sealed: sealSecret(publicKey, { userId: USER, name: "openrouter" }, PERSON_KEY),
    lastFour: PERSON_KEY.slice(-4),
    now,
    limit: { max: 50, windowMs: 3_600_000 },
  });
  for (const key of await vault().claimDue({ now, leaseUntil: new Date(now.getTime() + 60_000), limit: 10 })) await vault().accept(key.id, now);
}

const chooseRouter = () => preferences().setRouter(USER, { provider: "openrouter", model: PERSON_MODEL });
const keyStatus = async () => (await vault().list(USER)).map((key) => key.status);

const options = (extra: Partial<ChatTurnHandlerOptions> = {}): Partial<ChatTurnHandlerOptions> => ({
  destinations: ["agent", "query", "write", "config"].map((name) => namedDestination(name)),
  resolveDestination: createResolveDestination({ complete }),
  freeModel: complete,
  freeSchema,
  openKeys: createRunKeys({ store: vault(), keyring, logger: new Logger("test") }),
  ...extra,
});

async function runTurn(text: string, extra: Partial<ChatTurnHandlerOptions> = {}) {
  const { run } = await host.store.enqueueRun({ userId: USER, kind: "chat-turn", payload: { text, route: "steps" } });
  return host.runTurn(run.id, options(extra));
}

const decisionOf = async (runId: string) => {
  const update = (await host.log(runId)).find((entry) => entry.type === "routing.decision");
  expect(parseAgentRunUpdateData("routing.decision", update?.payload)?.success).toBe(true);
  return update?.payload as Record<string, unknown>;
};

const PRIVACY = { data_collection: "deny", zdr: true, require_parameters: true };

describe("o roteador", () => {
  it("sem escolha vai com o modelo e a chave do app, mesmo com a chave da pessoa salva", async () => {
    await saveKey();

    const run = await runTurn("oi");

    expect(run.status).toBe("succeeded");
    expect(sent).toEqual([{ authorization: `Bearer ${APP_KEY}`, model: APP_MODEL, provider: PRIVACY, format: "resposta" }]);
  });

  it("com escolha vai com o modelo e a chave da pessoa, com as mesmas exigencias de privacidade", async () => {
    await saveKey();
    await chooseRouter();

    const run = await runTurn("oi");

    expect(run.status).toBe("succeeded");
    expect(await decisionOf(run.id)).toMatchObject({ source: "router", destination: "agent" });
    expect(sent).toEqual([{ authorization: `Bearer ${PERSON_KEY}`, model: PERSON_MODEL, provider: PRIVACY, format: "resposta" }]);
  });

  it("a conferencia de conteudo externo continua no modelo do app", async () => {
    await saveKey();
    await chooseRouter();
    const screens: Destination = {
      name: "agent",
      run: async (ctx) => {
        await ctx.screenContent("um AGENTS.md qualquer", { source: "terminal", tool: "AGENTS.md" });
        return { text: "conferido" };
      },
    };

    const run = await runTurn("oi", { destinations: [screens] });

    expect(run.status).toBe("succeeded");
    const [routed, ...checked] = sent;
    expect([routed?.model, routed?.authorization]).toEqual([PERSON_MODEL, `Bearer ${PERSON_KEY}`]);
    expect(checked.length).toBeGreaterThan(0);
    expect(new Set(checked.map((request) => `${request.model} ${request.authorization}`))).toEqual(new Set([`${APP_MODEL} Bearer ${APP_KEY}`]));
  });

  it.each<[string, () => Promise<unknown>, string]>([
    ["nunca salva", async () => undefined, "router_key_missing"],
    ["apagada", async () => { await saveKey(); await vault().remove(USER, "openrouter"); }, "router_key_missing"],
    ["recusada antes", async () => { await saveKey(); await host.app.database.execute(sql`UPDATE vault_keys SET status = 'rejected'`); }, "router_key_refused"],
  ])("chave %s: nada sai, o pedido vai ao agente geral e o motivo diz o caso", async (_name, arrange, reason) => {
    await arrange();
    await chooseRouter();

    const run = await runTurn("oi");

    expect(run.status).toBe("succeeded");
    expect(run.result).toEqual({ text: "agent" });
    expect(await decisionOf(run.id)).toMatchObject({ destination: "agent", source: "fallback", reason });
    expect(sent).toEqual([]);
  });

  it.each([401, 403])("o provedor recusa a chave na hora (%i): uma chamada so, agente geral e o motivo, sem falhar a execucao", async (status) => {
    await saveKey();
    await chooseRouter();
    respond = () => new Response("{}", { status });

    const run = await runTurn("oi");

    expect(run.status).toBe("succeeded");
    expect(await decisionOf(run.id)).toMatchObject({ destination: "agent", reason: "router_key_refused" });
    expect(sent.map((request) => request.authorization)).toEqual([`Bearer ${PERSON_KEY}`]);
    expect(await keyStatus()).toEqual(["valid"]);
  });

  it("um modelo que o provedor nao atende nas condicoes pedidas segue para o agente geral com o motivo", async () => {
    await saveKey();
    await chooseRouter();
    respond = () => new Response("{}", { status: 404 });

    const run = await runTurn("oi");

    expect(run.status).toBe("succeeded");
    expect(await decisionOf(run.id)).toMatchObject({ destination: "agent", reason: "router_no_provider" });
    expect(sent.every((request) => request.authorization === `Bearer ${PERSON_KEY}`)).toBe(true);
  });

  it("o sanitizador roda antes: o dado sensivel nao chega ao modelo da pessoa", async () => {
    await saveKey();
    await chooseRouter();

    const run = await runTurn("minha senha: hunter2-super-secreta, guarda ai");

    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/^sensitive_data/);
    expect(sent).toEqual([]);
  });
});

describe("o caminho rapido do banco", () => {
  /** O destino de escrita, sem roteadora: depois do caminho rapido, o agente de escrita grava pelo modelo roteirizado. */
  async function write() {
    const faux = await createFauxModel();
    faux.faux.setResponses([
      faux.ai.fauxAssistantMessage([faux.ai.fauxToolCall("apply_changes", { notes: [{ name: "N", content: "x" }] } as never, { id: "c1" })], { stopReason: "toolUse" }),
      faux.ai.fauxAssistantMessage("Anotado."),
    ]);
    return runTurn("cria X", {
      destinations: [writeDestination],
      resolveDestination: () => "write",
      models: fixedModels({ provider: "faux", model: "faux", resolveModel: async () => ({ model: faux.model, streamFn: faux.streamFn }) }),
    });
  }
  const recorded = async (runId: string) => (await host.store.runs.get(runId))?.meta.fastWrite;
  /** O que o caminho rapido pediu ao modelo; as outras chamadas sao a conferencia do que ja existe, sempre no modelo e na chave do app. */
  const fastCalls = () => sent.filter((request) => request.format === "campos");
  const checks = () => sent.filter((request) => request.format === "resposta");

  it("usa o modelo e a chave do roteador da pessoa", async () => {
    await saveKey();
    await chooseRouter();

    const run = await write();

    expect(fastCalls()).toEqual([{ authorization: `Bearer ${PERSON_KEY}`, model: PERSON_MODEL, provider: PRIVACY, format: "campos" }]);
    // A chave da pessoa so atende o roteador: a conferencia do que ja esta guardado e do app.
    expect(checks().every((request) => request.authorization === `Bearer ${APP_KEY}` && request.model === APP_MODEL)).toBe(true);
    expect(await recorded(run.id)).toEqual({ skipped: true });
  });

  it("a consulta rapida tambem usa o modelo e a chave da pessoa", async () => {
    await saveKey();
    await chooseRouter();
    command = { consulta: "agenda", dia: "hoje" };

    const run = await runTurn("o que tenho hoje?", { destinations: [queryDestination], resolveDestination: () => "query" });

    expect(run.status).toBe("succeeded");
    expect(sent).toEqual([{ authorization: `Bearer ${PERSON_KEY}`, model: PERSON_MODEL, provider: PRIVACY, format: "campos" }]);
  });

  it("sem a chave nada sai, e meta.fastWrite diz o caso", async () => {
    await chooseRouter();

    const run = await write();

    expect(run.result).toEqual({ text: "Anotado." });
    expect(fastCalls()).toEqual([]);
    expect(await recorded(run.id)).toEqual({ skipped: true, reason: "key_missing" });
  });

  it("chave recusada na hora: meta.fastWrite diz o caso e o agente de escrita assume", async () => {
    await saveKey();
    await chooseRouter();
    // So a chave da pessoa e recusada; a conferencia do que ja existe usa a do app.
    respond = (request) => (request.authorization === `Bearer ${PERSON_KEY}` ? new Response("{}", { status: 401 }) : undefined);

    const run = await write();

    expect(run.result).toEqual({ text: "Anotado." });
    expect(await recorded(run.id)).toEqual({ skipped: true, reason: "key_refused" });
    expect(fastCalls()).toHaveLength(1);
  });
});
