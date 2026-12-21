import { resolveFreeModel } from "@repo/agents";
import { Logger } from "@repo/runtime";
import { SqliteVaultKeyStore } from "@repo/domain/persistence";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { modelDestination } from "../chat-turn/destinations/model";
import { openTurnHost, type TurnHost } from "../chat-turn/test-host";
import type { ChatTurnHandlerOptions } from "../chat-turn/chat-turn";
import { createRunKeys, type OpenRunKeys } from "../run-keys/run-keys";
import type { FreeUsageOptions } from "./free-run";

/**
 * O pedido do administrador no worker (spec #436, ticket #492), pelo laco de verdade e com um OpenRouter de mentira. A API
 * registra a origem `admin`; o worker usa a chave do app com o modelo do registro, sem teto de passos, e **confere de novo no auth**
 * antes de usar um modelo que nao e o `FREE_MODEL`. Na duvida, a pessoa e comum e nada sai.
 */
const USER = "u1";
const APP_KEY = "sk-or-chave-do-app-de-mentira-0123456789";
const MODEL = "~deepseek/deepseek-flash-latest";
const OTHER = "x-ai/grok-4.7";
const AMBIENT = "sentinela-do-ambiente";

let host: TurnHost;
let sent: { authorization: string; body: { model: string; provider?: unknown } }[];
let script: string[];

const service: typeof globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  sent.push({ authorization: request.headers.get("authorization") ?? "", body: JSON.parse(await request.text()) });
  const answer = script.shift() ?? "ok";
  const chunk = (delta: unknown, finish: string | null) =>
    `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 0, model: "m", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
  return new Response(`${chunk({ role: "assistant", content: answer }, null)}${chunk({}, "stop")}data: [DONE]\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });
};

let asked: string[];
const settings = { model: MODEL, limit: 1 };
const withAdmin = (isAdmin: FreeUsageOptions["isAdmin"]): FreeUsageOptions => ({
  apiKey: APP_KEY,
  settings,
  isAdmin,
  resolveModel: (model, options) => resolveFreeModel(model, { ...options, fetch: service }),
});
const answer = (value: boolean) => async (userId: string) => {
  asked.push(userId);
  return value;
};
const yes = answer(true);
const no = answer(false);

const openKeys = (): OpenRunKeys => createRunKeys({ store: new SqliteVaultKeyStore(host.app.database), logger: new Logger("test") });
const options = (freeUsage: FreeUsageOptions): Partial<ChatTurnHandlerOptions> => ({ destinations: [modelDestination], resolveDestination: () => "model", openKeys: openKeys(), freeUsage });

/** O turno como a API o cria para o administrador: o registro `admin` com o modelo escolhido. */
async function adminTurn(model: string, freeUsage: FreeUsageOptions, payload: Record<string, unknown> = {}) {
  const { run } = await host.store.enqueueRun({
    userId: USER,
    kind: "chat-turn",
    payload: { text: "oi", route: "model", ...payload },
    usage: { credential: "admin", provider: "openrouter", model },
    maxAttempts: 1,
  });
  return host.runTurn(run.id, options(freeUsage));
}

beforeAll(async () => {
  host = await openTurnHost();
}, 60_000);
beforeEach(async () => {
  await host.reset();
  await host.store.providerCatalog.publish([]);
  script = [];
  sent = [];
  asked = [];
  for (const name of ["AGENT_LLM_PROVIDER", "AGENT_LLM_MODEL", "OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "FREE_MODEL_API_KEY"]) vi.stubEnv(name, AMBIENT);
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => {
  await host.close();
});

describe("o modelo gratis do administrador", () => {
  it("usa a chave do app sem perguntar ao auth, sem teto de passos e sem gastar vaga", async () => {
    script = ["Oi!"];

    const run = await adminTurn(MODEL, withAdmin(yes));

    expect(run.error).toBeFalsy();
    expect(run.result).toEqual({ text: "Oi!" });
    expect(sent.map((request) => [request.authorization, request.body.model])).toEqual([[`Bearer ${APP_KEY}`, MODEL]]);
    expect(asked).toEqual([]);
    expect(await host.store.usage.freeUsed(USER)).toBe(0);
    expect((await host.store.usage.get(run.id))?.steps).toBe(0);
  });

  it("o teto de 30 passos do gratis nao vale para o administrador", async () => {
    const { run } = await host.store.enqueueRun({ userId: USER, kind: "chat-turn", payload: { text: "anote", route: "model" }, usage: { credential: "admin", provider: "openrouter", model: MODEL } });
    // Ja no teto do gratis (30 passos): o pedido gratis pararia na proxima chamada, o do administrador segue.
    for (let step = 0; step < 30; step += 1) await host.store.usage.takeStep(run.id, 100);
    script = ["segue"];

    const done = await host.runTurn(run.id, options(withAdmin(yes)));

    expect(done.status).toBe("succeeded");
    expect(sent).toHaveLength(1);
    expect((await host.store.usage.get(run.id))?.steps).toBe(30);
  });
});

describe("outro modelo do OpenRouter com a chave do app", () => {
  it("o worker confere de novo no auth e, sendo administradora, usa o modelo do registro", async () => {
    script = ["Oi!"];

    const run = await adminTurn(OTHER, withAdmin(yes));

    expect(run.error).toBeFalsy();
    expect(asked).toEqual([USER]);
    expect(sent.map((request) => [request.authorization, request.body.model, request.body.provider])).toEqual([[`Bearer ${APP_KEY}`, OTHER, { data_collection: "deny", zdr: true }]]);
  });

  it.each([
    ["o auth diz que a pessoa deixou de ser administradora", withAdmin(no)],
    ["nao ha como perguntar ao auth", withAdmin(undefined)],
    [
      "a pergunta falha",
      withAdmin(async () => {
        throw new Error("auth fora do ar");
      }),
    ],
  ])("%s: a execucao falha sem nova tentativa e a chave do app nao sai", async (_name, freeUsage) => {
    const run = await adminTurn(OTHER, freeUsage);

    expect(run.status).toBe("failed");
    expect(run.error).toContain("admin_only_model");
    expect((await host.store.jobs.forRun(run.id))?.attempts).toBe(1);
    expect(sent).toEqual([]);
  });

  it("o FREE_MODEL de agora e quem decide o que dispensa a conferencia: um registro com o modelo antigo confere", async () => {
    const run = await adminTurn(MODEL, { ...withAdmin(no), settings: { model: "outro/modelo-gratis", limit: 1 } });

    expect(run.status).toBe("failed");
    expect(run.error).toContain("admin_only_model");
    expect(sent).toEqual([]);
  });
});

describe("o que nao e do administrador nao ganha a chave do app", () => {
  it("o pedido proprio com a escolha do modelo do app no payload falha: o registro e quem diz", async () => {
    const { run } = await host.store.enqueueRun({
      userId: USER,
      kind: "chat-turn",
      payload: { text: "oi", route: "model", model: { provider: "free", model: OTHER, effort: "low" } },
      usage: { credential: "own" },
    });

    const done = await host.runTurn(run.id, options(withAdmin(yes)));

    expect(done.status).toBe("failed");
    expect(sent).toEqual([]);
    expect(asked).toEqual([]);
  });

  it("o pedido sem registro nenhum tambem nao passa", async () => {
    const { run } = await host.store.enqueueRun({ userId: USER, kind: "chat-turn", payload: { text: "oi", route: "model" } });

    const done = await host.runTurn(run.id, options(withAdmin(yes)));

    expect(done.status).toBe("failed");
    expect(sent).toEqual([]);
  });
});
