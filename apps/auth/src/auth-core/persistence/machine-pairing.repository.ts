import { LOCAL_MODELS_PERMISSION } from "@repo/contracts/device-key";
import { insertAuditEvents } from "../../audit/postgres-audit-log";
import type { RequestContext } from "../../common/request-context";
import type { AuthDatabase, AuthTransaction } from "../../db/client";

export interface PairMachineCommand {
  codeHash: string;
  keyId: string;
  keyHash: string;
  machineId: string;
  /** O nome do computador, so para a auditoria e a lista de chaves. */
  label: string;
  now: Date;
  context: RequestContext;
}

interface RevokeMachineCommand { userId: string; machineId: string; now: Date; context: RequestContext }

async function revokeActive(tx: AuthTransaction, command: RevokeMachineCommand): Promise<void> {
  const revoked = await tx.query<{ id: string }>(
    "UPDATE device_keys SET revoked_at=$3 WHERE user_id=$1 AND machine_id=$2 AND kind='device' AND revoked_at IS NULL RETURNING id",
    [command.userId, command.machineId, command.now],
  );
  if (revoked.rows.length === 0) return;
  await insertAuditEvents(tx, revoked.rows.map((row) => ({
    correlationId: command.context.correlationId, actorUserId: command.userId, action: "device_key.revoked" as const,
    targetType: "device_key", targetId: row.id, result: "succeeded" as const, reason: null,
    metadata: { userId: command.userId, machineId: command.machineId }, context: command.context, occurredAt: command.now,
  })));
}

/**
 * O codigo que liga o programa dos modelos a conta da pessoa e a chave que ele recebe, presa a um computador (ADR 0100). Nem o codigo nem a
 * chave entram no banco ou na auditoria: so o hash de cada um.
 */
export class MachinePairingRepository {
  constructor(private readonly db: AuthDatabase) {}

  /** O codigo novo da pessoa vale no lugar do anterior. */
  async open(input: { userId: string; codeHash: string; expiresAt: Date }): Promise<void> {
    await this.db.query(
      `INSERT INTO machine_pairings(user_id, code_hash, expires_at) VALUES($1,$2,$3)
        ON CONFLICT (user_id) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at`,
      [input.userId, input.codeHash, input.expiresAt],
    );
  }

  /**
   * Troca o codigo pela chave, numa transacao: o codigo sai (so vale uma vez), as chaves anteriores do mesmo computador caem e a nova
   * nasce. `null` para o codigo que nao existe, venceu, ja foi usado ou e de uma conta parada.
   */
  async pair(command: PairMachineCommand): Promise<{ userId: string } | null> {
    return this.db.transaction(async (tx) => {
      const used = await tx.query<{ user_id: string }>(
        `DELETE FROM machine_pairings WHERE code_hash=$1 AND expires_at > $2
            AND user_id IN (SELECT id FROM users WHERE status='active') RETURNING user_id`,
        [command.codeHash, command.now],
      );
      const userId = used.rows[0]?.user_id;
      if (!userId) return null;
      await revokeActive(tx, { ...command, userId });
      await tx.query(
        "INSERT INTO device_keys(id, user_id, label, permission, machine_id, key_hash, created_at) VALUES($1,$2,$3,$4,$5,$6,$7)",
        [command.keyId, userId, command.label, LOCAL_MODELS_PERMISSION, command.machineId, command.keyHash, command.now],
      );
      await insertAuditEvents(tx, [{
        correlationId: command.context.correlationId, actorUserId: userId, action: "device_key.issued",
        targetType: "device_key", targetId: command.keyId, result: "succeeded", reason: null,
        metadata: { userId, permission: LOCAL_MODELS_PERMISSION, machineId: command.machineId }, context: command.context, occurredAt: command.now,
      }]);
      return { userId };
    });
  }

  /** Tira a entrada do programa daquele computador; sem chave, nada acontece. */
  async revoke(command: RevokeMachineCommand): Promise<void> {
    await this.db.transaction((tx) => revokeActive(tx, command));
  }
}
