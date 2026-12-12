import { createHash } from "node:crypto";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { AgentWorkspace } from "@repo/domain";
import {
  SqliteArtifactRepository,
  SqliteEntityBatchWriter,
  SqliteProjectQuery,
  SqliteTaskCardQuery,
  SqliteTaskRepository,
  insertProject,
} from "@repo/domain/persistence";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { agentWriteKey, createDomainCapability } from "./domain-capability";

/**
 * A capability de dominio do worker sobre o `app.db` de verdade: as ferramentas que o agente chama gravam `created_by_run_id`
 * e a chave derivada de `runId` e `toolCallId`, e a mesma chamada repetida (o retry, o worker atrasado) nao duplica.
 */
let ctx: SqliteTestContext;
let workspace: AgentWorkspace;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  workspace = new AgentWorkspace({
    tasks: new SqliteTaskRepository(ctx.db),
    artifacts: new SqliteArtifactRepository(ctx.db),
    taskCards: new SqliteTaskCardQuery(ctx.db),
    projects: new SqliteProjectQuery(ctx.db),
  });
}, 60_000);
beforeEach(async () => {
  await ctx.reset();
});
afterAll(async () => {
  await ctx?.stop();
});

const signal = new AbortController().signal;
const capabilityFor = (options: { runId?: string; userId?: string; projectId?: string } = {}) =>
  createDomainCapability({ workspace, userId: options.userId ?? "u1", runId: options.runId ?? "run-1", projectId: options.projectId });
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
