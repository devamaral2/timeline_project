import { resolveFreeModel } from "@repo/agents";
import { AgentsStore } from "@repo/agents/store";
import { createFauxModel } from "@repo/agents/testing";
import { createPersonAgent, readPersonAgents, updatePersonAgent } from "@repo/domain";
import { SqliteModelPreferenceStore, SqlitePersonAgentStore, SqliteVaultKeyStore } from "@repo/domain/persistence";
import { Logger } from "@repo/runtime";
import type { ChoiceCompletion } from "@repo/routing";
import { generateVaultKeyPair } from "@repo/vault/keygen";
import { loadVaultKeyring } from "@repo/vault/open";
import { loadVaultPublicKey, sealSecret } from "@repo/vault/seal";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { createPersonModels, modelStateSources } from "../model-choice/person-models";
import { createRunKeys } from "../run-keys/run-keys";
import type { ChatTurnHandlerOptions } from "./chat-turn";
import { agentDestination } from "./destinations/agent";
import { createResolveDestination } from "./route";
import { openTurnHost, type TurnHost } from "./test-host";

/**
 * O modelo de cada agente (spec #509, #513), pelo laco de verdade do worker: o catalogo publicado, as chaves no vault e o
 * registro de uso como a API o grava. Os modelos sao de mentira; quem decide e o `decideModel` de producao.
 */
const USER = "u1";
const PERSON_KEY = "sk-chave-da-pessoa-de-mentira-1111";
const APP_KEY = "sk-or-chave-do-app-de-mentira-0000";
const FREE_MODEL = "do-app/gratis";
const pair = generateVaultKeyPair(1);
const publicKey = loadVaultPublicKey(pair.publicKey);
const keyring = loadVaultKeyring(pair.privateKey);

const CATALOG = [
  { id: "openai", name: "OpenAI", models: [{ id: "da-conversa", efforts: ["low", "medium", "high"] }, { id: "do-agente", efforts: ["low", "medium", "high"] }] },
  { id: "anthropic", name: "Anthropic", models: [{ id: "sem-chave", efforts: [] }] },
];
const CONVERSATION = { provider: "openai", model: "da-conversa", effort: "low" } as const;
const OWN = { provider: "openai", model: "do-agente", effort: "high" } as const;

let host: TurnHost;
/** Cada modelo resolvido, na ordem: quem (provedor e modelo) e com que chave. */
let resolved: { provider: string; model: string; apiKey: string }[];
/** Quantas vezes o modelo gratis, com a chave do app, foi pedido. */
let appModel: number;
beforeAll(async () => {
  host = await openTurnHost();
}, 60_000);
afterAll(() => host.close());
beforeEach(async () => {
  await host.reset();
  await host.app.reset();
  // A nova tentativa fica disponivel na hora.
  host.store = new AgentsStore(host.temp.database, { retryDelayMs: () => 0, cancelPollMs: 20 });
  resolved = [];
  appModel = 0;
  await host.store.providerCatalog.publish(CATALOG as never);
});

const vault = () => new SqliteVaultKeyStore(host.app.database);
const people = () => new SqlitePersonAgentStore(host.app.database);

async function saveKey(name = "openai"): Promise<void> {
  const now = new Date();
  await vault().saveCandidate({
    userId: USER,
    name,
    sealed: sealSecret(publicKey, { userId: USER, name }, PERSON_KEY),
    lastFour: PERSON_KEY.slice(-4),
    now,
    limit: { max: 50, windowMs: 3_600_000 },
  });
  for (const key of await vault().claimDue({ now, leaseUntil: new Date(now.getTime() + 60_000), limit: 10 })) await vault().accept(key.id, now);
  await new SqliteModelPreferenceStore(host.app.database).setIfAbsent(USER, CONVERSATION);
}

/** O agente que a pessoa criou, o quarto da lista (`agente_4`). */
async function nutrition(model: { provider: string; model: string; effort: "low" | "medium" | "high" } | null) {
  await readPersonAgents(people(), USER);
  return createPersonAgent(people(), USER, {
    name: "Nutrição", icon: "apple", when: "Refeições e receitas", access: "organizador", ...(model ? { model } : {}),
  });
}

async function setup() {
  const faux = await createFauxModel();
  faux.faux.setResponses(Array.from({ length: 10 }, () => faux.ai.fauxAssistantMessage("Pronto.")) as never);
  const resolveProvider = async (selection: { provider: string; model: string }, { apiKey }: { apiKey: string }) => {
    resolved.push({ provider: selection.provider, model: selection.model, apiKey });
    return { model: faux.model, streamFn: faux.streamFn };
  };
  const resolveModel = (async () => {
    appModel += 1;
    return { model: faux.model, streamFn: faux.streamFn };
  }) as unknown as typeof resolveFreeModel;
  const complete = (async () => ({ answer: "agente_4", model: "roteador-teste" })) as unknown as ChoiceCompletion;
  const options = (extra: Partial<ChatTurnHandlerOptions> = {}): Partial<ChatTurnHandlerOptions> => ({
    destinations: [agentDestination],
    resolveDestination: createResolveDestination({ complete }),
    models: createPersonModels(modelStateSources(host.store, host.app.database), { resolveProvider: resolveProvider as never }),
    openKeys: createRunKeys({ store: vault(), keyring, logger: new Logger("test") }),
    freeUsage: { apiKey: APP_KEY, resolveModel },
    ...extra,
  });
  return { faux, options };
}

const free = (limit = 100) => ({ credential: "free", provider: "openrouter", model: FREE_MODEL, limit }) as const;

async function enqueue(payload: Record<string, unknown> = {}, usage: Parameters<TurnHost["store"]["enqueueRun"]>[0]["usage"] = { credential: "own", provider: "openai", model: "da-conversa" }) {
  const { run } = await host.store.enqueueRun({ userId: USER, kind: "chat-turn", payload: { text: "monte o jantar", route: "steps", ...payload }, usage });
  return run.id;
}

const answeredBy = async (runId: string) => (await host.log(runId)).find((entry) => entry.type === "answered.by")?.payload;

test("o agente com modelo proprio responde com ele, no nivel dele, mesmo que a conversa use outro, e o registro de uso diz qual foi", async () => {
  await saveKey();
  await nutrition(OWN);
  const { options } = await setup();
  const id = await enqueue({ model: CONVERSATION });

  const run = await host.runTurn(id, options());

  expect(run.status).toBe("succeeded");
  expect(await answeredBy(id)).toEqual(OWN);
  expect(resolved.map((entry) => entry.model)).toEqual(["do-agente"]);
  expect(await host.store.usage.get(id)).toMatchObject({ credential: "own", provider: "openai", model: "do-agente" });
});

test("o agente sem modelo proprio segue a conversa", async () => {
  await saveKey();
  await nutrition(null);
  const { options } = await setup();
  const id = await enqueue({ model: CONVERSATION });

  await host.runTurn(id, options());

  expect(await answeredBy(id)).toEqual(CONVERSATION);
  expect(resolved.map((entry) => entry.model)).toEqual(["da-conversa"]);
});

test("o agente com chave propria nao gasta pedido gratis: a vaga volta, o registro passa a ser dele e a chave do app nao e usada", async () => {
  await saveKey();
  await nutrition(OWN);
  const { options } = await setup();
  const id = await enqueue({ model: { provider: "free", model: FREE_MODEL, effort: "low" } }, free(1));
  expect(await host.store.usage.freeUsed(USER)).toBe(1);

  const run = await host.runTurn(id, options());

  expect(run.status).toBe("succeeded");
  expect(appModel).toBe(0);
  expect(resolved).toEqual([{ provider: "openai", model: "do-agente", apiKey: PERSON_KEY }]);
  expect(await host.store.usage.get(id)).toMatchObject({ credential: "own", provider: "openai", model: "do-agente" });
  expect(await host.store.usage.freeUsed(USER)).toBe(0);

  // A vaga devolvida serve a um pedido so: dois ao mesmo tempo nao passam do total.
  const both = await Promise.allSettled([enqueue({}, free(1)), enqueue({}, free(1))]);
  expect(both.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(await host.store.usage.freeUsed(USER)).toBe(1);
});

test.each([
  ["sem chave", { provider: "anthropic", model: "sem-chave" }, "model_key_missing: Agente Nutrição: Falta a chave do provedor Anthropic."],
  ["aposentado", { provider: "openai", model: "saiu-do-catalogo" }, "model_retired: Agente Nutrição: O modelo saiu-do-catalogo (OpenAI) não está mais disponível."],
])("o modelo do agente %s falha com o erro que ja existe e o nome dele, sem responder com outro", async (_case, model, error) => {
  await saveKey();
  await nutrition({ ...model, effort: "medium" });
  const { options } = await setup();
  const id = await enqueue({ model: CONVERSATION }, free());

  const run = await host.runTurn(id, options());

  expect(run.status).toBe("failed");
  expect(run.error).toContain(error);
  expect(resolved).toEqual([]);
  expect(appModel).toBe(0);
  expect(await answeredBy(id)).toBeUndefined();
  expect(await host.store.usage.get(id)).toMatchObject({ credential: "own", ...model });
  expect(await host.store.usage.freeUsed(USER)).toBe(0);
});

test("a chave do agente recusada falha com o erro dela e o nome do agente", async () => {
  await saveKey();
  await saveKey("anthropic");
  const saved = await vault().findUsable(USER, "anthropic");
  await vault().refuseCurrent(saved?.id as string, new Date());
  await nutrition({ provider: "anthropic", model: "sem-chave", effort: "medium" });
  const { options } = await setup();
  const id = await enqueue({ model: CONVERSATION });

  const run = await host.runTurn(id, options());

  expect(run.error).toContain("model_key_refused: Agente Nutrição: O provedor Anthropic recusou a sua chave.");
  expect(resolved).toEqual([]);
});

test("a nova tentativa usa o retrato gravado: o agente editado no meio nao troca o modelo, e o registro ja corrigido continua", async () => {
  await saveKey();
  const agent = await nutrition(OWN);
  const { options } = await setup();
  const id = await enqueue({ model: { provider: "free", model: FREE_MODEL, effort: "low" } }, free());
  let attempts = 0;
  const flaky = {
    ...agentDestination,
    run: async (ctx: Parameters<typeof agentDestination.run>[0]) => {
      attempts += 1;
      if (attempts === 1) throw new Error("o provedor caiu");
      return agentDestination.run(ctx);
    },
  };

  await host.runTurn(id, options({ destinations: [flaky] }));
  await updatePersonAgent(people(), USER, agent.id, { model: { provider: "openai", model: "da-conversa", effort: "low" } });
  const run = await host.runTurn(id, options({ destinations: [flaky] }));

  expect(run.status).toBe("succeeded");
  expect(resolved.map((entry) => entry.model)).toEqual(["do-agente"]);
  expect(await host.store.usage.get(id)).toMatchObject({ credential: "own", model: "do-agente" });
  expect(appModel).toBe(0);
});
