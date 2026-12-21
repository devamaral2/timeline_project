import { type AuthPublicKeys, seconds, signedPayload, text } from "./auth-jwt";

export type { AuthPublicKeys };

/**
 * A credencial da tela do computador (ADR 0065), que o **auth** assina ao trocar o bilhete (ADR 0061): um JWT EdDSA com a chave de
 * assinatura do auth e `typ` proprio, para uma pessoa, o computador dela e a finalidade "tela". Ela so abre a tela: nao chama
 * ferramenta, e o token de uma execucao nao abre a tela. A API so a repassa e o box a confere com a chave publica. So de Node e
 * sem dependencia, para o auth e o box o importarem. Importe por `@repo/runtime/screen-token`.
 */

/** O `typ` do cabecalho: nem a sessao (`at+jwt`), nem o token por execucao (`run+jwt`), nem o pedido de computador passam por aqui. */
export const SCREEN_TOKEN_TYPE = "screen+jwt";
/** A finalidade, assinada dentro do token. */
export const SCREEN_TOKEN_PURPOSE = "screen";
/** O cabecalho HTTP em que o auth entrega a credencial a API. O prefixo `x-auth-` faz o auth descartar o que o cliente mandar. */
export const SCREEN_CREDENTIAL_HEADER = "x-auth-screen-credential";
/** Vale so para abrir a conexao; a conexao aberta continua. */
export const SCREEN_TOKEN_TTL_SECONDS = 60;

/** O conteudo assinado, exatamente estes campos. */
export interface ScreenTokenPayload {
  /** A pessoa. */
  sub: string;
  /** O computador dela: o nome do box (`userBoxId` de `@repo/runtime/user-box`). */
  cmp: string;
  aud: typeof SCREEN_TOKEN_PURPOSE;
  iat: number;
  exp: number;
  jti: string;
}

const PAYLOAD_KEYS = ["sub", "cmp", "aud", "iat", "exp", "jti"] as const;
/** A folga para o relogio do box estar atrasado em relacao ao do auth. O vencimento nao tem folga. */
const CLOCK_SKEW_SECONDS = 30;

export interface ScreenTokenClaims {
  userId: string;
  computerId: string;
}

/** Confere a credencial. Devolve a pessoa e o computador que ela cobre, ou `undefined` para qualquer coisa que nao vale. */
export async function verifyScreenToken(token: string, options: { keys: AuthPublicKeys; now?: number }): Promise<ScreenTokenClaims | undefined> {
  const payload = await signedPayload(token, { type: SCREEN_TOKEN_TYPE, keys: options.keys, fields: PAYLOAD_KEYS });
  if (!payload) return undefined;
  const { sub, cmp, aud, iat, exp, jti } = payload;
  if (!text(sub) || !text(cmp) || !text(jti) || aud !== SCREEN_TOKEN_PURPOSE) return undefined;
  const now = (options.now ?? Date.now()) / 1000;
  if (!seconds(iat) || !seconds(exp) || exp <= iat || exp - iat > SCREEN_TOKEN_TTL_SECONDS || exp <= now || iat > now + CLOCK_SKEW_SECONDS) return undefined;
  return { userId: sub, computerId: cmp };
}
