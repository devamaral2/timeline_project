import { AuthenticationFailedError, RateLimitedError } from "../../../common/errors";
import type { Clock } from "../../../common/clock";
import type { SecretGenerator } from "../../../common/secret-generator";
import type { RequestContext } from "../../../common/request-context";
import { SECURITY_POLICY } from "../../../config/security-policy";
import { rateLimitAddress } from "../../../common/client-address";
import { hashSecretToken } from "../../../auth-core/security/secret-token";
import type { SignAccessToken } from "../../../auth-core/security/jwt";
import type { AuthenticationRepository } from "../postgres-login.repository";
import type { RateLimiter } from "../services/rate-limit/rate-limiter";
import { normalizeEmail, type User } from "../../../domain/users/user";
import type { UserReader } from "../../../auth-core/persistence/postgres-user.repository";
import { LoginCredentialChecker } from "../services/login-credential-checker";

export interface SessionTokensOutput {
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresInSeconds: number;
  refreshTokenExpiresAt: string;
}

export interface LoginWithPasswordInput {
  email: string;
  password: string;
  context: RequestContext;
}

export class LoginWithPasswordUseCase {
  constructor(
    private readonly users: UserReader,
    private readonly credentials: LoginCredentialChecker,
    private readonly limiter: RateLimiter,
    private readonly repo: AuthenticationRepository,
    private readonly clock: Clock,
    private readonly secrets: SecretGenerator,
    private readonly limits: {
      passwordEmail: { attempts: number; windowSeconds: number };
      passwordIp: { attempts: number; windowSeconds: number };
    },
    private readonly sign: SignAccessToken,
  ) {}

  async execute(input: LoginWithPasswordInput): Promise<SessionTokensOutput> {
    const now = this.clock.now();
    const email = normalizeEmail(input.email);
    const password = input.password.normalize("NFC");
    const address = rateLimitAddress(input.context.ipAddress);
    // O par e-mail e endereco conta os erros: quem entra certo e esquecido logo abaixo.
    const pair = { scope: "password_email_address", subject: `${email}\0${address}` } as const;
    const byPair = await this.limiter.hit({
      ...pair,
      limit: this.limits.passwordEmail.attempts,
      windowSeconds: this.limits.passwordEmail.windowSeconds,
      now,
    });
    // Barrado pelo par nao conta no endereco: quem insiste sozinho nao esgota o limite que outras pessoas dividem com ele.
    if (!byPair.allowed) throw new RateLimitedError(byPair.retryAfterSeconds, "password login");
    const byIp = await this.limiter.hit({
      scope: "password_ip",
      subject: address,
      limit: this.limits.passwordIp.attempts,
      windowSeconds: this.limits.passwordIp.windowSeconds,
      now,
    });
    if (!byIp.allowed) throw new RateLimitedError(byIp.retryAfterSeconds, "password login");
    // So chega ao balde do e-mail o que passou pelos de cima: um endereco sozinho nao o enche. Cheio, ele barra quem ja
    // tentou deste endereco, e nao quem ainda nao errou.
    const { attempts: limit, windowSeconds } = SECURITY_POLICY.passwordEmailAnyAddressLimit;
    const byEmail = await this.limiter.hit({ scope: "password_email", subject: email, limit, windowSeconds, now });
    if (!byEmail.allowed && byPair.hits > 1) {
      throw new RateLimitedError(byEmail.retryAfterSeconds, "password login from many addresses");
    }

    const user = await this.users.findByEmail(email);
    const valid = await this.credentials.check(user, password);
    if (!user || !valid) throw new AuthenticationFailedError(user ? `login ${user.status}` : "unknown email");
    await this.limiter.clear(pair);
    return this.completeLogin(user, input.context, now);
  }

  private async completeLogin(user: User, context: RequestContext, now: Date): Promise<SessionTokensOutput> {
    const refreshToken = this.secrets.randomBytes(32).toString("base64url");
    const refreshTokenExpiresAt = new Date(now.getTime() + SECURITY_POLICY.refreshTokenTtlSeconds * 1000);
    const audit = (action: import("../../../audit/audit-event").AuditAction): import("../../../audit/audit-event").AuditEventInput => ({
      correlationId: context.correlationId,
      actorUserId: user.id,
      action,
      targetType: "user",
      targetId: user.id,
      result: "succeeded",
      reason: null,
      metadata: {},
      context,
      occurredAt: now,
    });
    const committed = await this.repo.completeLogin({
      userId: user.id,
      newSession: {
        id: this.secrets.randomId(),
        amr: ["pwd"],
        authTime: now,
        issuedAt: now,
        context,
        refreshToken: {
          id: this.secrets.randomId(),
          hash: hashSecretToken(refreshToken),
          expiresAt: refreshTokenExpiresAt,
        },
      },
      now,
      auditEvents: [audit("login.succeeded"), audit("session.issued")],
    }, this.sign);
    if (committed === "invalid") throw new AuthenticationFailedError("login invalid");
    return {
      accessToken: committed.accessToken,
      refreshToken,
      accessTokenExpiresInSeconds: SECURITY_POLICY.accessTokenTtlSeconds,
      refreshTokenExpiresAt: committed.refreshTokenExpiresAt.toISOString(),
    };
  }
}
