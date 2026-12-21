import { BOX_REQUEST_AUDIENCE, BOX_REQUEST_TTL_SECONDS, type BoxOperation } from "@repo/runtime/auth-box-request";
import { lockActiveSigningKey } from "../../auth-core/security/postgres-signing-key.repository";
import type { SigningKeyService } from "../../auth-core/security/signing-key.service";
import type { Clock } from "../../common/clock";
import type { AuthDatabase } from "../../db/client";

/**
 * Assina um pedido de computador ao controlador (ADR 0061): a pessoa e o estado pedido, por pouco tempo. Nao confere se a pessoa
 * esta ativa: desligar e apagar valem justamente para quem foi suspenso ou apagado, e quem decide o que pedir e o proprio auth.
 */
export class SignBoxRequestUseCase {
  constructor(
    private readonly database: AuthDatabase,
    private readonly keys: Pick<SigningKeyService, "signBoxRequest" | "publicKeyFor">,
    private readonly clock: Clock,
  ) {}

  async execute(userId: string, operation: BoxOperation): Promise<string> {
    const now = this.clock.now();
    const iat = Math.floor(now.getTime() / 1000);
    // Como no token por execucao: a chave ativa lida e o `last_used_at` dela marcado na mesma transacao.
    const { key, token } = await this.database.transaction(async (tx) => {
      const key = await lockActiveSigningKey(tx, now);
      const token = this.keys.signBoxRequest(key, { sub: userId, op: operation, aud: BOX_REQUEST_AUDIENCE, iat, exp: iat + BOX_REQUEST_TTL_SECONDS });
      return { key, token };
    });
    // A chave pode ter sido trocada por outro processo: o JWKS tem de publica-la antes de o controlador conferir.
    await this.keys.publicKeyFor(key.kid);
    return token;
  }
}
