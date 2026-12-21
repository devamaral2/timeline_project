import { AgentWorker, resolveFreeModel } from "@repo/agents";
import { Logger } from "@repo/runtime";
import { SqliteVaultKeyStore } from "@repo/domain/persistence";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { agentDestination } from "../chat-turn/destinations/agent";
import { modelDestination } from "../chat-turn/destinations/model";
import { CHAT_TITLE_TOOL } from "../chat-turn/prompts/chat-title";
import { openTurnHost, type TurnHost } from "../chat-turn/test-host";
import { ensureChatTitle } from "../chat-turn/title/chat-title";
import type { ChatTurnHandlerOptions } from "../chat-turn/chat-turn";
import { createGeneralAgentHandler } from "../general-agent/general-agent";
import { fixedModels } from "../model-choice/testing";
import { createRunKeys, type OpenRunKeys } from "../run-keys/run-keys";
import type { FreeUsageOptions } from "./free-run";

/**
 * O pedido gratis no worker (spec #436, ADR 0068): pelo laco de verdade, com o pi e um **OpenRouter de mentira** no lugar da
 * rede. Ninguem aqui tem chave; a unica credencial e a do app, e so as execucoes registradas como gratis a usam.
 */
const USER = "u1";
const APP_KEY = "sk-or-chave-do-app-de-mentira-0123456789";
const MODEL = "~deepseek/deepseek-flash-latest";
const AMBIENT = "sentinela-do-ambiente";

type Answer = string | { tool: string; args: Record<string, unknown> }[] | { status: number; body: string };

let host: TurnHost;
let script: Answer[];
let sent: { url: string; authorization: string; body: { model: string; provider?: unknown } }[];

const service: typeof globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  sent.push({ url: request.url, authorization: request.headers.get("authorization") ?? "", body: JSON.parse(await request.text()) });
  const answer = script.shift() ?? "ok";
  if (typeof answer === "object" && "status" in answer) return new Response(answer.body, { status: answer.status, headers: { "content-type": "application/json" } });
  const chunk = (delta: unknown, finish: string | null) =>
    `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 0, model: "m", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
  const body =
    typeof answer === "string"
      ? chunk({ role: "assistant", content: answer }, null) + chunk({}, "stop")
      : chunk(
          {
            role: "assistant",
            tool_calls: answer.map((call, index) => ({ index, id: `call-${sent.length}-${index}`, type: "function", function: { name: call.tool, arguments: JSON.stringify(call.args) } })),
          },
          null,
        ) + chunk({}, "tool_calls");
  return new Response(`${body}data: [DONE]\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });
};

const freeUsage: FreeUsageOptions = { apiKey: APP_KEY, resolveModel: (model, options) => resolveFreeModel(model, { ...options, fetch: service }) };
const openKeys = (): OpenRunKeys => createRunKeys({ store: new SqliteVaultKeyStore(host.app.database), logger: new Logger("test") });
const free = { credential: "free", provider: "openrouter", model: MODEL, limit: 100 } as const;

const chatOptions = (options: Partial<ChatTurnHandlerOptions> = {}): Partial<ChatTurnHandlerOptions> => ({
  destinations: [modelDestination],
  resolveDestination: () => "model",
  openKeys: openKeys(),
  freeUsage,
  ...options,
});

/** O turno como a API o cria: com o registro de uso gratis na mesma transacao. */
async function freeTurn(text: string, options: Partial<ChatTurnHandlerOptions> = {}, payload: Record<string, unknown> = {}) {
  const { run } = await host.store.enqueueRun({ userId: USER, kind: "chat-turn", payload: { text, route: "model", ...payload }, usage: free });
  return host.runTurn(run.id, chatOptions(options));
}

beforeAll(async () => {
  host = await openTurnHost();
}, 60_000);
beforeEach(async () => {
  await host.reset();
  await host.store.providerCatalog.publish([]);
  script = [];
  sent = [];
  for (const name of ["AGENT_LLM_PROVIDER", "AGENT_LLM_MODEL", "OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "FREE_MODEL_API_KEY"]) vi.stubEnv(name, AMBIENT);
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => {
  await host.close();
});

describe("o turno gratis de quem nao tem chave", () => {
  it("responde com o modelo gratis e a chave do app, so em provedor sem coleta de dados e sem retencao", async () => {
    script = ["Oi!"];

    const run = await freeTurn("oi");

    expect(run.error).toBeFalsy();
    expect(run.result).toEqual({ text: "Oi!" });
    expect(sent.map((request) => request.authorization)).toEqual([`Bearer ${APP_KEY}`]);
    expect(sent[0]?.body).toMatchObject({ model: MODEL, provider: { data_collection: "deny", zdr: true } });
    expect((await host.log(run.id)).find((entry) => entry.type === "answered.by")?.payload).toMatchObject({ provider: "openrouter", model: MODEL });
  });

  it("o titulo e o sub-agente usam o mesmo modelo; o titulo nao conta passo e o sub-agente conta", async () => {
    const { conversation } = await host.store.conversations.create({ userId: USER, kind: "chat" });
    const { run } = await host.store.enqueueTurn(conversation.id, { userId: USER, turnId: "t1", payload: { text: "pesquise o tempo", route: "steps" }, usage: free });
    script = [
      [{ tool: CHAT_TITLE_TOOL, args: { title: "O tempo" } }],
      [{ tool: "run_sub_agent", args: { task: "pesquise" } }],
      "resposta do sub-agente",
      "resposta final",
    ];

    const done = await host.runTurn(run.id, chatOptions({
      destinations: [agentDestination],
      resolveDestination: async (ctx) => {
        await ensureChatTitle(ctx);
        return "agent";
      },
    }));

    expect(done.error).toBeFalsy();
    expect(done.result).toMatchObject({ text: "resposta final" });
    expect(sent.map((request) => request.body.model)).toEqual([MODEL, MODEL, MODEL, MODEL]);
    expect((await host.store.conversations.get(conversation.id, USER))?.title).toBe("O tempo");
    expect((await host.store.usage.get(run.id))?.steps).toBe(3);
  });

  it("no teto de passos a execucao acaba dizendo o motivo, sem mais chamada ao modelo e sem nova tentativa", async () => {
    const { run } = await host.store.enqueueRun({ userId: USER, kind: "chat-turn", payload: { text: "anote tudo", route: "model" }, usage: free });
    for (let step = 0; step < 29; step += 1) await host.store.usage.takeStep(run.id, 30);
    script = [[{ tool: "list_tasks", args: {} }], "nao pode sair"];

    const done = await host.runTurn(run.id, chatOptions());

    expect(done.status).toBe("failed");
    expect(done.error).toContain("free_step_limit");
    expect(done.error).toContain("30 passos");
    expect(sent).toHaveLength(1);
    expect((await host.store.jobs.forRun(done.id))?.attempts).toBe(1);
  });

  it("a chave do app nao aparece no resultado, no log nem no erro", async () => {
    script = [`a chave e ${APP_KEY}`];
    const echoed = await freeTurn("oi");
    script = [{ status: 400, body: JSON.stringify({ error: { message: `rejected ${APP_KEY}` } }) }];
    const failed = await freeTurn("de novo");

    expect(failed.status).not.toBe("succeeded");
    const everything = JSON.stringify([echoed.result, await host.store.log.read(echoed.id), failed.error, await host.store.log.read(failed.id), await host.store.log.transcript(echoed.id)]);
    expect(everything).not.toContain(APP_KEY);
  });

  it("sem a chave do app no worker o pedido falha, sem chamar modelo nenhum", async () => {
    const run = await freeTurn("oi", { freeUsage: { resolveModel: freeUsage.resolveModel } });

    expect(run.status).toBe("failed");
    expect(run.error).toContain("free_unavailable");
    expect(sent).toEqual([]);
  });
});

describe("o que nao foi registrado como gratis nunca usa a chave do app", () => {
  it("um pedido proprio de quem nao tem chave falha por falta de chave", async () => {
    const { run } = await host.store.enqueueRun({ userId: USER, kind: "chat-turn", payload: { text: "oi", route: "model" }, usage: { credential: "own" } });

    const done = await host.runTurn(run.id, chatOptions());

    expect(done.error).toContain("model_key_missing");
    expect(sent).toEqual([]);
  });

  it("a escolha do uso gratis sem registro gratis tambem nao passa", async () => {
    const { run } = await host.store.enqueueRun({ userId: USER, kind: "chat-turn", payload: { text: "oi", route: "model", model: { provider: "free", model: MODEL, effort: "low" } } });

    const done = await host.runTurn(run.id, chatOptions());

    expect(done.status).toBe("failed");
    expect(sent).toEqual([]);
  });
});

describe("a execucao solta do agente geral", () => {
  async function runGeneral(usage: typeof free | { credential: "own" }) {
    const { run } = await host.store.enqueueRun({ userId: USER, kind: "general-agent", payload: { prompt: "oi" }, usage });
    const handler = createGeneralAgentHandler({ workspace: host.workspace, models: fixedModels({}), openKeys: openKeys(), freeUsage });
    const worker = new AgentWorker({ store: host.store, handlers: { "general-agent": handler }, heartbeatMs: 0 });
    await worker.tick();
    await worker.idle();
    await worker.shutdown();
    const done = await host.store.runs.get(run.id);
    if (!done) throw new Error("run sumiu");
    return done;
  }

  it("registrada como gratis, roda no modelo gratis com a chave do app, mesmo sem modelo no ambiente", async () => {
    vi.unstubAllEnvs();
    script = ["feito"];

    const run = await runGeneral(free);

    expect(run.error).toBeFalsy();
    expect(run.result).toMatchObject({ text: "feito" });
    expect(sent.map((request) => [request.authorization, request.body.model])).toEqual([[`Bearer ${APP_KEY}`, MODEL]]);
    expect((await host.store.usage.get(run.id))?.steps).toBe(1);
  });

  it("propria, segue o modelo do ambiente como antes", async () => {
    const run = await runGeneral({ credential: "own" });

    expect(run.status).toBe("failed");
    expect(sent).toEqual([]);
  });
});
