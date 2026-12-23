import type { ShareLinkRepository } from "../../../auth-core/persistence/share-link.repository";
import type { AuthorizationService } from "../../../auth-core/security/authorization.service";
import { generateSecretToken, hashSecretToken } from "../../../auth-core/security/secret-token";
import type { Clock } from "../../../common/clock";
import type { RequestContext } from "../../../common/request-context";
import type { SecretGenerator } from "../../../common/secret-generator";
import type { AuthenticatedActor } from "../../../domain/users/user";
import type { RateLimiter } from "../../login-with-password/services/rate-limit/rate-limiter";
import { refuseToken } from "../../login-with-password/services/rate-limit/refuse-token";

export interface ShareLinkStatus { link: { createdAt: string } | null }
export interface CreatedShareLink { token: string; createdAt: string }
export interface ShareLinkOwner { userId: string; name: string }

/**
 * O dono cuida do proprio link. O JWT sozinho nao basta: `currentUser` confere que a sessao e a conta seguem ativas.
 */
export class ManageShareLinkUseCase {
  constructor(
    private readonly authorization: Pick<AuthorizationService, "currentUser">,
    private readonly links: Pick<ShareLinkRepository, "create" | "revoke" | "activeOf">,
    private readonly clock: Clock,
    private readonly secrets: Pick<SecretGenerator, "randomId">,
  ) {}

  async status(actor: AuthenticatedActor): Promise<ShareLinkStatus> {
    const { userId } = await this.authorization.currentUser(actor);
    const active = await this.links.activeOf(userId);
    return { link: active ? { createdAt: active.createdAt.toISOString() } : null };
  }

  /** O segredo em claro so existe neste retorno. */
  async create(actor: AuthenticatedActor, context: RequestContext): Promise<CreatedShareLink> {
    const { userId } = await this.authorization.currentUser(actor);
    const token = generateSecretToken();
    const now = this.clock.now();
    await this.links.create({ id: this.secrets.randomId(), userId, tokenHash: hashSecretToken(token), now, context });
    return { token, createdAt: now.toISOString() };
  }

  async revoke(actor: AuthenticatedActor, context: RequestContext): Promise<void> {
    const { userId } = await this.authorization.currentUser(actor);
    await this.links.revoke({ userId, now: this.clock.now(), context });
  }
}

/** De quem e o link que o visitante apresentou, na tela do link e em cada leitura dele pelo gateway. */
export class ResolveShareLinkUseCase {
  constructor(
    private readonly links: Pick<ShareLinkRepository, "ownerOf">,
    private readonly limiter: RateLimiter,
    private readonly clock: Clock,
  ) {}

  async execute(token: string, context: RequestContext): Promise<ShareLinkOwner> {
    const owner = await this.links.ownerOf(hashSecretToken(token));
    if (!owner) return refuseToken(this.limiter, { scope: "share_link", context, now: this.clock.now(), reason: "share link not valid" });
    return owner;
  }
}
