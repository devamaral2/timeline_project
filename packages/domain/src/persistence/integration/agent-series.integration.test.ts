import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { AgentWorkspace, type EntityBatchWriter, type AgentChangesInput } from "../..";
import { SqliteEntityBatchWriter } from "../agent-batch/sqlite-entity-batch-writer";
import { SqliteArtifactRepository } from "../artifacts/repositories/sqlite-artifact.repository";
import { SqliteProjectQuery } from "../projects/sqlite-project.query";
import { SqliteRecurrenceRepository } from "../recurrences/repositories/sqlite-recurrence.repository";
import { SqliteTaskCardQuery } from "../tasks/queries/sqlite-task-card.query";
import { SqliteTaskRepository } from "../tasks/repositories/sqlite-task.repository";
import { OTHER_USER, USER, countRows, occurrenceOf, selectRows, trackedTask } from "../../testing/fixtures";
import { createSqliteTestContext, type SqliteTestContext } from "../../testing/sqlite-test-context";

/**
 * As series pelo agente (spec #346, ticket #352, slice S06b): criar e alterar uma serie dentro do lote atomico. A serie nao
 * tem coluna de idempotencia: quem ancora o reenvio e a primeira ocorrencia, que leva a chave da posicao na chamada.
 */
describe("as series do agente em app.db", () => {
  let ctx: SqliteTestContext;
  let workspace: AgentWorkspace;
  let recurrences: SqliteRecurrenceRepository;
  const loadSeries = async (id: string) => {
    const series = await recurrences.findById(id);
    if (!series) throw new Error(`series ${id} not found`);
    return series;
  };
  let tasks: SqliteTaskRepository;
  // Quarta-feira, 04/11/2026, meio-dia em Sao Paulo.
  let now = new Date("2026-11-04T15:00:00.000Z");

  const build = (batchWriter: EntityBatchWriter = new SqliteEntityBatchWriter(ctx.db)) =>
    new AgentWorkspace({
      tasks,
      artifacts: new SqliteArtifactRepository(ctx.db),
      taskCards: new SqliteTaskCardQuery(ctx.db),
      projects: new SqliteProjectQuery(ctx.db),
      recurrences,
      batchWriter,
      clock: () => now,
    });

  beforeAll(async () => {
    ctx = await createSqliteTestContext();
    tasks = new SqliteTaskRepository(ctx.db);
    recurrences = new SqliteRecurrenceRepository(ctx.db);
    workspace = build();
  }, 60000);
  beforeEach(async () => {
    await ctx.reset();
    now = new Date("2026-11-04T15:00:00.000Z");
  });
  afterAll(async () => {
    await ctx?.stop();
  });

  const apply = (key: string, changes: Partial<Omit<AgentChangesInput, "origin">>, userId = USER, flow = workspace) =>
    flow.applyChanges({ userId, runId: "run-1", writeKey: (slot) => `${key}:${slot}`, origin: "model", ...changes });

  const corrida = { name: "Corrida", kind: "training" as const, frequency: "weekly" as const, weekdays: ["mon" as const], timeOfDay: "07:00" };
  const occurrences = (recurrenceId: string) =>
    selectRows<{ id: string; occurrence_on: string; idempotency_key: string | null; created_by_run_id: string | null }>(
      ctx.db,
      "SELECT id, occurrence_on, idempotency_key, created_by_run_id FROM tasks WHERE recurrence_id = $1 ORDER BY occurrence_on",
      [recurrenceId],
    );

  describe("series nova", () => {
    test("grava a serie com a regra do que foi dito e a primeira ocorrencia, que guarda a execucao e a chave", async () => {
      const result = await apply("call-1", { series: [corrida] });

      expect(result.replayed).toBe(false);
      expect(result.seriesIds).toHaveLength(1);
      const [id] = result.seriesIds as [string];
      const stored = await recurrences.findById(id);
      expect(stored).toMatchObject({
        userId: USER,
        rule: { frequency: "weekly", interval: 1, byWeekday: 1 << 1, timeOfDay: "07:00", timeZone: "America/Sao_Paulo", startsOn: "2026-11-04" },
        template: { kind: "training", name: "Corrida", priority: "medium" },
      });
      // A primeira segunda-feira de hoje em diante; as outras saem da materializacao preguicosa.
      expect(await occurrences(id)).toEqual([
        { id: expect.any(String), occurrence_on: "2026-11-09", idempotency_key: "call-1:0", created_by_run_id: "run-1" },
      ]);
      // A ocorrencia e o que a chamada mostra: a serie nao e entidade tocada.
      expect(result.touched).toMatchObject([{ kind: "task", operation: "create", name: "Corrida" }]);
    });

    test("repetir a mesma chamada nao cria outra serie nem outra ocorrencia e devolve a mesma serie", async () => {
      const first = await apply("call-1", { series: [corrida] });
      const again = await apply("call-1", { series: [corrida] });

      expect(again.replayed).toBe(true);
      expect(again.seriesIds).toEqual(first.seriesIds);
      expect(again.touched.map(({ id }) => id)).toEqual(first.touched.map(({ id }) => id));
      expect(await countRows(ctx.db, "recurrences")).toBe(1);
      expect(await countRows(ctx.db, "tasks", "recurrence_id IS NOT NULL")).toBe(1);
    });

    test("o worker atrasado, que acorda dias depois com outro 'hoje', tambem nao duplica", async () => {
      const first = await apply("call-1", { series: [corrida] });
      now = new Date("2026-11-12T15:00:00.000Z");

      const late = await apply("call-1", { series: [corrida] });

      expect(late.replayed).toBe(true);
      expect(late.seriesIds).toEqual(first.seriesIds);
      expect(await countRows(ctx.db, "recurrences")).toBe(1);
      expect(await countRows(ctx.db, "tasks", "recurrence_id IS NOT NULL")).toBe(1);
    });

    test("uma chamada nova (outro toolCallId) cria outra serie: a chave e da chamada, nao do conteudo", async () => {
      await apply("call-1", { series: [corrida] });
      await apply("call-2", { series: [corrida] });
      expect(await countRows(ctx.db, "recurrences")).toBe(2);
    });

    test("as chaves das series nao mexem nas das tarefas e notas da mesma chamada", async () => {
      const result = await apply("call-1", { tasks: [{ name: "Avulsa" }], series: [corrida, { ...corrida, name: "Natacao" }] });

      const keys = await selectRows<{ idempotency_key: string }>(
        ctx.db, "SELECT idempotency_key FROM tasks WHERE created_by_run_id = 'run-1' ORDER BY idempotency_key",
      );
      expect(keys.map((row) => row.idempotency_key)).toEqual(["call-1:0", "call-1:1", "call-1:2"]);
      expect(result.seriesIds).toHaveLength(2);
    });

    test("o lote e atomico: uma falha depois de tudo gravado desfaz a serie e a ocorrencia", async () => {
      const writer = new SqliteEntityBatchWriter(ctx.db);
      const failing = build({
        commit: (batch) =>
          writer.commit({ ...batch, afterWrite: async () => { throw new Error("boom"); } }),
      });

      await expect(apply("call-1", { series: [corrida], tasks: [{ name: "Avulsa" }] }, USER, failing)).rejects.toThrow("boom");

      expect(await countRows(ctx.db, "recurrences")).toBe(0);
      expect(await countRows(ctx.db, "tasks")).toBe(0);
      // Sem a falha a mesma chamada grava: as chaves nao ficaram presas.
      const ok = await apply("call-1", { series: [corrida], tasks: [{ name: "Avulsa" }] });
      expect(ok.replayed).toBe(false);
      expect(await countRows(ctx.db, "recurrences")).toBe(1);
    });

    test("uma regra que o dominio nao aceita derruba o lote inteiro", async () => {
      await expect(
        apply("call-1", { tasks: [{ name: "Avulsa" }], series: [{ ...corrida, frequency: "monthly" }] }),
      ).rejects.toThrow(/weekdays/);
      expect(await countRows(ctx.db, "tasks")).toBe(0);
    });

    test("a serie fica no projeto dito e a ocorrencia nasce nele", async () => {
      const [diario] = await new SqliteProjectQuery(ctx.db).list(USER);
      const result = await apply("call-1", { series: [{ ...corrida, projectId: diario?.id }] });
      const [id] = result.seriesIds as [string];
      expect((await recurrences.findById(id))?.template).toMatchObject({ projectId: diario?.id });
    });
  });

  describe("serie alterada", () => {
    const seed = async () => {
      const [id] = (await apply("seed", { series: [corrida] })).seriesIds as [string];
      return id;
    };

    test("trocar a hora vale de hoje em diante: a regra muda, o resto fica e a primeira ocorrencia nova entra no lote", async () => {
      const id = await seed();

      const result = await apply("call-2", { seriesEdits: [{ id, timeOfDay: "08:00" }] });

      expect(result.replayed).toBe(false);
      expect(result.seriesEditedIds).toEqual([id]);
      const stored = await recurrences.findById(id);
      expect(stored).toMatchObject({ revision: 2, rule: { timeOfDay: "08:00", frequency: "weekly", byWeekday: 1 << 1 } });
      expect(await occurrences(id)).toEqual([
        { id: expect.any(String), occurrence_on: "2026-11-09", idempotency_key: "call-2:0", created_by_run_id: "run-1" },
      ]);
      expect(result.touched).toMatchObject([{ kind: "task", operation: "create" }]);
    });

    test("renomear troca o template e o local; a ocorrencia que ja passou fica e a futura sai para a nova entrar", async () => {
      const id = await seed();
      const series = await loadSeries(id);
      const past = await tasks.save(occurrenceOf(series, "2026-11-02"));

      await apply("call-2", { seriesEdits: [{ id, name: "Corrida longa", location: "Parque" }] });

      expect((await recurrences.findById(id))?.template).toMatchObject({ name: "Corrida longa", location: "Parque", kind: "training" });
      const days = (await occurrences(id)).map((row) => row.occurrence_on);
      expect(days).toEqual(["2026-11-02", "2026-11-09"]);
      expect(await tasks.findById(past.id)).toMatchObject({ name: "Corrida" });
    });

    test("repetir a mesma chamada nao sobe a revisao outra vez nem cria outra ocorrencia", async () => {
      const id = await seed();
      await apply("call-2", { seriesEdits: [{ id, timeOfDay: "08:00" }] });

      const again = await apply("call-2", { seriesEdits: [{ id, timeOfDay: "08:00" }] });

      expect(again.touched).toEqual([]);
      expect((await recurrences.findById(id))?.revision).toBe(2);
      expect(await countRows(ctx.db, "tasks", `recurrence_id = '${id}'`)).toBe(1);
    });

    test("o worker atrasado nao desfaz uma edicao posterior de uma pessoa", async () => {
      const id = await seed();
      await apply("call-2", { seriesEdits: [{ id, timeOfDay: "08:00" }] });
      // A ocorrencia da edicao ja aconteceu (segunda, 09/11). Uma pessoa muda a hora na terca; depois o worker que fez a
      // primeira edicao acorda e repete a chamada: a chave da ocorrencia que ele gravou ainda esta la e o reenvio e reconhecido.
      // (Uma edicao que apaga essa ocorrencia leva a ancora junto: o reenvio seguinte vale como edicao absoluta.)
      const current = await loadSeries(id);
      await recurrences.update(current.revise({ rule: { timeOfDay: "10:00" } }), USER, current.revision, "2026-11-10", undefined, "person");
      now = new Date("2026-11-10T15:00:00.000Z");

      const late = await apply("call-2", { seriesEdits: [{ id, timeOfDay: "08:00" }] });

      expect(late.replayed).toBe(true);
      expect((await recurrences.findById(id))?.rule.timeOfDay).toBe("10:00");
    });

    test("uma edicao que ja esta feita (outra chamada com os mesmos valores) nao muda nada", async () => {
      const id = await seed();
      await apply("call-2", { seriesEdits: [{ id, timeOfDay: "08:00" }] });

      const other = await apply("call-3", { seriesEdits: [{ id, timeOfDay: "08:00" }] });

      expect(other.replayed).toBe(false);
      expect(other.touched).toEqual([]);
      expect((await recurrences.findById(id))?.revision).toBe(2);
    });

    test("serie de outro usuario ou que nao existe e 'nao encontrada'", async () => {
      const id = await seed();
      await expect(apply("c", { seriesEdits: [{ id, name: "x" }] }, OTHER_USER)).rejects.toThrow(/not found/i);
      await expect(apply("c", { seriesEdits: [{ id: "01ARZ3NDEKTSV4RRFFQ69G5FAV", name: "x" }] })).rejects.toThrow(/not found/i);
    });

    test("editar uma serie criada na mesma chamada, a mesma duas vezes ou uma ocorrencia dela na mesma chamada e recusado", async () => {
      const id = await seed();
      await expect(apply("c1", { seriesEdits: [{ id, name: "A" }, { id, name: "B" }] })).rejects.toThrow(/more than once/i);

      const [occurrence] = await occurrences(id);
      await expect(
        apply("c2", { seriesEdits: [{ id, name: "A" }], taskEdits: [{ id: occurrence?.id as string, status: "done" }] }),
      ).rejects.toThrow(/occurrence/i);
      expect((await recurrences.findById(id))?.revision).toBe(1);
    });

    test("uma regra invalida na edicao nao grava nada e nao prende a chave", async () => {
      const id = await seed();
      await expect(apply("c", { seriesEdits: [{ id, frequency: "monthly", weekdays: ["mon"] }] })).rejects.toThrow(/weekdays/);
      expect((await recurrences.findById(id))?.revision).toBe(1);
    });

    test("sem o repositorio de series o agente nao altera serie", async () => {
      const id = await seed();
      const bare = new AgentWorkspace({
        tasks,
        artifacts: new SqliteArtifactRepository(ctx.db),
        taskCards: new SqliteTaskCardQuery(ctx.db),
        projects: new SqliteProjectQuery(ctx.db),
        batchWriter: new SqliteEntityBatchWriter(ctx.db),
      });
      await expect(apply("c", { seriesEdits: [{ id, name: "x" }] }, USER, bare)).rejects.toThrow(/recurrences/i);
    });

    test("uma tarefa de pessoa que ja existe nao e confundida com ocorrencia", async () => {
      const mine = await tasks.save(trackedTask(USER, "Minha"));
      const id = await seed();
      await apply("c", { taskEdits: [{ id: mine.id, status: "done" }], seriesEdits: [{ id, name: "Outra" }] });
      expect((await tasks.findById(mine.id))?.status).toBe("done");
    });
  });
});
