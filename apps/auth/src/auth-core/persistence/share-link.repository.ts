import { insertAuditEvents } from "../../audit/postgres-audit-log";
import type { RequestContext } from "../../common/request-context";
import type { AuthDatabase, AuthTransaction } from "../../db/client";

export interface CreateShareLinkCommand {
  id: string;
  userId: string;
  tokenHash: string;
  now: Date;
  context: RequestContext;
}
export interface RevokeShareLinkCommand { userId: string; now: Date; context: RequestContext }

async function revokeActive(tx: AuthTransaction, command: RevokeShareLinkCommand): Promise<void> {
  const revoked = await tx.query<{ id: string }>(
    "UPDATE share_links SET revoked_at=$2 WHERE user_id=$1 AND revoked_at IS NULL RETURNING id",
    [command.userId, command.now],
  );
  for (const row of revoked.rows) {
    await insertAuditEvents(tx, [{
      correlationId: command.context.correlationId, actorUserId: command.userId, action: "share_link.revoked",
      targetType: "share_link", targetId: row.id, result: "succeeded", reason: null,
      metadata: {}, context: command.context, occurredAt: command.now,
    }]);
  }
}

/** O segredo em si nunca entra no banco nem na auditoria: so o hash dele. */
export class ShareLinkRepository {
  constructor(private readonly db: AuthDatabase) {}

  /** O link novo vale no lugar do anterior. */
  async create(command: CreateShareLinkCommand): Promise<void> {
    await this.db.transaction(async (tx) => {
      await revokeActive(tx, command);
      await tx.query(
        "INSERT INTO share_links(id, user_id, token_hash, created_at) VALUES($1,$2,$3,$4)",
        [command.id, command.userId, command.tokenHash, command.now],
      );
      await insertAuditEvents(tx, [{
        correlationId: command.context.correlationId, actorUserId: command.userId, action: "share_link.created",
        targetType: "share_link", targetId: command.id, result: "succeeded", reason: null,
        metadata: {}, context: command.context, occurredAt: command.now,
      }]);
    });
  }

  async revoke(command: RevokeShareLinkCommand): Promise<void> {
    await this.db.transaction((tx) => revokeActive(tx, command));
  }

  async activeOf(userId: string): Promise<{ createdAt: Date } | null> {
    const result = await this.db.query<{ created_at: Date }>(
      "SELECT created_at FROM share_links WHERE user_id=$1 AND revoked_at IS NULL",
      [userId],
    );
    const row = result.rows[0];
    return row ? { createdAt: row.created_at } : null;
  }

  /** Valido a cada pedido: revogar o link ou desativar o dono vale na hora. */
  async ownerOf(tokenHash: string): Promise<{ userId: string; name: string } | null> {
    const result = await this.db.query<{ id: string; name: string }>(
      `SELECT u.id, u.name FROM share_links s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND u.status='active'`,
      [tokenHash],
    );
    const row = result.rows[0];
    return row ? { userId: row.id, name: row.name } : null;
  }
}
