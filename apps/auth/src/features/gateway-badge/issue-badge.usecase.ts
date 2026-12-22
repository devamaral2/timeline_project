import { type BadgeAudience, BADGE_TTL_SECONDS } from "@repo/runtime/auth-badge";
import { lockActiveSigningKey } from "../../auth-core/security/postgres-signing-key.repository";
import type { SigningKeyService } from "../../auth-core/security/signing-key.service";
import type { Clock } from "../../common/clock";
import type { AuthDatabase } from "../../db/client";
import type { SigningKeyForSigning } from "../../domain/users/user";

/** O pedido que o cracha cobre: o servico que o recebe e o metodo e o caminho (com a query) como ele os recebe. */
export interface BadgeRequest {
  audience: BadgeAudience;
  method: string;
  path: string;
}

/** Quem pede, como o auth acabou de conferir. */
export interface BadgeIdentity {
  userId: string;
  credential: string;
  sessionId?: string;
  admin?: boolean;
  permission?: string;
  runId?: string;
}

/** O que o proxy precisa para carimbar um pedido: o cracha assinado, pronto para o cabecalho. */
export interface BadgeSigner {
  sign(request: BadgeRequest, identity: BadgeIdentity): Promise<string>;
}

/**
 * Quanto a chave ativa lida fica guardada. Um cracha e assinado em todo pedido repassado, entao a transacao de escrita das outras
 * assinaturas (`lockActiveSigningKey` marca o `last_used_at`) seria a fila de todo o trafego. A troca de chave deixa a antiga
 * publicada ate pelo menos 930 s depois dela (`signingKeyRetireDelaySeconds`), muito mais que esta idade somada a validade do cracha.
 */
const KEY_CACHE_MS = 60_000;

/** Assina o cracha (ADR 0070) com a chave ativa do auth, a mesma da sessao e do token por execucao. */
export class IssueBadgeUseCase implements BadgeSigner {
  private cached: { key: SigningKeyForSigning; until: number } | undefined;
  private refreshing: Promise<SigningKeyForSigning> | undefined;

  constructor(
    private readonly database: AuthDatabase,
    private readonly keys: Pick<SigningKeyService, "signBadge" | "publicKeyFor">,
    private readonly clock: Clock,
  ) {}

  async sign(request: BadgeRequest, identity: BadgeIdentity): Promise<string> {
    const now = this.clock.now();
    const key = await this.activeKey(now);
    const iat = Math.floor(now.getTime() / 1000);
    return this.keys.signBadge(key, {
      sub: identity.userId,
      crd: identity.credential,
      sid: identity.sessionId ?? null,
      adm: identity.admin === true,
      prm: identity.permission ?? null,
      run: identity.runId ?? null,
      mth: request.method,
      pth: request.path,
      aud: request.audience,
      iat,
      exp: iat + BADGE_TTL_SECONDS,
    });
  }

  private async activeKey(now: Date): Promise<SigningKeyForSigning> {
    if (this.cached && this.cached.until > now.getTime()) return this.cached.key;
    this.refreshing ??= this.refresh(now).finally(() => {
      this.refreshing = undefined;
    });
    return this.refreshing;
  }

  private async refresh(now: Date): Promise<SigningKeyForSigning> {
    // Como no token por execucao: a chave ativa lida e o `last_used_at` dela marcado na mesma transacao, so que a cada minuto.
    const key = await this.database.transaction((tx) => lockActiveSigningKey(tx, now));
    // A chave pode ter sido trocada por outro processo: o JWKS tem de publica-la antes de o servico conferir.
    await this.keys.publicKeyFor(key.kid);
    this.cached = { key, until: now.getTime() + KEY_CACHE_MS };
    return key;
  }
}
