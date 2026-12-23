import type { AuthRunClaims } from "@repo/runtime/auth-run-token";
import type { Clock } from "../../common/clock";
import type { AuthDatabase, AuthTransaction } from "../../db/client";

export interface RevokeRunInput {
  userId: string;
  runId: string;
  /** A execucao voltou a fila e sera retomada: so caem os tokens emitidos ate agora. Falso: ela acabou, e nenhum token dela entra. */
  resumable: boolean;
}

/**
 * O token por execucao so vale com a execucao viva (ADR 0087). O auth nao le o `agents.db`: quem sabe que ela parou (o worker, pela
 * porta interna, e a resposta da API a um cancelamento) conta a ele, e a recusa fica no banco do auth. Sem o aviso, o token vence
 * sozinho em `runTokenTtlSeconds`.
 */
export class RunRevocations {
  constructor(
    private readonly database: AuthDatabase,
    private readonly clock: Clock,
    private readonly ttlSeconds: number,
    private readonly retentionSeconds: number,
  ) {}

  /** Idempotente. A que acabou nao volta a ser retomavel, e o corte so avanca. */
  async revoke({ userId, runId, resumable }: RevokeRunInput): Promise<void> {
    const now = this.clock.now();
    // Todo token emitido ate agora vence ate aqui, fora o da retomada, que nasce um passo adiante: por isso o corte que ja existe
    // avanca pelo menos um passo.
    const revokedExp = resumable ? Math.floor(now.getTime() / 1000) + this.ttlSeconds : null;
    await this.database.transaction(async (tx) => {
      await tx.query("DELETE FROM revoked_runs WHERE expires_at <= $1", [now]);
      await tx.query(
        `INSERT INTO revoked_runs (user_id, run_id, revoked_exp, expires_at) VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, run_id) DO UPDATE SET
           revoked_exp = CASE WHEN revoked_runs.revoked_exp IS NULL OR excluded.revoked_exp IS NULL THEN NULL
                              ELSE max(revoked_runs.revoked_exp + 1, excluded.revoked_exp) END,
           expires_at = excluded.expires_at`,
        [userId, runId, revokedExp, new Date(now.getTime() + this.retentionSeconds * 1000)],
      );
    });
  }

  /** Se este token, ja conferido, e de uma execucao que nao o sustenta mais. */
  async revokes(claims: Pick<AuthRunClaims, "userId" | "runId" | "exp">): Promise<boolean> {
    const row = await this.find(this.database, claims.userId, claims.runId);
    return row !== undefined && (row.revoked_exp === null || claims.exp <= row.revoked_exp);
  }

  /**
   * O `iat` do token que esta sendo emitido. Os tempos do JWT sao segundos inteiros: a retomada que pede no mesmo segundo do
   * aviso receberia um token ja recusado, entao ele nasce um passo depois do corte (dentro da folga de relogio de quem confere).
   */
  async issuedAt(tx: AuthTransaction, userId: string, runId: string, now: number): Promise<number> {
    const cut = (await this.find(tx, userId, runId))?.revoked_exp;
    return cut === null || cut === undefined ? now : Math.max(now, cut - this.ttlSeconds + 1);
  }

  private async find(database: Pick<AuthDatabase, "query">, userId: string, runId: string): Promise<{ revoked_exp: number | null } | undefined> {
    const found = await database.query<{ revoked_exp: number | null }>(
      "SELECT revoked_exp FROM revoked_runs WHERE user_id = $1 AND run_id = $2 AND expires_at > $3",
      [userId, runId, this.clock.now()],
    );
    return found.rows[0];
  }
}
