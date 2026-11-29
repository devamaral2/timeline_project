import type { ShareLinkRepository } from "../../../auth-core/persistence/share-link.repository";
import type { AuthorizationService } from "../../../auth-core/security/authorization.service";
import { generateSecretToken, hashSecretToken } from "../../../auth-core/security/secret-token";
import type { Clock } from "../../../common/clock";
import { AuthenticationFailedError } from "../../../common/errors";
import type { RequestContext } from "../../../common/request-context";
import type { SecretGenerator } from "../../../common/secret-generator";
import type { AuthenticatedActor } from "../../../domain/users/user";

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

/** De quem e o link que o visitante apresentou. */
export class ResolveShareLinkUseCase {
  constructor(private readonly links: Pick<ShareLinkRepository, "ownerOf">) {}

  async execute(token: string): Promise<ShareLinkOwner> {
    const owner = await this.links.ownerOf(hashSecretToken(token));
    if (!owner) throw new AuthenticationFailedError("share link not valid");
    return owner;
  }
}
