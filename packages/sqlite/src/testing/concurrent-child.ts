/**
 * Um processo de verdade para os testes de concorrencia: o pai manda um comando por vez pelo IPC. A espera do
 * `busy_timeout` e sincrona, entao duas conexoes na mesma thread nao disputam o lock como dois processos.
 */
import type { Migration } from "../migrate";
import { SqliteDatabase } from "../database";
import { openMigratedDatabase } from "../open";
import { sql } from "../sql";

export type Command =
  | { name: "migrate"; path: string; migrations: Migration[] }
  | { name: "hold"; path: string; ms: number }
  | { name: "write"; path: string }
  | { name: "burst"; path: string; writes: number };

export type Reply = { type: "ready" } | { type: "holding" } | { type: "done"; ms: number } | { type: "failed"; error: string };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const reply = (message: Reply) => process.send?.(message);

/** Le e depois grava na mesma transacao: sem `BEGIN IMMEDIATE`, dois processos leriam o mesmo `seq`. */
function append(db: SqliteDatabase, holdMs: number, onLocked?: () => void): Promise<void> {
  return db.transaction(async (tx) => {
    const row = await tx.get<{ seq: number }>(sql`SELECT coalesce(max(seq), 0) + 1 AS seq FROM log`);
    onLocked?.();
    await sleep(holdMs);
    await tx.execute(sql`INSERT INTO log (seq, writer) VALUES (${row?.seq ?? 0}, ${process.pid})`);
  });
}

async function run(command: Command): Promise<void> {
  if (command.name === "migrate") {
    openMigratedDatabase(command.path, { migrations: command.migrations }).close();
    return;
  }
  const db = SqliteDatabase.open(command.path);
  try {
    if (command.name === "hold") await append(db, command.ms, () => reply({ type: "holding" }));
    if (command.name === "write") await append(db, 0);
    if (command.name === "burst") {
      for (let index = 0; index < command.writes; index += 1) {
        if (index % 2 === 0) await append(db, 3);
        else {
          await db.execute(sql`INSERT INTO log (seq, writer)
            SELECT coalesce(max(seq), 0) + 1, ${process.pid} FROM log`);
        }
        // Um respiro entre as escritas, como entre dois requests: o outro processo entra no meio.
        await sleep(2);
      }
    }
  } finally {
    db.close();
  }
}

process.on("message", (command: Command) => {
  const started = Date.now();
  run(command).then(
    () => reply({ type: "done", ms: Date.now() - started }),
    (error: unknown) => reply({ type: "failed", error: String(error) }),
  );
});
reply({ type: "ready" });
