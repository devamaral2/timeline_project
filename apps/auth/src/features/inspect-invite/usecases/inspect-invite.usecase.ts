import { hashSecretToken } from "../../../auth-core/security/secret-token";
import type { Clock } from "../../../common/clock";
import type { RequestContext } from "../../../common/request-context";
import type { InviteRepository } from "../../../auth-core/persistence/postgres-invite.repository";
import type { RateLimiter } from "../../login-with-password/services/rate-limit/rate-limiter";
import { refuseToken } from "../../login-with-password/services/rate-limit/refuse-token";
export function maskInviteEmail(email:string):string { const at=email.indexOf("@"); if(at<1 || at!==email.lastIndexOf("@") || at===email.length-1) return "***"; return `${[...email.slice(0,at)][0]}***${email.slice(at)}`; }
export class InspectInviteUseCase {
  constructor(private readonly invites: InviteRepository, private readonly clock: Clock, private readonly limiter: RateLimiter) {}

  async execute(token: string, context: RequestContext) {
    const now = this.clock.now();
    const inspection = await this.invites.inspectByTokenHash(hashSecretToken(token), now);
    if (!inspection) return refuseToken(this.limiter, { scope: "invite", context, now, reason: "invalid invite" });
    return { name: inspection.name, email: maskInviteEmail(inspection.email), expiresAt: inspection.expiresAt };
  }
}
