import { SCREEN_TOKEN_PURPOSE, SCREEN_TOKEN_TTL_SECONDS } from "@repo/runtime/screen-token";
import { userBoxId } from "@repo/runtime/user-box";
import { lockActiveSigningKey } from "../../auth-core/security/postgres-signing-key.repository";
import type { SigningKeyService } from "../../auth-core/security/signing-key.service";
import type { Clock } from "../../common/clock";
import type { AuthDatabase } from "../../db/client";

/**
 * Assina a credencial da tela (ADR 0065 e ADR 0061): a pessoa, o computador dela e a finalidade "tela", por um minuto. Quem chama ja
 * conferiu a sessao, a conta e o papel; o pedido nao escolhe nem a pessoa nem o computador.
 */
export class IssueScreenCredentialUseCase {
  constructor(
    private readonly database: AuthDatabase,
    private readonly keys: Pick<SigningKeyService, "signScreenCredential" | "publicKeyFor">,
    private readonly clock: Clock,
  ) {}

  async execute(userId: string): Promise<string> {
    const now = this.clock.now();
    const iat = Math.floor(now.getTime() / 1000);
    // Como no token por execucao: a chave ativa lida e o `last_used_at` dela marcado na mesma transacao.
    const { key, token } = await this.database.transaction(async (tx) => {
      const key = await lockActiveSigningKey(tx, now);
      const token = this.keys.signScreenCredential(key, { sub: userId, cmp: userBoxId(userId), aud: SCREEN_TOKEN_PURPOSE, iat, exp: iat + SCREEN_TOKEN_TTL_SECONDS });
      return { key, token };
    });
    // A chave pode ter sido trocada por outro processo: o JWKS tem de publica-la antes de o box conferir.
    await this.keys.publicKeyFor(key.kid);
    return token;
  }
}
