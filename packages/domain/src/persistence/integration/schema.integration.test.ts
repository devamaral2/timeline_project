import { ulid } from "ulid";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { Task, TaskValidationError } from "../..";
import { sql } from "@repo/sqlite";
import { createSqliteTestContext, type SqliteTestContext } from "../../testing/sqlite-test-context";

type Row = Record<string, unknown>;

/** O que o SQLite guarda: JSON em texto e booleano em 0 ou 1 (o `sql.unsafe` recusa objeto e lista soltos). */
function stored(value: unknown): unknown {
  return typeof value === "object" && value !== null ? JSON.stringify(value) : value;
}

describe("banco novo (SQLite): checks, restricoes e indices", () => {
  let ctx: SqliteTestContext;
  const run = (text: string, params: unknown[] = []) => ctx.db.execute(sql.unsafe(text, params.map(stored)));
  const rowsOf = (text: string, params: unknown[] = []) => ctx.db.all<Row>(sql.unsafe(text, params.map(stored)));

  beforeAll(async () => {
    ctx = await createSqliteTestContext();
  }, 60000);

  beforeEach(async () => {
    await ctx.reset();
  });

  afterAll(async () => {
    await ctx?.stop();
  });

  async function insert(table: string, row: Row): Promise<void> {
    const columns = Object.keys(row);
    const placeholders = columns.map((_, index) => `$${index + 1}`).join(", ");
    await run(
      `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${placeholders})`,
      columns.map((column) => row[column]),
    );
  }

  /** O `diario` do usuario, criado na primeira necessidade: toda tarefa e serie precisa de um projeto. */
  async function personalProject(userId: string): Promise<string> {
    const [found] = await rowsOf("SELECT id FROM projects WHERE user_id = $1 AND personal", [userId]);
    if (found) return found.id as string;
    const id = ulid();
    await insert("projects", { id, user_id: userId, name: "diario", personal: true, glyph: "wave" });
    return id;
  }

  async function task(overrides: Row = {}): Promise<string> {
    const id = (overrides.id as string | undefined) ?? ulid();
    const userId = (overrides.user_id as string | undefined) ?? "user-1";
    await insert("tasks", {
      id, user_id: userId, project_id: await personalProject(userId), kind: "common", name: "Tarefa", ...overrides,
    });
    return id;
  }


  async function artifact(overrides: Row = {}): Promise<string> {
    const id = (overrides.id as string | undefined) ?? ulid();
    await insert("artifacts", { id, user_id: "user-1", type: "text", name: "Artefato", ...overrides });
    return id;
  }

  async function recurrence(): Promise<string> {
    const id = ulid();
    await insert("recurrences", {
      id,
      user_id: "user-1",
      project_id: await personalProject("user-1"),
      freq: "daily",
      time_of_day: "18:00",
      starts_on: "2026-11-01",
      template: "{}",
    });
    return id;
  }

  const count = async (table: string) => (await rowsOf(`SELECT count(*) AS n FROM ${table}`))[0]?.n as number;

  test("a migration cria exatamente as 28 tabelas", async () => {
    const rows = await rowsOf(
      "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'schema_migrations' ORDER BY name",
    );

    expect(rows.map((row) => row.name)).toEqual([
      "artifact_artifact_relation",
      "artifact_tags",
      "artifact_types",
      "artifacts",
      "custom_providers",
      "external_write_permissions",
      "external_write_requests",
      "idempotency_keys",
      "machine_model_requests",
      "machine_orders",
      "machines",
      "model_preferences",
      "person_agents",
      "person_skills",
      "project_colors",
      "project_glyph_categories",
      "project_glyphs",
      "projects",
      "recurrence_exceptions",
      "recurrences",
      "router_model_preferences",
      "tags",
      "task_artifact_relation",
      "task_tags",
      "task_task_relation",
      "tasks",
      "vault_keys",
      "vault_saves",
    ]);
  });

  describe("projects: nome, personal, marca e a chave das tarefas", () => {
    const project = (overrides: Row = {}) =>
      insert("projects", { id: ulid(), user_id: "user-1", name: "timeline_project", glyph: "knot", ...overrides });

    test("o glifo e obrigatorio, e glifo e cor sao do catalogo", async () => {
      await expect(project({ glyph: null })).rejects.toThrow(/NOT NULL constraint failed: projects.glyph/);
      await expect(project({ glyph: "inexistente" })).rejects.toThrow(/FOREIGN KEY constraint failed/);
      await expect(project({ color: "red" })).rejects.toThrow(/FOREIGN KEY constraint failed/);
      await expect(project({ hue: 360 })).rejects.toThrow(/CHECK constraint failed/);
      await project({ glyph: "rocket", glyph_chosen: true, color: "neutral", hue: null });
    });

    test("o nome tem de 1 a 60 caracteres e nao leva espaco nas pontas", async () => {
      await project({ name: "a" });
      await project({ name: "x".repeat(60) });

      await expect(project({ name: "" })).rejects.toThrow(/projects_name_shape/);
      await expect(project({ name: "x".repeat(61) })).rejects.toThrow(/projects_name_shape/);
      await expect(project({ name: " espaco" })).rejects.toThrow(/projects_name_shape/);
      await expect(project({ name: "espaco " })).rejects.toThrow(/projects_name_shape/);
    });

    test("o nome e unico por usuario sem distinguir maiusculas", async () => {
      await project({ name: "Braid" });

      await expect(project({ name: "braid" })).rejects.toThrow(/UNIQUE constraint failed/);
      await project({ name: "braid", user_id: "user-2" });
    });

    test("cada usuario tem no maximo um personal, e o nome dele e diario", async () => {
      await project({ name: "diario", personal: true });

      // O SQLite nomeia so o CHECK; o indice unico aparece pelas colunas.
      await expect(project({ name: "diario", personal: true })).rejects.toThrow(/UNIQUE constraint failed/);
      await expect(project({ name: "outro", personal: true, user_id: "user-2" })).rejects.toThrow(/projects_personal_name/);
      await project({ name: "diario", personal: true, user_id: "user-2" });
    });

    test("a tarefa e a serie exigem projeto, e um projeto com tarefa nao se apaga", async () => {
      await expect(
        insert("tasks", { id: ulid(), user_id: "user-1", kind: "common", name: "Sem projeto" }),
      ).rejects.toThrow(/NOT NULL constraint failed: tasks.project_id/);
      await expect(
        insert("recurrences", { id: ulid(), user_id: "user-1", freq: "daily", time_of_day: "18:00", starts_on: "2026-11-01", template: "{}" }),
      ).rejects.toThrow(/NOT NULL constraint failed: recurrences.project_id/);
      await expect(
        insert("tasks", { id: ulid(), user_id: "user-1", project_id: ulid(), kind: "common", name: "Projeto que nao existe" }),
      ).rejects.toThrow(/FOREIGN KEY constraint failed/);

      await task();
      await recurrence();
      await expect(run("DELETE FROM projects")).rejects.toThrow(/FOREIGN KEY constraint failed/);
    });
  });

  describe("tasks: tipo e status so de pessoa", () => {
    test("aceita os tipos de pessoa e recusa qualquer tipo de agente", async () => {
      for (const kind of ["common", "meal", "sleep", "training"]) await task({ kind });

      for (const kind of ["request", "chat", "step", "save_content", "save_content_with_transcription", "cron", "cron_run", "deploy"]) {
        await expect(task({ kind }), kind).rejects.toThrow(/tasks_kind_valid/);
      }
    });

    test("tarefa pode nao ter status: e a tarefa de referencia", async () => {
      const id = await task({ status: null });

      const rows = await rowsOf("SELECT status, priority, revision FROM tasks WHERE id = $1", [id]);
      expect(rows[0]).toEqual({ status: null, priority: "medium", revision: 1 });
    });

    test("so os status de pessoa", async () => {
      for (const status of ["todo", "reserved", "done", "cancel"]) await task({ status });

      for (const status of ["toDefine", "doing", "inHold", "missed"]) {
        await expect(task({ status }), status).rejects.toThrow(/tasks_status_valid/);
      }

      for (const status of ["preparing", "queued", "starting", "running", "waiting", "awaiting_transcription", "completed", "interrupted", "failed", "cancelled", "rolled_back", "scheduled"]) {
        await expect(task({ status }), status).rejects.toThrow(/tasks_status_valid/);
      }
    });

    test("nao ha mais coluna de executor nem de situacao", async () => {
      const columns = (await rowsOf("SELECT name FROM pragma_table_info('tasks')")).map((row) => row.name);

      expect(columns).not.toContain("actor");
      expect(columns).not.toContain("situation");
      await expect(task({ actor: "human" })).rejects.toThrow(/no column named actor/);
      await expect(task({ situation: "reviewed" })).rejects.toThrow(/no column named situation/);
    });

    test("prioridade fora do conjunto e recusada", async () => {
      await expect(task({ priority: "normal" })).rejects.toThrow(/tasks_priority_valid/);
    });
  });

  describe("tasks: datas", () => {
    test("o fim planejado nao vem antes do inicio", async () => {
      await expect(
        task({ started_at: "2026-11-14T10:00:00Z", estimated_finish_at: "2026-11-14T09:00:00Z" }),
      ).rejects.toThrow(/tasks_block_span/);
    });

    test("fora da tarefa longa o bloco dura no maximo 31 dias", async () => {
      await task({ started_at: "2026-11-01T10:00:00Z", estimated_finish_at: "2026-12-02T10:00:00Z" });

      await expect(
        task({ started_at: "2026-11-01T10:00:00Z", estimated_finish_at: "2026-12-02T10:00:01Z" }),
      ).rejects.toThrow(/tasks_block_span/);
    });

    test("concluir antes do inicio planejado e valido", async () => {
      await task({ status: "done", started_at: "2026-11-15T10:00:00Z", finished_at: "2026-11-14T08:00:00Z" });
    });

    test("so o prazo, sem inicio, e valido", async () => {
      await task({ status: "todo", estimated_finish_at: "2026-11-20T23:00:00Z" });
    });

    // Um CHECK do SQLite nao aceita subconsulta, entao o intervalo de cada aviso saiu do banco e fica no dominio.
    // O banco so confere que a coluna e uma lista JSON.
    test("os avisos ficam entre 1 minuto e 30 dias: o dominio recusa, o banco so exige uma lista", async () => {
      await task({ started_at: "2026-11-14T10:00:00Z", notify_offsets_minutes: [10, 43200] });
      const reference = { name: "Tarefa", startedAt: new Date("2026-11-14T10:00:00Z") };

      expect(() => Task.create({ userId: "user-1", ...reference, notifyOffsetsMinutes: [0] as never })).toThrow(TaskValidationError);
      expect(() => Task.create({ userId: "user-1", ...reference, notifyOffsetsMinutes: [43201] as never })).toThrow(TaskValidationError);
      await expect(task({ notify_offsets_minutes: "{}" })).rejects.toThrow(/tasks_notify_offsets_array/);
      await expect(task({ notify_offsets_minutes: "nao e json" })).rejects.toThrow(/tasks_notify_offsets_array/);
    });
  });

  describe("tasks: tarefa longa", () => {
    const long = (overrides: Row = {}) => task({ long_running: true, status: "todo", ...overrides });

    test("aceita meses de duracao e inicio real depois do prazo", async () => {
      await long({ started_at: "2026-11-01T10:00:00Z", estimated_finish_at: "2027-03-01T10:00:00Z" });
      await long({ started_at: "2026-11-20T10:00:00Z", estimated_finish_at: "2026-11-10T10:00:00Z" });
      await long();
    });

    test("e sempre com status e sem serie; pode ser reservada", async () => {
      const series = await recurrence();

      await expect(long({ status: null })).rejects.toThrow(/tasks_long_running_shape/);
      await long({ status: "reserved" });
      await expect(long({ recurrence_id: series, occurrence_on: "2026-11-14" })).rejects.toThrow(
        /tasks_long_running_shape/,
      );
    });

    test("sem prazo nao tem aviso; com prazo tem", async () => {
      await long({ estimated_finish_at: "2026-12-20T10:00:00Z", notify_offsets_minutes: [1440] });

      await expect(long({ notify_offsets_minutes: [1440] })).rejects.toThrow(/tasks_long_running_notify/);
    });
  });

  describe("tasks: serie", () => {
    test("ocorrencia precisa do dia", async () => {
      const series = await recurrence();

      await expect(task({ recurrence_id: series })).rejects.toThrow(/tasks_occurrence_requires_day/);
    });

    test("uma ocorrencia por dia, e a apagada continua ocupando o dia", async () => {
      const series = await recurrence();
      await task({ recurrence_id: series, occurrence_on: "2026-11-14", deleted_at: "2026-11-14T12:00:00Z" });
      await task({ recurrence_id: series, occurrence_on: "2026-11-15" });

      await expect(task({ recurrence_id: series, occurrence_on: "2026-11-14" })).rejects.toThrow(
        /UNIQUE constraint failed: tasks.recurrence_id, tasks.occurrence_on/,
      );
    });

    test("apagar a regra nao apaga as ocorrencias: so tira o vinculo", async () => {
      const series = await recurrence();
      const id = await task({ recurrence_id: series, occurrence_on: "2026-11-14" });

      await run("DELETE FROM recurrences WHERE id = $1", [series]);

      const rows = await rowsOf("SELECT recurrence_id, occurrence_on FROM tasks WHERE id = $1", [id]);
      expect(rows[0]).toEqual({ recurrence_id: null, occurrence_on: "2026-11-14" });
    });
  });

  describe("artifacts", () => {
    test("so alimento e exercicio podem ser globais", async () => {
      await artifact({ user_id: null, type: "food", name: "Arroz" });
      await artifact({ user_id: null, type: "workout", name: "Agachamento", data: { code: "squat" } });

      await expect(artifact({ user_id: null, type: "text" })).rejects.toThrow(/artifacts_global_only_catalog/);
      await expect(artifact({ type: "note" })).rejects.toThrow(/artifacts_type_valid/);
      await artifact({ type: "whatsapp_summary", name: "Conversas de hoje" });
    });

    test("o codigo do exercicio global e unico", async () => {
      await artifact({ user_id: null, type: "workout", name: "Agachamento", data: { code: "squat" } });

      await expect(
        artifact({ user_id: null, type: "workout", name: "Agachamento livre", data: { code: "squat" } }),
      ).rejects.toThrow(/UNIQUE constraint failed: index 'artifacts_workout_code_unique'/);
    });

    test("um artefato vivo por arquivo de skill ou agente", async () => {
      const first = await artifact({ type: "skill", name: "Agenda", data: { path: "hermes/skills/agenda/SKILL.md" } });

      await expect(
        artifact({ type: "skill", name: "Agenda", data: { path: "hermes/skills/agenda/SKILL.md" } }),
      ).rejects.toThrow(/UNIQUE constraint failed: index 'artifacts_agent_file_unique'/);

      await run("UPDATE artifacts SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = $1", [first]);
      await artifact({ type: "skill", name: "Agenda", data: { path: "hermes/skills/agenda/SKILL.md" } });
    });

    test("data e sempre um objeto", async () => {
      await expect(artifact({ data: "[]" })).rejects.toThrow(/artifacts_data_object/);
    });
  });

  describe("relacoes entre tarefas", () => {
    const relate = (from: string, to: string, relation: string) =>
      insert("task_task_relation", { from_task_id: from, to_task_id: to, relation });

    test("uma tarefa tem uma so principal e pode ter varias subtarefas", async () => {
      const [first, second, shared, after, other] = [await task(), await task(), await task(), await task(), await task()];

      await relate(first, shared, "subtask");
      await relate(shared, after, "subtask");
      await relate(shared, other, "subtask");
      await expect(relate(second, shared, "subtask")).rejects.toThrow(/UNIQUE constraint failed: task_task_relation.to_task_id/);

      expect(await count("task_task_relation")).toBe(3);
    });

    test("o mesmo par pode ter relacoes de tipos diferentes, mas nao a mesma duas vezes", async () => {
      const [a, b] = [await task(), await task()];
      await relate(a, b, "subtask");
      await relate(a, b, "follow_up");
      await relate(a, b, "generates");

      await expect(relate(a, b, "generates")).rejects.toThrow(/UNIQUE constraint failed: task_task_relation\.(from_task_id|to_task_id), task_task_relation\.relation/);
    });

    test("uma tarefa nao se relaciona consigo mesmo, e o tipo e do conjunto", async () => {
      const [a, b] = [await task(), await task()];

      await expect(relate(a, a, "subtask")).rejects.toThrow(/task_task_not_self/);
      await expect(relate(a, b, "parent")).rejects.toThrow(/task_task_relation_valid/);
    });

    test("os tipos antigos precedes e blocks nao existem mais", async () => {
      const [a, b] = [await task(), await task()];

      await expect(relate(a, b, "precedes")).rejects.toThrow(/task_task_relation_valid/);
      await expect(relate(a, b, "blocks")).rejects.toThrow(/task_task_relation_valid/);
      for (const relation of ["generates", "updates", "deletes", "step", "subtask", "follow_up"]) {
        await relate(a, b, relation);
      }
      expect(await count("task_task_relation")).toBe(6);
    });

    test("cada continuacao tem um so primeiro pedido", async () => {
      const [first, other, followUp] = [await task(), await task(), await task()];
      await relate(first, followUp, "follow_up");

      await expect(relate(other, followUp, "follow_up")).rejects.toThrow(/UNIQUE constraint failed: task_task_relation.to_task_id/);
    });

    test("apagar fisicamente uma ponta leva a relacao, e nao a outra ponta", async () => {
      const [project, session] = [await task(), await task()];
      await relate(project, session, "subtask");

      await run("DELETE FROM tasks WHERE id = $1", [project]);

      expect(await count("task_task_relation")).toBe(0);
      expect(await count("tasks")).toBe(1);
    });
  });

  describe("relacoes entre tarefa e artefato", () => {
    const link = (taskId: string, artifactId: string, overrides: Row = {}) =>
      insert("task_artifact_relation", { task_id: taskId, artifact_id: artifactId, relation: "uses", ...overrides });

    test("uma linha por par", async () => {
      const [meal, food] = [await task({ kind: "meal" }), await artifact({ type: "food" })];
      await link(meal, food, { relation: "creates", position: 0 });

      await expect(link(meal, food, { relation: "uses", position: 1 })).rejects.toThrow(
        /UNIQUE constraint failed: task_artifact_relation.task_id, task_artifact_relation.artifact_id/,
      );
    });

    test("a posicao e unica na tarefa, mas a relacao de um passo nao tem posicao", async () => {
      const [meal, step] = [await task({ kind: "meal" }), await task()];
      const [a, b, c] = [await artifact(), await artifact(), await artifact()];
      await link(meal, a, { position: 0 });
      await link(step, a, { relation: "updates" });
      await link(step, b, { relation: "creates" });

      await expect(link(meal, c, { position: 0 })).rejects.toThrow(/UNIQUE constraint failed: task_artifact_relation.task_id, task_artifact_relation.position/);
      await expect(link(meal, c, { position: -1 })).rejects.toThrow(/task_artifact_position_nonneg/);
    });

    // O SQLite nao adia o UNIQUE: `position + 1` colide no meio do UPDATE. A aplicacao nunca reordena assim (apaga e
    // regrava as relacoes da tarefa), e a reordenacao segura e em duas fases.
    test("reordenar em duas fases (posicoes deslocadas primeiro) nao colide", async () => {
      const meal = await task({ kind: "meal" });
      const [a, b] = [await artifact(), await artifact()];
      await link(meal, a, { position: 0 });
      await link(meal, b, { position: 1 });

      await expect(run("UPDATE task_artifact_relation SET position = position + 1 WHERE task_id = $1", [meal])).rejects.toThrow(
        /UNIQUE constraint failed/,
      );
      await run("UPDATE task_artifact_relation SET position = position + 1000 WHERE task_id = $1", [meal]);
      await run("UPDATE task_artifact_relation SET position = position - 999 WHERE task_id = $1", [meal]);

      const rows = await rowsOf(
        "SELECT artifact_id, position FROM task_artifact_relation WHERE task_id = $1 ORDER BY position",
        [meal],
      );
      expect(rows).toEqual([
        { artifact_id: a, position: 1 },
        { artifact_id: b, position: 2 },
      ]);
    });

    test("o tipo e do conjunto", async () => {
      const [meal, food] = [await task({ kind: "meal" }), await artifact({ type: "food" })];

      await expect(link(meal, food, { relation: "derives" })).rejects.toThrow(/task_artifact_relation_valid/);
    });
  });

  describe("relacoes entre artefatos", () => {
    const derive = (from: string, to: string) =>
      insert("artifact_artifact_relation", { from_artifact_id: from, to_artifact_id: to, relation: "derives" });

    test("uma copia tem um so original, e um original tem varias copias", async () => {
      const [rice, beans] = [await artifact({ type: "food" }), await artifact({ type: "food" })];
      const [eatenMonday, eatenTuesday] = [
        await artifact({ type: "food", derived: true }),
        await artifact({ type: "food", derived: true }),
      ];
      await derive(rice, eatenMonday);
      await derive(rice, eatenTuesday);

      await expect(derive(beans, eatenMonday)).rejects.toThrow(/UNIQUE constraint failed: artifact_artifact_relation.to_artifact_id/);
      await expect(derive(rice, rice)).rejects.toThrow(/artifact_artifact_not_self/);
    });
  });

  describe("tags", () => {
    test("o nome e normalizado e unico por usuario", async () => {
      await insert("tags", { id: ulid(), user_id: "user-1", name: "saúde" });
      await insert("tags", { id: ulid(), user_id: "user-2", name: "saúde" });

      await expect(insert("tags", { id: ulid(), user_id: "user-1", name: "saúde" })).rejects.toThrow(
        /UNIQUE constraint failed: tags.user_id, tags.name/,
      );
      await expect(insert("tags", { id: ulid(), user_id: "user-1", name: " Saúde" })).rejects.toThrow(
        /tag_name_normalized/,
      );
    });
  });

  // O SQLite so usa um indice parcial quando o filtro da consulta implica o do indice, e com `?` no lugar de uma
  // lista de tipos nao prova isso. `EXPLAIN QUERY PLAN` mostra se a consulta de cada tela casa com o indice feito
  // para ela. O SQL abaixo e o dos repositorios portados (a agenda e a lista de tarefas, de `SqliteTaskCardQuery`;
  // os artefatos, de `SqliteArtifactRepository`; a fila saiu na S33), com os mesmos literais.
  describe("a consulta de cada tela usa o indice feito para ela", () => {
    async function planOf(query: string, params: unknown[] = []): Promise<string> {
      const rows = await rowsOf(`EXPLAIN QUERY PLAN ${query}`, params);
      return rows.map((row) => String(row.detail)).join("\n");
    }

    const DAY = "2026-11-14T03:00:00.000Z";

    test("janela da agenda", async () => {
      const plan = await planOf(
        `SELECT e.id, e.started_at FROM tasks e
         WHERE e.user_id = $1 AND e.started_at IS NOT NULL AND NOT e.long_running
           AND e.deleted_at IS NULL AND e.started_at <= $2 AND e.started_at >= $3
           AND coalesce(e.estimated_finish_at, e.finished_at, e.started_at) >= $4
         ORDER BY e.started_at DESC, e.id DESC LIMIT 51`,
        ["user-1", "2026-11-21T03:00:00.000Z", "2026-10-14T03:00:00.000Z", DAY],
      );

      expect(plan).toContain("USING INDEX tasks_agenda_idx");
      expect(plan).not.toContain("TEMP B-TREE");
    });

    test("pagina seguinte da agenda, pelo cursor", async () => {
      const plan = await planOf(
        `SELECT e.id, e.started_at FROM tasks e
         WHERE e.user_id = $1 AND e.started_at IS NOT NULL AND NOT e.long_running
           AND e.deleted_at IS NULL AND (e.started_at, e.id) < ($2, $3)
         ORDER BY e.started_at DESC, e.id DESC LIMIT 51`,
        ["user-1", DAY, "01JCZ0000000000000000000AA"],
      );

      expect(plan).toContain("USING INDEX tasks_agenda_idx");
    });

    test("lista de tarefas por status", async () => {
      const plan = await planOf(
        `SELECT e.id FROM tasks e
         WHERE e.user_id = $1 AND e.status IS NOT NULL AND e.deleted_at IS NULL AND e.status IN ($2, $3)
         ORDER BY coalesce(e.started_at, e.estimated_finish_at) NULLS LAST, e.id LIMIT 50`,
        ["user-1", "todo", "reserved"],
      );

      expect(plan).toContain("USING INDEX tasks_tracked_idx");
    });

    test("lista de tarefas sem filtro de status", async () => {
      const plan = await planOf(
        `SELECT e.id FROM tasks e
         WHERE e.user_id = $1 AND e.status IS NOT NULL AND e.deleted_at IS NULL
         ORDER BY coalesce(e.started_at, e.estimated_finish_at) NULLS LAST, e.id`,
        ["user-1"],
      );

      expect(plan).toContain("USING INDEX tasks_tracked_idx");
    });

    test("todas as tarefas vivas", async () => {
      const plan = await planOf("SELECT id FROM tasks WHERE user_id = $1 AND deleted_at IS NULL ORDER BY id", ["user-1"]);

      expect(plan).toContain("USING INDEX tasks_user_live_idx");
    });

    test("o indice das tarefas de agente saiu junto com elas", async () => {
      const names = (await rowsOf("SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'tasks'")).map((row) => row.name);

      expect(names).not.toContain("tasks_requests_idx");
      expect(names).toEqual(expect.arrayContaining(["tasks_agenda_idx", "tasks_tracked_idx", "tasks_user_live_idx", "tasks_project_idx"]));
    });

    test("relacoes para uma tarefa, por tipo", async () => {
      const plan = await planOf("SELECT from_task_id FROM task_task_relation WHERE to_task_id = $1 AND relation = 'subtask'", [
        "01JCZ0000000000000000000AA",
      ]);

      expect(plan).toContain("task_task_reverse_idx");
    });

    test("em quais tarefas um artefato aparece", async () => {
      const plan = await planOf(
        `SELECT r.artifact_id, e.id FROM task_artifact_relation r JOIN tasks e ON e.id = r.task_id
         WHERE r.artifact_id IN ($1, $2) AND e.deleted_at IS NULL`,
        ["01JCZ0000000000000000000AA", "01JCZ0000000000000000000AB"],
      );

      expect(plan).toContain("task_artifact_reverse_idx");
    });

    test("lista de artefatos por tipo, sem copias", async () => {
      const plan = await planOf(
        `SELECT id FROM artifacts
         WHERE user_id = $1 AND deleted_at IS NULL AND NOT derived AND type IN ($2)
         ORDER BY updated_at DESC, id DESC`,
        ["user-1", "food"],
      );

      expect(plan).toContain("USING INDEX artifacts_user_type_recent_idx");
    });

    test("lista de artefatos de todos os tipos usa o indice do usuario", async () => {
      const plan = await planOf(
        `SELECT id FROM artifacts WHERE user_id = $1 AND deleted_at IS NULL AND NOT derived ORDER BY updated_at DESC, id DESC`,
        ["user-1"],
      );

      expect(plan).toContain("USING INDEX artifacts_user_type_recent_idx");
    });

    test("catalogo global por nome", async () => {
      const plan = await planOf(
        "SELECT id FROM artifacts WHERE user_id IS NULL AND deleted_at IS NULL AND type = $1 ORDER BY name",
        ["food"],
      );

      expect(plan).toContain("USING INDEX artifacts_global_idx");
      expect(plan).not.toContain("TEMP B-TREE");
    });

    test("series do usuario ainda por gerar", async () => {
      const plan = await planOf(
        `SELECT id FROM recurrences WHERE user_id = $1 AND (materialized_through IS NULL OR materialized_through < $2)`,
        ["user-1", "2026-12-01"],
      );

      expect(plan).toMatch(/USING INDEX recurrences_(user|pending)_idx/);
    });
  });
});
