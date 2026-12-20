import type { AuthDatabase } from "../../db/client";
import type { UserStatus } from "../../domain/users/user";

/** O que o box deve estar: no ar para quem esta ativo ou convidado, pausado para quem foi suspenso ou desativado. */
export type BoxState = "running" | "paused";

export function boxStateOf(status: UserStatus): BoxState {
  return status === "suspended" || status === "disabled" ? "paused" : "running";
}

export interface PendingBoxRequest {
  userId: string;
  state: BoxState;
}

/**
 * Os pedidos de box de cada usuario (ADR 0057, migracao 0003): o gatilho `users_request_box` grava um pedido na mesma transacao em
 * que o usuario nasce; aqui o despachante le os pendentes e marca o que entregou ao apps/box-controller.
 */
export class UserBoxRequestRepository {
  constructor(private readonly db: AuthDatabase) {}

  /**
   * Os usuarios com o box ainda nao entregue, os mais antigos primeiro. Um pedido que falhou espera `retryAfterMs` desde a ultima
   * tentativa antes de voltar.
   */
  async pending(now: Date, retryAfterMs: number, limit: number): Promise<PendingBoxRequest[]> {
    const retryBefore = new Date(now.getTime() - retryAfterMs);
    const result = await this.db.query<{ user_id: string; status: UserStatus }>(
      "SELECT r.user_id, u.status FROM user_box_requests r JOIN users u ON u.id = r.user_id WHERE r.delivered_at IS NULL AND (r.last_attempt_at IS NULL OR r.last_attempt_at <= $1) ORDER BY r.requested_at, r.user_id LIMIT $2",
      [retryBefore, limit],
    );
    return result.rows.map((row) => ({ userId: row.user_id, state: boxStateOf(row.status) }));
  }

  /**
   * Na subida do auth: reabre todo pedido e cria o que faltar, para cada usuario ter o box no estado que o status pede (o usuario
   * sem box ganha um; o box apagado a mao volta). O controlador aplica de novo o que ja estava, sem mudar nada.
   */
  async requeueAll(): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.query("INSERT OR IGNORE INTO user_box_requests (user_id, requested_at) SELECT id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM users");
      await tx.query("UPDATE user_box_requests SET delivered_at = NULL, last_attempt_at = NULL");
    });
  }

  async markDelivered(userId: string, now: Date): Promise<void> {
    await this.db.query(
      "UPDATE user_box_requests SET delivered_at = $2, attempts = attempts + 1, last_attempt_at = $2, last_error = NULL WHERE user_id = $1",
      [userId, now],
    );
  }

  /** Guarda so um resumo do erro (sem corpo de resposta), para o log de quem opera e para a proxima tentativa. */
  async markFailed(userId: string, now: Date, error: string): Promise<void> {
    await this.db.query("UPDATE user_box_requests SET attempts = attempts + 1, last_attempt_at = $2, last_error = $3 WHERE user_id = $1", [
      userId,
      now,
      error.slice(0, 300),
    ]);
  }
}
