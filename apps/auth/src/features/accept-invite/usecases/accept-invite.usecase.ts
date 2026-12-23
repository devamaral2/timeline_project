import type { AuditEventInput } from "../../../audit/audit-event";
import { RateLimitedError } from "../../../common/errors";
import type { Clock } from "../../../common/clock";
import type { RequestContext } from "../../../common/request-context";
import { SECURITY_POLICY } from "../../../config/security-policy";
import { hashSecretToken } from "../../../auth-core/security/secret-token";
import type { PreparePassword } from "../../../auth-core/password/prepare-password";
import type { InviteRepository } from "../../../auth-core/persistence/postgres-invite.repository";
import type { RateLimiter } from "../../login-with-password/services/rate-limit/rate-limiter";
import { refuseToken } from "../../login-with-password/services/rate-limit/refuse-token";

function acceptedAudit(inviteId: string, context: RequestContext, occurredAt: Date): AuditEventInput {
  return {
    correlationId: context.correlationId,
    actorUserId: null,
    action: "invite.accepted",
    targetType: "invite",
    targetId: inviteId,
    result: "succeeded",
    reason: null,
    metadata: {},
    context,
    occurredAt,
  };
}

/** Ativa o convite usando apenas a senha; o telefone continua ausente. */
export class AcceptInviteUseCase {
  constructor(
    private readonly invites: InviteRepository,
    private readonly preparePassword: PreparePassword,
    private readonly clock: Clock,
    private readonly limiter: RateLimiter,
  ) {}

  async execute(input: { inviteToken: string; password: string; context: RequestContext }): Promise<{ accepted: true }> {
    const now = this.clock.now();
    const invite = await this.invites.inspectByTokenHash(hashSecretToken(input.inviteToken), now);
    const refuse = (reason: string) => refuseToken(this.limiter, { scope: "invite", context: input.context, now, reason });
    if (!invite) return refuse("invalid invite");

    // Quem tem o convite tambem tem um limite, por convite: cada tentativa confere a senha na lista de vazadas e a deriva.
    const { attempts: limit, windowSeconds } = SECURITY_POLICY.inviteAcceptLimit;
    const hit = await this.limiter.hit({ scope: "invite", subject: `accept:${invite.inviteId}`, limit, windowSeconds, now });
    if (!hit.allowed) throw new RateLimitedError(hit.retryAfterSeconds, "invite acceptance");

    const prepared = await this.preparePassword.execute({ password: input.password, normalizedEmail: invite.email, name: invite.name });
    const result = await this.invites.acceptInvite({
      inviteId: invite.inviteId,
      userId: invite.userId,
      passwordHash: prepared.passwordHash,
      now,
      auditEvents: [acceptedAudit(invite.inviteId, input.context, now)],
    });
    if (result !== "accepted") return refuse("invite consumed during acceptance");
    return { accepted: true };
  }
}
