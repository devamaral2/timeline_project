import { type JobContext, type JobHandler, RunCancelledError } from "@repo/agents";
import { AgentsStore } from "@repo/agents/store";
import { createFauxModel, openTempAgentsDatabase, type TempAgentsDatabase } from "@repo/agents/testing";
import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { agentWriteKey } from "../domain-capability/domain-capability";
import { fixedPerson } from "../model-choice/testing";
import { createVoiceHandler, VOICE_KIND } from "./voice";

/**
 * O fluxo de voz no worker sobre `app.db` e `agents.db` de verdade e o modelo roteirizado do pi: a fala vira o comando, o
 * comando vira a atualizacao `voice.parsed` e a tarefa de pessoa nasce ligada a execucao que a criou.
 */
let app: SqliteTestContext;
let temp: TempAgentsDatabase;
let store: AgentsStore;
let faux: Awaited<ReturnType<typeof createFauxModel>>;

const ACCEPTED = new Date("2026-10-25T15:00:00Z");
const USER = "u1";

beforeAll(async () => {
  app = await createSqliteTestContext();
}, 60_000);
afterAll(async () => {
  await app?.stop();
});
beforeEach(async () => {
  await app.reset();
  temp = openTempAgentsDatabase();
  store = new AgentsStore(temp.database);
  faux = await createFauxModel();
});
afterEach(() => temp.cleanup());

/** Os 14 campos que o modelo preenche (`rawSpokenCommandSchema`): o que o teste nao diz fica vazio. */
function said(fields: Record<string, unknown> = {}) {
  return JSON.stringify({
    type: "common", routineName: "Estudar", foodInputText: "", sleepHours: null, sleepScore: null, workoutKind: "free",
    workoutDurationMinutes: null, workoutCalories: null, workoutDistanceKm: null, startTimeOfDay: "", startOffsetMinutes: null,
    durationMinutes: null, endTimeOfDay: "", placeName: "", ...fields,
  });
}
const reply = (fields?: Record<string, unknown>) => faux.ai.fauxAssistantMessage(said(fields));

/** A execucao aceita as 15:00Z (o relogio do store so serve para o instante de `createdAt`). */
async function accept(transcript = "comecei a estudar", extra: { projectId?: string } = {}) {
  const acceptor = new AgentsStore(temp.database, { now: () => ACCEPTED });
  const { run } = await acceptor.enqueueRun({ userId: USER, kind: VOICE_KIND, payload: { transcript }, ...extra });
  const [job] = await store.jobs.claim([VOICE_KIND], 1);
  if (!job) throw new Error("no job claimed");
  return { run, job, fence: { jobId: job.id, fencingToken: job.fencingToken } };
}

const agent = () => ({ provider: "teste", model: "faux", resolveModel: async () => faux });

function context(accepted: Awaited<ReturnType<typeof accept>>, signal = new AbortController().signal): JobContext {
  return { store, job: accepted.job, run: accepted.run, fence: accepted.fence, signal };
}

const handler = (extra: Partial<Parameters<typeof createVoiceHandler>[0]> = {}): JobHandler =>
  createVoiceHandler({ appDatabase: app.database, ...fixedPerson(agent()), ...extra });

const tasks = async () => (await app.query<Record<string, unknown>>("SELECT * FROM tasks ORDER BY id")).rows;
const artifacts = async () =>
  (await app.query<Record<string, unknown>>("SELECT * FROM artifacts WHERE user_id IS NOT NULL ORDER BY id")).rows;
const updatesOf = async (runId: string, type: string) => (await store.log.read(runId)).filter((entry) => entry.type === type);

describe("a fala vira uma tarefa de pessoa", () => {
  test("a frase vira a descricao, a tarefa nasce ligada a execucao e a atualizacao voice.parsed fica no log", async () => {
    faux.faux.setResponses([reply({ routineName: "Estudar" })]);
    const accepted = await accept();

    const result = await handler()(context(accepted));

    const [task] = await tasks();
    expect(task).toMatchObject({
      user_id: USER,
      name: "Estudar",
      kind: "common",
      description: "comecei a estudar",
      created_by_run_id: accepted.run.id,
      idempotency_key: agentWriteKey(accepted.run.id, "voice", 0),
    });
    expect(new Date(task?.started_at as string).toISOString()).toBe(ACCEPTED.toISOString());
    expect(result).toEqual({ taskId: task?.id });

    const [parsed] = await updatesOf(accepted.run.id, "voice.parsed");
    expect(parseAgentRunUpdateData("voice.parsed", parsed?.payload)?.success).toBe(true);
    expect(parsed?.payload).toMatchObject({
      model: faux.model.id,
      command: { action: "create_task", input: { name: "Estudar", kind: "common" }, schedule: { startedAt: ACCEPTED.toISOString() } },
    });
    expect((await updatesOf(accepted.run.id, "usage")).length).toBe(1);
  });

  test("a tarefa fica achavel pela execucao: created_by_run_id e a entidade tocada no log", async () => {
    faux.faux.setResponses([reply()]);
    const accepted = await accept();

    await handler()(context(accepted));

    const [task] = await tasks();
    const [touched] = await updatesOf(accepted.run.id, "entity.touched");
    expect(touched?.payload).toEqual({ kind: "task", id: task?.id, operation: "create", linkedTo: [] });
  });

  test("a janela dita e resolvida a partir do instante em que a execucao foi aceita, nao de quando o worker a pega", async () => {
    faux.faux.setResponses([reply({ startOffsetMinutes: -20, durationMinutes: 60 })]);
    const accepted = await accept();
    await new Promise((resolve) => setTimeout(resolve, 25));

    await handler()(context(accepted));

    const [task] = await tasks();
    expect(new Date(task?.started_at as string).toISOString()).toBe("2026-10-25T14:40:00.000Z");
    expect(new Date(task?.estimated_finish_at as string).toISOString()).toBe("2026-10-25T15:40:00.000Z");
  });

  test("o lugar citado vira o endereco do mapa; sem lugar citado, o mapa nao e consultado", async () => {
    const asked: string[] = [];
    const places = { resolve: async (text: string) => {
      asked.push(text);
      return `${text}, Rua Um 10, Belo Horizonte`;
    } };

    faux.faux.setResponses([reply({ placeName: "clinica saude emocional" }), reply()]);
    const located = await accept("tenho consulta na clinica saude emocional");
    await handler({ places })(context(located));
    const plain = await accept("comecei a estudar");
    await handler({ places })(context(plain));

    expect(asked).toEqual(["clinica saude emocional"]);
    const rows = await tasks();
    expect(rows.map((task) => task.location)).toEqual(["clinica saude emocional, Rua Um 10, Belo Horizonte", null]);
  });

  test("refeicao falada: a tarefa nasce com o alimento a espera dos nutrientes, os dois ligados a execucao", async () => {
    faux.faux.setResponses([reply({ type: "food", foodInputText: "arroz e feijao" })]);
    const accepted = await accept("almocei arroz e feijao");

    await handler()(context(accepted));

    const [task] = await tasks();
    const [food] = await artifacts();
    expect(task).toMatchObject({ kind: "meal", name: "Almoço", description: "almocei arroz e feijao", created_by_run_id: accepted.run.id });
    expect(food).toMatchObject({
      type: "food",
      name: "Almoço",
      created_by_run_id: accepted.run.id,
      idempotency_key: agentWriteKey(accepted.run.id, "voice", 1),
    });
    expect(JSON.parse(food?.data as string)).toMatchObject({ description: "arroz e feijao", generation: { status: "pending" } });
    const touched = (await updatesOf(accepted.run.id, "entity.touched")).map((entry) => entry.payload);
    expect(touched).toEqual([
      { kind: "task", id: task?.id, operation: "create", linkedTo: [{ kind: "artifact", id: food?.id }] },
      { kind: "artifact", id: food?.id, artifactType: "food", operation: "create", linkedTo: [{ kind: "task", id: task?.id }] },
    ]);
  });

  test("sono falado: a noite nasce com o que foi dito e o resto zerado", async () => {
    faux.faux.setResponses([reply({ type: "sleep", sleepHours: 7.5, sleepScore: 82 })]);
    const accepted = await accept("dormi sete e meia, nota 82");

    await handler()(context(accepted));

    const [task] = await tasks();
    const [night] = await artifacts();
    expect(task).toMatchObject({ kind: "sleep", name: "Sono", created_by_run_id: accepted.run.id });
    expect(night).toMatchObject({ type: "sleep", created_by_run_id: accepted.run.id });
    expect(JSON.parse(night?.data as string)).toMatchObject({ trackedSleepTime: 450, score: 82 });
  });

  test("treino falado: o exercicio sai do catalogo, as calorias somam e tudo fica ligado a execucao", async () => {
    faux.faux.setResponses([
      reply({ type: "training", workoutKind: "running", workoutDurationMinutes: 30, workoutCalories: 300, workoutDistanceKm: 5 }),
    ]);
    const accepted = await accept("corri 5 km em 30 minutos");

    await handler()(context(accepted));

    const [task] = await tasks();
    const [training] = await artifacts();
    expect(task).toMatchObject({
      kind: "training",
      name: "Treino",
      created_by_run_id: accepted.run.id,
      idempotency_key: agentWriteKey(accepted.run.id, "voice", 0),
    });
    expect(training).toMatchObject({
      type: "training",
      created_by_run_id: accepted.run.id,
      idempotency_key: agentWriteKey(accepted.run.id, "voice", 1),
    });
    const data = JSON.parse(training?.data as string);
    expect(data.caloriesBurned).toBe(300);
    expect(data.workouts).toMatchObject([{ workoutCode: "running", workoutName: expect.any(String), calories: 300, duration: 30, distance: 5, pace: 0 }]);
    const touched = (await updatesOf(accepted.run.id, "entity.touched")).map((entry) => entry.payload);
    expect(touched).toEqual([
      { kind: "task", id: task?.id, operation: "create", linkedTo: [{ kind: "artifact", id: training?.id }] },
      { kind: "artifact", id: training?.id, artifactType: "training", operation: "create", linkedTo: [{ kind: "task", id: task?.id }] },
    ]);
  });

  test("a execucao num projeto cria a tarefa dentro dele; projeto que nao existe falha sem nova tentativa", async () => {
    const { insertProject } = await import("@repo/domain/persistence");
    await app.db.transaction((tx) => insertProject(tx, { id: "p1", userId: USER, name: "Casa", personal: false }));
    faux.faux.setResponses([reply(), reply()]);

    const inside = await accept("comecei a estudar", { projectId: "p1" });
    await handler()(context(inside));
    expect((await tasks()).map((task) => task.project_id)).toEqual(["p1"]);

    const missing = await accept("comecei a estudar", { projectId: "nao-existe" });
    await expect(handler()(context(missing))).rejects.toMatchObject({ name: "RunFailedError", retryable: false });
    expect(await tasks()).toHaveLength(1);
  });
});

describe("repetir a execucao nao duplica", () => {
  test("a mesma execucao rodada de novo (o retry, o worker que retoma) nao chama o modelo, nao grava outra tarefa nem outra atualizacao", async () => {
    faux.faux.setResponses([reply({ type: "food", foodInputText: "arroz" })]);
    const accepted = await accept("almocei arroz");
    const first = await handler()(context(accepted));

    faux.faux.setResponses([]);
    const second = await handler()(context(accepted));

    expect(second).toEqual(first);
    expect(await tasks()).toHaveLength(1);
    expect(await artifacts()).toHaveLength(1);
    expect(await updatesOf(accepted.run.id, "voice.parsed")).toHaveLength(1);
    expect(await updatesOf(accepted.run.id, "entity.touched")).toHaveLength(2);
    expect(await updatesOf(accepted.run.id, "usage")).toHaveLength(1);
  });

  test("a queda depois do comando e antes da gravacao: a nova tentativa usa o comando gravado, mesmo se o modelo diria outra coisa", async () => {
    faux.faux.setResponses([reply({ type: "food", foodInputText: "arroz" })]);
    const accepted = await accept("almocei arroz");
    const broken = new Proxy(app.database, {
      get(target, property) {
        const value = Reflect.get(target, property, target) as unknown;
        if (property === "transaction") return async () => { throw new Error("o banco caiu"); };
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    await expect(handler({ appDatabase: broken })(context(accepted))).rejects.toThrow("o banco caiu");
    expect(await tasks()).toHaveLength(0);

    // Outra tentativa chamaria o modelo e ele, aqui, diria "common": o comando gravado manda.
    faux.faux.setResponses([reply({ type: "common", routineName: "Outro" })]);
    await handler()(context(accepted));

    expect((await tasks()).map((task) => task.kind)).toEqual(["meal"]);
    expect(await artifacts()).toHaveLength(1);
    expect(await updatesOf(accepted.run.id, "voice.parsed")).toHaveLength(1);
  });

  test("o worker atrasado que grava depois de outro ter gravado cai na mesma chave e nao duplica", async () => {
    faux.faux.setResponses([reply()]);
    const accepted = await accept();
    await handler()(context(accepted));

    // Uma segunda execucao do handler, sem o `voice.parsed` ainda visto (outro processo): a chave da tarefa e a mesma.
    const late = handler();
    await late(context(accepted));

    expect(await tasks()).toHaveLength(1);
  });
});

describe("cancelar", () => {
  test("cancelado durante a chamada ao modelo, nada e gravado e a execucao fecha como cancelada", async () => {
    const controller = new AbortController();
    faux.faux.setResponses([
      () => {
        controller.abort(new RunCancelledError());
        return reply();
      },
    ]);
    const accepted = await accept();

    await expect(handler()(context(accepted, controller.signal))).rejects.toBeInstanceOf(RunCancelledError);

    expect(await tasks()).toHaveLength(0);
    expect(await updatesOf(accepted.run.id, "voice.parsed")).toHaveLength(0);
  });

  test("cancelado depois do comando e antes da gravacao, a tarefa nao e gravada", async () => {
    const controller = new AbortController();
    faux.faux.setResponses([reply({ placeName: "clinica saude emocional" })]);
    const places = { resolve: async (text: string) => {
      controller.abort(new RunCancelledError());
      return text;
    } };
    const accepted = await accept("consulta na clinica saude emocional");

    await expect(handler({ places })(context(accepted, controller.signal))).rejects.toBeInstanceOf(RunCancelledError);

    expect(await tasks()).toHaveLength(0);
    // O comando ja tinha sido entendido e fica registrado.
    expect(await updatesOf(accepted.run.id, "voice.parsed")).toHaveLength(1);
  });
});

describe("falhas sem nova tentativa", () => {
  test("payload sem a fala falha sem chamar o modelo", async () => {
    const acceptor = new AgentsStore(temp.database, { now: () => ACCEPTED });
    const { run } = await acceptor.enqueueRun({ userId: USER, kind: VOICE_KIND, payload: { transcript: "   " } });
    const [job] = await store.jobs.claim([VOICE_KIND], 1);
    if (!job) throw new Error("no job");
    const accepted = { run, job, fence: { jobId: job.id, fencingToken: job.fencingToken } };

    await expect(handler()(context(accepted))).rejects.toMatchObject({ name: "RunFailedError", retryable: false });
    expect(await tasks()).toHaveLength(0);
  });

  test("sem modelo padrao a execucao e recusada dizendo o que falta", async () => {
    const accepted = await accept();
    await expect(createVoiceHandler({ appDatabase: app.database, ...fixedPerson({}) })(context(accepted))).rejects.toMatchObject({
      name: "RunFailedError",
      retryable: false,
      message: expect.stringMatching(/^model_key_missing: /),
    });
  });

  test("o modelo que nunca devolve um comando valido falha a execucao e nada e gravado", async () => {
    faux.faux.setResponses([faux.ai.fauxAssistantMessage("{}"), faux.ai.fauxAssistantMessage("{}")]);
    const accepted = await accept();

    await expect(handler()(context(accepted))).rejects.toMatchObject({ name: "RunFailedError", retryable: false });
    expect(await tasks()).toHaveLength(0);
    expect(await updatesOf(accepted.run.id, "voice.parsed")).toHaveLength(0);
  });

  test("um exercicio que o catalogo nao conhece falha sem nova tentativa e sem gravar nada", async () => {
    faux.faux.setResponses([reply({ type: "training", workoutKind: "free", workoutDurationMinutes: 10 })]);
    const accepted = await accept("treinei");
    await app.query("UPDATE artifacts SET data = json_set(data, '$.active', json('false')) WHERE type = 'workout' AND user_id IS NULL");

    await expect(handler()(context(accepted))).rejects.toMatchObject({ name: "RunFailedError", retryable: false });
    expect(await tasks()).toHaveLength(0);
  });
});
