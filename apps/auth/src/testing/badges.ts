import type { KeyObject } from "node:crypto";
import { AUTH_BADGE_TYPE, type AuthBadgeClaims, type AuthPublicKeys, BADGE_HEADER, BADGE_TTL_SECONDS, type BadgeAudience, verifyAuthBadge } from "@repo/runtime/auth-badge";
import { signCompactJwt } from "../auth-core/security/jwt";
import type { BadgeSigner } from "../features/gateway-badge/issue-badge.usecase";

/** O que um servico de mentira recebeu do proxy: o bastante para conferir o cracha contra o pedido. */
export interface ForwardedRequest {
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
}

/**
 * O cracha do pedido que chegou, conferido como o servico o confere (assinatura, audiencia, metodo e caminho, prazo), ou `undefined`.
 * Quem o chama prova o que o auth assinou sem decodificar na mao.
 */
export async function forwardedBadge(request: ForwardedRequest | undefined, keys: AuthPublicKeys, audience: BadgeAudience = "api"): Promise<AuthBadgeClaims | undefined> {
  const value = request?.headers[BADGE_HEADER];
  const token = Array.isArray(value) ? value[0] : value;
  if (!request || !token) return undefined;
  return verifyAuthBadge(token, { keys, audience, method: request.method, path: request.path });
}

/** Um assinador de verdade com uma chave de teste, para os testes do proxy que nao sobem o grafo do auth. */
export function testBadgeSigner(key: { kid: string; privateKey: KeyObject }): BadgeSigner {
  return {
    async sign(request, identity) {
      const iat = Math.floor(Date.now() / 1000);
      return signCompactJwt(
        AUTH_BADGE_TYPE,
        {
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
          jti: `jti-${iat}-${Math.random()}`,
        },
        key,
      );
    },
  };
}
