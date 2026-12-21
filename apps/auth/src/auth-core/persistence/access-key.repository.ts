import { insertAuditEvents } from "../../audit/postgres-audit-log";
import type { AuditAction } from "../../audit/audit-event";
import type { RequestContext } from "../../common/request-context";
import type { AuthDatabase, AuthTransaction } from "../../db/client";
import type { AccessKeyIdentity } from "../../domain/access-keys/access-key";

export interface AccessKeyRecord {
  id: string;
  name: string;
  lastFour: string;
  createdAt: Date;
  expiresAt: Date | null;
  lastUsedAt: Date | null;
}

export interface CreateAccessKeyCommand {
  id: string;
  userId: string;
  name: string;
  keyHash: string;
  lastFour: string;
  expiresAt: Date | null;
  now: Date;
  context: RequestContext;
}

export type RevokeAccessKeyResult = "revoked" | "already_revoked" | "not_found";

/**
 * As linhas `kind = 'access'` de `device_keys`. Toda consulta por id leva o dono junto: a chave de outra pessoa e um id que
 * nao existe. A chave em si nunca entra no banco nem na auditoria, so o hash e os 4 ultimos caracteres.
 */
export class AccessKeyRepository {
  constructor(private readonly db: AuthDatabase) {}

  async create(command: CreateAccessKeyCommand): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO device_keys(id, user_id, label, kind, key_hash, last_four, expires_at, created_at)
         VALUES($1,$2,$3,'access',$4,$5,$6,$7)`,
        [command.id, command.userId, command.name, command.keyHash, command.lastFour, command.expiresAt, command.now],
      );
      await audit(tx, "access_key.created", command);
    });
  }

  /** As chaves nao revogadas da pessoa, da mais nova para a mais antiga. As vencidas continuam na lista. */
  async listOf(userId: string): Promise<AccessKeyRecord[]> {
    const result = await this.db.query(
      `SELECT id, label, last_four, created_at, expires_at, last_used_at FROM device_keys
        WHERE user_id=$1 AND kind='access' AND revoked_at IS NULL ORDER BY created_at DESC, id DESC`,
      [userId],
    );
    return result.rows.map((row) => ({
      id: String(row.id),
      name: String(row.label),
      lastFour: String(row.last_four),
      createdAt: row.created_at as Date,
      expiresAt: (row.expires_at ?? null) as Date | null,
      lastUsedAt: (row.last_used_at ?? null) as Date | null,
    }));
  }

  async revoke(command: { id: string; userId: string; now: Date; context: RequestContext }): Promise<RevokeAccessKeyResult> {
    return this.db.transaction(async (tx) => {
      const revoked = await tx.query(
        "UPDATE device_keys SET revoked_at=$3 WHERE id=$1 AND user_id=$2 AND kind='access' AND revoked_at IS NULL",
        [command.id, command.userId, command.now],
      );
      if (revoked.rowCount) {
        await audit(tx, "access_key.revoked", command);
        return "revoked" as const;
      }
      const existing = await tx.query("SELECT 1 FROM device_keys WHERE id=$1 AND user_id=$2 AND kind='access'", [command.id, command.userId]);
      return existing.rowCount ? ("already_revoked" as const) : ("not_found" as const);
    });
  }

  /** Valida a chave a cada pedido: revogar, vencer ou suspender a dona vale na hora. */
  async authenticate(input: { keyHash: string; now: Date }): Promise<AccessKeyIdentity | null> {
    const result = await this.db.query<{ id: string; user_id: string }>(
      `UPDATE device_keys AS dk SET last_used_at=$2
         FROM users u
        WHERE dk.key_hash=$1 AND dk.kind='access' AND dk.revoked_at IS NULL
          AND (dk.expires_at IS NULL OR dk.expires_at > $2) AND u.id=dk.user_id AND u.status='active'
        RETURNING id, user_id`,
      [input.keyHash, input.now],
    );
    const row = result.rows[0];
    return row ? { keyId: row.id, userId: row.user_id } : null;
  }
}

function audit(
  tx: AuthTransaction,
  action: AuditAction,
  command: { id: string; userId: string; now: Date; context: RequestContext },
): Promise<void> {
  return insertAuditEvents(tx, [{
    correlationId: command.context.correlationId, actorUserId: command.userId, action,
    targetType: "access_key", targetId: command.id, result: "succeeded", reason: null,
    metadata: {}, context: command.context, occurredAt: command.now,
  }]);
}
