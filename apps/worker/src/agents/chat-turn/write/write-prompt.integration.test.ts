import { AgentWorkspace } from "@repo/domain";
import {
  SqliteArtifactRepository,
  SqliteEntityBatchWriter,
  SqliteProjectQuery,
  SqliteRecurrenceRepository,
  SqliteTaskCardQuery,
  SqliteTaskRepository,
  SqliteWorkoutCatalog,
} from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { createDomainCapability } from "../../domain-capability/domain-capability";
import { WRITE_EXAMPLE_TASK_ID, WRITE_EXAMPLES, writeInstructions } from "./write-prompt";

/**
 * O prompt e a ferramenta nao saem de sincronia: os argumentos que o prompt mostra ao modelo como exemplo passam pelo
 * `apply_changes` de verdade (validacao e gravacao) e entram. Se um campo mudar na ferramenta, este teste fica vermelho.
 */
const origins = { current: async () => "model" as const, markOutsideRead: async () => {} };
let app: SqliteTestContext;
let workspace: AgentWorkspace;

beforeAll(async () => {
  app = await createSqliteTestContext();
  workspace = new AgentWorkspace({
    tasks: new SqliteTaskRepository(app.db),
    artifacts: new SqliteArtifactRepository(app.db),
    taskCards: new SqliteTaskCardQuery(app.db),
    projects: new SqliteProjectQuery(app.db),
    recurrences: new SqliteRecurrenceRepository(app.db),
    workouts: new SqliteWorkoutCatalog(app.db),
    batchWriter: new SqliteEntityBatchWriter(app.db),
  });
}, 60_000);
afterAll(async () => {
  await app?.stop();
});
beforeEach(async () => {
  await app.reset();
});

const apply = (args: unknown) => {
  const tool = createDomainCapability({ workspace, userId: "user-a", runId: "run-1", origins }).tools?.find((candidate) => candidate.name === "apply_changes");
  if (!tool) throw new Error("sem apply_changes");
  return tool.execute("call-1", args as never, new AbortController().signal);
};

describe("os exemplos do prompt do agente de escrita", () => {
  test("estao no prompt como JSON, do jeito que a ferramenta os recebe", () => {
    const prompt = writeInstructions();
    expect(prompt).toContain(JSON.stringify(WRITE_EXAMPLES.create, null, 2));
    expect(prompt).toContain(JSON.stringify(WRITE_EXAMPLES.edit, null, 2));
  });

  test("o exemplo de criar passa pelo apply_changes: refeicao com alimento, tarefa, nota ligada a ela e serie", async () => {
    await apply(WRITE_EXAMPLES.create);

    expect((await app.query("SELECT 1 FROM tasks WHERE kind = 'meal'")).rowCount).toBe(1);
    expect((await app.query("SELECT 1 FROM artifacts WHERE type = 'food'")).rowCount).toBe(1);
    expect((await app.query("SELECT 1 FROM artifacts WHERE type = 'text'")).rowCount).toBe(1);
    expect((await app.query("SELECT 1 FROM task_artifact_relation")).rowCount).toBeGreaterThanOrEqual(2);
    expect((await app.query("SELECT 1 FROM recurrences")).rowCount).toBe(1);
  });

  test("o exemplo de alterar passa pelo apply_changes quando o id e o de um candidato", async () => {
    app.database.handle.exec(`
      INSERT INTO projects (id, user_id, name, personal, glyph) VALUES ('PA1', 'user-a', 'diario', 1, 'wave');
      INSERT INTO tasks (id, project_id, user_id, kind, status, name) VALUES ('${WRITE_EXAMPLE_TASK_ID}', 'PA1', 'user-a', 'common', 'todo', 'Pagar o aluguel');
    `);

    await apply(WRITE_EXAMPLES.edit);

    const row = await app.query<{ status: string }>("SELECT status FROM tasks WHERE id = ?", [WRITE_EXAMPLE_TASK_ID]);
    expect(row.rows[0]?.status).toBe("done");
  });
});
