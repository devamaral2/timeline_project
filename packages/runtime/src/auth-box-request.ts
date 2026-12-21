import { type AuthPublicKeys, seconds, signedPayload, text } from "./auth-jwt";

export type { AuthPublicKeys };

/**
 * O pedido de computador que o **auth** assina para o controlador dos boxes (ADR 0061): um JWT EdDSA com a chave de assinatura do
 * auth e `typ` proprio, que cobre a pessoa e a operacao pedida, vale pouco tempo e so serve para o controlador. So de Node e sem
 * dependencia, para o auth e o controlador o importarem. Importe por `@repo/runtime/auth-box-request`.
 */

/** O `typ` do cabecalho: nem a sessao (`at+jwt`) nem o token por execucao (`run+jwt`) passam por aqui, e vice-versa. */
export const AUTH_BOX_REQUEST_TYPE = "box-request+jwt";
export const BOX_REQUEST_AUDIENCE = "box-controller";
/** O cabecalho HTTP do pedido assinado. O `Authorization` leva a credencial anterior ate ela sair. */
export const BOX_REQUEST_HEADER = "x-braid-box-request";
/** Quanto um pedido vale. Ele e assinado na hora de cada chamada. */
export const BOX_REQUEST_TTL_SECONDS = 60;
/** As cinco operacoes do contrato do lugar onde o computador roda (ADR 0064): o estado pedido. */
export const BOX_OPERATIONS = ["ensure", "wake", "pause", "delete", "address"] as const;
export type BoxOperation = (typeof BOX_OPERATIONS)[number];

/** O conteudo assinado, exatamente estes campos. */
export interface AuthBoxRequestPayload {
  /** A pessoa dona do computador. */
  sub: string;
  op: BoxOperation;
  aud: typeof BOX_REQUEST_AUDIENCE;
  iat: number;
  exp: number;
  jti: string;
}

const PAYLOAD_KEYS = ["sub", "op", "aud", "iat", "exp", "jti"] as const;
/** A folga para o relogio do controlador estar atrasado em relacao ao do auth. O vencimento nao tem folga. */
const CLOCK_SKEW_SECONDS = 30;

export interface AuthBoxRequest {
  userId: string;
  operation: BoxOperation;
}

/** Confere o pedido assinado. Devolve a pessoa e a operacao que ele cobre, ou `undefined` para qualquer coisa que nao vale. */
export async function verifyAuthBoxRequest(token: string, options: { keys: AuthPublicKeys; now?: number }): Promise<AuthBoxRequest | undefined> {
  const payload = await signedPayload(token, { type: AUTH_BOX_REQUEST_TYPE, keys: options.keys, fields: PAYLOAD_KEYS });
  if (!payload) return undefined;
  const { sub, op, aud, iat, exp, jti } = payload;
  if (!text(sub) || !text(jti) || aud !== BOX_REQUEST_AUDIENCE || !BOX_OPERATIONS.includes(op as BoxOperation)) return undefined;
  const now = (options.now ?? Date.now()) / 1000;
  if (!seconds(iat) || !seconds(exp) || exp <= iat || exp - iat > BOX_REQUEST_TTL_SECONDS || exp <= now || iat > now + CLOCK_SKEW_SECONDS) return undefined;
  return { userId: sub, operation: op as BoxOperation };
}
