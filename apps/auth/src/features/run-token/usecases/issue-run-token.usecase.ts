import type { RunTokenDestination } from "@repo/runtime/auth-run-token";
import type { RunTokenRole } from "@repo/runtime/auth-run-token";
import { lockActiveSigningKey } from "../../../auth-core/security/postgres-signing-key.repository";
import type { SigningKeyService } from "../../../auth-core/security/signing-key.service";
import type { Clock } from "../../../common/clock";
import type { AuthDatabase } from "../../../db/client";
import { canSignIn, type UserStatus } from "../../../domain/users/user";
import type { RunRevocations } from "../run-revocations";

export interface IssueRunTokenInput {
  userId: string;
  runId: string;
  projectId: string | null;
  role: RunTokenRole;
  destination: RunTokenDestination;
}

export interface IssuedRunToken {
  token: string;
  /** Segundos de validade a partir da emissao: quem renova nao depende de o relogio dele bater com o do auth. */
  expiresIn: number;
}

/** A pessoa nao esta ativa (ou nao existe): nao adianta tentar de novo. */
export class RunTokenRefusedError extends Error {}

/**
 * Emite o token por execucao (ADR 0061), so para pessoa ativa. Renovar e pedir de novo, com a mesma conferencia. O da execucao
 * que acabou ainda sai (o gateway e que o recusa, ADR 0087).
 */
export class IssueRunTokenUseCase {
  constructor(
    private readonly database: AuthDatabase,
    private readonly keys: Pick<SigningKeyService, "signRunToken" | "publicKeyFor">,
    private readonly clock: Clock,
    private readonly ttlSeconds: number,
    private readonly revocations: Pick<RunRevocations, "issuedAt">,
  ) {}

  async execute(input: IssueRunTokenInput): Promise<IssuedRunToken> {
    const now = this.clock.now();
    // Uma transacao so: a pessoa e a chave ativa lidas juntas, e o `last_used_at` da chave marcado, como no login. E dele que a
    // rotacao conta o prazo em que a chave aposentada continua publicada.
    const { key, token } = await this.database.transaction(async (tx) => {
      const found = await tx.query<{ status: UserStatus }>("SELECT status FROM users WHERE id = $1", [input.userId]);
      const user = found.rows[0];
      if (!user || !canSignIn(user)) throw new RunTokenRefusedError("user not active");
      const key = await lockActiveSigningKey(tx, now);
      const iat = await this.revocations.issuedAt(tx, input.userId, input.runId, Math.floor(now.getTime() / 1000));
      const token = this.keys.signRunToken(key, {
        sub: input.userId,
        run: input.runId,
        role: input.role,
        prj: input.projectId,
        aud: input.destination,
        iat,
        exp: iat + this.ttlSeconds,
      });
      return { key, token };
    });
    // A chave pode ter sido trocada por outro processo (`rotate-signing-key`): o JWKS tem de publica-la antes de alguem conferir.
    await this.keys.publicKeyFor(key.kid);
    return { token, expiresIn: this.ttlSeconds };
  }
}
