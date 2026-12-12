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
});
