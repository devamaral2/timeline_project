import type { AuthDatabase } from "../../db/client";

/**
 * Os pedidos de box de cada usuario (ADR 0056, migracao 0003): o gatilho `users_request_box` grava um pedido na mesma transacao em
 * que o usuario nasce; aqui o despachante le os pendentes e marca o que entregou ao apps/box-controller.
 */
export class UserBoxRequestRepository {
  constructor(private readonly db: AuthDatabase) {}

  /**
   * Os usuarios com o box ainda nao entregue, os mais antigos primeiro. Um pedido que falhou espera `retryAfterMs` desde a ultima
   * tentativa antes de voltar.
   */
  async pending(now: Date, retryAfterMs: number, limit: number): Promise<string[]> {
    const retryBefore = new Date(now.getTime() - retryAfterMs);
    const result = await this.db.query<{ user_id: string }>(
      "SELECT user_id FROM user_box_requests WHERE delivered_at IS NULL AND (last_attempt_at IS NULL OR last_attempt_at <= $1) ORDER BY requested_at, user_id LIMIT $2",
      [retryBefore, limit],
    );
    return result.rows.map((row) => row.user_id);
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
