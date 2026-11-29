import { c, rowDecoder, sql } from "@repo/sqlite";
import { afterAll, beforeAll, expect, test } from "vitest";
import { FINAL_AGENT_STATUSES, situationOnClose } from "../../../domain/agent-status";
import { AGENT_KINDS } from "../../../domain/sets";
import { createSqliteTestContext, type SqliteTestContext } from "../testing/sqlite-test-context";
import { onCloseSituation } from "./agent-status-sql";

const situationRow = rowDecoder({ situation: c.text.nullable() });

let ctx: SqliteTestContext;
beforeAll(async () => {
  ctx = await createSqliteTestContext();
}, 60000);
afterAll(async () => {
  await ctx?.stop();
});

test("a situacao do fim do turno em SQL (onCloseSituation) concorda com situationOnClose, tipo a tipo, status final a status final e com a opcao ligada, desligada ou ausente", async () => {
  const options = [undefined, true, false] as const;
  for (const kind of AGENT_KINDS) {
    for (const status of FINAL_AGENT_STATUSES) {
      for (const skipReview of options) {
        const data = JSON.stringify(skipReview === undefined ? {} : { skipReview });
        const [row] = await ctx.db.all(
          sql`SELECT ${onCloseSituation(sql`${status}`)} AS situation FROM (SELECT ${kind} AS kind, ${data} AS data)`,
          situationRow,
        );
        expect({ kind, status, skipReview, situation: row?.situation ?? undefined })
          .toEqual({ kind, status, skipReview, situation: situationOnClose(kind, status, skipReview) });
      }
    }
  }
});
