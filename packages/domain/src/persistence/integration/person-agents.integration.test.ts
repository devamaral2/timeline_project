import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { readPersonAgents } from "../../person-agents/services/person-agents";
import { createSqliteTestContext, type SqliteTestContext } from "../../testing";
import { SqlitePersonAgentStore } from "../person-agents/sqlite-person-agent.store";

let ctx: SqliteTestContext;

beforeAll(async () => {
  ctx = await createSqliteTestContext();
});

afterAll(async () => {
  await ctx.stop();
});

describe("a primeira carga dos agentes", () => {
  test("duas leituras ao mesmo tempo criam cada pronto uma vez", async () => {
    const store = new SqlitePersonAgentStore(ctx.database);

    const [first, second] = await Promise.all([readPersonAgents(store, "ana"), readPersonAgents(store, "ana")]);

    expect(first.agents.map((agent) => agent.name)).toEqual(["Programador", "Pesquisador", "Revisor", "Verificador", "Subagente"]);
    expect(second).toEqual(first);
  });
});
