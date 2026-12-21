import { ACCESS_KEY_PREFIX, type AccessKeySummary, type CreatedAccessKey } from "@repo/contracts/access-key";
import type { AccessKeyRecord, AccessKeyRepository } from "../../../auth-core/persistence/access-key.repository";
import type { AuthorizationService } from "../../../auth-core/security/authorization.service";
import { hashSecretToken } from "../../../auth-core/security/secret-token";
import type { Clock } from "../../../common/clock";
import { AuthenticationFailedError, NotFoundError, RateLimitedError, SemanticInputError } from "../../../common/errors";
import type { RequestContext } from "../../../common/request-context";
import type { SecretGenerator } from "../../../common/secret-generator";
import { SECURITY_POLICY } from "../../../config/security-policy";
import type { AccessKeyIdentity } from "../../../domain/access-keys/access-key";
import type { AuthenticatedActor } from "../../../domain/users/user";
import type { RateLimiter } from "../../login-with-password/services/rate-limit/rate-limiter";

const summary = (record: AccessKeyRecord): AccessKeySummary => ({
  id: record.id,
  name: record.name,
  lastFour: record.lastFour,
  createdAt: record.createdAt.toISOString(),
  expiresAt: record.expiresAt?.toISOString() ?? null,
  lastUsedAt: record.lastUsedAt?.toISOString() ?? null,
});

/**
 * A pessoa cuida das proprias chaves, sempre com sessao: o JWT sozinho nao basta, `currentUser` confere que a sessao e a
 * conta seguem ativas.
 */
export class ManageAccessKeysUseCase {
  constructor(
    private readonly authorization: Pick<AuthorizationService, "currentUser">,
    private readonly keys: Pick<AccessKeyRepository, "create" | "listOf" | "revoke">,
    private readonly limiter: RateLimiter,
    private readonly clock: Clock,
    private readonly secrets: SecretGenerator,
  ) {}

  async list(actor: AuthenticatedActor): Promise<{ keys: AccessKeySummary[] }> {
    const { userId } = await this.authorization.currentUser(actor);
    return { keys: (await this.keys.listOf(userId)).map(summary) };
  }

  /** A chave em claro so existe neste retorno. */
  async create(actor: AuthenticatedActor, input: { name: string; expiresAt?: Date }, context: RequestContext): Promise<CreatedAccessKey> {
    const { userId } = await this.authorization.currentUser(actor);
    const now = this.clock.now();
    if (input.expiresAt && input.expiresAt <= now) throw new SemanticInputError("expiry_in_past");
    const { attempts: limit, windowSeconds } = SECURITY_POLICY.accessKeyCreationLimit;
    const hit = await this.limiter.hit({ scope: "access_key_create", subject: userId, limit, windowSeconds, now });
    if (!hit.allowed) throw new RateLimitedError(hit.retryAfterSeconds, "access key creation");

    const key = `${ACCESS_KEY_PREFIX}${this.secrets.randomBytes(32).toString("base64url")}`;
    const record: AccessKeyRecord = {
      id: this.secrets.randomId(), name: input.name, lastFour: key.slice(-4), createdAt: now,
      expiresAt: input.expiresAt ?? null, lastUsedAt: null,
    };
    await this.keys.create({
      id: record.id, userId, name: record.name, keyHash: hashSecretToken(key), lastFour: record.lastFour,
      expiresAt: record.expiresAt, now, context,
    });
    return { ...summary(record), key };
  }

  /** A chave de outra pessoa responde como um id que nao existe. Revogar de novo a propria nao e erro. */
  async revoke(actor: AuthenticatedActor, keyId: string, context: RequestContext): Promise<void> {
    const { userId } = await this.authorization.currentUser(actor);
    const result = await this.keys.revoke({ id: keyId, userId, now: this.clock.now(), context });
    if (result === "not_found") throw new NotFoundError("access key not found");
  }
}

/** Resolve a chave apresentada para a identidade dela, contando as tentativas que falham. */
export class AuthenticateAccessKeyUseCase {
  constructor(
    private readonly keys: Pick<AccessKeyRepository, "authenticate">,
    private readonly limiter: RateLimiter,
    private readonly clock: Clock,
  ) {}

  async execute(key: string, context: RequestContext): Promise<AccessKeyIdentity> {
    const now = this.clock.now();
    const identity = await this.keys.authenticate({ keyHash: hashSecretToken(key), now });
    if (identity) return identity;
    const { attempts: limit, windowSeconds } = SECURITY_POLICY.accessKeyFailedAttemptLimit;
    const hit = await this.limiter.hit({ scope: "access_key_attempt", subject: context.ipAddress ?? "unknown", limit, windowSeconds, now });
    if (!hit.allowed) throw new RateLimitedError(hit.retryAfterSeconds, "access key attempts");
    throw new AuthenticationFailedError("unknown, revoked, expired or inactive access key");
  }
}
