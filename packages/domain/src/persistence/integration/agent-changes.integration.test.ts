import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { AgentWorkspace, Artifact, ArtifactValidationError, EntityBatchConflictError, ProjectNotFoundError } from "../..";
import { SqliteEntityBatchWriter } from "../agent-batch/sqlite-entity-batch-writer";
import { SqliteArtifactRepository } from "../artifacts/repositories/sqlite-artifact.repository";
import { insertProject } from "../projects/insert-project";
import { SqliteProjectQuery } from "../projects/sqlite-project.query";
import { SqliteTaskCardQuery } from "../tasks/queries/sqlite-task-card.query";
import { SqliteTaskRepository } from "../tasks/repositories/sqlite-task.repository";
import { OTHER_USER, USER, agentTask, countRows, selectRows, textArtifact, trackedTask } from "../../testing/fixtures";
import { createSqliteTestContext, type SqliteTestContext } from "../../testing/sqlite-test-context";

/**
 * O que o agente muda em `app.db` (spec #346, ticket #352, slice S06): editar tarefa e artefato, e o lote atomico de
 * criacoes e edicoes. Toda criacao grava a execucao e uma chave por posicao; repetir a chamada devolve as mesmas linhas.
 */
describe("as mudancas do agente em app.db", () => {
  let ctx: SqliteTestContext;
  let workspace: AgentWorkspace;
  let tasks: SqliteTaskRepository;
  let artifacts: SqliteArtifactRepository;

  beforeAll(async () => {
    ctx = await createSqliteTestContext();
    tasks = new SqliteTaskRepository(ctx.db);
    artifacts = new SqliteArtifactRepository(ctx.db);
    workspace = new AgentWorkspace({
      tasks,
      artifacts,
      taskCards: new SqliteTaskCardQuery(ctx.db),
      projects: new SqliteProjectQuery(ctx.db),
      batchWriter: new SqliteEntityBatchWriter(ctx.db),
    });
  }, 60000);
  beforeEach(async () => {
    await ctx.reset();
  });
  afterAll(async () => {
    await ctx?.stop();
  });

  describe("updateTask", () => {
    test("muda so os campos pedidos, sobe a revisao e guarda quem criou", async () => {
      const original = await tasks.save(trackedTask(USER, "Pagar a conta", { description: "luz", tags: ["casa"] }));

      const { task, changed } = await workspace.updateTask({ userId: USER, id: original.id, status: "doing", priority: "high" });

      expect(changed).toBe(true);
      expect(task.status).toBe("doing");
      expect(task.priority).toBe("high");
      expect(task.name).toBe("Pagar a conta");
      expect(task.description).toBe("luz");
      expect(task.tags).toEqual(["casa"]);
      expect(task.revision).toBe(original.revision + 1);
      expect((await tasks.findById(original.id))?.status).toBe("doing");
    });

    test("repetir a mesma edicao nao muda nada nem levanta conflito de revisao", async () => {
      const original = await tasks.save(trackedTask(USER, "Pagar a conta"));
      const first = await workspace.updateTask({ userId: USER, id: original.id, status: "done", name: "Conta paga" });

      const again = await workspace.updateTask({ userId: USER, id: original.id, status: "done", name: "Conta paga" });

      expect(again.changed).toBe(false);
      expect(again.task.id).toBe(first.task.id);
      expect(again.task.revision).toBe(first.task.revision);
      expect((await tasks.findById(original.id))?.revision).toBe(first.task.revision);
    });

    test("recusa a tarefa de outro usuario, a que nao existe e a de agente, sem gravar", async () => {
      const theirs = await tasks.save(trackedTask(OTHER_USER, "Alheia"));
      const request = await tasks.save(agentTask(USER, "Um pedido"));

      await expect(workspace.updateTask({ userId: USER, id: theirs.id, name: "Minha" })).rejects.toThrow(/not found/i);
      await expect(workspace.updateTask({ userId: USER, id: "nao-existe", name: "x" })).rejects.toThrow(/not found/i);
      await expect(workspace.updateTask({ userId: USER, id: request.id, name: "x" })).rejects.toThrow(/not found/i);
      expect((await tasks.findById(theirs.id))?.name).toBe("Alheia");
    });

    test("mover para o projeto de outro usuario e recusado", async () => {
      await ctx.db.transaction((tx) => insertProject(tx, { id: "p9", userId: OTHER_USER, name: "Alheio", personal: false }));
      const original = await tasks.save(trackedTask(USER, "Pagar"));

      await expect(workspace.updateTask({ userId: USER, id: original.id, projectId: "p9" })).rejects.toBeInstanceOf(
        ProjectNotFoundError,
      );
    });

    test("uma data vazia (null) tira o horario e o local vazio tira o local", async () => {
      const original = await tasks.save(
        trackedTask(USER, "Dentista", { startedAt: new Date("2026-12-20T15:00:00Z"), location: "Rua A, 10" }),
      );

      const { task } = await workspace.updateTask({ userId: USER, id: original.id, startedAt: null, location: "" });

      expect(task.startedAt).toBeUndefined();
      expect(task.location).toBeUndefined();
    });
  });

  describe("updateArtifact", () => {
    test("muda o texto de um artefato de texto livre, o nome e as etiquetas", async () => {
      const original = await artifacts.save(textArtifact(USER, "# Lista\n- pao"));

      const { artifact, changed } = await workspace.updateArtifact({
        userId: USER,
        id: original.id,
        name: "Compras",
        content: "# Lista\n- pao\n- leite",
        tags: ["casa"],
      });

      expect(changed).toBe(true);
      expect(artifact.name).toBe("Compras");
      expect(artifact.data).toEqual({ body: "# Lista\n- pao\n- leite" });
      expect(artifact.tags).toEqual(["casa"]);
    });

    test("o texto novo de uma transcricao do YouTube fica no tipo que ela ja tinha", async () => {
      const original = await artifacts.save(
        Artifact.create({
          userId: USER,
          type: "youtube_transcript",
          name: "Video",
          data: { body: "fala 1" },
        }),
      );

      const { artifact } = await workspace.updateArtifact({ userId: USER, id: original.id, content: "fala 1 e 2" });

      expect(artifact.type).toBe("youtube_transcript");
      expect(artifact.data).toEqual({ body: "fala 1 e 2" });
    });

    test("content num artefato que nao e de texto livre e recusado", async () => {
      const sleep = await artifacts.save(
        Artifact.create({
          userId: USER,
          type: "sleep",
          data: { trackedSleepTime: 420, score: 80, date: "2026-12-10" },
        }),
      );

      await expect(workspace.updateArtifact({ userId: USER, id: sleep.id, content: "texto" })).rejects.toThrow(/free text/i);
    });

    test("o sono mescla so os campos ditos: zero vale e o resto fica", async () => {
      const sleep = await artifacts.save(
        Artifact.create({
          userId: USER,
          type: "sleep",
          data: { trackedSleepTime: 420, score: 80, date: "2026-12-10", awakenings: 2 },
        }),
      );

      const { artifact } = await workspace.updateArtifact({ userId: USER, id: sleep.id, sleep: { score: 90, awakenings: 0 } });

      expect(artifact.data).toEqual({ trackedSleepTime: 420, score: 90, date: "2026-12-10", awakenings: 0 });
    });

    test("uma noite nao pode tomar a data de outra noite do mesmo dono", async () => {
      await artifacts.save(Artifact.create({ userId: USER, type: "sleep", data: { trackedSleepTime: 400, score: 70, date: "2026-12-09" } }));
      const other = await artifacts.save(
        Artifact.create({ userId: USER, type: "sleep", data: { trackedSleepTime: 420, score: 80, date: "2026-12-10" } }),
      );

      await expect(
        workspace.updateArtifact({ userId: USER, id: other.id, sleep: { date: "2026-12-09" } }),
      ).rejects.toBeInstanceOf(ArtifactValidationError);
    });

    test("recusa o artefato de outro usuario, e a repeticao da edicao nao muda nada", async () => {
      const theirs = await artifacts.save(textArtifact(OTHER_USER, "alheio"));
      const mine = await artifacts.save(textArtifact(USER, "meu"));

      await expect(workspace.updateArtifact({ userId: USER, id: theirs.id, name: "x" })).rejects.toThrow(/not found/i);
      await workspace.updateArtifact({ userId: USER, id: mine.id, name: "Novo nome" });
      const again = await workspace.updateArtifact({ userId: USER, id: mine.id, name: "Novo nome" });
      expect(again.changed).toBe(false);
      expect(await countRows(ctx.db, "artifacts", "id = ? AND revision = 2", [mine.id])).toBe(1);
    });

    test("o conflito de revisao de uma escrita atrasada e lido de novo uma vez", async () => {
      const mine = await artifacts.save(textArtifact(USER, "meu"));
      // Outra escrita muda o artefato entre a leitura e a gravacao: o espaco de trabalho le de novo e aplica.
      let reads = 0;
      const racing = new AgentWorkspace({
        tasks,
        artifacts: Object.assign(Object.create(artifacts) as SqliteArtifactRepository, {
          findById: async (id: string) => {
            const found = await artifacts.findById(id);
            reads += 1;
            if (found && reads === 1) await artifacts.update(found.revise({ name: "Outra" }), USER, found.revision);
            return found;
          },
        }),
        taskCards: new SqliteTaskCardQuery(ctx.db),
        projects: new SqliteProjectQuery(ctx.db),
        batchWriter: new SqliteEntityBatchWriter(ctx.db),
      });

      const { artifact } = await racing.updateArtifact({ userId: USER, id: mine.id, tags: ["a"] });

      expect(reads).toBe(2);
      expect(artifact.name).toBe("Outra");
      expect(artifact.tags).toEqual(["a"]);
      expect(EntityBatchConflictError).toBeDefined();
      expect((await selectRows(ctx.db, "SELECT revision FROM artifacts WHERE id = ?", [mine.id]))[0]).toEqual({ revision: 3 });
    });
  });

  describe("applyChanges", () => {
    const apply = (call: string, changes: Parameters<AgentWorkspace["applyChanges"]>[0] extends infer T ? Omit<T, "userId" | "runId" | "writeKey"> : never, userId = USER) =>
      workspace.applyChanges({ userId, runId: "run-1", writeKey: (slot) => `${call}:${slot}`, ...changes });
    const humanTasks = (where = "1") => countRows(ctx.db, "tasks", `actor = 'human' AND ${where}`);

    test("a refeicao nasce com o alimento ligado, no mesmo lote, os dois com a execucao e uma chave por posicao", async () => {
      const result = await apply("call-1", {
        tasks: [{ name: "Almoco", kind: "meal", foods: "arroz, feijao e bife", foodName: "Prato feito" }],
      });

      const [task] = await selectRows<{ id: string; name: string; kind: string; created_by_run_id: string; idempotency_key: string }>(
        ctx.db, "SELECT id, name, kind, created_by_run_id, idempotency_key FROM tasks WHERE actor = 'human'");
      const [food] = await selectRows<{ id: string; name: string; type: string; created_by_run_id: string; idempotency_key: string; data: string }>(
        ctx.db, "SELECT id, name, type, created_by_run_id, idempotency_key, data FROM artifacts WHERE created_by_run_id = 'run-1'");
      expect(task).toMatchObject({ name: "Prato feito", kind: "meal", created_by_run_id: "run-1", idempotency_key: "call-1:0" });
      expect(food).toMatchObject({ name: "Prato feito", type: "food", created_by_run_id: "run-1", idempotency_key: "call-1:1" });
      expect(JSON.parse(food?.data ?? "{}")).toMatchObject({ description: "arroz, feijao e bife", generation: { status: "pending" } });
      const links = await selectRows<{ task_id: string; artifact_id: string; relation: string }>(
        ctx.db, "SELECT task_id, artifact_id, relation FROM task_artifact_relation WHERE task_id = ?", [task?.id]);
      expect(links).toEqual([{ task_id: task?.id, artifact_id: food?.id, relation: "creates" }]);
      expect(result.touched).toEqual([
        { kind: "task", id: task?.id, name: "Prato feito", operation: "create", linkedTo: [{ kind: "artifact", id: food?.id }] },
        { kind: "artifact", id: food?.id, name: "Prato feito", artifactType: "food", operation: "create", linkedTo: [{ kind: "task", id: task?.id }] },
      ]);
      expect(result.replayed).toBe(false);
    });

    test("a nota nasce ligada a tarefa nova do lote (pela posicao) e a uma tarefa que ja existe (pelo id)", async () => {
      const existing = await tasks.save(trackedTask(USER, "Reuniao"));

      const result = await apply("call-1", {
        tasks: [{ name: "Preparar a pauta", status: "todo" }],
        notes: [
          { name: "Pauta", content: "# Pauta\n- item", taskIndex: 0 },
          { name: "Ata anterior", content: "texto", taskId: existing.id },
        ],
      });

      const newTask = (await selectRows<{ id: string }>(ctx.db, "SELECT id FROM tasks WHERE name = 'Preparar a pauta'"))[0];
      const links = await selectRows<{ task_id: string; relation: string; name: string }>(
        ctx.db,
        "SELECT r.task_id, r.relation, a.name FROM task_artifact_relation r JOIN artifacts a ON a.id = r.artifact_id ORDER BY a.name");
      expect(links).toEqual([
        { task_id: existing.id, relation: "creates", name: "Ata anterior" },
        { task_id: newTask?.id, relation: "creates", name: "Pauta" },
      ]);
      expect(result.taskIds).toEqual([newTask?.id]);
      expect(result.touched.filter((entity) => entity.operation === "update").map((entity) => entity.id)).toEqual([existing.id]);
    });

    test("subtaskOf poe a tarefa sob a principal da mesma lista", async () => {
      await apply("call-1", { tasks: [{ name: "Viagem", status: "todo" }, { name: "Comprar passagem", status: "todo", subtaskOf: 0 }] });

      const rows = await selectRows<{ name: string; parent: string }>(
        ctx.db,
        "SELECT child.name AS name, parent.name AS parent FROM task_task_relation r JOIN tasks child ON child.id = r.to_task_id JOIN tasks parent ON parent.id = r.from_task_id");
      expect(rows).toEqual([{ name: "Comprar passagem", parent: "Viagem" }]);
    });

    test("repetir a chamada devolve as mesmas linhas e nao grava de novo", async () => {
      const input = { tasks: [{ name: "Almoco", kind: "meal" as const, foods: "arroz" }], notes: [{ name: "Nota", content: "oi", taskIndex: 0 }] };
      const first = await apply("call-1", input);
      const before = await humanTasks();

      const again = await apply("call-1", input);

      expect(again.replayed).toBe(true);
      expect(again.taskIds).toEqual(first.taskIds);
      expect(again.noteIds).toEqual(first.noteIds);
      expect(again.touched).toEqual(first.touched);
      expect(await humanTasks()).toBe(before);
      expect(await countRows(ctx.db, "artifacts", "created_by_run_id = 'run-1'")).toBe(2);
    });

    test("outra chamada da mesma execucao cria outras linhas", async () => {
      await apply("call-1", { tasks: [{ name: "A", status: "todo" }] });
      await apply("call-2", { tasks: [{ name: "A", status: "todo" }] });

      expect(await humanTasks()).toBe(2);
    });

    test("duas escritas atrasadas da mesma chamada gravam uma vez so", async () => {
      const input = { tasks: [{ name: "Almoco", kind: "meal" as const, foods: "arroz" }] };

      const [one, two] = await Promise.all([apply("call-1", input), apply("call-1", input)]);

      expect(await humanTasks()).toBe(1);
      expect(await countRows(ctx.db, "artifacts", "created_by_run_id = 'run-1'")).toBe(1);
      expect(one.taskIds).toEqual(two.taskIds);
      expect([one.replayed, two.replayed].sort()).toEqual([false, true]);
    });

    test("o lote e atomico: uma ligacao que falha desfaz tarefas e artefatos que o lote ja trazia", async () => {
      await expect(
        apply("call-1", {
          tasks: [{ name: "Almoco", kind: "meal", foods: "arroz" }],
          notes: [{ name: "Nota", content: "oi", taskId: "nao-existe" }],
        }),
      ).rejects.toThrow(/not found/i);

      expect(await humanTasks()).toBe(0);
      expect(await countRows(ctx.db, "artifacts", "created_by_run_id = 'run-1'")).toBe(0);
    });

    test("o lote e atomico na gravacao: uma falha depois de tudo escrito desfaz tarefas, artefatos, ligacoes, edicoes e o job do alimento", async () => {
      const mine = await tasks.save(trackedTask(USER, "Minha"));
      const writer = new SqliteEntityBatchWriter(ctx.db);
      // `afterWrite` roda na transacao do escritor, depois das tarefas, dos artefatos, das relacoes e da geracao do alimento.
      const failing = new AgentWorkspace({
        tasks,
        artifacts,
        taskCards: new SqliteTaskCardQuery(ctx.db),
        projects: new SqliteProjectQuery(ctx.db),
        batchWriter: {
          commit: (batch) =>
            writer.commit({
              ...batch,
              afterWrite: async () => {
                throw new Error("boom");
              },
            }),
        },
      });

      await expect(
        failing.applyChanges({
          userId: USER,
          runId: "run-1",
          writeKey: (slot) => `call-1:${slot}`,
          tasks: [{ name: "Almoco", kind: "meal", foods: "arroz" }],
          notes: [{ name: "Nota", content: "oi", taskId: mine.id }],
          taskEdits: [{ id: mine.id, status: "done" }],
        }),
      ).rejects.toThrow("boom");

      expect(await countRows(ctx.db, "tasks")).toBe(1);
      expect(await countRows(ctx.db, "artifacts", "created_by_run_id IS NOT NULL")).toBe(0);
      expect(await countRows(ctx.db, "task_artifact_relation")).toBe(0);
      expect(await countRows(ctx.db, "jobs")).toBe(0);
      expect(await tasks.findById(mine.id)).toMatchObject({ status: "todo", revision: mine.revision });

      // Sem a falha, a mesma chamada grava tudo: as chaves nao ficaram presas a uma gravacao que nao houve.
      await workspace.applyChanges({
        userId: USER,
        runId: "run-1",
        writeKey: (slot) => `call-1:${slot}`,
        tasks: [{ name: "Almoco", kind: "meal", foods: "arroz" }],
        notes: [{ name: "Nota", content: "oi", taskId: mine.id }],
        taskEdits: [{ id: mine.id, status: "done" }],
      });
      expect(await humanTasks("created_by_run_id = 'run-1'")).toBe(1);
      // A refeicao nao abre job nem pedido no app.db: a execucao food-generation nasce no agents.db (S14b).
      expect(await countRows(ctx.db, "jobs")).toBe(0);
    });

    test("uma recusa ao preparar o lote (o projeto de outro usuario) derruba tudo antes de gravar", async () => {
      await ctx.db.transaction((tx) => insertProject(tx, { id: "p9", userId: OTHER_USER, name: "Alheio", personal: false }));
      const mine = await tasks.save(trackedTask(USER, "Minha"));

      await expect(
        apply("call-1", {
          tasks: [{ name: "Nova", status: "todo" }, { name: "Invasora", status: "todo", projectId: "p9" }],
          taskEdits: [{ id: mine.id, name: "Renomeada" }],
        }),
      ).rejects.toBeInstanceOf(ProjectNotFoundError);

      expect(await humanTasks()).toBe(1);
      expect((await tasks.findById(mine.id))?.name).toBe("Minha");
    });

    test("a edicao de tarefa e artefato entra no mesmo lote das criacoes, e a revisao conflitante o desfaz", async () => {
      const mine = await tasks.save(trackedTask(USER, "Minha"));
      const note = await artifacts.save(textArtifact(USER, "antigo"));

      const result = await apply("call-1", {
        tasks: [{ name: "Nova", status: "todo" }],
        taskEdits: [{ id: mine.id, status: "done", subtasks: [{ name: "Parte 1" }] }],
        artifactEdits: [{ id: note.id, content: "novo" }],
      });

      expect((await tasks.findById(mine.id))?.status).toBe("done");
      expect((await artifacts.findById(note.id))?.data).toEqual({ body: "novo" });
      expect(await humanTasks("name = 'Parte 1' AND status = 'todo'")).toBe(1);
      expect(result.touched.map((entity) => `${entity.operation}:${entity.kind}`).sort()).toEqual(
        ["create:task", "create:task", "update:artifact", "update:task"].sort(),
      );
      const keys = await selectRows<{ idempotency_key: string }>(ctx.db, "SELECT idempotency_key FROM tasks WHERE created_by_run_id = 'run-1' ORDER BY idempotency_key");
      expect(keys).toEqual([{ idempotency_key: "call-1:0" }, { idempotency_key: "call-1:1" }]);

      await expect(
        apply("call-2", { tasks: [{ name: "Outra", status: "todo" }], taskEdits: [{ id: "nao-existe", name: "x" }] }),
      ).rejects.toThrow(/not found/i);
      expect(await humanTasks("name = 'Outra'")).toBe(0);
    });

    test("so edita o que e do usuario e de pessoa; a repeticao de uma edicao ja feita nao conflita", async () => {
      const theirs = await tasks.save(trackedTask(OTHER_USER, "Alheia"));
      const mine = await tasks.save(trackedTask(USER, "Minha"));

      await expect(apply("call-1", { taskEdits: [{ id: theirs.id, name: "x" }] })).rejects.toThrow(/not found/i);
      await apply("call-2", { taskEdits: [{ id: mine.id, status: "done" }] });
      const again = await apply("call-2", { taskEdits: [{ id: mine.id, status: "done" }] });

      expect(again.touched).toEqual([expect.objectContaining({ kind: "task", id: mine.id, operation: "update" })]);
      expect((await tasks.findById(mine.id))?.revision).toBe(mine.revision + 1);
    });

    test("o conflito de revisao na gravacao desfaz o lote inteiro, e uma escrita de outro so uma vez e lida de novo", async () => {
      const mine = await tasks.save(trackedTask(USER, "Minha"));
      const writer = new SqliteEntityBatchWriter(ctx.db);
      let commits = 0;
      const bumping = (times: number) =>
        new AgentWorkspace({
          tasks,
          artifacts,
          taskCards: new SqliteTaskCardQuery(ctx.db),
          projects: new SqliteProjectQuery(ctx.db),
          batchWriter: {
            commit: async (batch) => {
              commits += 1;
              if (commits <= times) {
                const latest = await tasks.findById(mine.id);
                if (latest) await tasks.update(latest.revise({ description: `outro ${commits}` }), USER, latest.revision);
              }
              return writer.commit(batch);
            },
          },
        });
      const changes = {
        userId: USER,
        runId: "run-1",
        writeKey: (slot: number) => `call-1:${slot}`,
        tasks: [{ name: "Nova", status: "todo" as const }],
        taskEdits: [{ id: mine.id, name: "Renomeada" }],
      };

      await expect(bumping(2).applyChanges(changes)).rejects.toBeInstanceOf(EntityBatchConflictError);
      expect(await humanTasks("name = 'Nova'")).toBe(0);
      expect((await tasks.findById(mine.id))?.name).toBe("Minha");

      commits = 0;
      await bumping(1).applyChanges(changes);
      expect(await humanTasks("name = 'Nova'")).toBe(1);
      expect(await tasks.findById(mine.id)).toMatchObject({ name: "Renomeada", description: "outro 1" });
    });

    test("recusa referencias de posicao invalidas e a nota com dois destinos, sem gravar nada", async () => {
      await expect(apply("c1", { tasks: [{ name: "A", status: "todo", subtaskOf: 0 }] })).rejects.toThrow(/subtaskOf/);
      await expect(apply("c2", { tasks: [{ name: "A", status: "todo" }], notes: [{ name: "n", content: "c", taskIndex: 3 }] })).rejects.toThrow(/taskIndex/);
      await expect(apply("c3", { tasks: [{ name: "A", status: "todo" }], notes: [{ name: "n", content: "c", taskIndex: 0, taskId: "x" }] })).rejects.toThrow(/one of/);
      await expect(
        apply("c4", { tasks: [{ name: "A", status: "todo", subtaskOf: 1 }, { name: "B", status: "todo", subtaskOf: 0 }] }),
      ).rejects.toThrow(/its own subtask/);
      expect(await humanTasks()).toBe(0);
    });
  });
});
