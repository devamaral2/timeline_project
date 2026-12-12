import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { AgentWorkspace, Task, type EntityBatchWriter, type AgentChangesInput, type TranscriptionPlacement, type TranscriptionRunsPort } from "../..";
import { SqliteEntityBatchWriter } from "../agent-batch/sqlite-entity-batch-writer";
import { SqliteArtifactRepository } from "../artifacts/repositories/sqlite-artifact.repository";
import { SqliteProjectQuery } from "../projects/sqlite-project.query";
import { SqliteRecurrenceRepository } from "../recurrences/repositories/sqlite-recurrence.repository";
import { SqliteTaskCardQuery } from "../tasks/queries/sqlite-task-card.query";
import { SqliteTaskRepository } from "../tasks/repositories/sqlite-task.repository";
import { SqliteTranscriptionRequestPlanner } from "../transcription/sqlite-transcription-request.planner";
import { USER, countRows, dailyRecurrence, selectRows } from "../../testing/fixtures";
import { createSqliteTestContext, type SqliteTestContext } from "../../testing/sqlite-test-context";

/** As execucoes `transcription` do `agents.db`, em memoria: o que o planejador usa delas (abrir, liberar, descartar). */
class FakeTranscriptionRuns implements TranscriptionRunsPort {
  readonly runs: { id: string; key: string; state: "placing" | "awaiting" | "finished" | "discarded"; placement?: TranscriptionPlacement }[] = [];

  async open(_userId: string, input: { url: string; videoId: string; day: string }) {
    const base = `${input.day}:${input.videoId}`;
    const pending = this.runs.find((run) => run.key.startsWith(`${base}:`) && (run.state === "placing" || run.state === "awaiting"));
    if (pending) return { requestId: pending.id, created: false, ...(pending.placement ? { placement: pending.placement } : {}) };
    const run = { id: `run-${this.runs.length + 1}`, key: `${base}:${this.runs.length + 1}`, state: "placing" as const };
    this.runs.push(run);
    return { requestId: run.id, created: true };
  }

  async placed(_userId: string, requestId: string, place: TranscriptionPlacement) {
    const run = this.runs.find((item) => item.id === requestId);
    if (run) Object.assign(run, { state: "awaiting", placement: place });
  }

  async discard(_userId: string, requestId: string) {
    const run = this.runs.find((item) => item.id === requestId);
    if (run) run.state = "discarded";
  }

  finish() {
    for (const run of this.runs) if (run.state === "awaiting") run.state = "finished";
  }
}

/**
 * Uma nota que so guarda um video do YouTube vira o pedido de transcricao dele (`youtubeSaveOf`, spec #39): o documento
 * "Transcricao na fila" na Leitura diaria do dia no lote do agente e a execucao `transcription` do `agents.db` (#354), aberta
 * antes do lote e liberada para o servico local depois dele. Nenhuma tarefa de agente nem job entra em `app.db`.
 */
describe("o video do YouTube guardado pelo agente", () => {
  let ctx: SqliteTestContext;
  let tasks: SqliteTaskRepository;
  let artifacts: SqliteArtifactRepository;
  let runs: FakeTranscriptionRuns;
  // Quarta-feira, 04/11/2026, meio-dia em Sao Paulo.
  let now = new Date("2026-11-04T15:00:00.000Z");

  const ID = "dQw4w9WgXcQ";
  const link = `https://youtu.be/${ID}`;
  const canonical = `https://www.youtube.com/watch?v=${ID}`;

  const build = (options: { planner?: boolean; batchWriter?: EntityBatchWriter } = {}) => {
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
        : { transcriptions: new SqliteTranscriptionRequestPlanner({ runs, taskCards, artifacts, recurrences, clock: () => now }) }),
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
    runs = new FakeTranscriptionRuns();
    workspace = build();
    now = new Date("2026-11-04T15:00:00.000Z");
  });
  afterAll(async () => {
    await ctx?.stop();
  });

  const apply = (key: string, changes: Partial<AgentChangesInput>, flow = workspace) =>
    flow.applyChanges({ userId: USER, runId: "run-1", writeKey: (slot) => `${key}:${slot}`, ...changes });
  const note = (content = link) => ({ name: "Guardar para ver depois", content });
  const agentTasks = () => countRows(ctx.db, "tasks", "actor = 'agent'");
  const documents = () => selectRows<{ id: string; name: string; type: string; data: string; idempotency_key: string | null; revision: number }>(
    ctx.db, "SELECT id, name, type, data, idempotency_key, revision FROM artifacts WHERE type = 'youtube_transcript'",
  );
  const readings = () => selectRows<{ id: string; status: string; started_at: string; revision: number }>(
    ctx.db, "SELECT id, status, started_at, revision FROM tasks WHERE name = 'Leitura diária' AND actor = 'human'",
  );

  test("grava o documento na Leitura diaria do dia (nova, as 18h) e libera a execucao do pedido, sem tarefa de agente nem job", async () => {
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

    expect(await agentTasks()).toBe(0);
    expect(await countRows(ctx.db, "jobs")).toBe(0);
    expect(runs.runs).toEqual([
      { id: "run-1", key: `2026-11-04:${ID}:1`, state: "awaiting", placement: { readingTaskId: reading?.id, artifactId: document?.id } },
    ]);

    expect(result.noteIds).toEqual([document?.id]);
    expect(result.touched).toMatchObject([{ kind: "artifact", id: document?.id, artifactType: "youtube_transcript", operation: "create" }]);
    // Nenhuma nota de texto com o link: o pedido a substitui.
    expect(await countRows(ctx.db, "artifacts", "type = 'text'")).toBe(0);
  });

  test("repetir a chamada (o retry, o worker atrasado) nao cria outro pedido nem outro documento, mesmo depois do pedido terminar", async () => {
    const first = await apply("call-1", { notes: [note()] });
    // O servico local ja entregou e a formatacao terminou: o pedido deixou de estar aberto.
    runs.finish();
    now = new Date("2026-11-06T15:00:00.000Z");

    const late = await apply("call-1", { notes: [note()] });

    expect(late.replayed).toBe(true);
    expect(late.noteIds).toEqual(first.noteIds);
    expect(await documents()).toHaveLength(1);
    expect(await readings()).toHaveLength(1);
    // A execucao que o reenvio abriu e descartada: so a primeira espera o servico local.
    expect(runs.runs.map((run) => run.state)).toEqual(["finished", "discarded"]);
  });

  test("a queda entre o lote e a liberacao: a chamada repetida libera a mesma execucao, sem outra", async () => {
    // A primeira vez grava o lote e a queda vem antes de a execucao ser liberada.
    const placed = runs.placed.bind(runs);
    runs.placed = async () => {
      throw new Error("queda");
    };
    await expect(apply("call-1", { notes: [note()] })).rejects.toThrow("queda");
    expect(runs.runs.map((run) => run.state)).toEqual(["placing"]);
    expect(await documents()).toHaveLength(1);

    runs.placed = placed;
    const retried = await apply("call-1", { notes: [note()] });

    expect(retried.replayed).toBe(true);
    const [document] = await documents();
    const [reading] = await readings();
    expect(runs.runs).toEqual([{ id: "run-1", key: `2026-11-04:${ID}:1`, state: "awaiting", placement: { readingTaskId: reading?.id, artifactId: document?.id } }]);
  });

  test("o mesmo video no mesmo dia, com o pedido aberto, devolve esse pedido sem gravar nada (outra chamada)", async () => {
    const first = await apply("call-1", { notes: [note()] });
    const commits = await countRows(ctx.db, "artifacts");
    const second = await apply("call-2", { notes: [note(`Guardar para ver depois: ${link}`)] });

    expect(second.noteIds).toEqual(first.noteIds);
    expect(second.touched).toMatchObject([{ kind: "artifact", id: first.noteIds[0], operation: "update" }]);
    expect(runs.runs).toHaveLength(1);
    expect(await countRows(ctx.db, "artifacts")).toBe(commits);
  });

  test("guardar de novo depois que o pedido terminou: nasce outra execucao que atualiza o mesmo documento", async () => {
    const first = await apply("call-1", { notes: [note()] });
    runs.finish();

    const again = await apply("call-2", { notes: [note()] });

    expect(again.noteIds).toEqual(first.noteIds);
    expect(runs.runs.map((run) => [run.key, run.state])).toEqual([
      [`2026-11-04:${ID}:1`, "finished"],
      [`2026-11-04:${ID}:2`, "awaiting"],
    ]);
    expect(await documents()).toHaveLength(1);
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
    expect(runs.runs).toHaveLength(1);
    expect(runs.runs[0]?.placement?.readingTaskId).toBe(reading.id);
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

  test("o lote e atomico: uma falha depois de tudo gravado nao deixa documento nem leitura, e a execucao nao e liberada", async () => {
    const writer = new SqliteEntityBatchWriter(ctx.db);
    const failing = build({ batchWriter: { commit: (batch) => writer.commit({ ...batch, afterWrite: async (tx) => { await batch.afterWrite?.(tx); throw new Error("boom"); } }) } });

    await expect(apply("call-1", { notes: [note()] }, failing)).rejects.toThrow("boom");

    expect(await documents()).toEqual([]);
    expect(await readings()).toEqual([]);
    expect(runs.runs.map((run) => run.state)).toEqual(["placing"]);
    // Sem a falha, a mesma chamada grava, na mesma execucao: as chaves nao ficaram presas.
    await apply("call-1", { notes: [note()] });
    expect(await documents()).toHaveLength(1);
    expect(runs.runs.map((run) => run.state)).toEqual(["awaiting"]);
  });

  test("uma nota de verdade, que so menciona um video, e dois videos continuam notas", async () => {
    const long = `${"Uma nota de verdade sobre o treino. ".repeat(12)}\n${link}`;
    const result = await apply("call-1", { notes: [note(long), note(`${link} e https://youtu.be/aqz-KE-bpKQ`)] });

    expect(runs.runs).toEqual([]);
    expect(await countRows(ctx.db, "artifacts", "type = 'text'")).toBe(2);
    expect(result.noteIds).toHaveLength(2);
  });

  test("sem o planejador, ou o video na mesma chamada duas vezes, nada de pedido duplicado", async () => {
    await apply("call-1", { notes: [note()] }, build({ planner: false }));
    expect(runs.runs).toEqual([]);
    expect(await countRows(ctx.db, "artifacts", "type = 'text'")).toBe(1);

    await expect(apply("call-2", { notes: [note(), note(`https://youtu.be/aqz-KE-bpKQ`)] })).rejects.toThrow(/one YouTube video per call/);
    expect(runs.runs.filter((run) => run.state === "awaiting")).toEqual([]);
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
