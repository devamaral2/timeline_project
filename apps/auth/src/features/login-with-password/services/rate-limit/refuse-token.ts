import { rateLimitAddress } from "../../../../common/client-address";
import { AuthenticationFailedError, RateLimitedError } from "../../../../common/errors";
import type { RequestContext } from "../../../../common/request-context";
import { SECURITY_POLICY } from "../../../../config/security-policy";
import type { RateLimiter, RateLimitScope } from "./rate-limiter";

/**
 * Um token recusado (chave de acesso, refresh, convite ou link da agenda): conta no endereco de quem o apresentou e responde
 * 401, ou 429 com a espera depois do limite. So a falha passa por aqui, entao um token que vale nunca e barrado.
 */
export async function refuseToken(
  limiter: RateLimiter,
  refusal: { scope: RateLimitScope; context: RequestContext; now: Date; reason: string },
  { attempts: limit, windowSeconds }: { attempts: number; windowSeconds: number } = SECURITY_POLICY.refusedTokenLimit,
): Promise<never> {
  const { scope, context, now, reason } = refusal;
  const hit = await limiter.hit({ scope, subject: rateLimitAddress(context.ipAddress), limit, windowSeconds, now });
  if (!hit.allowed) throw new RateLimitedError(hit.retryAfterSeconds, `${scope} attempts`);
  throw new AuthenticationFailedError(reason);
}
