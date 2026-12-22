import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type JobContext, type JobHandler, providerSnapshot } from "@repo/agents";
import { AgentsStore, type UsageReservation } from "@repo/agents/store";
import { createFauxModel, openTempAgentsDatabase, type TempAgentsDatabase } from "@repo/agents/testing";
import type { TranscriptionResult } from "@repo/contracts";
import { Artifact, Task } from "@repo/domain";
import { SqliteArtifactRepository, SqliteTaskRepository, SqliteVaultKeyStore } from "@repo/domain/persistence";
import { createSqliteTestContext, pendingFoodData, type SqliteTestContext } from "@repo/domain/testing";
import { Logger } from "@repo/runtime";
import { generateVaultKeyPair } from "@repo/vault/keygen";
import { loadVaultPublicKey, sealSecret } from "@repo/vault/seal";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createAgentHandlers } from "..";

/**
 * O uso gratis (spec #436, ADR 0068) em **todo** ponto do worker que chama um modelo: um por tipo de execucao registrado. Quem
 * e gratis usa o modelo do app, e conta os passos; quem nao tem saldo nem chave nao o gasta por nenhum deles. Um tipo novo
 * quebra o teste ate entrar aqui.
 */
const USER = "u1";
const APP_KEY = "sk-or-chave-do-app-de-mentira-0123456789";
const MODEL = "~deepseek/deepseek-flash-latest";
const free = { credential: "free", provider: "openrouter", model: MODEL, limit: 1 } as const;
const OTHER = "x-ai/grok-4.7";
const admin = (model: string) => ({ credential: "admin", provider: "openrouter", model }) as const;

let app: SqliteTestContext;
let temp: TempAgentsDatabase;
let store: AgentsStore;
let dir: string;
let handlers: Readonly<Record<string, JobHandler>>;
/** As chamadas feitas com a chave do app: o agente, a roteadora e o caminho rapido do banco. */
let appCalls: string[];
/** O modelo roteirizado que a chave do app abre: o teste troca a resposta para olhar o que o banco diz no meio da chamada. */
let appModel: Awaited<ReturnType<typeof createFauxModel>>;
/** O que o auth responde a "esta pessoa e administradora?" (#492), e a quem perguntaram. */
let isAdmin: boolean;
let asked: string[];

beforeAll(async () => {
  app = await createSqliteTestContext();
}, 60_000);
afterAll(async () => {
  await app?.stop();
});

beforeEach(async () => {
  await app.reset();
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { retryDelayMs: () => 0 });
  await store.providerCatalog.publish([]);
  dir = await mkdtemp(join(tmpdir(), "worker-free-kinds-"));
  await mkdir(join(dir, "hermes/skills/cafe"), { recursive: true });
  await writeFile(join(dir, "hermes/skills/cafe/SKILL.md"), "---\nname: cafe\ndescription: Faz o cafe\n---\n# Cafe\n");
  vi.stubEnv("AGENT_FILES_DIR", dir);
  appCalls = [];
  isAdmin = false;
  asked = [];
  const faux = await createFauxModel();
  appModel = faux;
  faux.faux.setResponses(Array.from({ length: 5 }, () => faux.ai.fauxAssistantMessage("{}")));
  handlers = createAgentHandlers({
    store,
    appDatabase: app.database,
    logger: new Logger("test"),
    // Quem pede a edicao do arquivo do agente administra (#461): o gratis e o papel sao perguntas separadas.
    isAdmin: async (userId) => userId === USER,
    freeUsage: {
      apiKey: APP_KEY,
      settings: { model: MODEL, limit: 1 },
      isAdmin: async (userId) => {
        asked.push(userId);
        return isAdmin;
      },
      resolveModel: async (model, { apiKey }) => {
        appCalls.push(`agente ${model} ${apiKey}`);
        return faux;
      },
    },
    freeModel: async () => {
      appCalls.push("roteadora");
      return { ok: false, reason: "unavailable" } as never;
    },
    freeSchema: async () => {
      appCalls.push("banco");
      return { ok: false, reason: "unavailable" } as never;
    },
  });
});
afterEach(async () => {
  vi.unstubAllEnvs();
  temp.cleanup();
  await rm(dir, { recursive: true, force: true });
});

/** Uma execucao do tipo, como nasce; `usageRun` e a que leva o registro de uso (a transcricao paga a formatacao). */
interface Born {
  runId: string;
  usageRunId: string;
}

async function born(kind: string, payload: unknown, usage?: UsageReservation, extra: { agentId?: string } = {}): Promise<Born> {
  const { run } = await store.enqueueRun({ userId: USER, kind, payload, ...(usage ? { usage } : {}), ...extra });
  return { runId: run.id, usageRunId: run.id };
}

async function pendingFood(createdByRunId?: string) {
  const artifacts = new SqliteArtifactRepository(app.db);
  return artifacts.save(
    Artifact.create({ userId: USER, type: "food", name: "Almoço", data: pendingFoodData("arroz e feijao"), ...(createdByRunId ? { createdByRunId } : {}) }),
  );
}

const foodRun = (food: Artifact, usage?: UsageReservation) =>
  born("food-generation", { artifactId: food.id, expectedRevision: food.revision, name: food.name, description: "arroz e feijao" }, usage);

const RESULT: TranscriptionResult = {
  video: { title: "Video", channel: "Canal", durationSeconds: 60, description: "", chapters: [] },
  source: "whisper",
  segments: [{ startSeconds: 0, endSeconds: 4, speaker: "Falante 1", text: "Bom dia." }],
  hotMoments: [],
  comments: [],
};

async function transcriptionFormat(usage?: UsageReservation): Promise<Born> {
  const source = await born("transcription", { url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }, usage);
  const [job] = await store.jobs.claim(["transcription"], 1);
  await store.jobs.complete({ jobId: job?.id ?? "", fencingToken: job?.fencingToken ?? 0 }, { status: "succeeded", result: RESULT });
  const format = await born("transcription-format", { transcriptionRunId: source.runId, artifactId: "a1" });
  return { runId: format.runId, usageRunId: source.runId };
}

const scenarios: Record<string, (usage?: UsageReservation) => Promise<Born>> = {
  "general-agent": (usage) => born("general-agent", { prompt: "oi" }, usage),
  "chat-turn": (usage) => born("chat-turn", { text: "o que tenho hoje?", route: "steps" }, usage),
  voice: (usage) => born("voice", { transcript: "correr amanha" }, usage),
  "entity-edit": async (usage) => {
    const task = await new SqliteTaskRepository(app.db).save(Task.create({ userId: USER, name: "correr", startedAt: new Date("2026-12-22T10:00:00Z") }));
    return born("entity-edit", { text: "mude o nome", entityType: "task", entityId: task.id }, usage);
  },
  "agent-file-edit": (usage) => born("agent-file-edit", { path: "hermes/skills/cafe/SKILL.md", request: "mude" }, usage),
  // O alimento segue o pedido que o criou: o registro e o dele.
  "food-generation": async (usage) => {
    const origin = usage ? await born("chat-turn", { text: "almocei" }, usage) : undefined;
    const food = await foodRun(await pendingFood(origin?.runId));
    return { runId: food.runId, usageRunId: food.runId };
  },
  "transcription-format": transcriptionFormat,
  "scheduled-run": async (usage) => {
    const schedule = await store.schedules.create({
      userId: USER, agent: { name: "resumo", config: { instruction: "resuma o dia" } }, projectId: undefined, schedule: {}, nextRunAt: null,
    });
    const started = await store.schedules.startExecution(schedule.agentId, USER, usage ? { usage } : {});
    if (started.outcome !== "started") throw new Error("o disparo nao comecou");
    return { runId: started.run.id, usageRunId: started.run.id };
  },
  "toolkit-guide": (usage) => born("toolkit-guide", { toolkitSlug: "gmail" }, usage),
};

/** Roda o handler do tipo sobre a execucao; o que ele decide do erro nao importa aqui, so quem foi chamado. */
async function handle(kind: string, { runId }: Born): Promise<void> {
  const jobs = await store.jobs.claim([kind], 10);
  const job = jobs.find((item) => item.runId === runId);
  const run = await store.runs.get(runId);
  if (!job || !run) throw new Error(`o job de ${kind} nao saiu da fila`);
  const context: JobContext = { store, job, run, fence: { jobId: job.id, fencingToken: job.fencingToken }, signal: AbortSignal.timeout(20_000) };
  await handlers[kind]?.(context).catch(() => undefined);
}

/**
 * O cancelamento da transcricao depois da chamada ao modelo do app gasta a vaga (ADR 0068): o que o banco sabe e o passo
 * gravado no registro da transcricao, e ele tem de estar la **antes** de a chamada sair, senao o cancelamento no meio dela
 * pareceria anterior a ela.
 */
it("a formatacao grava o passo no registro da transcricao antes de cada chamada ao modelo do app", async () => {
  const created = await transcriptionFormat(free);
  const stepsSeenByTheModel: number[] = [];
  appModel.faux.setResponses(
    Array.from({ length: 2 }, () => async () => {
      stepsSeenByTheModel.push((await store.usage.get(created.usageRunId))?.steps ?? -1);
      return appModel.ai.fauxAssistantMessage("{}");
    }),
  );

  await handle("transcription-format", created);

  expect(stepsSeenByTheModel[0]).toBe(1);
  expect(await store.usage.get(created.usageRunId)).toMatchObject({ kind: "transcription", steps: 1 });
});

/** O guia de conexao nao conta nem usa o gratis: e do modelo da pessoa. */
const NEVER_FREE = new Set(["toolkit-guide"]);

it("todo tipo de execucao do worker esta no percurso", () => {
  expect(Object.keys(scenarios).sort()).toEqual(Object.keys(handlers).sort());
});

describe.each(Object.keys(scenarios))("%s", (kind) => {
  const scenario = scenarios[kind] as (usage?: UsageReservation) => Promise<Born>;

  it.skipIf(NEVER_FREE.has(kind))("o pedido gratis roda no modelo do app e conta os passos", async () => {
    const created = await scenario(free);

    await handle(kind, created);

    expect(appCalls).toContain(`agente ${MODEL} ${APP_KEY}`);
    // O alimento tem o registro dele, coberto; a formatacao usa o da transcricao.
    expect((await store.usage.get(created.usageRunId))?.steps).toBeGreaterThan(0);
    expect(await store.usage.freeUsed(USER)).toBeLessThanOrEqual(1);
  });

  it.each([
    ["com o registro de um pedido proprio", { credential: "own" } as const],
    ["sem registro", undefined],
  ])("sem saldo nem chave, nao gasta o modelo do app (%s)", async (_name, usage) => {
    await store.enqueueRun({ userId: USER, kind: "gasto", usage: free });

    await handle(kind, await scenario(usage));

    expect(appCalls).toEqual([]);
  });
});

/**
 * O portao "sem saldo e sem chave" (#491): so a chave de um provedor de modelo, aceita e em vigor, tira a pessoa do modelo do app.
 * A chave de um servico (Exa, GitHub) ou a de provedor recusada nao a tira, e o cofre nao-vazio nao basta.
 */
describe("o portao sem saldo e sem chave olha so chaves de provedor de modelo utilizaveis", () => {
  const publicKey = loadVaultPublicKey(generateVaultKeyPair(1).publicKey);

  async function saveKey(name: string, status: "accepted" | "rejected"): Promise<void> {
    const vault = new SqliteVaultKeyStore(app.database);
    const value = `chave-de-mentira-${name}-0123456789`;
    const now = new Date();
    await vault.saveCandidate({
      userId: USER, name, sealed: sealSecret(publicKey, { userId: USER, name }, value), lastFour: value.slice(-4), now,
      limit: { max: 50, windowMs: 3_600_000 },
    });
    const [due] = await vault.claimDue({ now, leaseUntil: new Date(now.getTime() + 60_000), limit: 1 });
    if (!due) throw new Error("a chave nao entrou na fila de conferencia");
    await vault.accept(due.id, now);
    if (status === "rejected") await vault.refuseCurrent(due.id, now);
  }

  const chat = () => born("chat-turn", { text: "o que tenho hoje?", route: "steps" }, { credential: "own" });

  beforeEach(async () => {
    await store.providerCatalog.publish(await providerSnapshot());
    await store.enqueueRun({ userId: USER, kind: "gasto", usage: free });
  });

  it.each([
    ["so com a chave do Exa", [["exa", "accepted"]]],
    ["so com a chave do GitHub", [["github", "accepted"]]],
    ["com a chave de um provedor de modelo recusada", [["groq", "rejected"]]],
    ["com a chave de servico e a de provedor recusada", [["exa", "accepted"], ["groq", "rejected"]]],
  ] as const)("nao gasta o modelo do app %s", async (_name, keys) => {
    for (const [name, status] of keys) await saveKey(name, status);

    await handle("chat-turn", await chat());

    expect(appCalls).toEqual([]);
  });

  it("com a chave aceita de um provedor de modelo, sem modelo escolhido, segue como antes", async () => {
    await saveKey("groq", "accepted");

    await handle("chat-turn", await chat());

    expect(appCalls).toContain("roteadora");
  });
});

/** O administrador (#492): a chave do app, sem vaga e sem teto, em todo tipo que chama um modelo; fora do `FREE_MODEL` o auth e perguntado de novo. */
describe.each(Object.keys(scenarios).filter((kind) => !NEVER_FREE.has(kind)))("o administrador em %s", (kind) => {
  const scenario = scenarios[kind] as (usage?: UsageReservation) => Promise<Born>;
  beforeEach(() => {
    isAdmin = true;
  });

  it("o modelo gratis roda no modelo do app sem vaga, sem contar passo e sem perguntar ao auth", async () => {
    await store.enqueueRun({ userId: USER, kind: "gasto", usage: free });
    const created = await scenario(admin(MODEL));

    await handle(kind, created);

    expect(appCalls).toContain(`agente ${MODEL} ${APP_KEY}`);
    expect((await store.usage.get(created.usageRunId))?.credential).toBe("admin");
    expect((await store.usage.get(created.usageRunId))?.steps).toBe(0);
    expect(await store.usage.freeUsed(USER)).toBe(1);
    expect(asked).toEqual([]);
  });

  it("outro modelo do OpenRouter roda com a chave do app depois de o auth confirmar", async () => {
    await handle(kind, await scenario(admin(OTHER)));

    expect(appCalls).toContain(`agente ${OTHER} ${APP_KEY}`);
    expect(asked).toContain(USER);
  });

  it("outro modelo nao roda quando o auth diz que a pessoa deixou de ser administradora", async () => {
    isAdmin = false;

    await handle(kind, await scenario(admin(OTHER)));

    expect(appCalls).toEqual([]);
    expect(asked).toContain(USER);
  });
});

describe("o calculo do alimento", () => {
  it("nascido de um pedido do administrador segue o dele, sem gastar vaga", async () => {
    const origin = await born("chat-turn", { text: "almocei" }, admin(MODEL));
    const created = await foodRun(await pendingFood(origin.runId));

    await handle("food-generation", created);

    expect(appCalls).toContain(`agente ${MODEL} ${APP_KEY}`);
    expect(await store.usage.get(created.runId)).toMatchObject({ credential: "admin", counted: false });
    expect(await store.usage.freeUsed(USER)).toBe(0);
  });

  it("criado sem pedido pelo administrador sem chave usa o modelo do app, sem gastar vaga", async () => {
    isAdmin = true;
    const created = await foodRun(await pendingFood());

    await handle("food-generation", created);

    expect(appCalls).toContain(`agente ${MODEL} ${APP_KEY}`);
    expect(await store.usage.get(created.runId)).toMatchObject({ credential: "admin", counted: false });
    expect(await store.usage.freeUsed(USER)).toBe(0);
  });

  it("nascido de um pedido gratis segue o gratis sem gastar outra vaga, mesmo com o saldo no fim", async () => {
    const origin = await born("chat-turn", { text: "almocei" }, free);
    const created = await foodRun(await pendingFood(origin.runId));

    await handle("food-generation", created);

    expect(appCalls).toContain(`agente ${MODEL} ${APP_KEY}`);
    expect(await store.usage.get(created.runId)).toMatchObject({ credential: "free", counted: false });
    expect(await store.usage.freeUsed(USER)).toBe(1);
  });

  it("nascido de um pedido com a chave da pessoa nao cai no gratis", async () => {
    const origin = await born("chat-turn", { text: "almocei" }, { credential: "own", provider: "groq", model: "gpt-oss" });

    await handle("food-generation", await foodRun(await pendingFood(origin.runId)));

    expect(appCalls).toEqual([]);
  });

  it("criado sem pedido por quem nao tem chave usa o gratis enquanto houver saldo, sem gastar", async () => {
    const created = await foodRun(await pendingFood());

    await handle("food-generation", created);

    expect(appCalls).toContain(`agente ${MODEL} ${APP_KEY}`);
    expect(await store.usage.get(created.runId)).toMatchObject({ credential: "free", counted: false });
    expect(await store.usage.freeUsed(USER)).toBe(0);
  });
});
