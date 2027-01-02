import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { providerSnapshot, resolveProviderModel } from "@repo/agents";
import { type AgentRun, AgentsStore } from "@repo/agents/store";
import { openTempAgentsDatabase, type TempAgentsDatabase } from "@repo/agents/testing";
import type { ConnectionsGateway } from "@repo/connections";
import type { TranscriptionResult } from "@repo/contracts";
import { Artifact, Task } from "@repo/domain";
import {
  SqliteArtifactRepository,
  SqliteEntityBatchWriter,
  SqliteModelPreferenceStore,
  SqliteVaultKeyStore,
} from "@repo/domain/persistence";
import { createSqliteTestContext, pendingFoodData, type SqliteTestContext } from "@repo/domain/testing";
import { zonedTimeAt } from "@repo/timeline";
import { generateVaultKeyPair } from "@repo/vault/keygen";
import { loadVaultKeyring } from "@repo/vault/open";
import { loadVaultPublicKey, sealSecret } from "@repo/vault/seal";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { createAgentsContext } from "..";
import { composeVideoArticle } from "../format-transcription/video-article";
import { fakeContentModel } from "../injection-guard/testing";
import { createPersonModels, modelStateSources } from "./person-models";

/**
 * Tudo o que chama um modelo em nome de alguem usa o padrao da pessoa (spec #434, ticket #480), pelo contexto `agents` de
 * producao: o catalogo publicado, a chave cifrada no vault, o padrao em `app.db`, o handler de cada fluxo e o pi com um
 * **provedor de mentira** no lugar da rede. As variaveis antigas estao no ambiente e nada delas sai.
 */

const USER = "bia";
const PROJECT = "PA00000000000000000000001";
const KEY = "gsk-bia-de-mentira-9876543210";
const AMBIENT = "sentinela-do-ambiente";
const AMBIENT_VARIABLES = ["AGENT_LLM_PROVIDER", "AGENT_LLM_MODEL", "GROQ_API_KEY", "OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "COMPOSIO_API_KEY"];
const SKILL = "hermes/skills/cafe/SKILL.md";
const VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

const pair = generateVaultKeyPair(1);
const publicKey = loadVaultPublicKey(pair.publicKey);
const keyring = loadVaultKeyring(pair.privateKey);
const logger = { warn: () => undefined, error: () => undefined };

/** O que o provedor de mentira responde quando o modelo recebe esta ferramenta (resposta estruturada) ou nenhuma (texto). */
const MACRO = { carbohydratesGrams: 28, proteinsGrams: 2.5, totalFatGrams: 0.3, fiberGrams: 0.4 };
const STRUCTURED: Record<string, () => unknown> = {
  task_command: () => ({
    type: "common", routineName: "Estudar", foodInputText: "", sleepHours: null, sleepScore: null, workoutKind: "free",
    workoutDurationMinutes: null, workoutCalories: null, workoutDistanceKm: null, startTimeOfDay: "", startOffsetMinutes: null,
    durationMinutes: null, endTimeOfDay: "", placeName: "",
  }),
  artifact_edit: () => ({ edits: [{ id: editedId, name: "Nome novo", content: null, tags: null }] }),
  food_items: () => ({
    items: [{ food: "Arroz", portion: "4 colheres", approximateWeightGrams: 100, caloriesKcal: 130, macronutrients: MACRO }],
    recipe: { source: "model", servings: 1, prepTimeMinutes: 20, ingredients: [{ name: "Arroz", quantity: "100 g" }], steps: ["Cozinhe."] },
  }),
  transcription_format: () => ({
    speakers: [{ label: "Falante 1", name: "Ana" }],
    topics: [{ title: "Abertura", summary: "Apresentação.", startSegment: 0, minute: 0 }],
    hotMoments: [],
  }),
  deliver_toolkit_guide: () => ({
    overview: "Guia do Gmail.",
    capabilities: [{ group: "Leitura", access: "read", items: ["Buscar e-mails"] }],
    examples: [{ command: null, prompt: "Resuma." }],
    caveats: [],
  }),
};

const PRIVATE_CHOICE = { provider: "openrouter", model: "z-ai/glm-5.3", effort: "medium", noDataCollection: true } as const;

let app: SqliteTestContext;
let temp: TempAgentsDatabase;
let store: AgentsStore;
let vault: SqliteVaultKeyStore;
let chosenModel: string;
let filesDir: string;
let editedId = "";
let sent: { authorization: string; body: string; model: string }[];
const contexts: ReturnType<typeof createAgentsContext>[] = [];

const service: typeof globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const body = await request.text();
  const parsed = JSON.parse(body) as { model: string; tools?: { function: { name: string } }[] };
  sent.push({ authorization: request.headers.get("authorization") ?? "", body, model: parsed.model });
  const tool = parsed.tools?.map((item) => item.function.name).find((name) => name in STRUCTURED);
  const chunk = (delta: unknown, finish: string | null) =>
    `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 0, model: parsed.model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
  const reply = tool
    ? chunk({ role: "assistant", tool_calls: [{ index: 0, id: `call-${sent.length}`, type: "function", function: { name: tool, arguments: JSON.stringify(STRUCTURED[tool]?.()) } }] }, null) + chunk({}, "tool_calls")
    : chunk({ role: "assistant", content: "pronto" }, null) + chunk({}, "stop");
  return new Response(`${reply}data: [DONE]\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });
};

const gateway: ConnectionsGateway = {
  searchToolkits: async () => [],
  toolkitsBySlug: async () => [],
  getToolkit: async () => ({
    slug: "gmail", name: "Gmail", logo: "https://logo/gmail.svg", description: "E-mails.", categories: [], authSchemes: ["OAUTH2"], toolsCount: 0,
    docs: { composioMcpUrl: "https://docs.composio.dev/docs/mcp", composioToolkitUrl: "https://docs.composio.dev/toolkits/gmail", serviceAppUrl: "https://mail.google.com/" },
    managedLogin: true, keyForm: null,
  }),
  listTools: async () => [],
  listAccounts: async () => [],
  startConnection: async () => ({ kind: "login", redirectUrl: "https://connect.composio.dev/link" }),
  connectWithKey: async () => undefined,
  deleteAccount: async () => undefined,
};

async function saveVaultKey(name: string, value: string): Promise<void> {
  const limit = { max: 50, windowMs: 3_600_000 };
  await vault.saveCandidate({ userId: USER, name, sealed: sealSecret(publicKey, { userId: USER, name }, value), lastFour: value.slice(-4), now: new Date(), limit });
  const [due] = await vault.claimDue({ now: new Date(), leaseUntil: new Date(Date.now() + 60_000), limit: 1 });
  if (!due) throw new Error("a chave nao entrou na fila de conferencia");
  await vault.accept(due.id, new Date());
}

async function saveKey(): Promise<void> {
  await saveVaultKey("groq", KEY);
}

/** O guia de conexao le as ferramentas com a chave do Composio da pessoa (spec #435, #476). */
const COMPOSIO_KEY = "ck_bia_de_mentira_0123456789";

async function startContext(): Promise<void> {
  const context = createAgentsContext({
    store,
    appDatabase: app.database,
    logger,
    pollMs: 10,
    vaultKeyring: keyring,
    // Quem pede a edicao do arquivo do agente administra (#461).
    isAdmin: async (userId) => userId === USER,
    connections: () => gateway,
    // A conferencia do conteudo de terceiros (transcricao, guia, entidade) e do app, nao da pessoa: um modelo de mentira, sem rede.
    freeModel: fakeContentModel(),
    scheduled: { sweepMs: 60_000 },
    models: createPersonModels(modelStateSources(store, app.database), {
      resolveProvider: (selection, options) => resolveProviderModel(selection, { ...options, fetch: service }),
    }),
  });
  contexts.push(context);
  for (const feature of context.features) await feature.start();
}

async function finished(find: () => Promise<AgentRun | undefined>): Promise<AgentRun> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const run = await find();
    if (run && ["succeeded", "failed", "cancelled"].includes(run.status)) return run;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("a execucao nao terminou");
}
const byId = (runId: string) => () => store.runs.get(runId);

const artifacts = () => new SqliteArtifactRepository(app.database);
const note = () => artifacts().save(Artifact.create({ userId: USER, type: "text", name: "Nota", data: { body: "texto" } }));
const modelOf = async (artifactId: string) => (await artifacts().findById(artifactId))?.model;
const tasks = async () => (await app.query<Record<string, unknown>>("SELECT * FROM tasks ORDER BY id")).rows;

async function transcription(): Promise<{ transcriptionRunId: string; artifactId: string }> {
  const result: TranscriptionResult = {
    video: { title: "Entrevista", channel: "Canal", durationSeconds: 60, description: "", chapters: [] },
    source: "whisper",
    segments: [{ startSeconds: 0, endSeconds: 4, speaker: "Falante 1", text: "Bem-vindos." }],
    hotMoments: [],
    comments: [],
  };
  const provisional = composeVideoArticle({ url: VIDEO, videoId: "dQw4w9WgXcQ" }, "Transcrição na fila");
  const artifact = Artifact.create({ userId: USER, name: provisional.name, type: provisional.type, data: { body: provisional.body } });
  const reading = Task.create({
    userId: USER, name: "Leitura diária", status: "todo", startedAt: zonedTimeAt("2026-08-17", "18:00"),
    artifactLinks: [{ artifactId: artifact.id, relation: "creates", fromRecurrence: false }],
  });
  await new SqliteEntityBatchWriter(app.database).commit({ userId: USER, origin: "person", artifacts: [{ op: "create", entity: artifact }], tasks: [{ op: "create", entity: reading }] });
  const { run } = await store.recordRun({ userId: USER, kind: "transcription", status: "succeeded", payload: { url: VIDEO }, result });
  return { transcriptionRunId: run.id, artifactId: artifact.id };
}

const enqueue = async (kind: string, payload: unknown) => (await store.enqueueRun({ userId: USER, projectId: PROJECT, kind, payload })).run;

/** Um caminho: como o pedido nasce e o que fica assinado com o modelo que respondeu. */
interface Path {
  name: string;
  start(): Promise<{ run: () => Promise<AgentRun | undefined>; signed?: (run: AgentRun) => Promise<unknown> }>;
}

const PATHS: Path[] = [
  {
    name: "execucao avulsa",
    async start() {
      const run = await enqueue("general-agent", { prompt: "diga oi" });
      return { run: byId(run.id) };
    },
  },
  {
    name: "tarefa agendada",
    async start() {
      const task = await store.schedules.create({ userId: USER, agent: { name: "resumo", config: { instruction: "Diga oi." } }, projectId: undefined, schedule: {}, nextRunAt: new Date("2099-01-01T00:00:00Z") });
      const started = await store.schedules.startExecution(task.agentId, USER);
      if (started.outcome !== "started") throw new Error("nao comecou");
      return { run: byId(started.run.id) };
    },
  },
  {
    name: "frase de voz",
    async start() {
      const run = await enqueue("voice", { transcript: "comecei a estudar" });
      return { run: byId(run.id) };
    },
  },
  {
    name: "edicao de item",
    async start() {
      const artifact = await note();
      editedId = artifact.id;
      const run = await enqueue("entity-edit", { text: "troque o nome", entityType: "artifact", entityId: artifact.id });
      return { run: byId(run.id) };
    },
  },
  {
    name: "edicao de arquivo do agente",
    async start() {
      const run = await enqueue("agent-file-edit", { path: SKILL, request: "sirva com leite" });
      return { run: byId(run.id) };
    },
  },
  {
    name: "calculo de alimento",
    async start() {
      const food = await artifacts().save(Artifact.create({ userId: USER, type: "food", name: "Almoço", data: pendingFoodData("arroz") }));
      return {
        run: async () => (await store.runs.list(USER)).find((run) => run.kind === "food-generation"),
        signed: () => modelOf(food.id),
      };
    },
  },
  {
    name: "formatacao de transcricao",
    async start() {
      const request = await transcription();
      const run = await enqueue("transcription-format", request);
      return { run: byId(run.id), signed: (done) => modelOf((done.result as { artifactId: string }).artifactId) };
    },
  },
  {
    name: "guia de conexao",
    async start() {
      await saveVaultKey("composio", COMPOSIO_KEY);
      const { run } = await store.enqueueToolkitGuide({ userId: USER, toolkitSlug: "gmail", mode: "first-visit" });
      if (!run) throw new Error("o guia nao foi enfileirado");
      return { run: byId(run.id) };
    },
  },
];

beforeAll(async () => {
  app = await createSqliteTestContext();
  vault = new SqliteVaultKeyStore(app.database);
}, 60_000);
afterAll(async () => {
  await app?.stop();
});

beforeEach(async () => {
  await app.reset();
  app.database.handle.exec(`INSERT INTO projects (id, user_id, name, personal, glyph) VALUES ('${PROJECT}', '${USER}', 'diario', 1, 'wave');`);
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { cancelPollMs: 20 });
  await store.providerCatalog.publish(await providerSnapshot());
  const groq = (await store.providerCatalog.read())?.find((provider) => provider.id === "groq");
  // Um modelo que nao e o de fabrica do provedor: prova que vale a escolha da pessoa.
  chosenModel = groq?.models.find((model) => model.id !== groq.defaultModel)?.id ?? "";
  await new SqliteModelPreferenceStore(app.database).setIfAbsent(USER, { provider: "groq", model: chosenModel, effort: "medium" });
  filesDir = await mkdtemp(join(tmpdir(), "person-run-"));
  await mkdir(join(filesDir, SKILL, ".."), { recursive: true });
  await writeFile(join(filesDir, SKILL), "---\nname: cafe\ndescription: Faz o cafe\n---\n# Cafe\n");
  sent = [];
  for (const name of AMBIENT_VARIABLES) vi.stubEnv(name, AMBIENT);
  vi.stubEnv("AGENT_FILES_DIR", filesDir);
});

afterEach(async () => {
  for (const context of contexts.splice(0)) {
    for (const feature of [...context.features].reverse()) await feature.stop();
  }
  vi.unstubAllEnvs();
  temp.cleanup();
  await rm(filesDir, { recursive: true, force: true });
});

describe.each(PATHS)("$name", (path) => {
  test("usa o padrao da pessoa, com a chave dela, e nada do ambiente", async () => {
    await saveKey();
    await startContext();
    const started = await path.start();

    const run = await finished(started.run);

    expect(run.error).toBeFalsy();
    expect(run.status).toBe("succeeded");
    expect(sent.length).toBeGreaterThan(0);
    expect(new Set(sent.map((request) => request.authorization))).toEqual(new Set([`Bearer ${KEY}`]));
    expect(new Set(sent.map((request) => request.model))).toEqual(new Set([chosenModel]));
    expect(JSON.stringify(sent)).not.toContain(AMBIENT);
    if (started.signed) expect(await started.signed(run)).toEqual({ provider: "groq", model: chosenModel });
  });

  test("com 'Não coletar meus dados' no padrao, toda chamada leva a exigencia ao OpenRouter", async () => {
    await new SqliteModelPreferenceStore(app.database).set(USER, PRIVATE_CHOICE);
    await saveVaultKey("openrouter", KEY);
    await startContext();

    const run = await finished((await path.start()).run);

    expect(run.error).toBeFalsy();
    expect(sent.length).toBeGreaterThan(0);
    for (const request of sent) expect(JSON.parse(request.body)).toMatchObject({ model: PRIVATE_CHOICE.model, provider: { data_collection: "deny" } });
  });

  test("sem a chave, falha com o erro proprio, sem chamar modelo e sem nova tentativa", async () => {
    await startContext();
    const started = await path.start();

    const run = await finished(started.run);

    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/^model_key_missing: .*Groq/);
    expect((await store.jobs.forRun(run.id))?.attempts).toBe(1);
    expect(sent).toEqual([]);
  });
});

test("a tarefa agendada sem chave registra o motivo e nao insiste", async () => {
  await startContext();
  const started = await PATHS[1]?.start();
  const run = await finished(started?.run as () => Promise<AgentRun | undefined>);

  expect(run.error).toMatch(/^model_key_missing: /);
  expect(run.meta.noRetry).toBe(true);
  expect(await tasks()).toEqual([]);
});

test("a escolha que o pedido de edicao traz vale mais que o padrao", async () => {
  await saveKey();
  await startContext();
  const groq = (await store.providerCatalog.read())?.find((provider) => provider.id === "groq");
  const other = groq?.defaultModel as string;
  const artifact = await note();
  editedId = artifact.id;
  const run = await enqueue("entity-edit", { text: "troque o nome", entityType: "artifact", entityId: artifact.id, model: { provider: "groq", model: other, effort: "medium" } });

  expect((await finished(byId(run.id))).status).toBe("succeeded");
  expect(new Set(sent.map((request) => request.model))).toEqual(new Set([other]));
  expect((await artifacts().findById(artifact.id))?.name).toBe("Nome novo");
});

test("a exigencia de nao coletar dados que o pedido de edicao traz vai na chamada", async () => {
  await saveVaultKey("openrouter", KEY);
  await startContext();
  const artifact = await note();
  editedId = artifact.id;
  const run = await enqueue("entity-edit", { text: "troque o nome", entityType: "artifact", entityId: artifact.id, model: PRIVATE_CHOICE });

  expect((await finished(byId(run.id))).status).toBe("succeeded");
  expect(sent.length).toBeGreaterThan(0);
  for (const request of sent) expect(JSON.parse(request.body)).toMatchObject({ provider: { data_collection: "deny" } });
});
