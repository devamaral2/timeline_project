import { rowDecoder, sql, type Db, type Tx } from "@repo/sqlite";
import type { AgentToolLedger, RecordedToolCall } from "../../../api-core/agents/agent-tool-ledger";
import { taskEntries } from "../database/tables";
import { appendEntry } from "../requests/request-store/request-entries";

const dataRow = rowDecoder({ data: taskEntries.columns.data });

/**
 * O livro das chamadas de escrita como entradas `result` do passo (`type: "tool_call"`), sem tabela nova: a entrada
 * nasce na transacao da propria escrita, e some com o passo. As telas leem o resultado de consulta (`type: "query"`) e
 * ignoram estas.
 */
export class SqliteAgentToolLedger implements AgentToolLedger {
  constructor(private readonly database: Db) {}

  async find(stepId: string, key: string): Promise<RecordedToolCall | undefined> {
    const row = await this.database.get(sql`
      SELECT data FROM task_entries
      WHERE task_id = ${stepId} AND kind = 'result' AND data->>'type' = 'tool_call' AND data->>'key' = ${key}
      LIMIT 1`, dataRow);
    if (!row) return undefined;
    const { text, ids, touched } = row.data as { text?: unknown; ids?: unknown; touched?: unknown };
    return {
      text: typeof text === "string" ? text : "",
      ids: Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [],
      touched: Array.isArray(touched) ? (touched as RecordedToolCall["touched"]) : [],
    };
  }

  async record(tx: unknown, stepId: string, key: string, call: RecordedToolCall): Promise<void> {
    await appendEntry((tx ?? this.database) as Db | Tx, stepId, {
      kind: "result", data: { type: "tool_call", key, text: call.text, ids: call.ids, touched: call.touched },
    });
  }
}

