import { ACCESS_KEY_PREFIX } from "@repo/contracts/access-key";
import type { AccessKeyRepository } from "../../../auth-core/persistence/access-key.repository";
import type { UserReader } from "../../../auth-core/persistence/postgres-user.repository";
import { hashSecretToken } from "../../../auth-core/security/secret-token";
import type { Clock } from "../../../common/clock";
import type { RequestContext } from "../../../common/request-context";
import type { SecretGenerator } from "../../../common/secret-generator";
import { looksLikeAccessKey } from "../../../domain/access-keys/access-key";
import { canSignIn, normalizeEmail } from "../../../domain/users/user";

/** O nome da chave que o provisionamento de uma worktree cria para o dono da maquina. */
const OWNER_KEY_NAME = "dono da maquina";

export type EnsureOwnerAccessKeyResult =
  | { status: "reused"; userId: string }
  | { status: "issued"; userId: string; key: string };

/**
 * A chave de acesso do dono de uma maquina de desenvolvimento (ADR 0037): reaproveita a que a maquina ja guarda enquanto ela vale
 * para esta pessoa, e senao cria uma. E o que o `pnpm worktree:provision` roda para o admin de cada worktree, sem sessao nem tela:
 * so a CLI do banco chega aqui. A chave em claro so existe no retorno de uma chave nova.
 */
export class EnsureOwnerAccessKeyUseCase {
  constructor(
    private readonly users: Pick<UserReader, "findByEmail">,
    private readonly keys: Pick<AccessKeyRepository, "create" | "authenticate">,
    private readonly clock: Clock,
    private readonly secrets: SecretGenerator,
  ) {}

  async execute(input: { email: string; current?: string; context: RequestContext }): Promise<EnsureOwnerAccessKeyResult> {
    const user = await this.users.findByEmail(normalizeEmail(input.email));
    if (!user || !canSignIn(user)) throw new Error("active user not found");

    const now = this.clock.now();
    if (input.current && looksLikeAccessKey(input.current)) {
      const identity = await this.keys.authenticate({ keyHash: hashSecretToken(input.current), now });
      if (identity?.userId === user.id) return { status: "reused", userId: user.id };
    }

    const key = `${ACCESS_KEY_PREFIX}${this.secrets.randomBytes(32).toString("base64url")}`;
    await this.keys.create({
      id: this.secrets.randomId(), userId: user.id, name: OWNER_KEY_NAME, keyHash: hashSecretToken(key), lastFour: key.slice(-4),
      expiresAt: null, now, context: input.context,
    });
    return { status: "issued", userId: user.id, key };
  }
}
