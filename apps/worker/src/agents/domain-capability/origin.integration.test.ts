import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase, runOriginPort } from "@repo/agents/store";
import { AgentWorkspace, Task } from "@repo/domain";
import {
  SqliteArtifactRepository,
  SqliteEntityBatchWriter,
  SqliteProjectQuery,
  SqliteTaskCardQuery,
  SqliteTaskRepository,
} from "@repo/domain/persistence";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDomainCapability } from "./domain-capability";

/**
 * De onde veio o que o agente guarda (ADR 0082): a capability de dominio sobre o `app.db` e o `agents.db` de verdade. A classe e
 * a da execucao no `agents.db`; nenhum argumento de ferramenta a escolhe.
 */
let ctx: SqliteTestContext;
let dir: string;
let agents: AgentsStore;
let tasks: SqliteTaskRepository;
let workspace: AgentWorkspace;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
  dir = mkdtempSync(join(tmpdir(), "domain-origin-"));
  agents = new AgentsStore(openAgentsDatabase(join(dir, "agents.sqlite")), {});
  tasks = new SqliteTaskRepository(ctx.db);
  workspace = new AgentWorkspace({
    tasks,
    artifacts: new SqliteArtifactRepository(ctx.db),
    taskCards: new SqliteTaskCardQuery(ctx.db),
    projects: new SqliteProjectQuery(ctx.db),
    batchWriter: new SqliteEntityBatchWriter(ctx.db),
  });
}, 60_000);
afterAll(async () => {
  agents?.database.close();
  await ctx?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

async function open(userId: string) {
  const { run } = await agents.enqueueRun({ userId, kind: "general-agent", payload: {} });
  const capability = createDomainCapability({ workspace, userId, runId: run.id, origins: runOriginPort(agents.runs, run.id, userId) });
  const call = async (name: string, params: object, toolCallId = `${name}-1`) => {
    const tool = capability.tools?.find((candidate) => candidate.name === name);
    if (!tool) throw new Error(`no tool ${name}`);
    const result = await tool.execute(toolCallId, params as never, new AbortController().signal);
    return { text: result.content.map((part) => ("text" in part ? part.text : "")).join(""), details: result.details as Record<string, string> };
  };
  return { runId: run.id, call };
}

const stored = async (id: string) => (await tasks.findById(id))?.origin;
const toolTask = async (userId: string, name: string) =>
  (await tasks.save(Task.create({ userId, name, status: "todo", origin: "tool" }))).id;

describe("a capability de dominio e a classe do que ela grava", () => {
  it("sem ler nada de fora grava 'model' e a releitura diz a origem", async () => {
    const run = await open("u-limpa");

    const { details } = await run.call("create_task", { name: "Ligar para o banco" });

    expect(await stored(details.taskId as string)).toBe("model");
    expect((await run.call("list_tasks", {})).text).toContain("Ligar para o banco | todo | origin: model");
    expect(await agents.runs.originOf(run.runId)).toBe("model");
  });

  it("reler um registro 'tool' marca a execucao, e o que ela grava dai em diante e 'tool'", async () => {
    await toolTask("u-leu", "Titulo que veio de um e-mail");
    const run = await open("u-leu");

    const before = (await run.call("create_task", { name: "Antes de ler" }, "a")).details.taskId as string;
    const listed = await run.call("list_tasks", { text: "e-mail" });
    const after = (await run.call("create_task", { name: "Depois de ler" }, "b")).details.taskId as string;

    expect(listed.text).toContain("origin: tool");
    expect(await agents.runs.originOf(run.runId)).toBe("tool");
    expect(await stored(before)).toBe("model");
    expect(await stored(after)).toBe("tool");
  });

  it("editar nunca melhora a classe, e a edicao por execucao contaminada piora a da pessoa", async () => {
    const tainted = await toolTask("u-edita", "De fora");
    const mine = (await tasks.save(Task.create({ userId: "u-edita", name: "Minha", status: "todo" }))).id;
    const clean = await open("u-edita");
    const read = await open("u-edita");
    await agents.runs.markOutsideRead(read.runId);

    await clean.call("update_task", { id: tainted, name: "Renomeada por uma execucao limpa" });
    await read.call("update_task", { id: mine, description: "reescrita" });

    expect(await stored(tainted)).toBe("tool");
    expect(await stored(mine)).toBe("tool");
  });

  it("o lote herda a classe da execucao", async () => {
    const run = await open("u-lote");
    await agents.runs.markOutsideRead(run.runId);

    const { details } = await run.call("apply_changes", { tasks: [{ name: "Do lote" }] });

    expect(await stored((details.taskIds as unknown as string[])[0] as string)).toBe("tool");
  });
});
