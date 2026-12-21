import { createPublicKey, type KeyObject, verify as verifySignature } from "node:crypto";
import { ROLES, type RunTokenRole } from "./run-token";

/**
 * O token por execucao que o **auth** assina (ADR 0061): um JWT EdDSA com a chave de assinatura do auth, de `typ` proprio. Quem o
 * recebe confere com a chave publica, sem segredo combinado. Este modulo e so de Node e sem dependencia, para o auth, o worker, o
 * box e o controlador o importarem (`test/arquitetura`). Importe por `@repo/runtime/auth-run-token`.
 *
 * O `@repo/runtime/run-token` (HMAC, assinado pelo worker) continua valendo ate os tickets que trocam os chamadores.
 */

/** O `typ` do cabecalho. O da sessao e `at+jwt`: um nunca passa pelo conferidor do outro. */
export const AUTH_RUN_TOKEN_TYPE = "run+jwt";

/** Quem recebe o token: o MCP do app ou o computador da pessoa. Um token tem um destino so. */
export const RUN_TOKEN_DESTINATIONS = ["app-mcp", "computer"] as const;
export type RunTokenDestination = (typeof RUN_TOKEN_DESTINATIONS)[number];

/** O conteudo assinado, exatamente estes campos. */
export interface AuthRunTokenPayload {
  /** A pessoa. */
  sub: string;
  /** A execucao. */
  run: string;
  role: RunTokenRole;
  /** O projeto da execucao; `null` quando ela nao tem um. */
  prj: string | null;
  /** O destino. */
  aud: RunTokenDestination;
  iat: number;
  exp: number;
  /** Faz de cada emissao um token diferente, inclusive duas no mesmo segundo. */
  jti: string;
}

const PAYLOAD_KEYS = ["sub", "run", "role", "prj", "aud", "iat", "exp", "jti"] as const;
const HEADER_KEYS = ["alg", "typ", "kid"] as const;
/** A folga para o relogio de quem confere estar atrasado em relacao ao do auth. O vencimento nao tem folga. */
const CLOCK_SKEW_SECONDS = 30;

/** O que o token conferido afirma. Os nomes sao os de `RunTokenClaims`, com o destino. */
export interface AuthRunClaims {
  userId: string;
  runId: string;
  projectId?: string;
  role: RunTokenRole;
  destination: RunTokenDestination;
  /** Segundos desde a epoca. */
  exp: number;
}

/** De onde saem as chaves publicas do auth. O `SigningKeyService` do proprio auth tambem satisfaz esta porta. */
export interface AuthPublicKeys {
  publicKeyFor(kid: string): Promise<object | null | undefined>;
}

export interface VerifyAuthRunTokenOptions {
  keys: AuthPublicKeys;
  /** O destino que este servico aceita. */
  destination: RunTokenDestination;
  /** O relogio, em milissegundos; os testes o fixam. */
  now?: number;
}

function decode(part: string): Buffer | undefined {
  const bytes = Buffer.from(part, "base64url");
  return bytes.toString("base64url") === part ? bytes : undefined;
}

/** O objeto JSON de uma parte do token, so com as chaves esperadas, todas presentes. */
function objectOf(part: string, keys: readonly string[]): Record<string, unknown> | undefined {
  const bytes = decode(part);
  if (!bytes) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(bytes.toString("utf8"));
  } catch {
    return undefined;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const present = Object.keys(value);
  if (present.length !== keys.length || !keys.every((key) => present.includes(key))) return undefined;
  return value as Record<string, unknown>;
}

const text = (value: unknown): value is string => typeof value === "string" && value !== "";
const seconds = (value: unknown): value is number => Number.isSafeInteger(value);

function publicKeyOf(jwk: object): KeyObject | undefined {
  try {
    const key = createPublicKey({ key: jwk as never, format: "jwk" });
    return key.asymmetricKeyType === "ed25519" ? key : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Confere o token por execucao do auth. Devolve as afirmacoes, ou `undefined` para qualquer coisa que nao vale: outro tipo,
 * assinatura que nao fecha, chave desconhecida, conteudo trocado, campo faltando ou a mais, outro destino ou vencido.
 */
export async function verifyAuthRunToken(token: string, options: VerifyAuthRunTokenOptions): Promise<AuthRunClaims | undefined> {
  const parts = token.split(".");
  if (parts.length !== 3) return undefined;
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];

  const header = objectOf(headerPart, HEADER_KEYS);
  if (header?.alg !== "EdDSA" || header.typ !== AUTH_RUN_TOKEN_TYPE || !text(header.kid)) return undefined;
  const signature = decode(signaturePart);
  if (!signature) return undefined;

  const jwk = await options.keys.publicKeyFor(header.kid);
  const key = jwk ? publicKeyOf(jwk) : undefined;
  if (!key || !verifySignature(null, Buffer.from(`${headerPart}.${payloadPart}`), key, signature)) return undefined;

  const payload = objectOf(payloadPart, PAYLOAD_KEYS);
  if (!payload) return undefined;
  const { sub, run, role, prj, aud, iat, exp, jti } = payload;
  if (!text(sub) || !text(run) || !text(jti) || !(prj === null || text(prj))) return undefined;
  if (!ROLES.includes(role as RunTokenRole) || aud !== options.destination) return undefined;
  const now = (options.now ?? Date.now()) / 1000;
  if (!seconds(iat) || !seconds(exp) || exp <= iat || exp <= now || iat > now + CLOCK_SKEW_SECONDS) return undefined;

  return {
    userId: sub,
    runId: run,
    ...(prj === null ? {} : { projectId: prj }),
    role: role as RunTokenRole,
    destination: aud as RunTokenDestination,
    exp,
  };
}

/** O intervalo minimo entre duas buscas das chaves: um `kid` inventado nao vira uma busca por pedido. */
export const MIN_KEY_REFETCH_MS = 5_000;

export interface AuthPublicKeysOptions {
  /** Devolve o corpo do JWKS do auth (`/.well-known/jwks.json`), por onde quer que ele chegue. */
  fetchJwks: () => Promise<unknown>;
  minRefetchMs?: number;
  /** O relogio, em milissegundos; os testes o fixam. */
  now?: () => number;
}

/**
 * As chaves publicas do auth, guardadas. Uma desconhecida (a chave de assinatura foi trocada) faz busca-las de novo, respeitando o
 * intervalo minimo. Uma busca que falha mantem as que ja estavam.
 */
export function createAuthPublicKeys(options: AuthPublicKeysOptions): AuthPublicKeys {
  const { fetchJwks, minRefetchMs = MIN_KEY_REFETCH_MS, now = Date.now } = options;
  let keys = new Map<string, object>();
  let fetchedAt: number | undefined;
  let fetching: Promise<void> | undefined;

  const refetch = (): Promise<void> => {
    fetching ??= (async () => {
      fetchedAt = now();
      try {
        const body = (await fetchJwks()) as { keys?: unknown };
        if (!Array.isArray(body?.keys)) return;
        keys = new Map(
          body.keys.flatMap((key: unknown) => {
            const kid = (key as { kid?: unknown } | null)?.kid;
            return text(kid) ? [[kid, key as object] as const] : [];
          }),
        );
      } catch {
        // O auth esta fora do ar: a chave desconhecida segue recusada, e a proxima busca respeita o intervalo.
      }
    })().finally(() => {
      fetching = undefined;
    });
    return fetching;
  };

  return {
    async publicKeyFor(kid) {
      const known = keys.get(kid);
      if (known) return known;
      if (fetching) await fetching;
      else if (fetchedAt === undefined || now() - fetchedAt >= minRefetchMs) await refetch();
      return keys.get(kid) ?? null;
    },
  };
}

/** A busca do JWKS por HTTP, com prazo. */
export function jwksFetcher(url: string, timeoutMs = 5_000): () => Promise<unknown> {
  return async () => {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) throw new Error(`O JWKS respondeu ${response.status}.`);
    return response.json();
  };
}
