import { expect, test } from "vitest";
import type { ScopedSqlOutcome } from "../../../domain/ports";
import { AgentRunState, type AgentToolContext } from "../agent-tool";
import { queryEntitiesTool } from "./query-entities.tool";

const context = (state: AgentRunState): AgentToolContext => ({
  owner: { userId: "user-1" },
  task: { id: "t1", requestId: "r1", stepId: "s1", now: new Date("2026-12-08T12:00:00Z") },
  toolCallId: "call-1",
  idempotency: { key: "s1:call-1", record: async () => {} },
  state,
  model: { provider: "openrouter", model: "google/gemini-4-neon" },
});

const toolOver = (outcome: ScopedSqlOutcome) =>
  queryEntitiesTool({ describeSchema: () => "tasks(id, name)", run: async () => outcome });

test("so o valor de uma coluna id passa a valer como alvo de alteracao", async () => {
  const state = new AgentRunState();
  const tool = toolOver({
    ok: true, columns: ["id", "name", "description"], truncated: false,
    rows: [["task-1", "Pagar o aluguel", "01ID-DE-OUTRA-COISA"], ["task-2", "Ligar", null]],
  });

  const result = await tool.execute({ sql: "select id, name, description from tasks" }, context(state));

  expect([...state.knownIds].sort()).toEqual(["task-1", "task-2"]);
  expect(result.ids).toEqual(["task-1", "task-2"]);
});

test("um texto qualquer que o agente consultou nao vira id conhecido, nem com cara de id", async () => {
  const state = new AgentRunState();
  const tool = toolOver({
    ok: true, columns: ["name", "project_id"], truncated: false,
    rows: [["Tarefa de outra pessoa 01JABCDEFGHJKMNPQRSTVWXYZ0", "proj-1"]],
  });

  await tool.execute({ sql: "select name, project_id from tasks" }, context(state));

  expect([...state.knownIds]).toEqual([]);
});

test("as colunas com o mesmo nome de duas tabelas contam, e o alias de id tambem", async () => {
  const state = new AgentRunState();
  const tool = toolOver({
    ok: true, columns: ["ID", "id", "name"], truncated: false, rows: [["a-1", "b-1", "x"]],
  });

  await tool.execute({ sql: "select t.id as ID, a.id from tasks t, artifacts a" }, context(state));

  expect([...state.knownIds].sort()).toEqual(["a-1", "b-1"]);
});
