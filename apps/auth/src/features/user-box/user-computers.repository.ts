import type { AuthDatabase } from "../../db/client";
import type { ComputerPower } from "./box-controller.client";

/** Dormindo, esperando vaga, ligando, ligado ou desligando. */
export type ComputerState = "paused" | "waiting" | "waking" | "running" | "pausing";

/** Por que ainda nao ligou: o maximo foi atingido, ou a ultima tentativa falhou. */
export type ComputerReason = "limit" | "start_failed";

export interface ComputerRecord {
  state: ComputerState;
  reason?: ComputerReason;
  /** O endereco que o controlador respondeu; nada antes do primeiro "garantir que existe". */
  address?: string;
  /** Quantos computadores ocupam vaga agora. */
  awake: number;
}

/** O que ocupa vaga: enquanto o controlador nao confirma a pausa ou a exclusao, o computador conta como ligado. */
const AWAKE = "state IN ('waking', 'running', 'pausing')";
const BLOCKED = "('suspended', 'disabled')";
/** O fim da fila. */
const NEXT_SEQ = "(SELECT COALESCE(MAX(wanted_seq), 0) + 1 FROM user_computers)";

/**
 * O estado do computador de cada pessoa (ADR 0064, migracao 0004). Toda mudanca de estado e uma transacao, e a conta de quantos
 * estao ligados e a admissao de quem espera sao uma so.
 */
export class UserComputerRepository {
  constructor(private readonly db: AuthDatabase) {}

  /** O computador de uma pessoa que existe; nada para quem nao existe ou foi apagado. */
  async find(userId: string): Promise<ComputerRecord | undefined> {
    const result = await this.db.query<{ state: ComputerState; reason: ComputerReason | null; address: string | null; awake: number }>(
      `SELECT c.state, c.reason, c.address, (SELECT COUNT(*) FROM user_computers WHERE ${AWAKE}) AS awake FROM user_computers c JOIN users u ON u.id = c.user_id WHERE c.user_id = $1 AND c.deletion_requested_at IS NULL`,
      [userId],
    );
    const row = result.rows[0];
    if (!row) return undefined;
    return { state: row.state, awake: Number(row.awake), ...(row.reason ? { reason: row.reason } : {}), ...(row.address ? { address: row.address } : {}) };
  }

  /** Alguem quer o computador ligado: entra na fila (quem ja esta nela fica onde esta). Suspensa ou desativada nao entra. */
  async requestWake(userId: string, now: Date): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.query("INSERT OR IGNORE INTO user_computers (user_id, updated_at) SELECT id, $2 FROM users WHERE id = $1", [userId, now]);
      await tx.query(
        `UPDATE user_computers SET state = CASE state WHEN 'paused' THEN 'waiting' ELSE state END, wanted_seq = COALESCE(wanted_seq, ${NEXT_SEQ}), updated_at = $2
          WHERE user_id = $1 AND state IN ('paused', 'waiting', 'pausing') AND deletion_requested_at IS NULL
            AND EXISTS (SELECT 1 FROM users WHERE id = $1 AND status NOT IN ${BLOCKED})`,
        [userId, now],
      );
    });
  }

  /** Tentar de novo: o acordar que falhou nao espera o intervalo nem guarda o motivo. */
  async retryNow(userId: string, now: Date): Promise<void> {
    await this.db.query(
      "UPDATE user_computers SET reason = NULL, retry_at = NULL, updated_at = $2 WHERE user_id = $1 AND reason = 'start_failed' AND state IN ('waiting', 'pausing')",
      [userId, now],
    );
  }

  /** Alguem quer o computador desligado: sai da fila e, se ocupa vaga, desliga. */
  async requestPause(userId: string, now: Date): Promise<void> {
    await this.db.query(
      `UPDATE user_computers SET state = CASE state WHEN 'waiting' THEN 'paused' WHEN 'waking' THEN 'pausing' WHEN 'running' THEN 'pausing' ELSE state END,
          wanted_seq = NULL, reason = NULL, retry_at = NULL, failed_at = NULL, updated_at = $2
        WHERE user_id = $1 AND deletion_requested_at IS NULL`,
      [userId, now],
    );
  }

  /** Numa transacao so: conta quem ocupa vaga e passa a ligar quem chegou primeiro, ate o maximo. */
  async admit(now: Date, maxAwake: number): Promise<void> {
    await this.db.transaction(async (tx) => {
      const awake = await tx.query<{ total: number }>(`SELECT COUNT(*) AS total FROM user_computers WHERE ${AWAKE}`);
      const free = maxAwake - Number(awake.rows[0]?.total ?? 0);
      if (free > 0) {
        await tx.query(
          `UPDATE user_computers SET state = 'waking', reason = NULL, retry_at = NULL, updated_at = $1 WHERE user_id IN (
              SELECT c.user_id FROM user_computers c JOIN users u ON u.id = c.user_id
               WHERE c.state = 'waiting' AND c.deletion_requested_at IS NULL AND u.status NOT IN ${BLOCKED} AND (c.retry_at IS NULL OR c.retry_at <= $1)
               ORDER BY c.wanted_seq, c.user_id LIMIT $2)`,
          [now, free],
        );
      }
      // Quem continua na fila com a vez chegada esta esperando vaga; quem falhou e aguarda a nova tentativa guarda o motivo dele.
      await tx.query("UPDATE user_computers SET reason = 'limit' WHERE state = 'waiting' AND deletion_requested_at IS NULL AND (retry_at IS NULL OR retry_at <= $1)", [now]);
    });
  }

  async pendingWakes(limit: number): Promise<string[]> {
    return this.ids("SELECT user_id FROM user_computers WHERE state = 'waking' AND deletion_requested_at IS NULL ORDER BY wanted_seq, user_id LIMIT $1", [limit]);
  }

  async pendingPauses(retryBefore: Date, limit: number): Promise<string[]> {
    return this.ids(
      "SELECT user_id FROM user_computers WHERE state = 'pausing' AND deletion_requested_at IS NULL AND (failed_at IS NULL OR failed_at <= $1) ORDER BY updated_at, user_id LIMIT $2",
      [retryBefore, limit],
    );
  }

  async pendingDeletions(retryBefore: Date, limit: number): Promise<string[]> {
    return this.ids(
      "SELECT user_id FROM user_computers WHERE deletion_requested_at IS NOT NULL AND (failed_at IS NULL OR failed_at <= $1) ORDER BY deletion_requested_at, user_id LIMIT $2",
      [retryBefore, limit],
    );
  }

  /**
   * O que o "garantir que existe" contou: o endereco e se esta ligado. Um computador ligado que o auth via dormindo passa a contar
   * (ou desliga, se a pessoa esta suspensa); um que o auth via ligado e dorme libera a vaga.
   */
  async recordEnsured(userId: string, computer: { address: string; power: ComputerPower }, now: Date): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.query("INSERT OR IGNORE INTO user_computers (user_id, updated_at) SELECT id, $2 FROM users WHERE id = $1", [userId, now]);
      await tx.query("UPDATE user_computers SET address = $2, updated_at = $3 WHERE user_id = $1", [userId, computer.address, now]);
      if (computer.power === "off") {
        await tx.query("UPDATE user_computers SET state = 'paused' WHERE user_id = $1 AND state = 'running'", [userId]);
        return;
      }
      await tx.query(
        `UPDATE user_computers SET state = CASE WHEN EXISTS (SELECT 1 FROM users WHERE id = $1 AND status IN ${BLOCKED}) THEN 'pausing' ELSE 'running' END,
            used_at = updated_at, wanted_seq = NULL, reason = NULL, retry_at = NULL, failed_at = NULL
          WHERE user_id = $1 AND state IN ('paused', 'waiting') AND deletion_requested_at IS NULL`,
        [userId],
      );
    });
  }

  /** So vale para quem ainda esta ligando: uma pausa pedida no meio continua pedida. */
  async wakeSucceeded(userId: string, address: string, now: Date): Promise<void> {
    await this.db.query(
      "UPDATE user_computers SET state = 'running', address = $2, wanted_seq = NULL, reason = NULL, attempts = 0, last_error = NULL, used_at = $3, updated_at = $3 WHERE user_id = $1 AND state = 'waking'",
      [userId, address, now],
    );
  }

  /**
   * O computador pode ter ficado ligado, entao primeiro desliga; a vaga abre quando o controlador confirmar. Depois ele volta para o
   * fim da fila e so tenta de novo a partir de `retryAt`.
   */
  async wakeFailed(userId: string, retryAt: Date, error: string, now: Date): Promise<void> {
    await this.db.query(
      `UPDATE user_computers SET state = 'pausing', reason = 'start_failed', wanted_seq = ${NEXT_SEQ}, retry_at = $2, attempts = attempts + 1, last_error = $3, failed_at = NULL, updated_at = $4
        WHERE user_id = $1 AND state = 'waking'`,
      [userId, retryAt, error.slice(0, 300), now],
    );
  }

  async pauseSucceeded(userId: string, now: Date): Promise<void> {
    await this.db.query(
      "UPDATE user_computers SET state = CASE WHEN wanted_seq IS NULL THEN 'paused' ELSE 'waiting' END, failed_at = NULL, updated_at = $2 WHERE user_id = $1 AND state = 'pausing'",
      [userId, now],
    );
  }

  async deleteSucceeded(userId: string): Promise<void> {
    await this.db.query("DELETE FROM user_computers WHERE user_id = $1 AND deletion_requested_at IS NOT NULL", [userId]);
  }

  /** Uma pausa ou uma exclusao que falhou: repete depois da espera. */
  async operationFailed(userId: string, error: string, now: Date): Promise<void> {
    await this.db.query("UPDATE user_computers SET attempts = attempts + 1, failed_at = $2, last_error = $3, updated_at = $2 WHERE user_id = $1", [
      userId,
      now,
      error.slice(0, 300),
    ]);
  }

  private async ids(text: string, values: readonly unknown[]): Promise<string[]> {
    return (await this.db.query<{ user_id: string }>(text, values)).rows.map((row) => row.user_id);
  }
}
