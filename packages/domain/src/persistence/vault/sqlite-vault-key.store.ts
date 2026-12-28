import { isCustomProviderId } from "@repo/contracts";
import { VAULT_KEY_STATUSES } from "@repo/contracts/vault";
import { c, type Db, rowDecoder, sql, type SqlExecutor } from "@repo/sqlite";
import { ulid } from "ulid";
import { CustomProviderNotFoundError } from "../../custom-providers/custom-provider.errors";
import type {
  DueVaultKey,
  SaveVaultKeyInput,
  SaveVaultKeyResult,
  StoredVaultKey,
  VaultKeyRecord,
  VaultKeyStore,
  VaultSealed,
  VaultVersionCount,
} from "../../vault/ports/vault-key-store";

const sealedRow = rowDecoder({
  id: c.text,
  userId: c.text,
  name: c.text,
  keyVersion: c.integer,
  enc: c.blob,
  ciphertext: c.blob,
});
const SEALED = sql.raw('id, user_id AS "userId", name, key_version AS "keyVersion", enc, ciphertext');

const dueRow = rowDecoder({
  id: c.text,
  userId: c.text,
  name: c.text,
  keyVersion: c.integer,
  enc: c.blob,
  ciphertext: c.blob,
  attempts: c.integer,
});

const recordRow = rowDecoder({
  name: c.text,
  slot: c.oneOf(["current", "candidate"]),
  status: c.oneOf(VAULT_KEY_STATUSES),
  lastFour: c.text.nullable(),
  nextCheckAt: c.timestamp.nullable(),
  savedAt: c.timestamp,
  checkedAt: c.timestamp.nullable(),
});

async function recordsOf(db: SqlExecutor, userId: string, name?: string): Promise<VaultKeyRecord[]> {
  const rows = await db.all(
    sql`SELECT name, slot, status, last_four AS "lastFour", next_check_at AS "nextCheckAt",
          created_at AS "savedAt", checked_at AS "checkedAt"
        FROM vault_keys WHERE user_id = ${userId}${name === undefined ? sql.empty : sql` AND name = ${name}`}`,
    recordRow,
  );
  return rows.map(({ nextCheckAt, ...row }) => ({ ...row, awaitingCheck: nextCheckAt !== null }));
}

/** O vault no `app.db`. So ve bytes cifrados: quem cifra e quem abre sao os apps, com `@repo/vault`. */
export class SqliteVaultKeyStore implements VaultKeyStore {
  constructor(private readonly db: Db) {}

  list(userId: string): Promise<VaultKeyRecord[]> {
    return recordsOf(this.db, userId);
  }

  saveCandidate({ userId, name, sealed, lastFour, now, limit }: SaveVaultKeyInput): Promise<SaveVaultKeyResult> {
    return this.db.transaction(async (tx): Promise<SaveVaultKeyResult> => {
      if (isCustomProviderId(name)) {
        // Aqui dentro, e nao so antes: o provedor removido no meio do pedido deixaria uma chave que nenhuma tela mostra.
        const owned = await tx.get(sql`SELECT 1 AS "one" FROM custom_providers WHERE id = ${name} AND user_id = ${userId}`);
        if (!owned) throw new CustomProviderNotFoundError();
      }
      await tx.execute(sql`DELETE FROM vault_saves WHERE user_id = ${userId} AND saved_at <= ${new Date(now.getTime() - limit.windowMs)}`);
      const saves = await tx.all(
        sql`SELECT saved_at AS "savedAt" FROM vault_saves WHERE user_id = ${userId} ORDER BY saved_at DESC LIMIT ${limit.max}`,
        rowDecoder({ savedAt: c.timestamp }),
      );
      const oldest = saves[limit.max - 1];
      if (oldest) return { saved: false, retryAt: new Date(oldest.savedAt.getTime() + limit.windowMs) };

      await tx.execute(sql`INSERT INTO vault_saves (user_id, saved_at) VALUES (${userId}, ${now})`);
      await tx.execute(sql`DELETE FROM vault_keys WHERE user_id = ${userId} AND name = ${name} AND slot = 'candidate'`);
      await tx.execute(sql`
        INSERT INTO vault_keys (id, user_id, name, slot, status, key_version, enc, ciphertext, last_four, next_check_at, created_at)
        VALUES (${ulid()}, ${userId}, ${name}, 'candidate', 'checking', ${sealed.keyVersion}, ${sealed.enc}, ${sealed.ciphertext},
          ${lastFour}, ${now}, ${now})`);
      return { saved: true, keys: await recordsOf(tx, userId, name) };
    });
  }

  async remove(userId: string, name: string): Promise<void> {
    await this.db.execute(sql`DELETE FROM vault_keys WHERE user_id = ${userId} AND name = ${name}`);
  }

  findUsable(userId: string, name: string): Promise<StoredVaultKey | undefined> {
    return this.db.get(
      sql`SELECT ${SEALED} FROM vault_keys WHERE user_id = ${userId} AND name = ${name} AND slot = 'current' AND status = 'valid'`,
      sealedRow,
    );
  }

  async refuseCurrent(id: string, now: Date): Promise<boolean> {
    const changed = await this.db.execute(
      sql`UPDATE vault_keys SET status = 'rejected', checked_at = ${now}
          WHERE id = ${id} AND slot = 'current' AND status = 'valid' RETURNING id`,
      rowDecoder({ id: c.text }),
    );
    return changed.rows.length > 0;
  }

  async claimDue({ now, leaseUntil, limit }: { now: Date; leaseUntil: Date; limit: number }): Promise<DueVaultKey[]> {
    // So leitura quando nao ha nada vencido: o worker pergunta a cada segundo, e a escrita segura o escritor unico.
    const due = await this.db.get(sql`SELECT 1 AS "one" FROM vault_keys WHERE next_check_at <= ${now} LIMIT 1`);
    if (!due) return [];
    const claimed = await this.db.execute(
      sql`UPDATE vault_keys SET attempts = attempts + 1, next_check_at = ${leaseUntil}
          WHERE id IN (SELECT id FROM vault_keys WHERE next_check_at <= ${now} ORDER BY next_check_at LIMIT ${limit})
          RETURNING ${SEALED}, attempts`,
      dueRow,
    );
    return claimed.rows;
  }

  async accept(id: string, now: Date): Promise<void> {
    await this.db.transaction(async (tx) => {
      const candidate = await tx.get(sql`SELECT ${SEALED} FROM vault_keys WHERE id = ${id} AND status = 'checking'`, sealedRow);
      if (!candidate) return;
      await tx.execute(sql`DELETE FROM vault_keys WHERE user_id = ${candidate.userId} AND name = ${candidate.name} AND slot = 'current'`);
      await tx.execute(
        sql`UPDATE vault_keys SET slot = 'current', status = 'valid', next_check_at = NULL, checked_at = ${now} WHERE id = ${id}`,
      );
    });
  }

  async refuse(id: string, now: Date): Promise<void> {
    await this.db.execute(
      sql`UPDATE vault_keys SET status = 'rejected', next_check_at = NULL, checked_at = ${now} WHERE id = ${id} AND status = 'checking'`,
    );
  }

  async postpone(id: string, at: Date | null): Promise<void> {
    await this.db.execute(sql`UPDATE vault_keys SET next_check_at = ${at} WHERE id = ${id} AND status = 'checking'`);
  }

  versionCounts(): Promise<VaultVersionCount[]> {
    return this.db.all(
      sql`SELECT key_version AS "keyVersion", COUNT(*) AS "rows" FROM vault_keys GROUP BY key_version ORDER BY key_version`,
      rowDecoder({ keyVersion: c.integer, rows: c.integer }),
    );
  }

  listByKeyVersion({ keyVersion, afterId = "", limit }: { keyVersion: number; afterId?: string; limit: number }): Promise<StoredVaultKey[]> {
    return this.db.all(
      sql`SELECT ${SEALED} FROM vault_keys WHERE key_version = ${keyVersion} AND id > ${afterId} ORDER BY id LIMIT ${limit}`,
      sealedRow,
    );
  }

  async replaceSealed(read: StoredVaultKey, sealed: VaultSealed): Promise<boolean> {
    const changed = await this.db.execute(
      sql`UPDATE vault_keys SET key_version = ${sealed.keyVersion}, enc = ${sealed.enc}, ciphertext = ${sealed.ciphertext}
          WHERE id = ${read.id} AND key_version = ${read.keyVersion} AND enc = ${read.enc} AND ciphertext = ${read.ciphertext}
          RETURNING id`,
      rowDecoder({ id: c.text }),
    );
    return changed.rows.length > 0;
  }
}
