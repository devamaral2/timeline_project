import { sql } from "@repo/sqlite";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { AgentWorkspace, Task, type AgentChangesInput } from "../..";
import { SqliteEntityBatchWriter } from "../agent-batch/sqlite-entity-batch-writer";
import { SqliteArtifactRepository } from "../artifacts/repositories/sqlite-artifact.repository";
import { SqliteProjectQuery } from "../projects/sqlite-project.query";
import { SqliteRecurrenceRepository } from "../recurrences/repositories/sqlite-recurrence.repository";
import { SqliteTaskCardQuery } from "../tasks/queries/sqlite-task-card.query";
import { SqliteTaskRepository } from "../tasks/repositories/sqlite-task.repository";
import { SqliteTranscriptionRequestPlanner } from "../transcription/sqlite-transcription-request.planner";
import { USER, countRows, dailyRecurrence, selectRows } from "../../testing/fixtures";
import { createSqliteTestContext, type SqliteTestContext } from "../../testing/sqlite-test-context";

/**
 * Uma nota que so guarda um video do YouTube vira o pedido de transcricao dele (`youtubeSaveOf`, spec #39): o documento
 * "Transcricao na fila" na Leitura diaria do dia e a tarefa de agente que o servico local reserva, tudo no lote do agente.
 */
describe("o video do YouTube guardado pelo agente", () => {
  let ctx: SqliteTestContext;
  let tasks: SqliteTaskRepository;
  let artifacts: SqliteArtifactRepository;
  // Quarta-feira, 04/11/2026, meio-dia em Sao Paulo.
  let now = new Date("2026-11-04T15:00:00.000Z");

  const ID = "dQw4w9WgXcQ";
  const link = `https://youtu.be/${ID}`;
  const canonical = `https://www.youtube.com/watch?v=${ID}`;

  const build = (options: { planner?: boolean; batchWriter?: SqliteEntityBatchWriter | { commit: SqliteEntityBatchWriter["commit"] } } = {}) => {
    const taskCards = new SqliteTaskCardQuery(ctx.db);
    const recurrences = new SqliteRecurrenceRepository(ctx.db);
    return new AgentWorkspace({
      tasks,
      artifacts,
      taskCards,
      projects: new SqliteProjectQuery(ctx.db),
      recurrences,
      batchWriter: options.batchWriter ?? new SqliteEntityBatchWriter(ctx.db),
      clock: () => now,
      ...(options.planner === false
        ? {}
        : { transcriptions: new SqliteTranscriptionRequestPlanner({ db: ctx.db, taskCards, artifacts, recurrences, clock: () => now }) }),
    });
  };
  let workspace: AgentWorkspace;

  beforeAll(async () => {
    ctx = await createSqliteTestContext();
    tasks = new SqliteTaskRepository(ctx.db);
    artifacts = new SqliteArtifactRepository(ctx.db);
    workspace = build();
  }, 60000);
  beforeEach(async () => {
    await ctx.reset();
    now = new Date("2026-11-04T15:00:00.000Z");
  });
  afterAll(async () => {
    await ctx?.stop();
  });

  const apply = (key: string, changes: Partial<AgentChangesInput>, flow = workspace) =>
    flow.applyChanges({ userId: USER, runId: "run-1", writeKey: (slot) => `${key}:${slot}`, ...changes });
  const note = (content = link) => ({ name: "Guardar para ver depois", content });
  const requests = () =>
    selectRows<{ id: string; status: string; idempotency_key: string; created_by_run_id: string; actor: string; data: string }>(
      ctx.db, "SELECT id, status, idempotency_key, created_by_run_id, actor, data FROM tasks WHERE kind = 'save_content_with_transcription' ORDER BY id",
    );
  const documents = () => selectRows<{ id: string; name: string; type: string; data: string; idempotency_key: string | null; revision: number }>(
    ctx.db, "SELECT id, name, type, data, idempotency_key, revision FROM artifacts WHERE type = 'youtube_transcript'",
  );
  const readings = () => selectRows<{ id: string; status: string; started_at: string; revision: number }>(
    ctx.db, "SELECT id, status, started_at, revision FROM tasks WHERE name = 'Leitura diária' AND actor = 'human'",
  );

  test("grava o documento na Leitura diaria do dia (nova, as 18h), o pedido de agente a espera do servico local e o job", async () => {
    const result = await apply("call-1", { notes: [note()] });

    const [document, ...extraDocs] = await documents();
    expect(extraDocs).toEqual([]);
    expect(document).toMatchObject({ name: `Vídeo do YouTube (${ID})`, type: "youtube_transcript", idempotency_key: "call-1:0" });
    expect(document?.data).toContain("Transcrição na fila");
    expect(document?.data).toContain(`Fonte: [YouTube](${canonical})`);

    const [reading, ...extraReadings] = await readings();
    expect(extraReadings).toEqual([]);
    expect(reading).toMatchObject({ status: "todo" });
    expect(new Date(reading?.started_at as string).toISOString()).toBe("2026-11-04T21:00:00.000Z");
    expect(await selectRows(ctx.db, "SELECT 1 FROM task_artifact_relation WHERE task_id = $1 AND artifact_id = $2", [reading?.id, document?.id])).toHaveLength(1);

    const [request] = await requests();
    expect(request).toMatchObject({ status: "awaiting_transcription", actor: "agent", created_by_run_id: "run-1", idempotency_key: "call-1:1" });
    expect(JSON.parse(request?.data as string)).toEqual({ url: canonical, day: "2026-11-04", videoId: ID, readingTaskId: reading?.id, artifactId: document?.id });
    expect(await selectRows(ctx.db, "SELECT relation FROM task_task_relation WHERE from_task_id = $1 AND to_task_id = $2", [request?.id, reading?.id])).toEqual([{ relation: "generates" }]);
    expect(await selectRows(ctx.db, "SELECT kind, status FROM jobs WHERE task_id = $1", [request?.id])).toEqual([{ kind: "video-transcription", status: "queued" }]);

    expect(result.noteIds).toEqual([document?.id]);
    expect(result.touched).toMatchObject([{ kind: "artifact", id: document?.id, artifactType: "youtube_transcript", operation: "create" }]);
    // Nenhuma nota de texto com o link: o pedido a substitui.
    expect(await countRows(ctx.db, "artifacts", "type = 'text'")).toBe(0);
  });

  test("repetir a chamada (o retry, o worker atrasado) nao cria outro pedido, outro documento nem outro job, mesmo depois do pedido terminar", async () => {
    const first = await apply("call-1", { notes: [note()] });
    // O servico local ja entregou e a formatacao terminou: o pedido deixou de estar aberto.
    await ctx.db.execute(sql`UPDATE tasks SET status = 'completed' WHERE kind = 'save_content_with_transcription'`);
    now = new Date("2026-11-06T15:00:00.000Z");

    const late = await apply("call-1", { notes: [note()] });

    expect(late.replayed).toBe(true);
    expect(late.noteIds).toEqual(first.noteIds);
    expect(await requests()).toHaveLength(1);
    expect(await documents()).toHaveLength(1);
    expect(await countRows(ctx.db, "jobs", "kind = 'video-transcription'")).toBe(1);
    expect(await readings()).toHaveLength(1);
  });

  test("o mesmo video no mesmo dia, com o pedido aberto, devolve esse pedido sem gravar nada (outra chamada)", async () => {
    const first = await apply("call-1", { notes: [note()] });
    const second = await apply("call-2", { notes: [note(`Guardar para ver depois: ${link}`)] });

    expect(second.noteIds).toEqual(first.noteIds);
    expect(second.touched).toMatchObject([{ kind: "artifact", id: first.noteIds[0], operation: "update" }]);
    expect(await requests()).toHaveLength(1);
    expect(await countRows(ctx.db, "jobs", "kind = 'video-transcription'")).toBe(1);
  });

  test("guardar de novo depois que o pedido terminou: nasce outro pedido que atualiza o mesmo documento", async () => {
    const first = await apply("call-1", { notes: [note()] });
    await ctx.db.execute(sql`UPDATE tasks SET status = 'completed' WHERE kind = 'save_content_with_transcription'`);

    const again = await apply("call-2", { notes: [note()] });

    expect(again.noteIds).toEqual(first.noteIds);
    expect(await requests()).toHaveLength(2);
    expect(await documents()).toHaveLength(1);
    expect(await selectRows(ctx.db, "SELECT relation FROM task_task_relation ORDER BY relation")).toEqual([{ relation: "generates" }, { relation: "updates" }]);
  });

  test("a Leitura diaria que a pessoa ja tem recebe o documento e volta a ser para fazer", async () => {
    const reading = await tasks.save(Task.create({
      userId: USER, name: "Leitura diária", status: "done", startedAt: new Date("2026-11-04T21:00:00.000Z"), finishedAt: new Date("2026-11-04T22:00:00.000Z"),
    }));

    await apply("call-1", { notes: [note()] });

    const [only, ...others] = await readings();
    expect(others).toEqual([]);
    expect(only).toMatchObject({ id: reading.id, status: "todo", revision: reading.revision + 1 });
    expect((await tasks.findById(reading.id))?.finishedAt).toBeUndefined();
    expect((await requests()).length).toBe(1);
    expect(await selectRows(ctx.db, "SELECT relation FROM task_task_relation")).toEqual([{ relation: "updates" }]);
  });

  test("a Leitura diaria que uma serie gera: a ocorrencia de hoje e gerada antes de procurar, e nao nasce uma segunda leitura", async () => {
    await new SqliteRecurrenceRepository(ctx.db).save(dailyRecurrence(USER, "2026-11-01", { name: "Leitura diária" }));

    await apply("call-1", { notes: [note()] });

    // Nenhuma leitura avulsa: o documento entrou na ocorrencia de hoje da serie.
    expect(await countRows(ctx.db, "tasks", "name = 'Leitura diária' AND recurrence_id IS NULL")).toBe(0);
    const [today] = await selectRows<{ id: string; status: string }>(ctx.db, "SELECT id, status FROM tasks WHERE occurrence_on = '2026-11-04'");
    expect(today?.status).toBe("todo");
    const [document] = await documents();
    expect(await selectRows(ctx.db, "SELECT 1 FROM task_artifact_relation WHERE task_id = $1 AND artifact_id = $2", [today?.id, document?.id])).toHaveLength(1);
  });

  test("o lote e atomico: uma falha depois de tudo gravado nao deixa pedido, documento, leitura nem job", async () => {
    const writer = new SqliteEntityBatchWriter(ctx.db);
    const failing = build({ batchWriter: { commit: (batch) => writer.commit({ ...batch, afterWrite: async (tx) => { await batch.afterWrite?.(tx); throw new Error("boom"); } }) } });

    await expect(apply("call-1", { notes: [note()] }, failing)).rejects.toThrow("boom");

    expect(await requests()).toEqual([]);
    expect(await documents()).toEqual([]);
    expect(await readings()).toEqual([]);
    expect(await countRows(ctx.db, "jobs")).toBe(0);
    expect(await countRows(ctx.db, "task_task_relation")).toBe(0);
    // Sem a falha, a mesma chamada grava: as chaves nao ficaram presas.
    await apply("call-1", { notes: [note()] });
    expect(await requests()).toHaveLength(1);
  });

  test("uma nota de verdade, que so menciona um video, e dois videos continuam notas", async () => {
    const long = `${"Uma nota de verdade sobre o treino. ".repeat(12)}\n${link}`;
    const result = await apply("call-1", { notes: [note(long), note(`${link} e https://youtu.be/aqz-KE-bpKQ`)] });

    expect(await requests()).toEqual([]);
    expect(await countRows(ctx.db, "artifacts", "type = 'text'")).toBe(2);
    expect(result.noteIds).toHaveLength(2);
  });

  test("sem o planejador, ou o video na mesma chamada duas vezes, nada de pedido duplicado", async () => {
    await apply("call-1", { notes: [note()] }, build({ planner: false }));
    expect(await requests()).toEqual([]);
    expect(await countRows(ctx.db, "artifacts", "type = 'text'")).toBe(1);

    await expect(apply("call-2", { notes: [note(), note(`https://youtu.be/aqz-KE-bpKQ`)] })).rejects.toThrow(/one YouTube video per call/);
    expect(await requests()).toEqual([]);
  });

  test("o documento aparece na tarefa nova da mesma chamada (taskIndex) e fica no projeto dito", async () => {
    const result = await apply("call-1", {
      tasks: [{ name: "Ver o video" }],
      notes: [{ ...note(), taskIndex: 0, project: "Estudos" }],
    });

    const [document] = await documents();
    expect(await selectRows(ctx.db, "SELECT 1 FROM task_artifact_relation WHERE task_id = $1 AND artifact_id = $2", [result.taskIds[0], document?.id])).toHaveLength(1);
    const [project] = await selectRows<{ id: string }>(ctx.db, "SELECT id FROM projects WHERE name = 'Estudos'");
    expect((await artifacts.findById(document?.id as string))?.projectId).toBe(project?.id);
  });
});
