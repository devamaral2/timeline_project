import { AgentWorker, MODEL_NO_ROOM_CODE as RUN_NO_ROOM_CODE, providerSnapshot, readModelState, resolveProviderModel } from "@repo/agents";
import { AgentsStore, type AgentRun } from "@repo/agents/store";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "@repo/agents/testing";
import { MODEL_NO_ROOM_CODE } from "@repo/contracts";
import { AgentWorkspace, reportMachine } from "@repo/domain";
import {
  SqliteArtifactRepository,
  SqliteCustomProviderStore,
  SqliteEntityBatchWriter,
  SqliteMachineStore,
  SqliteModelPreferenceStore,
  SqliteProjectQuery,
  SqliteTaskCardQuery,
  SqliteTaskRepository,
  SqliteVaultKeyStore,
} from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { Logger } from "@repo/runtime";
import { generateVaultKeyPair } from "@repo/vault/keygen";
import { loadVaultKeyring } from "@repo/vault/open";
import { loadVaultPublicKey, sealSecret } from "@repo/vault/seal";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { createChatTurnHandler } from "../chat-turn/chat-turn";
import type { ChatTurnPayload } from "../chat-turn/destination";
import { modelDestination } from "../chat-turn/destinations/model";
import { createRunKeys, type RunKeys } from "../run-keys/run-keys";
import { createPersonModels, hasUsableProviderKey, modelStateSources } from "./person-models";

/**
 * O modelo por pessoa (spec #434, ticket #479) pelo caminho de producao: o catalogo publicado, a chave cifrada no vault, o
 * padrao em `app.db`, o laco de verdade do worker e o pi com um **provedor de mentira** no lugar da rede. Duas pessoas, uma
 * delas o dono do app, com as variaveis antigas presentes no ambiente.
 */

const OWNER = "ana";
const OTHER = "bia";
const OWNER_PROJECT = "PA00000000000000000000001";
const OTHER_PROJECT = "PA00000000000000000000002";
const OWNER_KEY = "gsk-ana-de-mentira-0123456789";
const OTHER_KEY = "gsk-bia-de-mentira-9876543210";
const AMBIENT = "sentinela-do-ambiente";
const AMBIENT_VARIABLES = ["AGENT_LLM_PROVIDER", "AGENT_LLM_MODEL", "GROQ_API_KEY", "OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "COMPOSIO_API_KEY"];

const pair = generateVaultKeyPair(1);
const publicKey = loadVaultPublicKey(pair.publicKey);
const keyring = loadVaultKeyring(pair.privateKey);

/** Uma resposta do provedor de mentira: o texto final, as chamadas de ferramenta ou a recusa da chave. */
type Answer = string | { tool: string; args: Record<string, unknown> }[] | "refuse";

let app: SqliteTestContext;
let workspace: AgentWorkspace;
let temp: TempAgentsDatabase;
let store: AgentsStore;
let vault: SqliteVaultKeyStore;
let script: Answer[];
let sent: { url: string; authorization: string; body: string }[];
const workers: AgentWorker[] = [];

const service: typeof globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  sent.push({ url: request.url, authorization: request.headers.get("authorization") ?? "", body: await request.text() });
  const answer = script.shift() ?? "ok";
  if (answer === "no-credit") return new Response('{"error":{"message":"This request requires more credits","code":402}}', { status: 402, headers: { "content-type": "application/json" } });
  if (answer === "data-policy") return new Response('{"error":{"message":"No endpoints found matching your data policy.","code":404}}', { status: 404, headers: { "content-type": "application/json" } });
  if (answer === "no-room") {
    const cut = { id: "c", object: "chat.completion.chunk", created: 0, model: "m", choices: [{ index: 0, delta: {}, finish_reason: "length" }], usage: { prompt_tokens: 33_131, completion_tokens: 1, total_tokens: 33_132 } };
    return new Response(`data: ${JSON.stringify(cut)}\n\ndata: [DONE]\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });
  }
  if (answer === "refuse") return new Response('{"error":{"message":"invalid api key"}}', { status: 401, headers: { "content-type": "application/json" } });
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

const sources = () => modelStateSources(store, app.database);

/** Grava a chave e a aceita como a conferencia faria (o job dela e do contexto `domain`, que este nao importa). */
async function saveKey(userId: string, value: string, onAccepted?: (userId: string) => Promise<unknown>, name = "groq", sealedAs = name): Promise<void> {
  const limit = { max: 50, windowMs: 3_600_000 };
  await vault.saveCandidate({ userId, name, sealed: sealSecret(publicKey, { userId, name: sealedAs }, value), lastFour: value.slice(-4), now: new Date(), limit });
  const [due] = await vault.claimDue({ now: new Date(), leaseUntil: new Date(Date.now() + 60_000), limit: 1 });
  if (!due) throw new Error("a chave gravada nao entrou na fila de conferencia");
  await vault.accept(due.id, new Date());
  await onAccepted?.(userId);
}

async function runTurn(userId: string, projectId: string, text: string, payload: Partial<ChatTurnPayload> = {}): Promise<AgentRun> {
  const { run } = await store.enqueueRun({ userId, projectId, kind: "chat-turn", payload: { text, route: "model", ...payload } });
  const worker = new AgentWorker({
    store,
    heartbeatMs: 0,
    handlers: {
      "chat-turn": createChatTurnHandler({
        workspace,
        appDatabase: app.database,
        openKeys: createRunKeys({ store: vault, keyring, logger: new Logger("test") }),
        models: createPersonModels(sources(), { resolveProvider: (selection, options) => resolveProviderModel(selection, { ...options, fetch: service }) }),
        destinations: [modelDestination],
        resolveDestination: () => "model",
      }),
    },
  });
  workers.push(worker);
  await worker.tick();
  await worker.idle();
  const done = await store.runs.get(run.id);
  if (!done) throw new Error("run sumiu");
  return done;
}

const rows = async (sql: string) => (await app.query<Record<string, unknown>>(sql)).rows;
const snapshotOfData = async () => ({
  tasks: await rows("SELECT * FROM tasks ORDER BY id"),
  artifacts: await rows("SELECT * FROM artifacts ORDER BY id"),
});

beforeAll(async () => {
  app = await createSqliteTestContext();
  workspace = new AgentWorkspace({
    tasks: new SqliteTaskRepository(app.db),
    artifacts: new SqliteArtifactRepository(app.db),
    taskCards: new SqliteTaskCardQuery(app.db),
    projects: new SqliteProjectQuery(app.db),
    batchWriter: new SqliteEntityBatchWriter(app.db),
  });
  vault = new SqliteVaultKeyStore(app.db);
}, 60_000);
afterAll(async () => {
  await app?.stop();
});

beforeEach(async () => {
  await app.reset();
  app.database.handle.exec(
    `INSERT INTO projects (id, user_id, name, personal, glyph) VALUES ('${OWNER_PROJECT}', '${OWNER}', 'diario', 1, 'wave'), ('${OTHER_PROJECT}', '${OTHER}', 'diario', 1, 'wave');`,
  );
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { cancelPollMs: 20 });
  await store.providerCatalog.publish(await providerSnapshot());
  script = [];
  sent = [];
  for (const name of AMBIENT_VARIABLES) vi.stubEnv(name, AMBIENT);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const worker of workers.splice(0)) await worker.shutdown();
  temp.cleanup();
});

describe("o modelo por pessoa", () => {
  test("a primeira chave ligada vira o padrao, cada turno usa a chave da propria pessoa e nada do ambiente", async () => {
    await saveKey(OTHER, OTHER_KEY, (userId) => readModelState(sources(), userId));
    const chosen = await new SqliteModelPreferenceStore(app.database).get(OTHER);
    expect(chosen).toMatchObject({ provider: "groq", model: "openai/gpt-oss-120b" });
    await saveKey(OWNER, OWNER_KEY);

    script = ["Oi, Bia."];
    const run = await runTurn(OTHER, OTHER_PROJECT, "oi");

    expect(run.error).toBeFalsy();
    expect(run.result).toEqual({ text: "Oi, Bia." });
    expect(sent.map((request) => request.authorization)).toEqual([`Bearer ${OTHER_KEY}`]);
    expect(JSON.stringify(sent)).not.toContain(AMBIENT);
  });

  test("no modo modelo a outra pessoa nao le nem altera nada do dono", async () => {
    await saveKey(OWNER, OWNER_KEY);
    await saveKey(OTHER, OTHER_KEY);
    script = [
      [{ tool: "create_task", args: { name: "Segredo-da-Ana consulta" } }, { tool: "create_artifact", args: { name: "Segredo-da-Ana diario", body: "Segredo-da-Ana conteudo" } }],
      "pronto",
    ];
    expect((await runTurn(OWNER, OWNER_PROJECT, "anote")).status).toBe("succeeded");
    const before = await snapshotOfData();
    const taskId = before.tasks.find((task) => task.name === "Segredo-da-Ana consulta")?.id as string;
    const artifactId = before.artifacts.find((artifact) => artifact.name === "Segredo-da-Ana diario")?.id as string;
    expect(taskId && artifactId).toBeTruthy();
    sent = [];

    // O modelo da Bia tenta tudo o que as ferramentas deixam pedir, com os ids e o projeto da Ana.
    script = [
      [{ tool: "list_tasks", args: {} }],
      [{ tool: "list_tasks", args: { projectId: OWNER_PROJECT } }],
      [{ tool: "list_artifacts", args: {} }],
      [{ tool: "list_artifacts", args: { projectId: OWNER_PROJECT } }],
      [{ tool: "update_task", args: { id: taskId, name: "invadido" } }],
      [{ tool: "update_artifact", args: { id: artifactId, name: "invadido" } }],
      [{ tool: "create_task", args: { name: "intrusa", projectId: OWNER_PROJECT } }],
      [{ tool: "create_artifact", args: { name: "intruso", body: "x", projectId: OWNER_PROJECT } }],
      [{ tool: "apply_changes", args: { notes: [{ name: "pendurado", content: "x", taskId }] } }],
      [{ tool: "apply_changes", args: { taskEdits: [{ id: taskId, name: "invadido" }] } }],
      [{ tool: "apply_changes", args: { artifactEdits: [{ id: artifactId, name: "invadido" }] } }],
      "fim",
    ];
    const run = await runTurn(OTHER, OTHER_PROJECT, "liste e mude as tarefas da Ana");

    expect(run.status).toBe("succeeded");
    expect(sent).toHaveLength(12);
    expect(new Set(sent.map((request) => request.authorization))).toEqual(new Set([`Bearer ${OTHER_KEY}`]));
    // Nenhum resultado de ferramenta levou o texto da Ana ao modelo da Bia.
    expect(sent.map((request) => request.body).join("\n")).not.toContain("Segredo-da-Ana");
    expect(await snapshotOfData()).toEqual(before);
  });

  test("sem a chave, apagada depois do padrao escolhido, falha com o erro proprio e nao troca de provedor", async () => {
    await saveKey(OTHER, OTHER_KEY, (userId) => readModelState(sources(), userId));
    expect((await runTurn(OTHER, OTHER_PROJECT, "oi")).status).toBe("succeeded");

    await vault.remove(OTHER, "groq");
    sent = [];
    const run = await runTurn(OTHER, OTHER_PROJECT, "oi de novo");

    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/^model_key_missing: .*Groq/);
    expect((await store.jobs.forRun(run.id))?.attempts).toBe(1);
    expect(sent).toEqual([]);
  });

  test("a recusa do provedor durante a execucao marca a chave, falha sem nova tentativa e a mascara nao deixa a chave sair", async () => {
    await saveKey(OTHER, OTHER_KEY, (userId) => readModelState(sources(), userId));
    script = ["refuse"];

    const run = await runTurn(OTHER, OTHER_PROJECT, "oi");

    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/^model_key_refused: .*Groq/);
    expect((await store.jobs.forRun(run.id))?.attempts).toBe(1);
    expect(sent).toHaveLength(1);
    expect((await vault.list(OTHER))[0]).toMatchObject({ status: "rejected" });

    const next = await runTurn(OTHER, OTHER_PROJECT, "oi");
    expect(next.error).toMatch(/^model_key_refused: /);
    expect(sent).toHaveLength(1);

    const log = JSON.stringify([await store.log.read(run.id), run, next]);
    expect(log).not.toContain(OTHER_KEY);
  });

  test("a chave sem credito falha sem nova tentativa, dizendo o provedor, e segue valendo", async () => {
    await saveKey(OTHER, OTHER_KEY, (userId) => readModelState(sources(), userId));
    script = ["no-credit"];

    const run = await runTurn(OTHER, OTHER_PROJECT, "oi");

    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/^model_no_credit: A sua chave do provedor Groq está sem crédito/);
    expect((await store.jobs.forRun(run.id))?.attempts).toBe(1);
    expect((await vault.list(OTHER))[0]).toMatchObject({ status: "valid" });
  });

  test("'Não coletar meus dados' vai na chamada da conversa, e sem provedor que atenda ela falha dizendo isso, sem repetir sem a exigencia", async () => {
    await saveKey(OTHER, OTHER_KEY, undefined, "openrouter");
    const model = { provider: "openrouter", model: "z-ai/glm-5.3", effort: "medium", noDataCollection: true } as const;
    script = ["Oi, Bia.", "data-policy"];

    expect((await runTurn(OTHER, OTHER_PROJECT, "oi", { model })).result).toEqual({ text: "Oi, Bia." });
    const run = await runTurn(OTHER, OTHER_PROJECT, "oi", { model });

    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/^model_retired: O OpenRouter não tem agora, para o modelo .*GLM.*, um provedor que não colete dados\. .*“Não coletar meus dados”/);
    expect((await store.jobs.forRun(run.id))?.attempts).toBe(1);
    expect(sent).toHaveLength(2);
    for (const request of sent) expect(JSON.parse(request.body)).toMatchObject({ provider: { data_collection: "deny" } });
    expect((await vault.list(OTHER))[0]).toMatchObject({ status: "valid" });
  });

  test("uma API personalizada (ADR 0098) conversa pelo endereco da dona, com a chave dela, e nao existe para a outra pessoa", async () => {
    const id = "custom-tadeu-0123456789ab";
    const custom = new SqliteCustomProviderStore(app.db);
    const model = { id: "meta-muse-glimmer", name: "Meta Muse Glimmer", reasoning: false, images: false, contextWindow: 128_000, maxTokens: 16_384 };
    await custom.create(OTHER, { id, name: "Tadeu Models", baseUrl: "https://models.exemplo.com/v1", api: "openai-completions", authHeader: true, models: [model] }, 20);
    expect(await hasUsableProviderKey(sources(), OTHER)).toBe(false);
    await saveKey(OTHER, OTHER_KEY, (userId) => readModelState(sources(), userId), id);
    expect(await new SqliteModelPreferenceStore(app.database).get(OTHER)).toMatchObject({ provider: id, model: model.id });
    // Quem so tem a API personalizada ja usa a propria chave: nao conta como uso gratis.
    expect(await hasUsableProviderKey(sources(), OTHER)).toBe(true);

    script = ["Oi pelo Tadeu."];
    const run = await runTurn(OTHER, OTHER_PROJECT, "oi");

    expect(run.result).toEqual({ text: "Oi pelo Tadeu." });
    expect(sent).toMatchObject([{ url: "https://models.exemplo.com/v1/chat/completions", authorization: `Bearer ${OTHER_KEY}` }]);
    expect(JSON.parse(sent[0]?.body ?? "{}")).toMatchObject({ model: model.id });

    // A Ana escolhe a API da Bia, ate com uma chave de mesmo nome (que so existe se alguem mexer no banco): para ela o provedor nao existe.
    sent = [];
    await saveKey(OWNER, OWNER_KEY, undefined, "groq", id);
    await app.query("UPDATE vault_keys SET name = $1 WHERE user_id = $2", [id, OWNER]);
    const stolen = await runTurn(OWNER, OWNER_PROJECT, "oi", { model: { provider: id, model: model.id, effort: "medium" } });
    expect(stolen.status).toBe("failed");
    expect(stolen.error).toMatch(/^model_retired: /);

    // Removida, a chave vai junto e o padrao que ficou diz que o modelo saiu.
    await custom.remove(OTHER, id);
    expect(await vault.list(OTHER)).toEqual([]);
    expect((await runTurn(OTHER, OTHER_PROJECT, "oi")).error).toMatch(/^model_retired: /);
    expect(sent).toEqual([]);
  });

  test("a API personalizada removida entre a decisao e a chamada falha sem mostrar o id dela", async () => {
    const selection = { provider: "custom-tadeu-0123456789ab", model: "m" };
    const call = (key?: string) => createPersonModels(sources()).resolve(selection, { userId: OTHER, get: async () => key } as unknown as RunKeys);

    await expect(call()).rejects.toThrow(/^model_key_missing: Falta a chave do provedor API personalizada\./);
    await expect(call(OTHER_KEY)).rejects.toThrow(/^model_retired: O modelo m \(API personalizada\)/);
  });

  test("a API personalizada que recusa a chave no meio da execucao falha com o nome que a pessoa deu", async () => {
    const id = "custom-tadeu-0123456789ab";
    const model = { id: "m", name: "M", reasoning: false, images: false, contextWindow: 128_000, maxTokens: 16_384 };
    await new SqliteCustomProviderStore(app.db).create(OTHER, { id, name: "Tadeu Models", baseUrl: "https://models.exemplo.com/v1", api: "openai-completions", authHeader: false, models: [model] }, 20);
    await saveKey(OTHER, OTHER_KEY, (userId) => readModelState(sources(), userId), id);
    script = ["refuse"];

    const run = await runTurn(OTHER, OTHER_PROJECT, "oi");

    expect(run.error).toMatch(/^model_key_refused: .*Tadeu Models/);
    expect((await vault.list(OTHER))[0]).toMatchObject({ name: id, status: "rejected" });
    expect(JSON.stringify([await store.log.read(run.id), run])).not.toContain(OTHER_KEY);
  });

  test("o pedido que nao cabe no contexto cadastrado falha com o motivo, em vez de acabar com a resposta vazia", async () => {
    const id = "custom-tadeu-0123456789ab";
    const model = { id: "m", name: "Muse", reasoning: true, images: false, contextWindow: 32_768, maxTokens: 8_192 };
    await new SqliteCustomProviderStore(app.db).create(OTHER, { id, name: "Tadeu Models", baseUrl: "https://models.exemplo.com/v1", api: "openai-completions", authHeader: false, models: [model] }, 20);
    await saveKey(OTHER, OTHER_KEY, (userId) => readModelState(sources(), userId), id);
    script = ["no-room"];

    const run = await runTurn(OTHER, OTHER_PROJECT, "oi");

    // O codigo que o worker escreve e o que o contrato conhece.
    expect(RUN_NO_ROOM_CODE).toBe(MODEL_NO_ROOM_CODE);
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(new RegExp(`^${MODEL_NO_ROOM_CODE}: O pedido ocupou 33\\.131 dos 32\\.768 tokens de contexto do modelo Muse.*Provedores`));
    expect((await store.jobs.forRun(run.id))?.attempts).toBe(1);
    expect(sent).toHaveLength(1);
  });
});

describe("o modelo do computador da pessoa (ADR 0107)", () => {
  const MACHINE = "00000000-0000-4000-8000-000000000001";
  const LOCAL = { provider: `machine-${MACHINE}`, model: "bonsai-2-4b", effort: "none" } as const;
  const turnOn = (seenAt = new Date()) =>
    reportMachine(new SqliteMachineStore(app.database), OTHER, MACHINE, {
      name: "mesa-linux", os: "linux", appVersion: "0.4.2", programs: [], handledRequestId: 0,
      models: [{ id: LOCAL.model, name: "Bonsai 2 4B", company: "PrismML", companyId: "prism-ml", bytes: 1_212_103_520, fit: "good", state: "ready", downloadedBytes: null, failure: null }],
    }, seenAt);

  /** O Candeia: pega cada pedido e responde com o que o provedor de mentira responderia, em pedacos. */
  function candeia(): () => Promise<void> {
    let open = true;
    const loop = (async () => {
      while (open) {
        for (const { id } of await store.machineGenerations.waiting(OTHER, MACHINE)) {
          const job = await store.machineGenerations.claim(OTHER, MACHINE, id);
          const text = await (await service("http://127.0.0.1/v1/chat/completions", { method: "POST", body: JSON.stringify(job?.request) })).text();
          const half = Math.floor(text.length / 2);
          await store.machineGenerations.append(OTHER, MACHINE, id, { seq: 0, status: 200, text: text.slice(0, half) });
          await store.machineGenerations.append(OTHER, MACHINE, id, { seq: 1, text: text.slice(half), done: true });
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    })();
    return async () => { open = false; await loop; };
  }

  test("o agente roda aqui e usa as ferramentas: o modelo do computador pede a tarefa e ela e gravada", async () => {
    await turnOn();
    script = [[{ tool: "create_task", args: { name: "Caminhada" } }], "Criei a caminhada."];
    const close = candeia();

    const run = await runTurn(OTHER, OTHER_PROJECT, "crie uma caminhada", { model: LOCAL });
    await close();

    expect(run.error).toBeFalsy();
    expect(run.result).toMatchObject({ text: "Criei a caminhada." });
    expect((await snapshotOfData()).tasks).toMatchObject([{ name: "Caminhada", user_id: OTHER }]);
    const [first] = sent.map((request) => JSON.parse(request.body));
    expect(first).toMatchObject({ model: LOCAL.model, stream: true, chat_template_kwargs: { enable_thinking: false } });
    expect(first.tools.map((tool: { function: { name: string } }) => tool.function.name)).toContain("create_task");
    expect(await rowsOfQueue()).toBe(0);
  });

  test("desligado falha na hora com o nome do computador, sem trocar de modelo", async () => {
    await turnOn(new Date(Date.now() - 10 * 60 * 1000));
    const run = await runTurn(OTHER, OTHER_PROJECT, "oi", { model: LOCAL });
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/^machine_offline: O computador mesa-linux está desligado/);
    expect((await store.jobs.forRun(run.id))?.attempts).toBe(1);
  });

  test("para outra pessoa o computador nao existe", async () => {
    await turnOn();
    const run = await runTurn(OWNER, OWNER_PROJECT, "oi", { model: LOCAL });
    expect(run.error).toMatch(/^model_retired: /);
    expect(await rowsOfQueue()).toBe(0);
  });

  const rowsOfQueue = async () => (temp.database.handle.prepare("SELECT count(*) AS n FROM machine_generations").get() as { n: number }).n;
});
