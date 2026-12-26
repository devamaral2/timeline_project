import type { AuthDatabase } from "../../db/client";

/**
 * A fila do "garantir que existe" (ADR 0057, migracao 0003): o gatilho `users_request_box` grava um pedido na mesma transacao em
 * que o usuario nasce, e uma mudanca de status o reabre; aqui o ciclo de vida le os pendentes e marca o que entregou.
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

  /**
   * Na subida do auth: reabre todo pedido e cria o que faltar, para o controlador reaplicar o computador de cada usuario (a imagem
   * nova chega, e o apagado a mao volta). Reaplicar nao muda se o computador esta ligado ou dormindo.
   */
  async requeueAll(): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.query("INSERT OR IGNORE INTO user_box_requests (user_id, requested_at) SELECT id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM users");
      await tx.query("INSERT OR IGNORE INTO user_computers (user_id, updated_at) SELECT id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM users");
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
