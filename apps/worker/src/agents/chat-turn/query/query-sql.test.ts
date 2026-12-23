import type { ScopedSqlOutcome, ScopedSqlQuery } from "@repo/domain";
import { describe, expect, test, vi } from "vitest";
import { createQuerySqlCapability, lastQueryResult, QUERY_RESULT_ROWS } from "./query-sql";

/** A consulta com escopo trocada por uma que devolve o que o teste manda e guarda o que recebeu. */
function fakeSql(outcome: ScopedSqlOutcome) {
  const calls: { userId: string; sql: string }[] = [];
  const sql: ScopedSqlQuery = {
    describeSchema: () => "tabela tasks(id, name)",
    async run(input) {
      calls.push(input);
      return outcome;
    },
  };
  return { sql, calls };
}

async function callTool(capability: ReturnType<typeof createQuerySqlCapability>, params: Record<string, unknown>) {
  const tool = capability.tools?.find((candidate) => candidate.name === "query_sql");
  if (!tool) throw new Error("a capability nao tem query_sql");
  return tool.execute("call-1", params);
}

const origins = { markOutsideRead: vi.fn(async () => {}) };

describe("a ferramenta query_sql", () => {
  test("roda a consulta como o usuario da execucao e devolve colunas e linhas, no texto e nos detalhes", async () => {
    const { sql, calls } = fakeSql({ ok: true, columns: ["name", "started_at"], rows: [["Reuniao", "2026-10-25T13:00:00Z"]], truncated: false });
    const capability = createQuerySqlCapability({ sql, userId: "user-1", origins });

    const result = await callTool(capability, { sql: "SELECT name, started_at FROM tasks LIMIT 20" });

    expect(calls).toEqual([{ userId: "user-1", sql: "SELECT name, started_at FROM tasks LIMIT 20" }]);
    expect(result.details).toEqual({ columns: ["name", "started_at"], rows: [["Reuniao", "2026-10-25T13:00:00Z"]], truncated: false });
    expect(JSON.parse((result.content[0] as { text: string }).text)).toEqual(result.details);
  });

  test("limita as linhas devolvidas ao teto do passo e marca o corte", async () => {
    const rows = Array.from({ length: 80 }, (_, index) => [index]);
    const { sql } = fakeSql({ ok: true, columns: ["n"], rows, truncated: false });

    const result = await callTool(createQuerySqlCapability({ sql, userId: "user-1", origins }), { sql: "SELECT n FROM t" });

    const details = result.details as { rows: unknown[][]; truncated: boolean };
    expect(QUERY_RESULT_ROWS).toBe(50);
    expect(details.rows).toHaveLength(50);
    expect(details.rows[49]).toEqual([49]);
    expect(details.truncated).toBe(true);
  });

  test("o corte que o executor ja fez (teto dele) chega marcado mesmo com poucas linhas", async () => {
    const { sql } = fakeSql({ ok: true, columns: ["n"], rows: [[1]], truncated: true });

    const result = await callTool(createQuerySqlCapability({ sql, userId: "user-1", origins }), { sql: "SELECT n FROM t" });

    expect((result.details as { truncated: boolean }).truncated).toBe(true);
  });

  test("uma consulta recusada pelo executor volta ao modelo como erro, para ele corrigir", async () => {
    const { sql } = fakeSql({ ok: false, error: "so SELECT" });

    await expect(callTool(createQuerySqlCapability({ sql, userId: "user-1", origins }), { sql: "DELETE FROM tasks" })).rejects.toThrow("so SELECT");
  });

  test("sem texto de consulta a ferramenta recusa sem chamar o executor", async () => {
    const { sql, calls } = fakeSql({ ok: true, columns: [], rows: [], truncated: false });
    const capability = createQuerySqlCapability({ sql, userId: "user-1", origins });

    await expect(callTool(capability, {})).rejects.toThrow(/sql/);
    await expect(callTool(capability, { sql: "   " })).rejects.toThrow(/sql/);
    expect(calls).toEqual([]);
  });

  test("a instrucao da capability traz o esquema que a consulta enxerga", () => {
    const capability = createQuerySqlCapability({ sql: fakeSql({ ok: false, error: "x" }).sql, userId: "user-1", origins });

    expect(capability.instruction).toContain("tabela tasks(id, name)");
  });
});

describe("lastQueryResult", () => {
  const toolResult = (toolName: string, isError: boolean, details: unknown) => ({ role: "toolResult", toolName, isError, details });

  test("e o resultado da ultima consulta que deu certo na conversa", () => {
    const first = { columns: ["a"], rows: [[1]], truncated: false };
    const second = { columns: ["b"], rows: [[2]], truncated: false };
    const messages = [
      { role: "user" },
      toolResult("query_sql", false, first),
      toolResult("query_sql", false, second),
      toolResult("query_sql", true, undefined),
      toolResult("list_tasks", false, { columns: ["x"], rows: [], truncated: false }),
      { role: "assistant" },
    ];

    expect(lastQueryResult(messages)).toEqual(second);
  });

  test("sem consulta que deu certo, nao ha resultado", () => {
    expect(lastQueryResult([{ role: "user" }, toolResult("query_sql", true, undefined)])).toBeUndefined();
    expect(lastQueryResult([])).toBeUndefined();
  });

  test("marca a execucao so quando a resposta traz texto de um registro 'tool'", async () => {
    const marked = vi.fn(async () => {});
    const run = (outcome: ScopedSqlOutcome) =>
      callTool(createQuerySqlCapability({ sql: fakeSql(outcome).sql, userId: "user-1", origins: { markOutsideRead: marked } }), { sql: "SELECT n FROM t" });

    await run({ ok: true, columns: ["n"], rows: [["a"]], truncated: false });
    expect(marked).not.toHaveBeenCalled();
    const read = await run({ ok: true, columns: ["n"], rows: [["a"]], truncated: false, outside: true });
    expect(marked).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(read.content)).toContain('\\"origin\\":\\"tool\\"');
    expect(read.details).toEqual({ columns: ["n"], rows: [["a"]], truncated: false });
  });
});
