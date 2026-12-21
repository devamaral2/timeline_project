import type { AuthDatabase } from "../../db/client";

/** Uma execucao do agente ou uma tela aberta. */
export type ComputerUseKind = "run" | "screen";

export interface ComputerUse {
  userId: string;
  useId: string;
  kind: ComputerUseKind;
}

/**
 * Quem usa o computador de cada pessoa (ADR 0064, migracao 0006). O uso vale ate `expires_at` e e renovado por quem usa; encerrar e
 * vencer agora. O que venceu so sai da tabela quando ninguem mais quer o computador ligado (`wanted_seq` vazio): enquanto ha um
 * pedido em andamento, a linha e a prova de que alguem o fez, e de que sumiu.
 */
export class ComputerUseRepository {
  constructor(private readonly db: AuthDatabase) {}

  /** Grava ou renova o uso de uma pessoa que existe e pode usar, e marca o computador como usado agora. */
  async renew(use: ComputerUse, expiresAt: Date, now: Date): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.query("INSERT OR IGNORE INTO user_computers (user_id, updated_at) SELECT id, $2 FROM users WHERE id = $1", [use.userId, now]);
      await tx.query(
        `INSERT INTO user_computer_leases (user_id, use_id, kind, expires_at)
          SELECT id, $2, $3, $4 FROM users WHERE id = $1 AND status NOT IN ('suspended', 'disabled')
          ON CONFLICT (user_id, use_id) DO UPDATE SET expires_at = excluded.expires_at, kind = excluded.kind`,
        [use.userId, use.useId, use.kind, expiresAt],
      );
      await tx.query("UPDATE user_computers SET used_at = $2 WHERE user_id = $1", [use.userId, now]);
    });
  }

  /** O uso acabou: vence agora, e o prazo de sono conta daqui. */
  async end(userId: string, useId: string, now: Date): Promise<void> {
    await this.db.transaction(async (tx) => {
      const ended = await tx.query<{ use_id: string }>(
        "UPDATE user_computer_leases SET expires_at = $3 WHERE user_id = $1 AND use_id = $2 AND expires_at > $3 RETURNING use_id",
        [userId, useId, now],
      );
      if (ended.rows.length > 0) await tx.query("UPDATE user_computers SET used_at = $2 WHERE user_id = $1", [userId, now]);
    });
  }

  /**
   * Numa transacao so: quem esperava (ou ainda nao terminou de desligar para voltar) e ficou sem uso vivo sai da fila; o ligado sem
   * uso vivo desde antes de `sleepBefore` passa a desligar; e o que venceu e apagado.
   */
  async sweep(now: Date, sleepBefore: Date): Promise<void> {
    const live = "SELECT 1 FROM user_computer_leases u WHERE u.user_id = user_computers.user_id AND u.expires_at > $1";
    await this.db.transaction(async (tx) => {
      await tx.query(
        `UPDATE user_computers SET state = CASE state WHEN 'waiting' THEN 'paused' ELSE state END, wanted_seq = NULL, reason = NULL, retry_at = NULL, updated_at = $1
          WHERE state IN ('waiting', 'pausing') AND wanted_seq IS NOT NULL AND deletion_requested_at IS NULL
            AND EXISTS (SELECT 1 FROM user_computer_leases u WHERE u.user_id = user_computers.user_id) AND NOT EXISTS (${live})`,
        [now],
      );
      await tx.query(
        `UPDATE user_computers SET state = 'pausing', wanted_seq = NULL, reason = NULL, retry_at = NULL, failed_at = NULL, updated_at = $1
          WHERE state = 'running' AND deletion_requested_at IS NULL AND COALESCE(used_at, updated_at) <= $2 AND NOT EXISTS (${live})`,
        [now, sleepBefore],
      );
      await tx.query(
        "DELETE FROM user_computer_leases WHERE expires_at <= $1 AND user_id NOT IN (SELECT user_id FROM user_computers WHERE wanted_seq IS NOT NULL)",
        [now],
      );
    });
  }
}
