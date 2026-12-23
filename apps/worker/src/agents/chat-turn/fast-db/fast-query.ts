import { SqliteProjectQuery, SqliteScopedSqlQuery } from "@repo/domain/persistence";
import { intentUserText, localDay, localInstant, QUERY_INTENT, type QueryIntent, queryIntentSchema, resolveDay } from "@repo/routing";
import { promptOf } from "../commands";
import type { TurnContext, TurnOutcome } from "../destination";
import { answersRouterQuestion } from "../route";
import { QUERY_RESULT_ROWS, type QueryResult } from "../query/query-sql";

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();

/** Um literal de texto do SQLite. */
const literal = (text: string) => `'${text.replace(/'/g, "''")}'`;
/** Um padrao de LIKE com `%`, `_` e `\` escapados. */
const likeOf = (text: string) => `${literal(`%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`)} ESCAPE '\\'`;

const TASK_COLUMNS = "name, status, started_at, estimated_finish_at, finished_at, project";

/**
 * O SELECT de cada consulta curta, sobre o mesmo esquema que o agente de consulta ve (`SqliteScopedSqlQuery`). O projeto e o
 * nome exato da lista da pessoa (o modelo diz como ela falou); sem nenhum que corresponda, a consulta usa o que ela disse e
 * volta vazia, como manda a regra 4 do agente de consulta.
 */
export function sqlOf(intent: Exclude<QueryIntent, { op: "other" }>, input: { projects: readonly string[]; now: Date }): string {
  const project = (said: string | undefined) => {
    if (!said) return "";
    const exact = input.projects.find((name) => fold(name) === fold(said)) ?? said;
    return ` AND project = ${literal(exact)}`;
  };
  const today = localDay(input.now);
  switch (intent.op) {
    case "agenda":
      return `SELECT ${TASK_COLUMNS} FROM tasks WHERE started_on = ${literal(resolveDay(intent.day, input.now))} AND (status IS NULL OR status != 'cancel') ORDER BY started_at LIMIT ${QUERY_RESULT_ROWS}`;
    case "pending":
      return `SELECT ${TASK_COLUMNS} FROM tasks WHERE status IN ('todo', 'reserved')${project(intent.project)} ORDER BY COALESCE(estimated_finish_at, started_at) LIMIT ${QUERY_RESULT_ROWS}`;
    case "overdue":
      return `SELECT ${TASK_COLUMNS} FROM tasks WHERE status = 'todo' AND COALESCE(estimated_finish_at, started_at) < ${literal(input.now.toISOString())} ORDER BY COALESCE(estimated_finish_at, started_at) LIMIT ${QUERY_RESULT_ROWS}`;
    case "done": {
      const start = intent.period === "hoje" ? today : intent.period === "semana" ? addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7)) : `${today.slice(0, 8)}01`;
      return `SELECT ${TASK_COLUMNS} FROM tasks WHERE status = 'done' AND finished_at >= ${literal(localInstant(start, "00:00"))} ORDER BY finished_at LIMIT ${QUERY_RESULT_ROWS}`;
    }
    case "search":
      return `SELECT ${TASK_COLUMNS} FROM tasks WHERE name LIKE ${likeOf(intent.text)} ORDER BY COALESCE(started_at, created_at) DESC LIMIT 10`;
    case "notes":
      return `SELECT name, substr(data->>'body', 1, 200) AS texto, project, updated_at FROM artifacts WHERE type = 'text'${project(intent.project)} ORDER BY updated_at DESC LIMIT 20`;
  }
}

function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

const hhmm = (iso: unknown) =>
  typeof iso === "string" ? new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }).format(new Date(iso)) : undefined;
const ddmm = (iso: unknown) =>
  typeof iso === "string" ? new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "America/Sao_Paulo" }).format(new Date(iso)) : undefined;
const STATUS_TEXT: Record<string, string> = { todo: "em aberto", reserved: "reservada", done: "feita", cancel: "cancelada" };

/** Uma linha de tarefa para a resposta: nome, quando e como esta. */
function taskLine(row: Record<string, unknown>, withDay: boolean): string {
  const when = row.started_at ? `${withDay ? `${ddmm(row.started_at)} ` : ""}${hhmm(row.started_at)}` : undefined;
  const status = typeof row.status === "string" ? STATUS_TEXT[row.status] : undefined;
  const extra = [when, status].filter(Boolean).join(", ");
  return `- ${row.name}${extra ? ` (${extra})` : ""}`;
}

/** A resposta pronta, sem modelo: a contagem e as linhas (as que a caixa do pedido tambem mostra). */
export function answerOf(intent: Exclude<QueryIntent, { op: "other" }>, result: QueryResult): string {
  const rows = result.rows.map((row) => Object.fromEntries(result.columns.map((column, index) => [column, row[index]])));
  const count = rows.length;
  const more = result.truncated ? " (mostrando as primeiras)" : "";
  if (intent.op === "notes") {
    if (count === 0) return "Não achei anotações.";
    return [`Achei ${count} ${count === 1 ? "anotação" : "anotações"}${more}:`, ...rows.slice(0, 10).map((row) => `- ${row.name}`)].join("\n");
  }
  const empty: Record<typeof intent.op, string> = {
    agenda: "Não há nada na agenda nesse dia.",
    pending: "Não há tarefas pendentes.",
    overdue: "Nenhuma tarefa atrasada.",
    done: "Nenhuma tarefa concluída nesse período.",
    search: "Não achei nenhuma tarefa com esse nome.",
  };
  if (count === 0) return empty[intent.op];
  const head: Record<typeof intent.op, string> = {
    agenda: `${count} ${count === 1 ? "item" : "itens"} na agenda${more}:`,
    pending: `${count} ${count === 1 ? "tarefa pendente" : "tarefas pendentes"}${more}:`,
    overdue: `${count} ${count === 1 ? "tarefa atrasada" : "tarefas atrasadas"}${more}:`,
    done: `${count} ${count === 1 ? "tarefa concluída" : "tarefas concluídas"}${more}:`,
    search: `Achei ${count} ${count === 1 ? "tarefa" : "tarefas"}:`,
  };
  return [head[intent.op], ...rows.slice(0, 15).map((row) => taskLine(row, intent.op !== "agenda"))].join("\n");
}

/** O passo que a consulta mostra (o mesmo do agente de consulta). */
const QUERY_STEP = { id: "query", agent: "query", label: "Consultando dados" } as const;

/** O prazo de cada tentativa: passou disso, a pergunta segue o agente de consulta. */
const TIMEOUT_MS = 8_000;

/**
 * A consulta rapida (spec #432): o comando que o modelo barato preenche escolhe um SELECT pronto, que roda no mesmo executor
 * somente-leitura do agente de consulta, e o passo `query` fecha com as linhas, como o dele. A resposta e montada das linhas,
 * sem modelo. Devolve `undefined` (o destino segue com o agente de consulta de antes) quando a pergunta nao cabe num comando
 * (`outro`), o modelo nao respondeu no formato ou o SELECT foi recusado.
 */
export async function fastQuery(ctx: TurnContext): Promise<TurnOutcome | undefined> {
  if (await answersRouterQuestion(ctx)) return undefined;
  const now = ctx.run.createdAt;
  const { answer: intent } = await ctx.freeSchema({
    system: QUERY_INTENT.system,
    user: intentUserText(promptOf(ctx.turn.text), now),
    schema: queryIntentSchema,
    maxTokens: QUERY_INTENT.maxTokens,
    timeoutMs: TIMEOUT_MS,
    signal: ctx.signal,
  });
  ctx.signal.throwIfAborted();
  if (!intent || intent.op === "other") return undefined;
  const projects = (await new SqliteProjectQuery(ctx.domain.database).list(ctx.run.userId)).map((project) => project.name);
  const outcome = await new SqliteScopedSqlQuery(ctx.domain.database).run({ userId: ctx.run.userId, sql: sqlOf(intent, { projects, now }) });
  // A resposta vai para a conversa, que os turnos seguintes leem: o texto de um registro `tool` marca a execucao (ADR 0082).
  if (outcome.outside) await ctx.store.runs.markOutsideRead(ctx.run.id);
  if (!outcome.ok) return undefined;
  const result: QueryResult = {
    columns: outcome.columns,
    rows: outcome.rows.slice(0, QUERY_RESULT_ROWS),
    truncated: outcome.truncated || outcome.rows.length > QUERY_RESULT_ROWS,
  };
  return ctx.updates.withStep(QUERY_STEP, async (step) => {
    await step.finish("completed", { result });
    return { text: answerOf(intent, result) };
  });
}
