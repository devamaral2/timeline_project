import { createHash } from "node:crypto";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { AgentWorkspace } from "@repo/domain";
import {
  SqliteArtifactRepository,
  SqliteEntityBatchWriter,
  SqliteProjectQuery,
  SqliteRecurrenceRepository,
  SqliteTaskCardQuery,
  SqliteTaskRepository,
  SqliteTranscriptionRequestPlanner,
  SqliteWorkoutCatalog,
  insertProject,
} from "@repo/domain/persistence";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { agentWriteKey, createDomainCapability } from "./domain-capability";
import type { RunUpdatesPort, TouchedEntity } from "./run-updates-port";

/**
 * A capability de dominio do worker sobre o `app.db` de verdade: as ferramentas que o agente chama gravam `created_by_run_id`
 * e a chave derivada de `runId` e `toolCallId`, e a mesma chamada repetida (o retry, o worker atrasado) nao duplica.
 */
let ctx: SqliteTestContext;
let workspace: AgentWorkspace;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  const artifacts = new SqliteArtifactRepository(ctx.db);
  const taskCards = new SqliteTaskCardQuery(ctx.db);
  const recurrences = new SqliteRecurrenceRepository(ctx.db);
  workspace = new AgentWorkspace({
    tasks: new SqliteTaskRepository(ctx.db),
    artifacts,
    taskCards,
    projects: new SqliteProjectQuery(ctx.db),
    recurrences,
    workouts: new SqliteWorkoutCatalog(ctx.db),
    // Estes testes nao guardam video: a porta da execucao so existe para o planejador montar.
    transcriptions: new SqliteTranscriptionRequestPlanner({
      runs: { open: async () => ({ requestId: "unused", created: true }), placed: async () => {}, discard: async () => {} },
      taskCards, artifacts, recurrences,
    }),
    batchWriter: new SqliteEntityBatchWriter(ctx.db),
  });
}, 60_000);
beforeEach(async () => {
  await ctx.reset();
});
afterAll(async () => {
  await ctx?.stop();
});

const signal = new AbortController().signal;
const capabilityFor = (options: { runId?: string; userId?: string; projectId?: string; updates?: RunUpdatesPort } = {}) =>
  createDomainCapability({
    workspace,
    userId: options.userId ?? "u1",
    runId: options.runId ?? "run-1",
    projectId: options.projectId,
    updates: options.updates,
    origins: { current: async () => "model" as const, markOutsideRead: async () => {} },
  });
/** A porta de atualizacoes na memoria: guarda o que cada chamada tocou, uma entrada por `(runId, toolCallId)`. */
const recordingPort = () => {
  const recorded = new Map<string, readonly TouchedEntity[]>();
  const port: RunUpdatesPort = {
    recordTouched: async ({ runId, toolCallId, entities }) => void recorded.set(`${runId}:${toolCallId}`, entities),
  };
  return { port, recorded };
};
const toolOf = (capability: ReturnType<typeof createDomainCapability>, name: string) => {
  const tool = capability.tools?.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  return tool;
};
const textOf = (result: { content: { type: string; text?: string }[] }) =>
  result.content.map((part) => part.text ?? "").join("");
const rows = (table: string, where = "1") => ctx.query<{ id: string; idempotency_key: string; created_by_run_id: string }>(
  `SELECT id, idempotency_key, created_by_run_id FROM ${table} WHERE ${where}`,
);

describe("a chave de idempotencia da escrita do agente", () => {
  it("e deterministica, cabe no limite da coluna e muda com a execucao, a chamada e a posicao", () => {
    const key = agentWriteKey("run-1", "call-1");
    expect(key).toBe(createHash("sha256").update("run-1:call-1").digest("hex"));
    expect(agentWriteKey("run-1", "call-1")).toBe(key);
    expect(agentWriteKey("run-2", "call-1")).not.toBe(key);
    expect(agentWriteKey("run-1", "call-2")).not.toBe(key);
    expect(agentWriteKey("run-1", "call-1", 1)).not.toBe(key);
    expect(agentWriteKey("run-1", "x".repeat(5000)).length).toBeLessThanOrEqual(200);
  });
});

describe("as ferramentas da capability de dominio", () => {
  it("create_task grava a tarefa com a execucao e a chave derivada de runId e toolCallId", async () => {
    const result = await toolOf(capabilityFor(), "create_task").execute("call-1", { name: "Marcar o dentista" }, signal);

    const [row] = (await rows("tasks")).rows;
    expect(row?.created_by_run_id).toBe("run-1");
    expect(row?.idempotency_key).toBe(agentWriteKey("run-1", "call-1"));
    expect(textOf(result)).toContain(row?.id);
  });

  it("a mesma chamada de dois workers nao duplica: o segundo recebe a tarefa que ja existe", async () => {
    const first = await toolOf(capabilityFor(), "create_task").execute("call-1", { name: "Marcar o dentista" }, signal);
    const late = await toolOf(capabilityFor(), "create_task").execute("call-1", { name: "Marcar o dentista" }, signal);

    expect((await rows("tasks")).rowCount).toBe(1);
    expect(textOf(late)).toContain("already existed");
    expect(textOf(first)).not.toContain("already existed");
  });

  it("outra chamada da mesma execucao cria outra tarefa", async () => {
    const tool = toolOf(capabilityFor(), "create_task");
    await tool.execute("call-1", { name: "Primeira" }, signal);
    await tool.execute("call-2", { name: "Segunda" }, signal);

    expect((await rows("tasks", "created_by_run_id = 'run-1'")).rowCount).toBe(2);
  });

  it("create_artifact grava o artefato de texto com a execucao e a chave, sem duplicar", async () => {
    const tool = toolOf(capabilityFor(), "create_artifact");
    await tool.execute("call-7", { name: "Resumo", body: "# Semana" }, signal);
    await tool.execute("call-7", { name: "Resumo", body: "# Semana" }, signal);

    const [row] = (await rows("artifacts", "created_by_run_id = 'run-1'")).rows;
    expect((await rows("artifacts", "created_by_run_id = 'run-1'")).rowCount).toBe(1);
    expect(row?.idempotency_key).toBe(agentWriteKey("run-1", "call-7"));
  });

  it("o projeto da execucao e o padrao do que o agente cria, e o agente pode nomear outro do usuario", async () => {
    await ctx.db.transaction(async (tx) => {
      await insertProject(tx, { id: "p1", userId: "u1", name: "Casa", personal: false });
      await insertProject(tx, { id: "p2", userId: "u1", name: "Trabalho", personal: false });
    });
    const capability = capabilityFor({ projectId: "p1" });
    await toolOf(capability, "create_task").execute("call-1", { name: "Pintar" }, signal);
    await toolOf(capability, "create_task").execute("call-2", { name: "Relatorio", projectId: "p2" }, signal);

    const result = await ctx.query<{ name: string; project_id: string }>("SELECT name, project_id FROM tasks ORDER BY name");
    expect(result.rows).toEqual([
      { name: "Pintar", project_id: "p1" },
      { name: "Relatorio", project_id: "p2" },
    ]);
  });

  it("o projeto de outro usuario e recusado pela ferramenta, sem gravar nada", async () => {
    await ctx.db.transaction((tx) => insertProject(tx, { id: "p9", userId: "outro", name: "Alheio", personal: false }));

    await expect(
      toolOf(capabilityFor(), "create_task").execute("call-1", { name: "Invadir", projectId: "p9" }, signal),
    ).rejects.toThrow();
    expect((await rows("tasks")).rowCount).toBe(0);
  });

  it("list_tasks e list_artifacts consultam so o que e do usuario da execucao", async () => {
    await toolOf(capabilityFor(), "create_task").execute("call-1", { name: "Pagar a conta de luz" }, signal);
    await toolOf(capabilityFor({ userId: "outro", runId: "run-9" }), "create_task").execute("call-1", { name: "Pagar a conta de agua" }, signal);
    await toolOf(capabilityFor(), "create_artifact").execute("call-2", { name: "Orcamento", body: "luz: 100" }, signal);

    const tasks = textOf(await toolOf(capabilityFor(), "list_tasks").execute("call-3", { text: "pagar" }, signal));
    const artifacts = textOf(await toolOf(capabilityFor(), "list_artifacts").execute("call-4", {}, signal));

    expect(tasks).toContain("Pagar a conta de luz");
    expect(tasks).not.toContain("agua");
    expect(artifacts).toContain("Orcamento");
  });

  it("recusa argumentos que nao sao o que a ferramenta pede", async () => {
    const tool = toolOf(capabilityFor(), "create_task");
    await expect(tool.execute("call-1", { name: 42 }, signal)).rejects.toThrow(/name/);
    await expect(tool.execute("call-1", { name: "ok", startedAt: "ontem" }, signal)).rejects.toThrow(/startedAt/);
    expect((await rows("tasks")).rowCount).toBe(0);
  });
});

describe("as ferramentas de edicao e o lote da capability de dominio", () => {
  it("a capability nao oferece nenhuma ferramenta que apague, nem campo que apague", () => {
    const tools = capabilityFor().tools ?? [];
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "apply_changes", "create_artifact", "create_task", "list_artifacts", "list_tasks", "update_artifact", "update_task",
    ]);
    expect(tools.map((tool) => tool.name).join(" ")).not.toMatch(/delete|remove|erase/i);
    expect(JSON.stringify(tools.map((tool) => tool.parameters))).not.toMatch(/delete|remove|erase/i);
  });

  it("update_task muda a tarefa, registra o que tocou e a repeticao nao muda nem conflita", async () => {
    const { port, recorded } = recordingPort();
    const capability = capabilityFor({ updates: port });
    await toolOf(capability, "create_task").execute("call-1", { name: "Pagar a conta" }, signal);
    const [task] = (await rows("tasks")).rows;

    const first = await toolOf(capability, "update_task").execute("call-2", { id: task?.id, status: "done", name: "Conta paga" }, signal);
    const again = await toolOf(capability, "update_task").execute("call-2", { id: task?.id, status: "done", name: "Conta paga" }, signal);

    expect(textOf(first)).toContain("Task updated");
    expect(textOf(again)).toContain("already had these values");
    const [row] = (await ctx.query<{ name: string; status: string; revision: number }>("SELECT name, status, revision FROM tasks")).rows;
    expect(row).toEqual({ name: "Conta paga", status: "done", revision: 2 });
    expect(recorded.get("run-1:call-2")).toEqual([{ kind: "task", id: task?.id, operation: "update", linkedTo: [] }]);
    expect(recorded.get("run-1:call-1")).toEqual([{ kind: "task", id: task?.id, operation: "create", linkedTo: [] }]);
  });

  it("update_task recusa a tarefa de outro usuario, argumento que nao existe e pedido sem campo, sem gravar", async () => {
    await toolOf(capabilityFor({ userId: "outro", runId: "run-9" }), "create_task").execute("call-1", { name: "Alheia" }, signal);
    const [theirs] = (await rows("tasks")).rows;
    const tool = toolOf(capabilityFor(), "update_task");

    await expect(tool.execute("call-2", { id: theirs?.id, name: "Minha" }, signal)).rejects.toThrow(/not found/i);
    await expect(tool.execute("call-3", { id: theirs?.id, delete: true }, signal)).rejects.toThrow(/cannot delete anything/);
    await expect(tool.execute("call-4", { id: theirs?.id }, signal)).rejects.toThrow(/nothing to change/);
    await expect(tool.execute("call-5", { id: theirs?.id, status: "feito" }, signal)).rejects.toThrow(/status/);
    expect((await ctx.query<{ name: string }>("SELECT name FROM tasks")).rows).toEqual([{ name: "Alheia" }]);
  });

  it("update_artifact muda o texto e o sono, e recusa content num artefato que nao e de texto", async () => {
    const { port, recorded } = recordingPort();
    const capability = capabilityFor({ updates: port });
    await toolOf(capability, "create_artifact").execute("call-1", { name: "Lista", body: "- pao" }, signal);
    const [note] = (await rows("artifacts", "created_by_run_id = 'run-1'")).rows;

    await toolOf(capability, "update_artifact").execute("call-2", { id: note?.id, content: "- pao\n- leite", tags: ["casa"] }, signal);

    const [row] = (await ctx.query<{ data: string; revision: number }>("SELECT data, revision FROM artifacts WHERE id = $1", [note?.id])).rows;
    expect(JSON.parse(row?.data ?? "{}")).toEqual({ body: "- pao\n- leite" });
    expect(recorded.get("run-1:call-2")).toEqual([{ kind: "artifact", id: note?.id, artifactType: "text", operation: "update", linkedTo: [] }]);

    const sleepBatch = await toolOf(capability, "apply_changes").execute(
      "call-3",
      { tasks: [{ name: "Sono", kind: "sleep", sleep: { date: "2026-12-10", trackedSleepTime: 420, awakenings: 0 } }] },
      signal,
    );
    expect(textOf(sleepBatch)).toContain("created artifact");
    const [night] = (await rows("artifacts", "type = 'sleep'")).rows;
    await toolOf(capability, "update_artifact").execute("call-4", { id: night?.id, sleep: { score: 88 } }, signal);
    const [sleep] = (await ctx.query<{ data: string }>("SELECT data FROM artifacts WHERE id = $1", [night?.id])).rows;
    expect(JSON.parse(sleep?.data ?? "{}")).toEqual({ date: "2026-12-10", trackedSleepTime: 420, awakenings: 0, score: 88 });
    await expect(
      toolOf(capability, "update_artifact").execute("call-5", { id: night?.id, content: "texto" }, signal),
    ).rejects.toThrow(/free text/i);
  });

  it("apply_changes grava a refeicao com o alimento ligado e a nota na tarefa, uma chave por posicao, e registra o que tocou", async () => {
    const { port, recorded } = recordingPort();
    const capability = capabilityFor({ updates: port });

    const result = await toolOf(capability, "apply_changes").execute(
      "call-1",
      {
        tasks: [{ name: "Almoco", kind: "meal", foods: "arroz e feijao", foodName: "Prato feito" }, { name: "Preparar a pauta", status: "todo" }],
        notes: [{ name: "Pauta", content: "# Pauta", taskIndex: 1 }],
      },
      signal,
    );

    const keys = [
      ...(await ctx.query<{ idempotency_key: string }>("SELECT idempotency_key FROM tasks WHERE idempotency_key IS NOT NULL")).rows,
      ...(await ctx.query<{ idempotency_key: string }>("SELECT idempotency_key FROM artifacts WHERE created_by_run_id = 'run-1'")).rows,
    ].map((row) => row.idempotency_key).sort();
    expect(keys).toEqual([0, 1, 2, 3].map((slot) => agentWriteKey("run-1", "call-1", slot)).sort());
    expect(textOf(result)).toContain("Changes saved");
    const touched = recorded.get("run-1:call-1") ?? [];
    expect(touched.map((entity) => `${entity.operation}:${entity.kind}${entity.artifactType ? `:${entity.artifactType}` : ""}`)).toEqual([
      "create:task", "create:task", "create:artifact:food", "create:artifact:text",
    ]);
    expect(touched.every((entity) => !("name" in entity))).toBe(true);
    const meal = touched[0];
    const food = touched[2];
    expect(meal?.linkedTo).toEqual([{ kind: "artifact", id: food?.id }]);
    expect(food?.linkedTo).toEqual([{ kind: "task", id: meal?.id }]);
  });

  it("a mesma chamada de apply_changes, repetida ou de um worker atrasado, devolve as mesmas linhas e registra o mesmo", async () => {
    const { port, recorded } = recordingPort();
    const args = { tasks: [{ name: "Almoco", kind: "meal", foods: "arroz" }], notes: [{ name: "Nota", content: "oi", taskIndex: 0 }] };

    const [one, two] = await Promise.all([
      toolOf(capabilityFor({ updates: port }), "apply_changes").execute("call-1", args, signal),
      toolOf(capabilityFor({ updates: port }), "apply_changes").execute("call-1", args, signal),
    ]);
    const before = recorded.get("run-1:call-1");
    const third = await toolOf(capabilityFor({ updates: port }), "apply_changes").execute("call-1", args, signal);

    expect((await rows("tasks")).rowCount).toBe(1);
    expect((await rows("artifacts", "created_by_run_id = 'run-1'")).rowCount).toBe(2);
    expect([textOf(one), textOf(two)].filter((message) => message.includes("already saved"))).toHaveLength(1);
    expect(textOf(third)).toContain("already saved");
    expect(recorded.get("run-1:call-1")).toEqual(before);
    expect(before).toHaveLength(3);
  });

  it("apply_changes e atomico: uma ligacao que falha nao deixa tarefa nem artefato, e o modelo recebe a razao", async () => {
    const { port, recorded } = recordingPort();

    await expect(
      toolOf(capabilityFor({ updates: port }), "apply_changes").execute(
        "call-1",
        { tasks: [{ name: "Almoco", kind: "meal", foods: "arroz" }], notes: [{ name: "Nota", content: "oi", taskId: "nao-existe" }] },
        signal,
      ),
    ).rejects.toThrow(/not found/i);

    expect((await rows("tasks")).rowCount).toBe(0);
    expect((await rows("artifacts", "created_by_run_id = 'run-1'")).rowCount).toBe(0);
    expect(recorded.size).toBe(0);
  });

  it("apply_changes recusa o que apagaria e os argumentos fora do formato, sem gravar", async () => {
    const tool = toolOf(capabilityFor(), "apply_changes");

    await expect(tool.execute("call-1", { deleteTasks: ["x"] }, signal)).rejects.toThrow(/cannot delete anything/);
    await expect(tool.execute("call-2", { tasks: [{ name: "A", delete: true }] }, signal)).rejects.toThrow(/cannot delete anything/);
    await expect(tool.execute("call-3", { tasks: [{ name: "A", kind: "voo" }] }, signal)).rejects.toThrow(/kind/);
    await expect(tool.execute("call-4", { tasks: [{ name: "A", startedAt: "ontem" }] }, signal)).rejects.toThrow(/startedAt/);
    await expect(tool.execute("call-5", {}, signal)).rejects.toThrow(/nothing to change/);
    expect((await rows("tasks")).rowCount).toBe(0);
  });

  it("series e seriesEdits: a cadencia mal dita, o campo desconhecido e o projeto dito de dois jeitos sao recusados sem gravar", async () => {
    const tool = toolOf(capabilityFor(), "apply_changes");

    await expect(tool.execute("c1", { series: [{ name: "Corrida" }] }, signal)).rejects.toThrow(/frequency is required/);
    await expect(tool.execute("c2", { series: [{ name: "Corrida", frequency: "weekly", weekdays: ["segunda"] }] }, signal)).rejects.toThrow(/weekdays/);
    await expect(tool.execute("c3", { series: [{ name: "Corrida", frequency: "weekly", timeOfDay: "7h" }] }, signal)).rejects.toThrow(/HH:MM/);
    await expect(tool.execute("c4", { series: [{ name: "Corrida", frequency: "daily", delete: true }] }, signal)).rejects.toThrow(/cannot delete anything/);
    await expect(tool.execute("c5", { seriesEdits: [{ id: "x" }] }, signal)).rejects.toThrow(/nothing to change|at least one/);
    await expect(
      tool.execute("c6", { tasks: [{ name: "A", project: "Casa", projectId: "p1" }] }, signal),
    ).rejects.toThrow(/project.*projectId/);
    expect((await rows("tasks")).rowCount).toBe(0);
    expect((await ctx.query("SELECT 1 FROM recurrences")).rowCount).toBe(0);
  });

  it("update_artifact recusa treino mal formado (codigo fora do catalogo, sem duracao) e workouts num artefato que nao e treino", async () => {
    const tool = toolOf(capabilityFor(), "update_artifact");
    await expect(tool.execute("c1", { id: "x", workouts: [{ workoutCode: "yoga", duration: 10 }] }, signal)).rejects.toThrow(/workoutCode/);
    await expect(tool.execute("c2", { id: "x", workouts: [{ workoutCode: "running" }] }, signal)).rejects.toThrow(/duration is required/);
    await expect(tool.execute("c3", { id: "x", workouts: "corrida" }, signal)).rejects.toThrow(/must be a list/);
  });
});
