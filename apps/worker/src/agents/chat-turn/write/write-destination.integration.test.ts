import { AgentWorker, type ResolvedModel } from "@repo/agents";
import { AgentsStore } from "@repo/agents/store";
import { createFauxModel, openTempAgentsDatabase, systemSeenBy, type TempAgentsDatabase } from "@repo/agents/testing";
import { AgentWorkspace, Artifact } from "@repo/domain";
import {
  SqliteArtifactRepository,
  SqliteEntityBatchWriter,
  SqliteProjectQuery,
  SqliteRecurrenceRepository,
  SqliteTaskCardQuery,
  SqliteTaskRepository,
  SqliteTranscriptionRequestPlanner,
  SqliteWorkoutCatalog,
} from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { createChatTurnHandler } from "../chat-turn";
import { writeDestination } from "../destinations/write";

/**
 * O destino `write` rodado pelo laco de verdade do worker, sobre `agents.db` e `app.db` de verdade e o modelo roteirizado do
 * pi. Os cenarios sao os de `request-entity-worker.test.ts` do pipeline antigo (o agente `entity`): em vez do JSON que o
 * agente devolvia, o modelo chama `apply_changes` com o mesmo conteudo e o teste le o `app.db`. A montagem do workspace e a
 * de `agents/index.ts` (com series, treinos e transcricao): sem elas, serie e video do YouTube falhariam com "not available".
 */
let app: SqliteTestContext;
let workspace: AgentWorkspace;
let temp: TempAgentsDatabase;
let store: AgentsStore;
let faux: Awaited<ReturnType<typeof createFauxModel>>;
const workers: AgentWorker[] = [];

const USER = "user-a";
const PROJECT = "PA00000000000000000000001";

beforeAll(async () => {
  app = await createSqliteTestContext();
  const artifacts = new SqliteArtifactRepository(app.db);
  const taskCards = new SqliteTaskCardQuery(app.db);
  const recurrences = new SqliteRecurrenceRepository(app.db);
  workspace = new AgentWorkspace({
    tasks: new SqliteTaskRepository(app.db),
    artifacts,
    taskCards,
    projects: new SqliteProjectQuery(app.db),
    recurrences,
    workouts: new SqliteWorkoutCatalog(app.db),
    transcriptions: new SqliteTranscriptionRequestPlanner({ db: app.db, taskCards, artifacts, recurrences }),
    batchWriter: new SqliteEntityBatchWriter(app.db),
  });
}, 60_000);
afterAll(async () => {
  await app?.stop();
});
beforeEach(async () => {
  await app.reset();
  app.database.handle.exec(`INSERT INTO projects (id, user_id, name, personal, glyph) VALUES ('${PROJECT}', '${USER}', 'diario', 1, 'wave');`);
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database, { cancelPollMs: 20 });
  faux = await createFauxModel();
});
afterEach(async () => {
  for (const worker of workers.splice(0)) await worker.shutdown();
  temp.cleanup();
});

async function startWorker() {
  const resolveModel = async (): Promise<ResolvedModel> => ({ model: faux.model, streamFn: faux.streamFn });
  const handler = createChatTurnHandler({
    workspace,
    appDatabase: app.database,
    agent: { provider: "faux", model: "faux", resolveModel },
    destinations: [writeDestination],
    resolveDestination: () => "write",
  });
  const worker = new AgentWorker({ store, handlers: { "chat-turn": handler }, heartbeatMs: 0 });
  workers.push(worker);
  await worker.tick();
  return worker;
}

async function runTurn(text: string) {
  const { run } = await store.enqueueRun({ userId: USER, kind: "chat-turn", payload: { text, route: "steps" } });
  const worker = await startWorker();
  await worker.idle();
  const done = await store.runs.get(run.id);
  if (!done) throw new Error("run sumiu");
  return done;
}

/** O modelo chama `apply_changes` e, com o resultado, responde com o texto dado. */
function applies(args: Record<string, unknown>, answer: string, id = "call-1") {
  return [
    faux.ai.fauxAssistantMessage([faux.ai.fauxToolCall("apply_changes", args as never, { id })], { stopReason: "toolUse" }),
    faux.ai.fauxAssistantMessage(answer),
  ];
}

const human = (columns: string) => app.query<Record<string, unknown>>(`SELECT ${columns} FROM tasks WHERE actor = 'human' ORDER BY name`);
const updates = async (runId: string, type: string) => (await store.log.read(runId)).filter((entry) => entry.type === type).map((entry) => entry.payload);

describe("tarefas novas (exemplos-guia)", () => {
  test("refeicao com alimento: a tarefa e o alimento nascem ligados, marcados com a execucao e a chave de idempotencia", async () => {
    faux.faux.setResponses(
      applies(
        { tasks: [{ name: "Almoço", kind: "meal", startedAt: "2026-12-12T12:00:00-03:00", foods: "300g de arroz, 200g de feijão", foodName: "Arroz e feijão" }] },
        "Registrei o almoço: arroz e feijão.",
      ),
    );

    const run = await runTurn("almocei 300g de arroz e 200g de feijão");

    expect(run.status).toBe("succeeded");
    expect(run.result).toMatchObject({ text: "Registrei o almoço: arroz e feijão." });
    const meals = await human("name, kind, status, created_by_run_id, idempotency_key");
    expect(meals.rows).toHaveLength(1);
    expect(meals.rows[0]).toMatchObject({ name: "Arroz e feijão", kind: "meal", status: null, created_by_run_id: run.id });
    expect(meals.rows[0]?.idempotency_key).toEqual(expect.any(String));
    const food = await app.query<{ name: string; created_by_run_id: string | null }>("SELECT name, created_by_run_id FROM artifacts WHERE type = 'food'");
    expect(food.rows).toMatchObject([{ name: "Arroz e feijão", created_by_run_id: run.id }]);
    const touched = await updates(run.id, "entity.touched");
    expect(touched.map((entry) => (entry as { kind: string }).kind).sort()).toEqual(["artifact", "task"]);
  });
});

const steps = async (runId: string) =>
  (await store.log.read(runId)).filter((entry) => entry.type === "step.started" || entry.type === "step.finished").map((entry) => [entry.type, entry.payload]);

describe("o que o modelo recebe e o que o passo mostra", () => {
  test("so apply_changes e as duas leituras, o prompt traz o pedido, os projetos e os candidatos (com o id da serie), e o passo abre e fecha", async () => {
    app.database.handle.exec(`
      INSERT INTO tasks (id, project_id, user_id, actor, kind, status, name, started_at) VALUES
        ('AT00000000000000000000001', '${PROJECT}', '${USER}', 'human', 'common', 'todo', 'Pagar o aluguel', NULL);
    `);
    faux.faux.setResponses([
      (context) => {
        seen = { system: systemSeenBy(context), prompt: JSON.stringify(context.messages.filter((message) => message.role === "user")) };
        return faux.ai.fauxAssistantMessage([faux.ai.fauxToolCall("apply_changes", { series: [{ name: "Corrida", frequency: "weekly", weekdays: ["mon"], timeOfDay: "07:00" }] } as never, { id: "c1" })], { stopReason: "toolUse" });
      },
      faux.ai.fauxAssistantMessage("Criei a corrida de toda segunda."),
    ]);
    let seen: { system: { text: string; tools: string[] }; prompt: string } | undefined;

    const run = await runTurn("toda segunda corrida as 7");

    expect(run.status).toBe("succeeded");
    expect(seen?.system.tools).toEqual(["apply_changes", "list_artifacts", "list_tasks"]);
    expect(seen?.system.text).toContain("apply_changes");
    expect(seen?.prompt).toContain("toda segunda corrida as 7");
    expect(seen?.prompt).toContain("Pagar o aluguel");
    expect(seen?.prompt).toContain("AT00000000000000000000001");
    expect(seen?.prompt).toContain('Projetos da pessoa (JSON): [\\"diario\\"]');
    expect(await steps(run.id)).toEqual([
      ["step.started", { id: "entity", agent: "entity", label: "Criando e atualizando registros", status: "running" }],
      ["step.finished", { id: "entity", agent: "entity", label: "Criando e atualizando registros", status: "completed" }],
    ]);
  });

  test("as series que ja existem entram no prompt com o id e a cadencia no vocabulario da ferramenta", async () => {
    // Primeiro turno cria a serie; o segundo a ve nos candidatos e a altera com o id que leu.
    faux.faux.setResponses(applies({ series: [{ name: "Academia", frequency: "weekly", weekdays: ["mon", "wed"], timeOfDay: "18:30", durationMinutes: 60 }] }, "Criei a academia."));
    await runTurn("academia segunda e quarta as 18h30");
    const created = await app.query<{ id: string }>("SELECT id FROM recurrences");
    const seriesId = created.rows[0]?.id.trim() ?? "";
    let prompt = "";
    faux.faux.setResponses([
      (context) => {
        prompt = JSON.stringify(context.messages.filter((message) => message.role === "user"));
        return faux.ai.fauxAssistantMessage([faux.ai.fauxToolCall("apply_changes", { seriesEdits: [{ id: seriesId, timeOfDay: "19:00" }] } as never, { id: "c2" })], { stopReason: "toolUse" });
      },
      faux.ai.fauxAssistantMessage("A academia passa para as 19h."),
    ]);

    const run = await runTurn("agora a academia e as 19h");

    expect(run.status).toBe("succeeded");
    expect(prompt).toContain(seriesId);
    expect(prompt).toContain('weekdays\\":[\\"mon\\",\\"wed\\"]');
    expect(prompt).toContain('timeOfDay\\":\\"18:30');
    const rule = await app.query<{ time_of_day: string }>("SELECT time_of_day FROM recurrences WHERE id = ?", [seriesId]);
    expect(rule.rows[0]?.time_of_day.slice(0, 5)).toBe("19:00");
    expect((await app.query("SELECT 1 FROM recurrences")).rowCount).toBe(1);
  });
});
