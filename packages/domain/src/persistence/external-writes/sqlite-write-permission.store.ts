import { c, type Db, rowDecoder, sql, type SqlExecutor } from "@repo/sqlite";
import type { GrantWritePermissionInput, StoredWritePermission, WritePermissionStore } from "../../external-writes/ports/write-permission-store";

const permissionRow = rowDecoder({
  service: c.text,
  operation: c.text,
  target: c.text,
  publicDestination: c.boolean.nullable(),
  createdBy: c.text,
  createdAt: c.timestamp,
});
const COLUMNS = sql.raw('service, operation, target, public_destination AS "publicDestination", created_by AS "createdBy", created_at AS "createdAt"');

/** O INSERT de uma permissao, para quem a grava dentro de outra transacao (o "sempre permitir" de um pedido). */
export async function upsertPermission(tx: SqlExecutor, { userId, service, operation, target, publicDestination, createdBy, now }: GrantWritePermissionInput): Promise<void> {
  await tx.execute(sql`INSERT INTO external_write_permissions (user_id, service, operation, target, created_by, created_at, public_destination)
    VALUES (${userId}, ${service}, ${operation}, ${target}, ${createdBy}, ${now}, ${publicDestination})
    ON CONFLICT (user_id, service, operation, target) DO UPDATE SET public_destination = excluded.public_destination`);
}

/** As permissoes de escrita no `app.db`. Sem cache: remover vale para a proxima leitura, de qualquer processo. */
export class SqliteWritePermissionStore implements WritePermissionStore {
  constructor(private readonly db: Db) {}

  list(userId: string): Promise<StoredWritePermission[]> {
    return this.db.all(sql`SELECT ${COLUMNS} FROM external_write_permissions WHERE user_id = ${userId} ORDER BY service, target, operation`, permissionRow);
  }

  grant(input: GrantWritePermissionInput): Promise<StoredWritePermission> {
    const { userId, service, operation, target } = input;
    return this.db.transaction(async (tx) => {
      await upsertPermission(tx, input);
      const [stored] = await tx.all(
        sql`SELECT ${COLUMNS} FROM external_write_permissions
            WHERE user_id = ${userId} AND service = ${service} AND operation = ${operation} AND target = ${target}`,
        permissionRow,
      );
      return stored!;
    });
  }

  async revoke(userId: string, service: string, operation: string, target: string): Promise<void> {
    await this.db.execute(
      sql`DELETE FROM external_write_permissions WHERE user_id = ${userId} AND service = ${service} AND operation = ${operation} AND target = ${target}`,
    );
  }

  async holds(userId: string, service: string, operations: readonly string[], target: string): Promise<boolean> {
    const rows = await this.db.all(
      sql`SELECT 1 AS "one" FROM external_write_permissions
          WHERE user_id = ${userId} AND service = ${service} AND operation IN ${sql.in(operations)} AND target = ${target} LIMIT 1`,
      rowDecoder({ one: c.integer }),
    );
    return rows.length > 0;
  }
}
