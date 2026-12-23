import { type AuthPublicKeys, seconds, signedPayload, text } from "./auth-jwt";

export type { AuthPublicKeys };

/**
 * O cracha (ADR 0070): o que o **auth** assina em cada pedido que repassa a um servico interno. E um JWT EdDSA com a chave de
 * assinatura do auth e `typ` proprio, que diz quem pede (a pessoa, com que credencial, o papel, a execucao) e amarra o cracha
 * ao pedido (metodo e caminho com a query, como o servico os recebe) e ao servico (`aud`). Vale 30 s. O servico tira a
 * identidade **so daqui**: cabecalho solto de identidade nao conta, e pedido sem cracha valido e recusado. So de Node e sem
 * dependencia, para o auth, a API e o MCP o importarem. Importe por `@repo/runtime/auth-badge`.
 */

/** O `typ` do cabecalho: nem a sessao (`at+jwt`), nem o token por execucao (`run+jwt`), nem o pedido de computador passam por aqui. */
export const AUTH_BADGE_TYPE = "badge+jwt";
/** Quem confere o cracha. Um cracha tem um destino so: o da API nunca abre o MCP. */
export const BADGE_AUDIENCES = ["api", "mcp"] as const;
export type BadgeAudience = (typeof BADGE_AUDIENCES)[number];
/**
 * O cabecalho HTTP do cracha. O prefixo `x-auth-` faz o auth descartar o que o cliente mandar com ele: o cracha que chega a um
 * servico e sempre o que o proprio auth assinou para aquele pedido.
 */
export const BADGE_HEADER = "x-auth-badge";
/**
 * O cabecalho de **resposta** com que a API diz ao auth que o pedido da pessoa cancelou uma execucao, para ele deixar de aceitar o
 * token dela na hora (ADR 0087). O auth o le e o tira da resposta.
 */
export const RUN_CANCELLED_HEADER = "x-braid-run-cancelled";
/** Quanto um cracha vale. Ele e assinado na hora de cada pedido repassado, e uma conexao aberta nao depende dele depois. */
export const BADGE_TTL_SECONDS = 30;

/** O conteudo assinado, exatamente estes campos; o que nao se aplica vai `null` ou `false`, nunca ausente. */
export interface AuthBadgePayload {
  /** A pessoa (o dono, no link da agenda). */
  sub: string;
  /** Com que credencial ela entrou: `session`, `access-key`, `device-key`, `share-link` ou `run-token`. */
  crd: string;
  /** A sessao, quando a credencial e uma sessao. */
  sid: string | null;
  /** A pessoa e administradora; so a sessao o leva `true`. */
  adm: boolean;
  /** A permissao exclusiva da chave de dispositivo. */
  prm: string | null;
  /** A execucao do token por execucao, que rotula o que o agente escreve. */
  run: string | null;
  /** O metodo do pedido repassado. */
  mth: string;
  /** O caminho do pedido repassado, com a query, como o servico o recebe. */
  pth: string;
  aud: BadgeAudience;
  iat: number;
  exp: number;
  /** Faz de cada cracha um token diferente, inclusive dois no mesmo segundo. */
  jti: string;
}

const PAYLOAD_KEYS = ["sub", "crd", "sid", "adm", "prm", "run", "mth", "pth", "aud", "iat", "exp", "jti"] as const;
/** A folga para o relogio de quem confere estar atrasado em relacao ao do auth. O vencimento nao tem folga. */
const CLOCK_SKEW_SECONDS = 30;

/** O que o cracha conferido afirma. */
export interface AuthBadgeClaims {
  userId: string;
  credential: string;
  sessionId: string | undefined;
  admin: boolean;
  /** A permissao da chave de dispositivo. */
  permission: string | undefined;
  runId: string | undefined;
}

export interface VerifyAuthBadgeOptions {
  keys: AuthPublicKeys;
  /** O servico que confere: o cracha de outro destino vale nada aqui. */
  audience: BadgeAudience;
  /** O metodo e o caminho (com a query) do pedido que chegou; o cracha tem de cobri-los. */
  method: string;
  path: string;
  /** O relogio, em milissegundos; os testes o fixam. */
  now?: number;
}

const nullable = (value: unknown): value is string | null => value === null || text(value);

/**
 * Confere o cracha de um pedido. Devolve as afirmacoes, ou `undefined` para qualquer coisa que nao vale: outro tipo, assinatura
 * que nao fecha, chave desconhecida ou que nao pode ser lida (falha fechada), conteudo trocado, campo faltando ou a mais, outro
 * destino, outro metodo ou caminho, ou vencido.
 */
export async function verifyAuthBadge(token: string, options: VerifyAuthBadgeOptions): Promise<AuthBadgeClaims | undefined> {
  let payload: Record<string, unknown> | undefined;
  try {
    payload = await signedPayload(token, { type: AUTH_BADGE_TYPE, keys: options.keys, fields: PAYLOAD_KEYS });
  } catch {
    return undefined;
  }
  if (!payload) return undefined;
  const { sub, crd, sid, adm, prm, run, mth, pth, aud, iat, exp, jti } = payload;
  if (!text(sub) || !text(crd) || !text(jti) || !nullable(sid) || !nullable(prm) || !nullable(run) || typeof adm !== "boolean") return undefined;
  if (aud !== options.audience || mth !== options.method || pth !== options.path) return undefined;
  const now = (options.now ?? Date.now()) / 1000;
  if (!seconds(iat) || !seconds(exp) || exp <= iat || exp - iat > BADGE_TTL_SECONDS || exp <= now || iat > now + CLOCK_SKEW_SECONDS) return undefined;
  return { userId: sub, credential: crd, sessionId: sid ?? undefined, admin: adm, permission: prm ?? undefined, runId: run ?? undefined };
}
