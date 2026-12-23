import type { ScopedSqlOutcome, ScopedSqlQuery } from "../../ports";
import type { Db } from "../shared/tx";
import { type LogicalColumn, type LogicalTable, SQL_DIALECT_DESCRIPTION, createTableSql, describeLogicalSchema, logicalTables } from "./logical-schema";
import { runInSandbox, type SandboxTable } from "./agent-sql-sandbox";
import { ALLOWED_FUNCTIONS, ALLOWED_TABLE_FUNCTIONS, MAX_AGENT_SQL_LENGTH } from "./sql-policy";

export interface ScopedSqlLimits {
  rowCap: number;
  /** Prazo da consulta inteira, da partida do sandbox a resposta; passado dele o processo e morto. */
  timeoutMs: number;
  maxCellChars: number;
  maxTotalChars: number;
  maxErrorChars: number;
}

const DEFAULT_LIMITS: ScopedSqlLimits = {
  rowCap: 200,
  timeoutMs: 3000,
  maxCellChars: 500,
  maxTotalChars: 20_000,
  maxErrorChars: 300,
};

/** A copia de uma tabela e, se ha linha `tool` nela, a mesma copia sem o texto dessas linhas. */
interface CopiedTable {
  table: SandboxTable;
  blind?: SandboxTable;
}

/**
 * A consulta do agente sobre os dados de um usuario (ver `logical-schema.ts` e
 * `agent-sql-sandbox.ts`). Para cada consulta: le do banco da API so as linhas
 * do usuario, copia para um SQLite em memoria dentro de um processo descartavel
 * e roda o SQL do agente la. O escopo nao e um filtro que a query poderia
 * contornar: as linhas de outro usuario nao existem no banco em que ela roda.
 *
 * Havendo linha de origem `tool` numa tabela copiada, a consulta roda uma segunda vez sem o texto dessas linhas: se a
 * resposta muda, o texto entrou nela e o resultado sai marcado `outside` (ADR 0082). Contar ou listar ids nao marca.
 */
export class SqliteScopedSqlQuery implements ScopedSqlQuery {
  constructor(
    private readonly db: Db,
    private readonly limits: ScopedSqlLimits = DEFAULT_LIMITS,
  ) {}

  describeSchema(): string {
    return `${SQL_DIALECT_DESCRIPTION}\n\n${describeLogicalSchema()}`;
  }

  async run(input: { userId: string; sql: string }): Promise<ScopedSqlOutcome> {
    if (input.sql.length > MAX_AGENT_SQL_LENGTH) {
      return { ok: false, error: `A consulta passa de ${MAX_AGENT_SQL_LENGTH} caracteres.` };
    }

    let copies: CopiedTable[];
    try {
      copies = await this.copyTables(input.userId, input.sql);
    } catch {
      return { ok: false, error: "Falha ao preparar a consulta." };
    }

    const answer = await this.execute(input.sql, copies.map((copy) => copy.table));
    const outside =
      copies.some((copy) => copy.blind) &&
      JSON.stringify(await this.execute(input.sql, copies.map((copy) => copy.blind ?? copy.table))) !== JSON.stringify(answer);
    // Uma mensagem de erro tambem tem teto: o texto volta para o modelo.
    const outcome: ScopedSqlOutcome = answer.ok ? answer : { ok: false, error: truncate(answer.error, this.limits.maxErrorChars) };
    return outside ? { ...outcome, outside: true } : outcome;
  }

  private execute(sql: string, tables: SandboxTable[]) {
    return runInSandbox(
      {
        tables,
        sql,
        rowCap: this.limits.rowCap,
        maxCellChars: this.limits.maxCellChars,
        maxTotalChars: this.limits.maxTotalChars,
        allowedFunctions: [...ALLOWED_FUNCTIONS],
        allowedTableFunctions: [...ALLOWED_TABLE_FUNCTIONS],
      },
      this.limits.timeoutMs,
    );
  }

  /**
   * As linhas do usuario das tabelas que a consulta menciona. Uma tabela nao
   * mencionada nao e copiada e, se a consulta a usar mesmo assim, "no such
   * table": o SQL nao tem como formar um nome de tabela que nao esteja no texto
   * (nao ha escape de identificador nem SQL dinamico). Poupa ler o que nao serve.
   */
  private async copyTables(userId: string, sql: string): Promise<CopiedTable[]> {
    const text = sql.toLowerCase();
    const wanted = logicalTables().filter((table) => text.includes(table.name));
    return Promise.all(wanted.map((table) => this.copyTable(table, userId)));
  }

  private async copyTable(table: LogicalTable, userId: string): Promise<CopiedTable> {
    const columns = table.columns.map((column) => column.name);
    const found = await this.db.all(table.select(userId));
    const copyOf = (cell: (row: (typeof found)[number], column: LogicalColumn) => unknown): SandboxTable => ({
      name: table.name,
      createSql: createTableSql(table),
      columns,
      rows: found.map((row) => table.columns.map((column) => cell(row, column))),
    });
    const stored = copyOf((row, column) => toCell(row[column.name]));
    if (!found.some((row) => Number(row.outside) === 1)) return { table: stored };
    const blind = copyOf((row, column) => {
      const value = toCell(row[column.name]);
      if (value === null || Number(row.outside) !== 1 || !table.content?.includes(column.name)) return value;
      return column.type === "json" ? "{}" : "";
    });
    return { table: stored, blind };
  }
}

/** O que o SQLite entrega ao JS e o que volta para ele: numero, texto ou nulo. */
function toCell(value: unknown): unknown {
  if (typeof value === "bigint") return Number(value);
  if (value instanceof Uint8Array) return Buffer.from(value).toString("utf8");
  return value ?? null;
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}
